# ChatGPT 启动与本地权限菜单排查

日期：2026-10-09。客户端安装包：26.1002.7124.0，内置应用版本：26.1002.52244。

用户已确认使用本地模式。本次仅排查启动环境和权限菜单显示条件，没有修改账号、批准策略或客户端权限设置。

最新状态（2026-10-10）：用户反馈「帮我批准」似乎已恢复；本机兼容处理后，主程序与独立实例的 Windows 初始化检查均返回 `ready`，用户已确认重启实例后「Windows 设置未完成」提示消失。以下早期结论按排查顺序保留，最终验证和启动耗时见文末。

2026-11-11 更新后的复发是另一项已定位的兼容问题：新版 Registered Core 的机器注册记录绑定默认 `CODEX_HOME`，独立实例不能继承主程序的 Core 运行开关。原因、修复和真实实例验证见文末对应章节。

## 结论与边界

**已确认 PathMux 的 Windows 启动方式丢失微软商店应用的包身份。** 这是一个实际兼容性缺陷。它是主程序经 PathMux 启动后出现异常的重要嫌疑，但尚未完成改变启动方式后的权限菜单对照验证，不能声称已经证明它是菜单消失的唯一原因。

另外，独立实例和主程序的菜单偏好不同。客户端在本地模式下也有“只剩一个可选权限模式时隐藏选择器”的逻辑。不能仅凭缺少选择器就断定权限系统没有运行，也不能通过强制开启自动审核来掩盖问题。

## 本机证据

1. 使用 Windows 原生 `GetPackageFullName` 读取正在运行的进程：系统启动的主程序有 `OpenAI.Codex_26.1002.7124.0_x64__2p2nqsd0c76g0` 身份；PathMux 启动的两个独立实例均返回无包身份。
2. 对应实例的官方启动日志均记录 `windows_runtime_framework_identity_unavailable`，原因是 `no-package-identity`。正常主程序没有这条告警。
3. 只读检查官方客户端启动代码：Windows 运行框架会检查当前包身份；缺失时无法启用相应的运行框架。这不是 PathMux 自己生成的错误提示。
4. 两个实例的官方日志都有成功的 `permissionProfile/list` 响应，未记录该请求失败。因此，“实例完全没有权限能力”的说法不符合现有证据。
5. 主程序保存的权限模式显示偏好是包含 `guardian-approvals: true`、`full-access: false` 的对象；两个实例保存的是旧式布尔值 `false`。客户端兼容解析中，布尔值 `false` 对应不显示 Full access，**不能把它直接解释为关闭自动审核或隐藏整个菜单**。
6. 官方客户端的选择器计算可选权限模式和自定义权限配置数量；在相应 Work 界面只剩一个选项时会不渲染选择器。是否触发这一条件，还取决于实例实际加载的功能开关和权限要求。

## PathMux 对应代码

- `src-tauri/src/chatgpt/process.rs::open_primary`：Windows 分支直接启动安装目录内的可执行文件，没有通过已注册的 Windows 应用入口启动。
- `src-tauri/src/chatgpt/process.rs::configure`、`profile_command`：独立实例通过环境变量和 `--user-data-dir` 隔离目录，但普通进程启动不会自动获得 MSIX 包身份。
- `src-tauri/src/chatgpt/storage.rs::config_text`、`create`：创建独立配置，未自动复制主程序的权限模式偏好。源码未写入上述 `composer-permission-mode-visibility` 偏好。
- 本次先前修复的 `reopen` 处理关闭窗口后的客户端恢复流程，解决的是另一条路径，不能视为已修复初次启动的包身份问题。

## 下一步应验证的修复方向

