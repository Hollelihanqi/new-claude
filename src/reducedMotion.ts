/**
 * 界面是否按「减弱动态效果」处理。
 *
 * 以后端实时读到的系统偏好为准。WebView 的 prefers-reduced-motion 在 Windows 上只是
 * 启动时（或上次收到系统通知时）的缓存：应用若在远程桌面会话中启动，回到本地桌面后
 * 仍会一直报告「减弱动态」，运行线条等动画就永久静止。样式因此统一读取
 * html[data-reduced-motion]，不再写 prefers-reduced-motion 媒体查询。
 *
 * 后端读不到时（浏览器预览、不受支持的平台）才退回 WebView 的媒体查询。
 */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** 定时重读系统偏好的间隔：切换远程桌面或系统设置后，最迟这么久自动更正。 */
export const REDUCED_MOTION_POLL_MS = 10_000;

type MotionMedia = Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;

/** 后端读到的系统偏好优先；只有后端还没有给出过结果时才参考 WebView 的媒体查询。 */
export function resolveReducedMotion(system: boolean | null, webview: boolean | null): boolean {
  return system ?? webview ?? false;
}

export function readWebviewReducedMotion(media: Pick<MediaQueryList, "matches"> | null): boolean | null {
  return media ? media.matches : null;
}

/** 把结论写到 html[data-reduced-motion]，样式只认这一个开关。 */
export function applyReducedMotion(root: Pick<HTMLElement, "dataset">, reduced: boolean): void {
  root.dataset.reducedMotion = reduced ? "true" : "false";
}

/** 后端没有给出过结果期间，跟随 WebView 媒体查询的变化，保持原有的即时响应。 */
export function watchWebviewReducedMotion(media: MotionMedia, onChange: (reduced: boolean) => void): () => void {
  const handleChange = (event: MediaQueryListEvent) => onChange(event.matches);
  media.addEventListener("change", handleChange);
  return () => media.removeEventListener("change", handleChange);
}

type MotionPolling = {
  read: () => Promise<boolean>;
  onResult: (reduced: boolean) => void;
  setTimer: (callback: () => void) => unknown;
  clearTimer: (handle: unknown) => void;
};

/**
 * 立即读取一次并定时重读。读取失败不汇报：已有结果时继续沿用，
 * 从未成功时则继续退回 WebView 的媒体查询。返回停止函数。
 */
export function pollSystemReducedMotion({ read, onResult, setTimer, clearTimer }: MotionPolling): () => void {
  let stopped = false;
  let reading = false;
  const poll = async () => {
    if (stopped || reading) return;
    reading = true;
    try {
      const reduced = await read();
      if (!stopped) onResult(reduced);
    } catch {
      // 读不到就保持现状，不把失败当成新的偏好。
    } finally {
      reading = false;
    }
  };
  void poll();
  const timer = setTimer(() => {
    void poll();
  });
  return () => {
    stopped = true;
    clearTimer(timer);
  };
}
