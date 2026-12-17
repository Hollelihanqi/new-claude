import { browserStorage } from "./safeStorage";

export const groups = {
  environment: { label: "Claude Code", hint: "环境、网关与模型" },
  chatgpt: { label: "ChatGPT 多开", hint: "独立实例与工作接续" },
  extensions: { label: "工具与扩展", hint: "Skills、插件与 MCP" },
  insights: { label: "用量统计", hint: "Claude 请求与趋势" },
  settings: { label: "设置", hint: "诊断、企业集成与外观" },
} as const;
export type GroupId = keyof typeof groups;
export const subpages = {
  extensions: { extensions: "Skills", plugins: "Plugins", mcp: "MCP 服务", agents: "Agents" },
  settings: { settings: "常规设置", diagnostics: "诊断与修复", workbuddy: "企业集成 · WorkBuddy" },
} as const;
export type ViewId = GroupId | keyof typeof subpages.extensions | keyof typeof subpages.settings | "guide";
const owns = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
export function parentView(view: ViewId) {
  if (owns(subpages.extensions, view)) return "extensions";
  if (owns(subpages.settings, view)) return "settings";
  return view as GroupId | "guide";
}
export const VIEW_KEY = "pathmux.last-view";
export function initialView(): ViewId {
  const value = browserStorage.getItem(VIEW_KEY);
  if (value && (owns(groups, value) || owns(subpages.extensions, value) || owns(subpages.settings, value))) return value as ViewId;
  return "environment";
}
