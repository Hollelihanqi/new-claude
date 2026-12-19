import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join("src-tauri", file), "utf8");
const base = JSON.parse(read("tauri.conf.json"));
const windows = JSON.parse(read("tauri.windows.conf.json"));
const macos = JSON.parse(read("tauri.macos.conf.json"));

describe("安装和升级由用户从桌面启动 PathMux", () => {
  it("MSI 完成页和旧更新器 AUTOLAUNCHAPP 都不能执行安装后的程序", () => {
    const template = windows.bundle?.windows?.wix?.template;
    expect(template).toBeTruthy();
    const wix = read(template);
    expect(wix).not.toMatch(/LaunchApplication|AUTOLAUNCHAPP|LAUNCHAPPARGS|WIXUI_EXITDIALOGOPTIONALCHECKBOX|FileKey="Path"/i);
    expect(wix).toContain("WIXUI_EXITDIALOGOPTIONALTEXT");
    expect(wix).toContain("open {{product_name}} from the Start menu");
    expect(wix).toContain('Id="ApplicationShortcut"');
    expect(wix).toContain('Id="ApplicationDesktopShortcut"');
    expect(wix).toContain('UpgradeCode="{{upgrade_code}}"');
    expect(base.bundle.windows.wix.upgradeCode).toBe("3f2eb614-3df5-5951-9163-e54ae1820787");
  });

  it("NSIS 保留快捷方式，完成页、静默和被动升级均不处理重启参数", () => {
    const template = windows.bundle?.windows?.nsis?.template;
    expect(template).toBeTruthy();
    const nsis = read(template);
    expect(nsis).not.toMatch(/MUI_FINISHPAGE_RUN|RunMainBinary|RunAsUser|GetOptions.*"\/(?:R|ARGS)"/i);
    expect(nsis).toContain("MUI_FINISHPAGE_TEXT");
    expect(nsis).toContain("Call CreateOrUpdateStartMenuShortcut");
    expect(nsis).toContain("MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateOrUpdateDesktopShortcut");
  });

  it("macOS 保持原打包和更新策略", () => {
    expect(macos.bundle?.windows).toBeUndefined();
    expect(base.bundle.windows.wix.template).toBeUndefined();
    expect(base.bundle.windows.nsis?.template).toBeUndefined();
    expect(base.bundle.createUpdaterArtifacts).toBe(true);
    expect(base.plugins.updater.pubkey).toBeTruthy();
  });
});
