#!/usr/bin/env python3
"""Mirror signed release bytes, then promote the verified manifest last.

Credentials are read only from the CI environment, never written to disk or logs.
The publisher is scoped to pathmux/* with read, simple PUT, and four
multipart upload actions. It cannot delete or list the bucket.
"""

import argparse
import copy
import hashlib
import json
import os
import re
import sys
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen


PREFIX = "pathmux"
NO_CACHE = "no-store, no-cache, must-revalidate, max-age=0"
IMMUTABLE = "public, max-age=31536000, immutable"
# COS rejects any non-final part below 1 MiB (EntityTooSmall), so this is the
# smallest safe part size; resilience comes from the longer socket timeout.
PART_SIZE = 1024 * 1024
PART_WORKERS = 4
PART_ATTEMPTS = 5
TAG_PATTERN = re.compile(r"v(\d+)\.(\d+)\.(\d+)$")


def encode_json(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def file_fingerprint(path):
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
    return size, digest.hexdigest()


def validate_tag(tag):
    if not TAG_PATTERN.fullmatch(tag):
        raise ValueError("Only stable version tags vX.Y.Z may enter this mirror")


def validate_base(base):
    parts = urlsplit(base)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        raise ValueError("COS public base URL must use HTTPS without credentials")
    if parts.path not in ("", "/") or parts.query or parts.fragment:
        raise ValueError("COS public base URL must be a bucket origin without a path")
    return base.rstrip("/")


def object_url(base, key):
    return f"{base}/{quote(key, safe='/')}"


def release_plan(manifest, tag, repo, base, asset_names):
    """Change only platform URLs; reject incomplete or foreign release inputs."""
    validate_tag(tag)
    base = validate_base(base)
    if manifest.get("version") != tag[1:]:
        raise ValueError("Release tag and updater manifest version disagree")
    platforms = manifest.get("platforms")
    if not isinstance(platforms, dict) or not platforms:
        raise ValueError("Updater manifest has no platforms")
    for target in ("darwin-aarch64", "darwin-x86_64", "windows-x86_64"):
        if target not in platforms:
            raise ValueError(f"Updater manifest is missing {target}")
    rewritten = copy.deepcopy(manifest)
    required = set()
    for target, platform in platforms.items():
        if not isinstance(platform.get("signature"), str) or not platform["signature"].strip():
            raise ValueError(f"Missing update signature: {target}")
        url = platform.get("url", "")
        parts = urlsplit(url)
        expected = f"/{repo}/releases/download/{tag}/"
        if (parts.scheme != "https" or parts.netloc != "github.com"
                or not parts.path.startswith(expected) or parts.query or parts.fragment):
            raise ValueError(f"Unexpected source release URL for {target}")
        name = unquote(parts.path[len(expected):])
        if name not in asset_names or "/" in name or "\\" in name or name in (".", ".."):
            raise ValueError(f"Missing or invalid referenced asset for {target}")
        required.add(name)
        rewritten["platforms"][target]["url"] = object_url(
            base, f"{PREFIX}/releases/{tag}/{name}"
        )
    return rewritten, required


class CosStore:
    def __init__(self):
        from qcloud_cos import CosConfig, CosS3Client
        self.bucket = os.environ["TENCENT_COS_BUCKET"]
        region = os.environ["TENCENT_COS_REGION"]
        self.base = validate_base(os.environ["TENCENT_COS_PUBLIC_BASE_URL"])
        expected = f"https://{self.bucket}.cos.{region}.myqcloud.com"
        if self.base != expected:
            raise ValueError("Mirror URL does not match the configured COS bucket and region")
        self.client = CosS3Client(CosConfig(
            Region=region, SecretId=os.environ["TENCENT_COS_SECRET_ID"],
            SecretKey=os.environ["TENCENT_COS_SECRET_KEY"], Scheme="https",
            Timeout=180,
        ), retry=1)

    def read(self, key):
        from qcloud_cos import CosServiceError
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
            with response["Body"].get_raw_stream() as body:
                return body.read()
        except CosServiceError as error:
            if error.get_status_code() == 404 and error.get_error_code() == "NoSuchKey":
                return None
            raise

    def put(self, key, data, cache_control):
        self.client.put_object(
            Bucket=self.bucket, Key=key, Body=data, EnableMD5=True,
            ContentType="application/json; charset=utf-8" if key.endswith(".json")
            else "application/octet-stream",
            CacheControl=cache_control, StorageClass="STANDARD",
            Metadata={"x-cos-meta-sha256": sha256(data)},
        )

    def put_immutable(self, key, data):
        from qcloud_cos import CosServiceError
        try:
            existing = self.client.head_object(Bucket=self.bucket, Key=key)
        except CosServiceError as error:
            if error.get_status_code() != 404:
                raise
            existing = None
        if existing is not None:
            digest = existing.get("x-cos-meta-sha256")
            if digest != sha256(data) or int(existing["Content-Length"]) != len(data):
                raise ValueError(f"Refusing to overwrite different versioned bytes: {key}")
            return
        self.put(key, data, IMMUTABLE)

    def put_immutable_file(self, key, path, size, digest):
        from qcloud_cos import CosServiceError
        try:
            existing = self.client.head_object(Bucket=self.bucket, Key=key)
        except CosServiceError as error:
            if error.get_status_code() != 404:
                raise
            existing = None
        if existing is not None:
            if (existing.get("x-cos-meta-sha256") != digest
                    or int(existing["Content-Length"]) != size):
                raise ValueError(f"Refusing to overwrite different versioned bytes: {key}")
            return
        if size <= PART_SIZE:
            self.put(key, path.read_bytes(), IMMUTABLE)
            return
        # Large single PUTs stall across the GitHub runner -> mainland route.
        # Manual multipart needs only the four object-scoped multipart actions,
        # without bucket-level listing privileges.
        response = self.client.create_multipart_upload(
            Bucket=self.bucket, Key=key, StorageClass="STANDARD",
            ContentType="application/octet-stream", CacheControl=IMMUTABLE,
            Metadata={"x-cos-meta-sha256": digest},
        )
        upload_id = response["UploadId"]
        try:
            parts = []
            total_parts = (size + PART_SIZE - 1) // PART_SIZE
            # Bound both active requests and buffered chunks. The pinned SDK
            # also shares its client across multipart worker threads.
            with ThreadPoolExecutor(max_workers=PART_WORKERS) as pool, path.open("rb") as source:
                pending = {}
                part_number = 0
                while part_number < total_parts or pending:
                    while part_number < total_parts and len(pending) < PART_WORKERS:
                        chunk = source.read(PART_SIZE)
                        if not chunk:
                            raise ValueError(f"Release asset was truncated during upload: {key}")
                        part_number += 1
                        future = pool.submit(
                            self.upload_part_with_retry,
                            Bucket=self.bucket, Key=key,
                            Body=chunk, PartNumber=part_number, UploadId=upload_id,
                            EnableMD5=True,
                        )
                        pending[future] = part_number
                    done, _ = wait(pending, return_when=FIRST_COMPLETED)
                    # Observe every finished result before queuing more parts.
                    # On failure the pool joins in-flight requests before abort.
                    for future in done:
                        number = pending.pop(future)
                        result = future.result()
                        parts.append({"PartNumber": number, "ETag": result["ETag"]})
                        print(f"Uploaded {key} part {number}/{total_parts}", flush=True)
            self.client.complete_multipart_upload(
                Bucket=self.bucket, Key=key, UploadId=upload_id,
                MultipartUpload={"Part": sorted(parts, key=lambda part: part["PartNumber"])},
            )
        except BaseException:
            try:
                self.client.abort_multipart_upload(
                    Bucket=self.bucket, Key=key, UploadId=upload_id,
                )
            except Exception:
                pass
            raise

    def upload_part_with_retry(self, **kwargs):
        from qcloud_cos import CosClientError, CosServiceError
        # Small requests keep cross-border retries bounded to a single part.
        # Retry the same immutable bytes and upload ID; never restart good parts.
        for attempt in range(PART_ATTEMPTS):
            try:
                return self.client.upload_part(**kwargs)
            except (CosClientError, CosServiceError) as error:
                transient = (isinstance(error, CosClientError)
                             or error.get_status_code() in (429, 500, 502, 503, 504))
                if not transient or attempt == PART_ATTEMPTS - 1:
                    raise
                print(f"Retrying {kwargs['Key']} part {kwargs['PartNumber']} "
                      f"(attempt {attempt + 2}/{PART_ATTEMPTS})", flush=True)
                time.sleep(2 ** attempt)


def public_digest(url):
    """Verify real anonymous downloads including all bytes, not just HEAD status."""
    request = Request(url, headers={"Cache-Control": "no-cache"})
    with urlopen(request, timeout=120) as response:
        digest = hashlib.sha256()
        size = 0
        while chunk := response.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
    return {"sha256": digest.hexdigest(), "size": size}


def verify_assets(receipt, verify=public_digest):
    for name, asset in receipt["assets"].items():
        expected = {"sha256": asset["sha256"], "size": asset["size"]}
        if not expected["size"] or verify(asset["url"]) != expected:
            raise ValueError(f"Anonymous download failed verification: {name}")


def stage(store, directory, tag, repo, base, verify=public_digest):
    directory = Path(directory)
    manifest = json.loads((directory / "latest.json").read_bytes())
    files = {p.name: p for p in directory.iterdir() if p.is_file() and p.name != "latest.json"}
    if any(p.is_symlink() for p in files.values()):
        raise ValueError("Release directory must not contain symbolic links")
    names = set(files)
    if not any(n.endswith(".dmg") for n in names) or not any(n.endswith(".msi") for n in names):
        raise ValueError("Release must include both macOS and Windows installers")
    rewritten, _ = release_plan(manifest, tag, repo, base, names)
    receipt = {"tag": tag, "repo": repo, "assets": {}}
    for name, path in sorted(files.items(), key=lambda item: (item[1].stat().st_size, item[0])):
        size, digest = file_fingerprint(path)
        if not size:
            raise ValueError(f"Empty release asset: {name}")
        key = f"{PREFIX}/releases/{tag}/{name}"
        print(f"Uploading or checking {name} ({size} bytes)", flush=True)
        store.put_immutable_file(key, path, size, digest)
        receipt["assets"][name] = {
            "url": object_url(base, key), "size": size, "sha256": digest,
        }
        print(f"Uploaded or reused {name}", flush=True)
    # Write no candidate until every public download equals the source bytes.
    verify_assets(receipt, verify)
    candidate = f"{PREFIX}/candidates/{tag}"
    mirrored_bytes = encode_json(rewritten)
    receipt["manifest_sha256"] = sha256(mirrored_bytes)
    store.put_immutable(f"{candidate}/source.json", encode_json(manifest))
    store.put_immutable(f"{candidate}/verification.json", encode_json(receipt))
    store.put_immutable(f"{candidate}/latest.json", mirrored_bytes)
    print(f"Candidate verified: {tag}", flush=True)


def promote(store, tag, repo, base, latest_release, verify=public_digest):
    validate_tag(tag)
    # The caller obtains /releases/latest, not just an arbitrary public release.
    if (latest_release.get("tag_name") != tag or latest_release.get("draft") is not False
            or latest_release.get("prerelease") is not False):
        raise ValueError("Only the current public GitHub stable release may be promoted")
    candidate = f"{PREFIX}/candidates/{tag}"
    manifest_bytes = store.read(f"{candidate}/latest.json")
    receipt = json.loads(store.read(f"{candidate}/verification.json"))
    source = json.loads(store.read(f"{candidate}/source.json"))
    if receipt.get("tag") != tag or receipt.get("repo") != repo:
        raise ValueError("Candidate verification belongs to another release")
    if receipt.get("manifest_sha256") != sha256(manifest_bytes):
        raise ValueError("Candidate manifest digest mismatch")
    rewritten, required = release_plan(source, tag, repo, base, set(receipt["assets"]))
    if encode_json(rewritten) != manifest_bytes:
        raise ValueError("Candidate changed fields beyond platform download URLs")
    # Restrict verification destinations even if a receipt has been tampered with.
    for name, asset in receipt["assets"].items():
        expected = object_url(base, f"{PREFIX}/releases/{tag}/{name}")
        if "/" in name or "\\" in name or asset["url"] != expected:
            raise ValueError("Candidate receipt points outside the version directory")
    if not required.issubset(receipt["assets"]):
        raise ValueError("Candidate does not contain all platform assets")
    previous = store.read(f"{PREFIX}/stable/latest.json")
    if previous:
        previous_version = json.loads(previous)["version"]
        validate_tag("v" + previous_version)
        parts = lambda version: tuple(map(int, version.lstrip("v").split(".")))
        if parts(previous_version) > parts(tag):
            raise ValueError("Refusing to roll the domestic stable channel backward")
    verify_assets(receipt, verify)
    # COS PutObject replaces this one small object atomically. It is always last.
    store.put(f"{PREFIX}/stable/latest.json", manifest_bytes, NO_CACHE)
    if store.read(f"{PREFIX}/stable/latest.json") != manifest_bytes:
        raise ValueError("Stable manifest readback mismatch")
    if verify(object_url(base, f"{PREFIX}/stable/latest.json")) != {
        "size": len(manifest_bytes), "sha256": sha256(manifest_bytes),
    }:
        raise ValueError("Public stable manifest verification failed")
    print(f"Domestic stable channel now serves {tag}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("stage", "promote"))
    parser.add_argument("--tag", required=True)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--latest-release", type=Path)
    args = parser.parse_args()
    store = CosStore()
    if args.operation == "stage":
        if not args.assets:
            parser.error("stage requires --assets")
        stage(store, args.assets, args.tag, args.repo, store.base)
    else:
        if not args.latest_release:
            parser.error("promote requires --latest-release")
        promote(store, args.tag, args.repo, store.base, json.loads(args.latest_release.read_bytes()))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # No credential-bearing HTTP headers or SDK exception dumps in CI logs.
        detail = str(error)[:800]
        for name in ("TENCENT_COS_SECRET_ID", "TENCENT_COS_SECRET_KEY"):
            secret = os.environ.get(name)
            if secret:
                detail = detail.replace(secret, "[redacted]")
        detail = f": {detail}" if detail else ""
        print(f"Mirror failed ({type(error).__name__}){detail}; publication was stopped.", file=sys.stderr)
        sys.exit(1)
