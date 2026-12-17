import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActionIcon, Button, Checkbox, Drawer, Modal, Switch } from "@mantine/core";
import PluginManager from "./PluginManager";
import { api } from "../api";

vi.mock("@mantine/core", () => {
  const out: Record<string, unknown> = Object.fromEntries(
    ["ActionIcon", "Alert", "Badge", "Button", "Checkbox", "Drawer", "Group", "Loader", "Modal", "Select", "Stack", "Switch", "Text", "TextInput", "ThemeIcon"].map(name => [name, name.toLowerCase()]),
  );
  for (const [name, parts] of Object.entries({ Table: ["Thead", "Tbody", "Tr", "Th", "Td"], Menu: ["Target", "Dropdown", "Item"], Tabs: ["List", "Tab", "Panel"] })) {
    out[name] = Object.assign(({ children }: { children?: React.ReactNode }) => children, Object.fromEntries(parts.map(part => [part, `${name}-${part}`])));
  }
  return out;
});
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("./PersistentPage", () => ({ usePageActivation: () => {} }));
vi.mock("../api", () => ({ api: { checkPluginVersions: vi.fn(), pluginsOverview: vi.fn(), pluginTargets: vi.fn(), managePlugin: vi.fn() } }));
let renderer: ReactTestRenderer;
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api.pluginTargets).mockResolvedValue(["hq"]);
  vi.mocked(api.pluginsOverview).mockResolvedValue([{ name: "ecc@m", shared: false, defaultClaude: false, envs: [{ env: "hq", installed: true, value: true, inherited: false, reason: "" }] }]);
  vi.mocked(api.managePlugin).mockImplementation(() => new Promise(() => {}));
  await act(async () => { renderer = create(<PluginManager />); });
});
afterEach(() => { act(() => renderer.unmount()); vi.unstubAllGlobals(); });
const update = () => renderer.root.findAllByType(Button).find(node => node.props["aria-label"] === "更新 ecc@m")!;
const more = () => renderer.root.findAllByType(ActionIcon).find(node => node.props["aria-label"] === "ecc 更多操作")!;
it("跨环境检查不会发起更新，只向勾选的旧版本下发命令并恢复停用状态", async () => {
  vi.mocked(api.pluginTargets).mockResolvedValue(["hq", "test", "other"]);
  const envs = ["hq", "test", "other"].map((env, index) => ({
    env, value: index !== 1, installed: true, inherited: false, reason: "", version: index === 0 ? "2.2.3" : "2.2.2",
  }));
  vi.mocked(api.pluginsOverview).mockResolvedValue([{ name: "ecc@m", envs }]);
  vi.mocked(api.checkPluginVersions).mockResolvedValue(envs.map(item => ({
    env: item.env, plugin: "ecc@m", current: item.version, latest: "2.2.3",
    status: item.env === "hq" ? "已是最新" : "可更新",
  })));
  vi.mocked(api.managePlugin).mockImplementation(async (action, plugin, targets) => {
    const current = envs.find(item => item.env === targets[0])!;
    if (action === "update") {
      current.version = "2.2.3";
      current.value = true;
    } else if (action === "disable") current.value = false;
    return { action, plugin, results: targets.map(env => ({ env, ok: true, detail: "完成" })), reloadHint: "" };
  });
  await act(async () => { renderer.update(<PluginManager key="updated" />); });
  await act(async () => { renderer.root.findByProps({ className: "plugin-name-button" }).props.onClick(); });
  const click = (label: string) => renderer.root.findAllByType(Button).find(b => String(b.props.children).includes(label))!.props.onClick();
  await act(async () => { click("检查所有环境"); });
  expect(api.managePlugin).not.toHaveBeenCalled();
  const forEnv = (env: string) => renderer.root.findAllByType(Checkbox).find(b => b.props.label === env)!;
  expect(forEnv("hq").props.disabled).toBe(true);
  expect(forEnv("test").props.disabled).toBe(false);
  act(() => forEnv("test").props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { click("更新选中的环境"); });
  expect(vi.mocked(api.managePlugin).mock.calls.map(([action, , targets]) => [action, targets]))
    .toEqual([["update", ["test"]], ["disable", ["test"]]]);
  expect(envs[1]).toMatchObject({ version: "2.2.3", value: false });
  expect(envs[2].version).toBe("2.2.2");
});

it("更新直接执行，不打开弹窗或抽屉，也不改变其他按钮状态", async () => {
  await act(async () => { update().props.onClick(); });
  expect(api.managePlugin).toHaveBeenCalledWith("update", "ecc@m", ["hq"], false);
  expect(renderer.root.findByType(Modal).props.opened).toBe(false);
  expect(renderer.root.findByType(Drawer).props.opened).toBe(false);
  expect(update().props.disabled).toBe(true);
  expect(update().props.children).toBe("检查并更新");
  expect(update().props.loading).toBeUndefined();
  expect(update().props["aria-busy"]).toBe(true);
  expect(update().props.leftSection.props.className).toBe("plugin-refresh-spinner");
  expect(renderer.root.findByType(Switch).props.disabled).toBe(false);
  expect(more().props.disabled).toBe(false);
});
it("启停只改变开关忙碌状态，更新和更多操作保持原状", async () => {
  await act(async () => { renderer.root.findByType(Switch).props.onChange(); });
  expect(api.managePlugin).toHaveBeenCalledWith("disable", "ecc@m", ["hq"], false);
  expect(renderer.root.findByType(Switch).props.disabled).toBe(true);
  expect(update().props.disabled).toBe(false);
  expect(more().props.disabled).toBe(false);
});
