export type UpdateStatus =
  | { stage: "download"; received: number; total?: number | null }
  | { stage: "verifying" | "installing" | "restarting" };

function megabytes(bytes: number) {
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

export function downloadStatus(received: number, total?: number | null) {
  if (!total || total < 0) {
    return { detail: "已下载 " + megabytes(received), percent: null };
  }
  const percent = Math.min(100, Math.floor(100 * received / total));
  return { detail: `${megabytes(received)} / ${megabytes(total)}`, percent };
}

// Windows hands off the verified installer and restart as one operation.
// macOS returns after replacing the application bundle.
export async function applyUpdate(
  platform: string,
  handoff: () => Promise<void>,
  install: () => Promise<void>,
  restart: () => Promise<void>,
) {
  if (platform === "windows") return handoff();
  await install();
  await restart();
}
