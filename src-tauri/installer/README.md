# Windows 安装后启动

Windows 安装包负责安装并维护快捷方式。安装或升级完成后，由用户在开始菜单中打开 PathMux。应用内更新仍由 Tauri 下载和验签。macOS 继续由应用替换完成后调用 relaunch。

## 原因

Windows 的 [RedirectionGuard](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-process-mitigation-redirection-trust-policy) 可以阻止进程通过非受信任的 NTFS 目录联接打开文件，返回 Windows 错误 448。安装器直接拉起的 PathMux 实例实测处于强制模式，其开发工具可能无法访问 pnpm 工作区。桌面独立启动的实例执行系统为它设置的正常策略。此修复不修改缓解策略、注册表安全设置、目录权限或用户项目。

## 两种安装方式

模板以 [Tauri CLI 2.11.4](https://github.com/tauri-apps/tauri/tree/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle/windows) 的 msi/main.wxs 和 nsis/installer.nsi 为基础，许可证见 [LICENSE-MIT.txt](LICENSE-MIT.txt)。仅在 [Windows 配置](../tauri.windows.conf.json) 中启用。更新 CLI 时应与对应版本的上游模板比对，合入安装、卸载和安全修复。

| 路径 | 差异 |
| --- | --- |
| MSI 交互安装 | 移除默认勾选的启动项和完成按钮关联的 LaunchApplication，显示开始菜单提示 |
| MSI 应用内更新 | 移除 InstallFinalize 后的启动动作及参数属性。即使旧更新器传入 AUTOLAUNCHAPP=True 和 LAUNCHAPPARGS，也没有启动动作 |
| NSIS 交互安装 | 保留桌面快捷方式选项，移除完成页运行开关与 RunMainBinary |
| NSIS 静默及被动更新 | 移除 .onInstSuccess 中响应 /R 的执行逻辑。保留 /UPDATE 的安装与快捷方式迁移行为 |

## 如何复核

1. 在仓库根目录执行 `pnpm test -- --run`，其中 [安装器用例](../../src/windowsInstaller.test.ts) 检查模板绑定、启动入口、快捷方式和升级标识。Rust 的平台提示用例分别覆盖 Windows 和 macOS。
2. 在 Windows 打包后，用 WiX 的 dark.exe 检查实际 MSI，确认没有 LaunchApplication 及对应的完成页事件和安装序列。核对 UpgradeCode 与旧包一致。核对 NSIS 渲染脚本中的完成页和更新逻辑。
3. 在隔离环境测试全新安装和跨版本升级。分别覆盖 MSI 的 AUTOLAUNCHAPP=True，NSIS 的 /S /R 和 /P /R /UPDATE。安装结束时应用不应自行启动。检查开始菜单快捷方式，手动打开应能启动新版。旧版已在运行时请先正常退出，避免单实例机制只激活旧进程。
4. 如果仍发生 448，分别确认真实目录和目录联接下同一文件的可读性，并查看 Microsoft-Windows-Security-Mitigations/KernelMode 日志。事件 31 表示审计，32 表示拦截。保留设备管理员设置的保护。
