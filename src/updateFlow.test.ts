import { describe, expect, it } from "vitest";
import { downloadStatus, applyUpdate } from "./updateFlow";

describe("更新步骤", () => {
  it("按已接收字节显示进度，未知大小不虚构百分比", () => {
    expect(downloadStatus(1024 * 1024)).toEqual({ detail: "已下载 1.0 MB", percent: null });
    expect(downloadStatus(3, 4).percent).toBe(75);
    expect(downloadStatus(500, 0).percent).toBeNull();
    expect(downloadStatus(101, 100).percent).toBe(100);
  });

  it("Windows 交接给助手后不会再触发第二次重启", async () => {
    const steps: string[] = [];
    const record = (s: string) => async () => { steps.push(s); };
    await applyUpdate("windows", record("交接"), record("安装"), record("重启"));
    expect(steps).toEqual(["交接"]);
  });

  it("macOS 等待安装成功再重启，失败保持原进程", async () => {
    const steps: string[] = [];
    const record = (s: string) => async () => { steps.push(s); };
    await applyUpdate("macos", record("交接"), record("安装"), record("重启"));
    expect(steps).toEqual(["安装", "重启"]);
    await expect(applyUpdate("macos", record("交接"), async () => { throw Error("签名错误"); }, record("重启"))).rejects.toThrow("签名错误");
    expect(steps).toEqual(["安装", "重启"]);
  });
});
