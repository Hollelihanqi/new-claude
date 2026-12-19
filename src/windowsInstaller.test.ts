import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join("src-tauri", file), "utf8");
const base = JSON.parse(read("tauri.conf.json"));
const windows = JSON.parse(read("tauri.windows.conf.json"));
const macos = JSON.parse(read("tauri.macos.conf.json"));

describe("安装器只兼容旧版请求的应用内更新", () => {
  it("MSI 只在旧客户端升级提交成功后请求桌面打开固定目标", () => {
    const wix = read(windows.bundle.windows.wix.template);
    expect(wix).not.toMatch(/LaunchApplication|LAUNCHAPPARGS|WIXUI_EXITDIALOGOPTIONALCHECKBOX|FileKey="Path"/i);
    expect(wix).toContain('After="InstallFinalize">AUTOLAUNCHAPP = "True" AND WIX_UPGRADE_DETECTED AND NOT Installed AND NOT REMOVE');
    expect(wix).toContain("explorer.exe&quot; &quot;[#Path]&quot;");
    expect(wix).toContain('Id="ApplicationStartMenuShortcut"');
    expect(wix).toContain('Id="ApplicationDesktopShortcut"');
    expect(wix).toContain('UpgradeCode="{{upgrade_code}}"');
    expect(base.bundle.windows.wix.upgradeCode).toBe("3f2eb614-3df5-5951-9163-e54ae1820787");
  });

  it("NSIS 旧版只响应请求重启的升级，不接收外部启动参数", () => {
    const nsis = read(windows.bundle.windows.nsis.template);
    expect(nsis).not.toMatch(/MUI_FINISHPAGE_RUN|RunMainBinary|RunAsUser|GetOptions.*"\/ARGS"/i);
    const success = nsis.split("Function .onInstSuccess")[1]?.split("FunctionEnd")[0];
    expect(success).toContain("$UpdateMode = 1");
    expect(success).toContain('"/R"');
    expect(success).toContain("$WINDIR\\explorer.exe");
    expect(nsis).toContain("Call CreateOrUpdateStartMenuShortcut");
    expect(nsis).toContain("MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateOrUpdateDesktopShortcut");
  });

  it("新版助手独占重启职责，不改缓解策略或脚本策略", () => {
    const helper = read("src/update_worker.ps1");
    expect(helper).not.toMatch(/AUTOLAUNCHAPP|\/R\b|SetProcessMitigationPolicy|ExecutionPolicy|RunAs\b/i);
    expect(helper).toContain("SHA256]::Create()");
    expect(helper).toContain("ComputeHash($lock)");
    expect(helper).toContain("$digest -ne $expected");
    expect(helper).toContain("WaitForExit");
  });

  it("macOS 保持原打包和更新策略", () => {
    expect(macos.bundle?.windows).toBeUndefined();
    expect(base.bundle.windows.wix.template).toBeUndefined();
    expect(base.bundle.windows.nsis?.template).toBeUndefined();
    expect(base.bundle.createUpdaterArtifacts).toBe(true);
    expect(base.plugins.updater.pubkey).toBeTruthy();
  });
});
