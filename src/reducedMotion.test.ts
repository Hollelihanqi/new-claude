import { describe, expect, it, vi } from "vitest";
import {
  applyReducedMotion,
  pollSystemReducedMotion,
  readWebviewReducedMotion,
  resolveReducedMotion,
  watchWebviewReducedMotion,
} from "./reducedMotion";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("减弱动态效果", () => {
  it("以后端读到的系统偏好为准，WebView 缓存的旧值不能把动画关掉", () => {
    // 远程桌面会话中启动后 WebView 一直报告「减弱」，但系统的动画效果已经恢复。
    expect(resolveReducedMotion(false, true)).toBe(false);
    // 反过来，系统已开启减弱动态而 WebView 还没更新时，同样以系统为准。
    expect(resolveReducedMotion(true, false)).toBe(true);
    expect(resolveReducedMotion(true, true)).toBe(true);
    expect(resolveReducedMotion(false, false)).toBe(false);
  });

  it("后端还没有给出结果时才参考 WebView，两边都没有则保持动画", () => {
    expect(resolveReducedMotion(null, true)).toBe(true);
    expect(resolveReducedMotion(null, false)).toBe(false);
    expect(resolveReducedMotion(null, null)).toBe(false);
    expect(readWebviewReducedMotion({ matches: true })).toBe(true);
    expect(readWebviewReducedMotion({ matches: false })).toBe(false);
    expect(readWebviewReducedMotion(null)).toBeNull();
  });

  it("把结论写到 html[data-reduced-motion]，供样式统一判断", () => {
    const root = { dataset: {} as Record<string, string> };
    applyReducedMotion(root, true);
    expect(root.dataset.reducedMotion).toBe("true");
    applyReducedMotion(root, false);
    expect(root.dataset.reducedMotion).toBe("false");
  });

  it("后端给出结果之前跟随 WebView 的媒体查询，清理时移除监听", () => {
    let listener: ((event: { matches: boolean }) => void) | undefined;
    const media = {
      matches: false,
      addEventListener: vi.fn((_type: string, callback: EventListener) => {
        listener = callback as unknown as (event: { matches: boolean }) => void;
      }),
      removeEventListener: vi.fn(),
    };
    const onChange = vi.fn();

    const stop = watchWebviewReducedMotion(media as unknown as MediaQueryList, onChange);
    listener?.({ matches: true });

    expect(onChange).toHaveBeenCalledWith(true);
    stop();
    expect(media.removeEventListener).toHaveBeenCalledWith("change", expect.any(Function));
  });

  it("启动时读一次并定时重读，读不到时沿用上一次结果，停止后不再读取", async () => {
    let answer: boolean | Error = false;
    const read = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const onResult = vi.fn();
    const clearTimer = vi.fn();
    let tick: (() => void) | undefined;

    const stop = pollSystemReducedMotion({
      read,
      onResult,
      setTimer: (callback) => {
        tick = callback;
        return "motion-timer";
      },
      clearTimer,
    });
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenLastCalledWith(false);

    // 用户切换了系统设置，或从远程桌面回到本地桌面。
    answer = true;
    tick?.();
    await flush();
    expect(onResult).toHaveBeenLastCalledWith(true);

    // 一次读取失败不能把界面改回 WebView 的旧值。
    answer = new Error("ipc failed");
    tick?.();
    await flush();
    expect(onResult).toHaveBeenCalledTimes(2);

    stop();
    expect(clearTimer).toHaveBeenCalledWith("motion-timer");
    tick?.();
    await flush();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("上一轮读取未返回时不会叠加新请求，停止后迟到的结果不再汇报", async () => {    let finish: (reduced: boolean) => void = () => undefined;
    const read = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    const onResult = vi.fn();
    let tick: (() => void) | undefined;

    const stop = pollSystemReducedMotion({
      read,
      onResult,
      setTimer: (callback) => {
        tick = callback;
        return "motion-timer";
      },
      clearTimer: () => undefined,
    });
    tick?.();
    await flush();
    expect(read).toHaveBeenCalledTimes(1);

    finish(false);
    await flush();
    expect(onResult).toHaveBeenLastCalledWith(false);

    // 下一轮读取尚未返回时界面被卸载：迟到的结果不得再写入状态。
    tick?.();
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    stop();
    finish(true);
    await flush();
    expect(onResult).toHaveBeenCalledTimes(1);
  });
});