1. 微软商店版主程序使用 Windows 正式应用激活入口，并检查启动后包身份、账号和目录是否与系统启动一致。
2. 独立实例需要同时保证独立目录和官方运行环境。包上下文工具不能自动视为等同系统激活；必须验证实际启动、环境传递和退出行为，也不能为获得包身份而合并实例数据或凭证。
3. 先对照“从系统启动 / 从 PathMux 启动”的本地权限菜单，再核对独立实例的 Settings → General → Permissions 和实际可用模式。修改配置前应完全退出对应实例，避免与客户端写入冲突。
4. 不自动开启 Approve for me 或 Full access，不修改组织规则，不把 UI 菜单隐藏解释为 API 模式必然不支持插件或权限。
5. Windows 应用包身份问题不适用于 macOS；任何启动改动仍应覆盖 macOS 的应用激活及独立目录行为。

## 官方资料

- [OpenAI：权限模式与首次启用](https://learn.chatgpt.com/docs/permission-modes)：额外权限模式需要在应用设置中启用，模式是否可用还受配置与组织要求约束。
- [Microsoft：Invoke-CommandInDesktopPackage](https://learn.microsoft.com/en-us/powershell/module/appx/invoke-commandindesktoppackage?view=windowsserver2025-ps)：该命令用于调试；文档明确不保证创建进程与真实应用进程的行为相同，因此本次未将它接入生产启动流程。

## 2026-10-10 修复进展

已修改启动实现，尚需使用已登录实例确认最终权限菜单显示。

- Windows 商店版主程序改为按注册的应用 ID 通过系统应用入口打开，不再直接运行安装目录中的可执行文件。
- Windows 商店版独立实例通过 Appx 包上下文启动。实测发现包激活不会继承调用方环境，因此增加隐藏工作进程，在包上下文中重新设置明确的独立目录环境后启动官方客户端。数据通过编码参数传递，不作为动态 PowerShell 指令执行。
- 只读查询主程序和实例 B 的后台能力，二者均启用 `guardian_approval`，均未返回限制批准审核者或批准策略的组织要求。因此没有通过新增权限策略来恢复菜单。
- 启动前还同步主程序已启用的两个 Windows 运行框架开关，修复独立实例遗留的禁用状态。仅在实例完全停止、使用商店版客户端时同步；不会复制账号、批准策略、菜单偏好或其他状态。新增测试先验证旧状态未同步的失败，再验证仅这两个开关改变、其他状态保留。
- `Invoke-CommandInDesktopPackage` 的包令牌不保证与正常系统激活完全相同。本实现仅依赖其明示的包身份和进程树上下文能力，**不将它表述为完整模拟正常系统激活，也不据此保证全部隐私、插件或其他版本的行为**。主程序使用正式系统入口。
- 实际启动时移除可执行文件的 Windows 设备路径前缀，修复官方客户端返回“App resources URL is invalid”、退出码 13 的问题；网络路径保留 UNC 格式。
- 启动后检查真实主进程的包身份和可见窗口。旧启动方式留下的实例必须先完全关闭，再重新启动；恢复旧进程不会改变它的身份。
- 关闭按钮在主进程没有可关闭窗口时仍会结束经验证归属的进程，避免一直留在后台。
- 没有修改 `approvals_reviewer`、`approval_policy`、`sandbox_mode` 或权限模式显示偏好，没有自动开启“帮我批准”或“完全访问”。
- 非商店 Windows 客户端和 macOS 保留各自已有启动行为，新增回归覆盖两种平台路径和环境。

验证：本机真实启动官方 ChatGPT 的临时独立实例，确认包身份、独立目录参数和未继承主账号凭证，随后完全关闭；另一次原生测试确认包上下文中的中文环境值和三个独立目录没有丢失。完整本地检查通过。真实已登录权限菜单与 macOS 桌面交互仍需实机确认，不能用进程测试代替菜单验收。

## 2026-10-10 已登录实例复查与 Windows 初始化失败

用户随后提供的独立实例截图已显示「请求批准」入口。这个证据确认权限入口出现，**不能据此确认下拉菜单中的「帮我批准」选项已可用**。同一截图显示「Windows 设置未完成」，需要单独核查。

本机日志定位到共享运行组件的文件占用冲突：

- 主程序在北京时间 09:21、独立实例在 09:24 均记录 `helper_unknown_error: setup refresh had errors`。详细错误是更新共享 `cua_node` 运行目录中 `node_repl.exe` 的权限时返回 Windows 错误 32（文件正在使用）。
- 占用该文件的两个进程均归属系统启动的主 ChatGPT，启动于前一日，不是本轮 PathMux 测试留下的进程。
- 用户批准停止这两个运行助手后，后续验证暴露了 `@oai/sky` 中 `VCRUNTIME140_1.dll` 的同类占用。主程序和新实例各有一个官方电脑操作服务加载该文件。
- 用户进一步批准暂停这两个电脑操作服务。实测官方客户端会立即自动重新启动服务，单次停止不能稳定解除占用。
- 在短暂暂停服务的测试中，官方 CLI 使用实例自己的 `CODEX_HOME` 执行本地命令，输出 `PROFILE_SANDBOX_OK`，退出码为 0。暂停结束后服务自动恢复；主程序常规命令启动仍再次记录同一 DLL 的文件占用错误。

因此，**本地命令的一次成功不等于管理员运行环境已经稳定修复**。目前确认的是官方共享运行组件的初始化与正在运行的电脑操作服务之间存在冲突，主程序也受影响；没有证据支持通过再次改动 PathMux 的包身份启动逻辑解决这个错误。没有为绕过错误而替换官方二进制文件、关闭隔离或开启完全访问。

[官方 Windows 隔离文档](https://learn.chatgpt.com/docs/windows/windows-sandbox) 将管理员初始化与非管理员备用实现区分开；非管理员实现的网络隔离较弱。若用户选择备用方式，应由用户明确选择，不能将它自动替代为管理员初始化成功，也不能把截图中的权限入口显示等同于所有运行功能已通过验收。

## 2026-10-10 本机兼容处理与最终验证

已定位到官方旧初始化程序打开运行文件时的权限请求问题。[OpenAI 修复 PR #51822](https://github.com/openai/codex/pull/51822) 将文件打开方式由 `MAXIMUM_ALLOWED` 改为按需读取或修改 ACL，避免对正在运行的二进制文件请求内容写入权限。该修复于 2026-10-07 合并；不能据此断定当前安装包已包含它。本机只读原生检查确认：占用中的 DLL 使用 `MAXIMUM_ALLOWED` 返回错误 32，而 `READ_CONTROL` 和 `READ_CONTROL | WRITE_DAC` 均成功。

用户授权检查并更新商店客户端后，商店命令和包上下文中的 Store API 都未发现可用更新，实际没有安装新版。随后用户批准本机兼容处理：

- 仅对共享缓存中正在被占用的 6 个普通文件增加当前用户的内容写入拒绝项，权限为 `WriteData | AppendData`（掩码 6）：`node.exe`、`node_repl.exe`、`codex-computer-use-swift.exe`、`VCRUNTIME140_1.dll`、`VCRUNTIME140.dll`、`MSVCP140.dll`。
- 文件均位于当前 `cua_node/3dd31cfff853001c` 用户缓存内，已检查硬链接数量和重解析点；没有修改安装包或文件内容，前后 SHA-256 一致。原有读取、执行和隔离账户权限保留。
- 原 ACL、路径和校验值保存在本机 `C:\Users\hq\AppData\Local\PathMux\maintenance\runtime-acl-backup-2026-10-10.json`，用于撤销。此备份必须保留，不属于应删除的测试数据。内容写入限制可能影响这几个旧缓存文件的原地更新；这是一项本机兼容措施，不是官方二进制补丁，也未写入 PathMux 的自动启动流程。

验证结果：

1. 主程序正常隔离命令连续成功，实际执行账户仍为 `CodexSandboxOffline`。
2. 已获准暂停的电脑操作服务重新启动后，主程序和独立实例的本地命令再次成功；原来的运行文件占用错误未复现。
3. 通过官方 `windowsSandbox/setupStart` 完成实例管理员初始化，通知返回 `success: true`；随后新连接查询主程序和实例，`windowsSandbox/readiness` 均返回 `ready`。
4. 用户通过 PathMux 关闭并重新启动实例，确认已进入正常页面，且「Windows 设置未完成」提示消失。

以上仅证明本机当前 Windows 环境的修复结果；macOS 不使用该 Windows ACL 兼容措施。未更改批准策略、未关闭隔离、未开启完全访问，未发布新版。

## 2026-10-10 实例启动慢的独立排查

用户重启后的实例进程为 70908，创建时间为北京时间 10:34:05；实际官方日志 `codex-desktop-…-70908-t0-i1-023409-0.log` 记录：

| 时间（北京时间） | 阶段与证据 |
| --- | --- |
| 10:34:09–10:34:10 | 本地应用启动；后台握手 208 毫秒，主启动流程 1202 毫秒，其中 SQLite 初始化 154 毫秒。该时间不包含创建进程到开始记录日志的约 4 秒。 |
| 10:34:11 | 请求渲染界面。 |
| 10:34:39 | 账号查询成功。 |
| 10:35:40 | 登录后的 Statsig 功能配置加载失败，日志明确为第 6 次尝试及请求超时。 |
| 10:36:15 起 | 客户端继续加载页面、权限状态和插件；用户随后确认进入正常页面。日志本身不能当作逐帧界面可用时间。 |

只读检查当前官方客户端的 `app-initial-25361a10f2bf.js`：登录后调用 `/wham/statsig/bootstrap`，单次超时为 10 秒，请求错误最多重试 5 次，重试间隔 500 毫秒；失败后存在备用加载路径。因此本地工作模式仍会查询账号和在线功能配置，连续超时会延长 Logo 阶段。日志确认该请求超时，但尚不能区分网络链路、代理、认证请求内部等待或服务端响应问题，不能直接归咎于某个代理或服务端。

PathMux 的启动轮询在检测到窗口后立即结束，20 秒是商店版启动检测的上限，并非固定等待；它不等待官方页面内部所有联网加载完成。本次没有改写官方客户端的功能配置、网络重试或安装资源。

## 2026-10-10 Windows 启动终端弹窗回归

用户在 v3.2.3 发布完成后报告启动实例会弹出两次终端窗口。通过实际包上下文启动链建立控制台探针，不启动 ChatGPT、不访问登录数据；外层命令和包内助手分别记录是否持有控制台句柄。原实现测试失败，包内 PowerShell 持有非零控制台句柄；仅给外层加 `CREATE_NO_WINDOW` 后仍失败，证明 `-WindowStyle Hidden` 不能代替包内进程的禁止创建控制台设置。

v3.2.4 将外层命令统一设为 `CREATE_NO_WINDOW`。包激活先启动 PathMux 自身的 GUI 可执行文件；其内部启动助手入口在 Tauri 和单实例插件初始化之前处理参数，以 `CREATE_NO_WINDOW` 启动原有编码 PowerShell 脚本并等待结束。账号目录、环境恢复、客户端参数和包身份验证不变。Windows 开发版同样采用 GUI 子系统；macOS 和非商店客户端保留已有启动分支。

本机原失败探针现已通过：外层和包内脚本的控制台句柄均为零，同时检查实际助手 PE 子系统为 Windows GUI。测试用探针只位于回归测试中，临时目录由测试自动清理。该结果不代表官方客户端在线加载超时已修复。

## 2026-10-10 国内发布镜像超时处理

v3.2.4 双平台测试与安装包构建全部通过，但发布运行 38023066266 在上传 Windows EXE 的 5MiB 分片时写入超时，版本保持草稿，未公开。按发布门禁使用新的 v3.2.5，不替换既有 Tag。镜像改为串行 1MiB 分片，SDK 单次超时 45 秒、内部重试一次，单分片最多调用三次并退避。客户端错误和 429/500/502/503/504 可重试；权限等永久错误立即停止并撤销未完成上传。测试验证短暂超时恢复时字节与分片号不变、持续失败有限重试、权限错误不重试、失败不合并也不上传后续分片。

SDK 行为依据：[腾讯云错误处理说明](https://www.tencentcloud.com/ind/document/product/436/31549)、[腾讯云 Python SDK 源码](https://github.com/tencentyun/cos-python-sdk-v5/blob/master/qcloud_cos/cos_client.py)。原有签名和公开下载 SHA-256 核验保留，不通过则不切换正式更新清单。

## 2026-11-11 客户端更新后独立实例再次出现 Windows 设置未完成

### 本次证据与根因

- 实际商店包 `OpenAI.Codex_26.1103.7773.0_x64__2p2nqsd0c76g0`，内置客户端 `26.1103.60933`，CLI `0.167.0-alpha.3.2`。直接检查用户现有「小黄」实例，页面复现「Windows 设置未完成 / 设置已停止」，没有创建空白账号或测试实例。
- 默认 home 和四个现有实例的沙箱凭证文件摘要一致，均有版本 5 的 setup marker。此次不是 11 月 5 日处理的多 home 沙箱账号密码不一致。
- 普通 CLI 检查返回 `ready`；在真实 MSIX 包上下文中，按桌面实际选择设置 `CODEX_WINDOWS_REGISTERED_CORE=1` 后，同一实例返回 `updateRequired`。`windowsSandbox/setupStart` 的完成通知为 `success: false`，错误为 `app runtime provisioning service is unavailable; refusing helper fallback`。只测普通 CLI 会漏掉这个问题。
- 本机 `HKLM\SOFTWARE\OpenAI\Codex\WindowsSandboxService\RegisteredCore` 的受保护注册记录归属 `C:\Users\hq\.codex`。对应版本的[官方注册检查](https://github.com/openai/codex/blob/rust-v0.167.0-alpha.3.2/codex-rs/windows-sandbox-rs/src/app_package.rs)要求注册记录中的 `codex_home` 与当前 home 一致，同时要求当前包的运行注册有效；[初始化就绪判断](https://github.com/openai/codex/blob/rust-v0.167.0-alpha.3.2/codex-rs/windows-sandbox-rs/src/identity.rs)在 Registered Core 模式下额外执行此检查。复制凭证和 marker 无法满足不同 home 的注册条件。
- PathMux 原 `launcher::sync_runtime_preferences` 把主程序的 `electron-windows-core-runtime-frameworks-enabled=true` 复制给每个独立实例，触发了不适用于独立 home 的 Registered Core 流程。客户端实际启动代码会根据这个开关设置上述环境变量；原 `process::configure` 清理父进程环境，不能阻止客户端自己重新选择 Registered Core。

### 修复范围与生命周期

- `launcher::prepare_runtime` 仍只在商店版独立实例完全停止后执行。独立实例明确选择官方自带 Core，保存 `electron-windows-core-runtime-frameworks-enabled=false`；不再从主程序同步此值。主程序的 Core 开关和机器注册记录保持原样。
- 工具使用的独立 Primary runtime 开关仍按原逻辑同步。没有把 Core 与工具运行环境一起关闭，没有修改 `windows.sandbox=elevated`、批准策略、账号、项目权限或客户端安装资源。
- 即使主程序状态文件不存在，也为新实例写入正确的 Core 选择；旧实例遗留的 `true` 在下次完全停止后的启动前迁移。现有运行中实例的「打开窗口」不热改状态文件，需要关闭再启动一次。
- 所有实际启动调用方经过 `process::launch_at`：普通启动及打开目标会话都应用上述处理。运行中的恢复、停止、失败返回、实例凭证隔离和 macOS/非商店分支保留既有行为。准备失败时不启动，重试仍走相同的幂等准备流程。
- 真实启动还暴露原 20 秒确认额度被包激活助手和客户端窗口启动共同消耗的问题：客户端最终正常出现，但启动接口先返回未确认。商店版改为先在 20 秒内等待进程，确认其目录和包身份后，再给予最多 20 秒等待可见窗口；阶段额度只启动一次，不在每次轮询时续期，不重复拉起进程。直接启动仍使用原 8 秒额度。两次旧额度的失败均保留在验证过程记录中，修正后同一真实实例的完整启动测试通过。
- 新增业务回归覆盖主程序 Core 为 `true` 时的隔离选择、主程序文件不被修改、其他状态保留、重复执行，以及主程序状态缺失的首次启动。新增显式忽略的真实实例验收入口 `existing_windows_profile_launches_with_elevated_sandbox`，必须指定已登记的现有实例 ID，拒绝运行中实例；测试结束保留真实窗口供页面验收，不创建模拟实例、不请求模型回复。

### 验证记录

本机原状态和真实数据摘要保存在 `%LOCALAPPDATA%\PathMux\maintenance\2026-11-11-core-runtime`，用于核对和撤回，不进入仓库。

已完成：

1. 启动相关业务回归 21 项通过（launcher 8 项、process 13 项）；显式指定真实实例的验收测试 1 项通过，包含真实包身份、可见窗口、原账号、`ready` 和只读沙箱命令，未创建新账号、会话或模型请求。前端类型检查和生产构建通过。
2. 「小黄」原账号、项目和会话正常加载，「Windows 设置未完成」提示消失。官方日志明确记录 `coreGateEnabledAtStartup=false selectedRuntimeSource=bundled`。客户端随后可能把在线 Core gate 再次写为 `true`，因此每次停止后的启动都需要执行兼容选择，不能只改一次本机配置。
3. 在真实包上下文、同一个 `CODEX_HOME` 和客户端实际复制的 Core 上执行 `command/exec`，请求 `sandboxPolicy={type:readOnly,networkAccess:false}`。`whoami.exe` 返回 `CodexSandboxOffline`，退出码 0。完整真实启动验收测试也独立执行同样的沙箱断言并通过，不以 `ready` 单独代表执行能力。
4. 原账号文件和沙箱凭证文件的 SHA-256 摘要与修复前一致。页面恢复后显示「完全访问」来自修复前就已保存的 `permission-selection-by-host-id:local={agentMode:full-access,kind:agent-mode}`；此项修复前后相同，未通过修改权限选项消除提示。
5. 单独的首次手工命令探针曾因 20 秒诊断等待上限超时；给予初始化足够时间后，在同一真实环境下取得了完整成功响应。没有把超时、首次窗口延迟或后端检查通过代替界面验收。

6. Windows 发布构建和本地 NSIS 安装包生成成功。退出系统安装的旧版后，直接运行本次构建的 `src-tauri/target/release/pathmux.exe`，再通过实际界面按钮关闭、启动「小黄」，确认原项目、输入区正常，错误横幅消失；主 ChatGPT 保持运行。主程序和四个实例的账号、沙箱凭证摘要核对均未变化。

发布前状态：使用本地编译的修复版完成验收，系统 `C:\Program Files\PathMux` 下的旧 MSI 安装没有替换。替换系统安装需要 Windows 管理员权限；本地 `PathMux_3.3.14_x64-setup.exe` 仅为验收修复包，不能视作线上正式版。正式发布版本为 v3.3.15，发布门禁和范围见 `docs/releases/v3.3.15.md`。macOS 真机及系统安装替换不在本次验收结论中。

临时诊断脚本和 Temp 输出已清理；原状态、摘要与诊断结果在验收期间保留于上述 maintenance 目录。用户随后明确要求正式发版后清理测试进程、测试数据及本地修复包，因此本轮 maintenance 目录、验收进程和临时构建产物需一并清理。真实账号、实例配置与会话不属于测试数据，不删除。


## 2026-12-05 更新后再次出现 Windows 设置停止

本机官方商店包为 OpenAI.Codex 26.1201.5006.0，内置 CLI 为 0.174.0-alpha.17。同一实例日志在 13 点仍选择 MXC，14:55 起选择 elevated；本机始终报告 MXC 可用。PathMux 创建实例时只写入 windows.sandbox=elevated，没有持久化 MXC 优先选项。当前官方桌面程序会根据其 preferMxc 开关向 app-server 追加 features.prefer_mxc=true；依赖这一启动开关不能保证独立实例持续选择 MXC。以上证据不能证明是更新直接改写了配置文件。

本次修复：

- Windows 新建实例显式保存 features.prefer_mxc=true，同时保留 windows.sandbox=elevated。由官方客户端检查设备能力和管理策略，在可用时选 MXC，否则沿用 elevated 初始化；不由 PathMux 模拟系统能力，也不切换到隔离较弱的 unelevated。
- 已有实例在 process::launch_at 确认完全停止后、共享凭证准备和官方运行环境选择之前补齐缺失的优先选项。普通启动和打开目标会话共用此入口。运行中恢复窗口不迁移；失败阻止本次启动，重试幂等。
- 保留显式 mxc/unelevated 和已有 prefer_mxc 值（包括 false），保留账号、数据库目录、模型、批准策略、注释及其他功能配置。macOS 不生成或迁移 Windows 选项，继续使用官方平台沙箱。
- 原真实实例验收测试更名为 existing_windows_profile_launches_with_selected_sandbox，增加 PATHMUX_TEST_EXPECTED_SANDBOX=mxc/elevated，分别断言真实执行身份，不再固定假定所有设备使用旧沙箱。

依据：[官方 Windows sandbox 配置与回退说明](https://learn.chatgpt.com/docs/windows/windows-sandbox)。本机使用 elevated 回退值加 prefer_mxc=true，官方服务返回 ready；新建和迁移后的配置均需通过真实官方 command/exec 验证，不能只以 ready 或编译成功代表界面验收。

本机验证：pnpm build、196 项前端测试、464 项 Rust 测试、cargo fmt -- --check 和 git diff --check 通过。显式运行 official_client_runs_new_and_migrated_profiles_in_mxc 通过：新配置和旧配置迁移均由真实官方 app-server 返回 ready，执行身份为当前用户；同一写入命令在 readOnly 下失败且无文件产生，在 workspaceWrite 下成功且内容正确。测试不打开桌面、不登录、不请求模型；临时配置、写入文件和 app-server 随测试清理。

最初手工探针的 command/exec 使用 cmd.exe /c echo 参数返回命令语法错误，该次不算执行通过；后续以上述真实身份及读写边界测试取得完整证据。Windows/macOS CI 以本次提交对应运行记录为准。新实例界面、不支持 MXC 的设备回退及 macOS 真机尚未验收，不能将本机探针或单元测试表述为这些场景已通过。

发布过程补记：修复提交的 macOS CI 暴露两项新增测试使用 /var 临时目录别名，verified_config 按既有安全规则拒绝链接路径。将测试目录 canonicalize 后继续执行原断言，不修改生产路径检查。v3.3.17 发布运行停止，使用新 Tag v3.3.18 重新执行双平台发布门禁。

镜像发布补记：v3.3.18 双平台测试与构建通过后，原镜像流程在第一轮 MSI 第 19/20 片被整批 25 分钟预算中断，第二轮重传 MSI；40 MiB macOS 文件按实测约 30–55 秒/MiB 也无法在旧预算内完成。停止该运行后保留草稿及所有已签名安装包。镜像上传改为最多四个 1 MiB 分片并行，只重试失败分片、失败时等待在途请求结束后中止，不合并部分结果；整批预算为 45 分钟，步骤 170 分钟覆盖三次上传与下载。原不可变字节检查、匿名下载摘要核验、最后切换 stable 清单的顺序不变。SDK 1.9.44 官方实现同样使用共享客户端的 multipart 线程池；本次不增加存储权限。后续通过既有 promote 路径复用 v3.3.18 草稿产物，不重建或覆盖 Tag。
