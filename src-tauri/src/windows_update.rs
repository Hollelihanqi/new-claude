//! The renderer passes a Tauri resource id, never an installer path or command line.
use base64::Engine;
use semver::Version;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{ipc::Channel, Manager, Webview};
use tauri_plugin_updater::Update;

static BUSY: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Serialize)]
#[serde(tag = "stage", rename_all = "camelCase")]
pub(crate) enum UpdateStatus {
    Download { received: u64, total: Option<u64> },
    Verifying,
    Installing,
}

#[tauri::command]
pub(crate) async fn install_windows_update(
    webview: Webview,
    rid: u32,
    progress: Channel<UpdateStatus>,
) -> Result<(), String> {
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("更新正在进行，请勿重复操作。".into());
    }
    match download_and_handoff(&webview, rid, progress).await {
        Ok(()) => {
            webview.app_handle().exit(0);
            Ok(())
        }
        Err(error) => {
            BUSY.store(false, Ordering::Release);
            Err(error)
        }
    }
}

async fn download_and_handoff(
    webview: &Webview,
    rid: u32,
    progress: Channel<UpdateStatus>,
) -> Result<(), String> {
    let resource = webview
        .resources_table()
        .get::<Update>(rid)
        .map_err(|_| "更新已失效，请重新检查。")?;
    let mut update = (*resource).clone();
    let version = Version::parse(&update.version).map_err(|_| "更新版本号无效")?;
    if version <= webview.app_handle().package_info().version {
        return Err("只能安装高于当前版本的更新。".into());
    }
    update.timeout = Some(Duration::from_secs(600));
    let mut received = 0;
    // download() returns bytes only after verification with the embedded Tauri public key.
    let bytes = update
        .download(
            |length, total| {
                received += length as u64;
                let _ = progress.send(UpdateStatus::Download { received, total });
            },
            || {
                let _ = progress.send(UpdateStatus::Verifying);
            },
        )
        .await
        .map_err(|error| format!("下载或验签失败：{error}"))?;
    progress
        .send(UpdateStatus::Installing)
        .map_err(|_| "更新页面已关闭")?;
    crate::background(move || {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        handoff(&bytes, &version, &exe)
    })
    .await?
}

fn filename(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) {
        Ok("update.msi")
    } else if bytes.starts_with(b"MZ") {
        Ok("update.exe")
    } else {
        Err("无法识别 Windows 更新包格式。".into())
    }
}

fn handoff(bytes: &[u8], version: &Version, exe: &Path) -> Result<(), String> {
    let dir = tempfile::Builder::new()
        .prefix("PathMux-update-")
        .tempdir()
        .map_err(|e| format!("创建更新目录失败：{e}"))?;
    let package = dir.path().join(filename(bytes)?);
    fs::write(&package, bytes).map_err(|e| format!("写入安装包失败：{e}"))?;
    let worker = include_str!("update_worker.ps1");
    let utf16: Vec<u8> = worker.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let shell = Path::new(&std::env::var_os("SystemRoot").ok_or("无法定位 Windows 系统目录")?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    // Only the fixed worker source is encoded. Paths are separate data, never shell code.
    let mut child = Command::new(shell)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-EncodedCommand",
        ])
        .arg(base64::engine::general_purpose::STANDARD.encode(utf16))
        .env("PM_UPDATE_PACKAGE", &package)
        .env("PM_UPDATE_DIGEST", hex::encode(Sha256::digest(bytes)))
        .env("PM_UPDATE_VERSION", version.to_string())
        .env("PM_UPDATE_PARENT", std::process::id().to_string())
        .env("PM_UPDATE_APP", exe)
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("无法启动更新助手：{e}"))?;

    let (tx, rx) = std::sync::mpsc::channel();
    let stdout = child.stdout.take().expect("piped stdout");
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let _ = reader.read_line(&mut line);
        let _ = tx.send(line);
    });
    let ready = rx.recv_timeout(Duration::from_secs(30));
    if !matches!(ready, Ok(ref s) if s.trim() == "READY")
        || child
            .stdin
            .take()
            .expect("piped stdin")
            .write_all(b"INSTALL\n")
            .is_err()
    {
        let _ = child.kill();
        let _ = child.wait();
        return Err("更新助手未就绪，应用将保持打开。请重试或使用官方安装包。".into());
    }
    // The worker now owns the one verified file, including cleanup on cancellation.
    let _ = dir.keep();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_supported_windows_packages_are_staged() {
        assert_eq!(filename(b"MZ...").unwrap(), "update.exe");
        assert_eq!(
            filename(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).unwrap(),
            "update.msi"
        );
        assert!(filename(b"<html>").is_err());
        assert!(filename(&[]).is_err());
    }
}
