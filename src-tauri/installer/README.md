# Windows 自动更新

从设置发起更新后，下载、验签、安装和打开新版连续进行。系统需要确认安装权限时仍会显示确认窗口。手动运行的全新安装包只维护快捷方式，安装结束后可从开始菜单打开。

## 启动与目录链接

Windows 的 [RedirectionGuard](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-process-mitigation-redirection-trust-policy) 可以阻止进程通过非受信任的 NTFS 目录联接打开文件，返回 Windows 错误 448。此前由安装器直接拉起的 PathMux 实例实测处于强制模式，开发工具随之无法访问部分 pnpm 工作区。更新完成后交给 Windows 桌面打开应用，由系统为新进程应用正常策略。整个流程不修改进程缓解策略、脚本执行策略、目录权限或项目链接。

## 下载和安装

1. [更新界面](../../src/UpdateProgress.tsx) 显示已下载大小。服务端提供总长度时显示百分比，未知时只显示累计大小。安装阶段使用状态提示和安装器的原生进度。
2. [Windows 后端](../src/windows_update.rs) 只接受本窗口检查更新得到的资源 ID，通过 Tauri 更新器下载，使用内置公钥验签。后端检查目标版本和文件头，在随机临时目录暂存安装包。前端不能传入安装路径、目标程序或启动参数。
3. [安装助手](../src/update_worker.ps1) 由应用内嵌，随系统 Windows PowerShell 运行。打开文件后保持只读锁并再次计算 SHA-256。助手窗口就绪、收到安装指令后才等待原进程正常退出。交接失败时保留旧应用，用户可以重试。
4. 助手调用 MSI 的 `/passive /norestart` 或 NSIS 的 `/P /UPDATE`。安装成功后核对原应用路径下的文件版本，请求桌面打开一次，再等待同一路径的可见主窗口。用户取消、需要系统重启、安装失败、版本不符、窗口未出现时都显示具体原因。
5. macOS 使用 Tauri 的下载、安装和重新启动接口，同样先验签并等待安装成功。

## 旧客户端升级

v3.3.22 的进度和提示仍由旧应用绘制。本次安装包负责识别旧版的重启请求。从 v3.3.23 发起更新时，助手独自负责启动，新旧两条路径互斥。

| 安装包 | 兼容条件 |
| --- | --- |
| MSI | InstallFinalize 后已检测到旧版且请求 AUTOLAUNCHAPP=True，排除维护和卸载 |
| NSIS | 升级时已有主程序记录，并且同时收到 /UPDATE 和 /R |

两种安装包都使用固定安装目标，忽略旧客户端传来的应用启动参数。模板基于 [Tauri CLI 2.11.4](https://github.com/tauri-apps/tauri/tree/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle/windows)，许可证见 [LICENSE-MIT.txt](LICENSE-MIT.txt)。仅在 [Windows 配置](../tauri.windows.conf.json) 启用。更新 CLI 时比对上游安装、卸载和安全修复。

## 如何复核

- 执行 `pnpm test -- --run` 和 `cargo test`，检查平台分支、安装器启动条件、进度和失败处理。
- 用 WiX dark.exe 复核实际 MSI 中的升级标识、执行序列和启动目标。检查渲染后的 NSIS 脚本。
- 在隔离环境分别测试全新安装、旧客户端带重启参数的升级、助手不带重启参数的升级。记录版本、窗口、启动次数、安装后进程策略及通过真实路径和目录链接读取同一文件的结果。验证验签失败和交接取消时均不启动安装器。测试结束后卸载测试应用并清理探针。
- 如果仍发生 448，查看 Microsoft-Windows-Security-Mitigations/KernelMode 日志。事件 31 表示审计，32 表示拦截。保留设备管理员设置的保护。
