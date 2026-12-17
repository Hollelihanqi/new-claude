import type { FeatureHelpContent } from "./FeatureHelp";

export const AGENT_DEPENDENCY_HELP: FeatureHelpContent = {
  title: "Agent 缺少依赖",
  hint: "了解为什么 Agent 文件存在但仍不可用",
  purpose: "检查 Agent 声明要用的 Skill 和 MCP 在当前环境是否都存在。",
  action: "应用读取 Agent 配置区的 skills 与 tools 字段，只做检查并列出缺少项。",
  impact: "状态仅用于说明该 Agent 在所选环境能否完成设计任务，不会自动安装 Skill、MCP 或扩大工具权限。",
  userAction: "根据缺少项自行安装或配置；条件满足后刷新页面即可恢复为可用状态。",
  flow: ["解析 Agent 文件开头的配置区。", "到该环境的 Skills 目录检查引用。", "到该环境的 MCP 配置检查服务名。", "缺少任一项时显示具体原因。"],
  principles: [
    { title: "依赖只检查", detail: "Agent 声明依赖不等于授权应用安装依赖，检查与改变环境权限必须分开。", status: "implemented" },
    { title: "只读 Agent 工具声明", detail: "只分析 frontmatter 的 tools 字段，不从正文示例误判 MCP 依赖。", status: "implemented" },
  ],
  example: "reviewer 的 tools 包含 mcp__git__status，而 test 没有 git MCP 时，会显示“缺少 MCP：git”。",
  failure: "Agent 配置区损坏时导入会停止；已存在的共享版和环境版不会被覆盖。",
};

export const MCP_SCOPE_HELP: FeatureHelpContent = {
  title: "MCP 作用范围",
  hint: "了解所有环境、指定环境和当前项目的区别",
  purpose: "决定一项 MCP 配置写到哪里，以及哪些 Claude 会话能够使用。",
  action: "所有环境写入应用共享源并分发；指定环境只写该环境；当前项目写项目自己的配置。",
  impact: "范围越大，可见的环境越多。默认 Claude 始终只读，不会因为选择“所有环境”而被修改。",
  userAction: "公司通用服务选所有环境；某个网关专用服务选指定环境；团队仓库专用服务选当前项目。",
  flow: ["选择作用范围和目标。", "应用计算实际配置文件。", "预览将修改的条目。", "确认后原子写入并更新分发记录。"],
  principles: [
    { title: "范围对应真实落点", detail: "界面范围不是标签，它直接决定共享库、环境配置或项目配置这三个存储位置。", status: "implemented" },
    { title: "同名环境配置优先", detail: "指定环境已有自己的同名 MCP 时保留该版本，并显示它覆盖了共享配置。", status: "implemented" },
  ],
  example: "把 git 配为所有环境后 corp 和 test 都能使用；test 自己配置同名 git 时，只有 test 使用自己的地址。",
  failure: "配置文件损坏或预览版本过期时保存会中止，避免覆盖用户刚刚做出的修改。",
};

export const MCP_HELP: FeatureHelpContent = {
  title: "MCP 服务",
  hint: "了解配置加载、连接检测与共享规则",
  purpose: "让 Claude 连接文件、数据库、浏览器或公司服务等外部工具。MCP 本身不会思考，也不会主动分派任务。",
  action: "保存后，应用根据范围写入配置；“加载配置”只决定新的 Claude 会话是否读取它，不会启动、关闭或重连 MCP 服务器。",
  impact: "连接检测会建立一次独立的健康检查连接，不代表正在运行的 Claude 会话已经连接。配置变化通常在新会话中生效。",
  userAction: "修改加载状态后，重启正在运行的 Claude 会话；连接失败时先修复命令、地址或授权，再点击刷新重新检测。",
  flow: [
    "界面把敏感值脱敏后展示，保存时保留完整配置。",
    "所有环境范围写入应用共享源，指定环境和项目写入各自文件。",
    "共享配置逐环境分发，只修改应用负责的条目。",
    "Claude Code 读取配置后自行建立连接、发现能力并调用工具。",
    "应用记录上次分发值，用来识别环境自己的修改。",
  ],
  principles: [
    {
      title: "单向分发",
      detail: "共享源只向环境发送配置，环境的修改不会反过来污染其他环境，也不会写回默认 Claude。",
      status: "implemented",
    },
    {
      title: "三方比较",
      detail: "应用同时比较共享值、环境当前值和上次分发值，从而区分正常更新、环境覆盖和用户删除。",
      status: "implemented",
    },
    {
      title: "原子写入与回退",
      detail: "先写完整临时文件再替换正式文件；本轮任一写入失败时恢复本轮已经改变的文件。",
      status: "implemented",
    },
    {
      title: "配置开关不是服务器开关",
      detail: "停止加载只影响后续 Claude 会话；远程服务、其他客户端以及已经建立的连接不会被 PathMux 强行关闭。",
      status: "implemented",
    },
  ],
  example: "例如共享 git 服务后，corp 自己修改了启动参数。下一次分发会保留 corp 的参数，并明确标成“已覆盖共享配置”。",
  failure: "配置文件损坏或无法读取时会中止分发，不会把读取失败误判成用户删除。",
};
