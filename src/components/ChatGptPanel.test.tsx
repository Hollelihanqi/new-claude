import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button, Select, Checkbox, Modal, PasswordInput, Switch, TextInput } from "@mantine/core";
import { open } from "@tauri-apps/plugin-dialog";
import ChatGptPanel from "./ChatGptPanel";
import StatusModal from "./StatusModal";
import { api, type ChatGptState, type ChatGptHistory, type ChatGptJob } from "../api";

vi.mock("@mantine/core", () => Object.fromEntries(["Alert", "Badge", "Button", "Card", "Checkbox", "Collapse", "Group", "Modal", "PasswordInput", "Select", "SimpleGrid", "Stack", "Switch", "Text", "TextInput", "Title", "Tooltip"].map(name => [name, name.toLowerCase()])));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("./RiskConfirm", () => ({ default: "risk-confirm" }));
vi.mock("../api", () => ({ api: Object.fromEntries(["chatGptUnfinishedTargets", "chatGptQuota", "chatGptConversation", "chatGptPreview", "chatGptPreviewMany", "chatGptPending", "chatGptBatchList", "chatGptBatchCreate", "chatGptBatchStep", "chatGptRecover", "chatGptOpenThread", "chatGptState", "chatGptOpenPrimary", "chatGptHistory", "chatGptTransfer", "chatGptProfileAction", "chatGptCreateProfile", "chatGptSetInstallation", "chatGptDiagnose", "chatGptSaveApiConfig", "chatGptDiscoverApiModels", "chatGptUseAccountLogin", "chatGptSetApiCompatibility"].map(name => [name, vi.fn()])) }));
const state: ChatGptState = {
  installation: { path: "test-app", version: "test", compatible: true, detail: "test", cli: "test-cli" }, installationIssue: null,
  profiles: ["a", "b"].map(id => ({ id, name: id, createdAt: 1, directory: id, status: "stopped", pid: null, issue: null })),
  pickerExtensions: ["exe"], pickerTitle: "Choose", dataRoot: "test",
};
const history: ChatGptHistory = { warnings: [], complete: true, items: [{ key: "record", threadId: "thread", title: "Current record", workspace: "/project", revision: "v1", bytes: 10, modifiedAt: 1, transferable: true, detail: "Ready" }] };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
let renderer: ReactTestRenderer;
beforeEach(() => { vi.resetAllMocks(); vi.mocked(api.chatGptUnfinishedTargets).mockResolvedValue([]); vi.mocked(api.chatGptPreviewMany).mockImplementation(requests => Promise.all(requests.map(request => api.chatGptPreview(request)))); vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.mocked(api.chatGptState).mockResolvedValue(state); vi.mocked(api.chatGptHistory).mockResolvedValue(history); vi.mocked(api.chatGptConversation).mockResolvedValue({ key: "record", title: "Current record", workspace: "/project", threadId: "thread", modifiedAt: 1, messages: [{ role: "user", text: "Real question", timestamp: null }, { role: "assistant", text: "Real answer", timestamp: null }], truncated: false }); vi.mocked(api.chatGptPending).mockResolvedValue([]); vi.mocked(api.chatGptBatchList).mockResolvedValue([]); vi.mocked(api.chatGptDiagnose).mockResolvedValue({ healthy: true, details: ["目录正常", "服务正常", "已登录"] }); vi.mocked(api.chatGptPreview).mockImplementation(async request => ({ key: request.key, title: "Current record", bytes: 10, images: 0, workspace: "/project", fingerprint: "hash" })); });
afterEach(() => { if (renderer) act(() => renderer.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });
const button = (label: string) => renderer.root.findAllByType(Button).find(b => String(b.props.children).includes(label))!;
const select = (label: string) => renderer.root.findAllByType(Select).find(s => s.props.label === label)!;

it("首次只取未完成任务提醒，用户展开后才读取目标队列", async () => {
  vi.mocked(api.chatGptUnfinishedTargets).mockResolvedValue(["b"]);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  expect(api.chatGptHistory).not.toHaveBeenCalled();
  expect(api.chatGptConversation).not.toHaveBeenCalled();
  expect(api.chatGptBatchList).not.toHaveBeenCalled();
  expect(api.chatGptQuota).not.toHaveBeenCalled();
  const queue = renderer.root.findAllByType(Button).find(b => b.children.includes("查看 ") && b.children.includes("b"))!;
  await act(async () => { queue.props.onClick(); });
  expect(api.chatGptBatchList).toHaveBeenCalledWith("b");
  await act(async () => { button("返回实例列表").props.onClick(); });
  expect(api.chatGptUnfinishedTargets).toHaveBeenCalledTimes(2);
});

it("按需查询当前登录实例的额度，切换账号后清除旧结果", async () => {
  const logged = (email: string): ChatGptState => ({ ...state, profiles: [
    { ...state.profiles[0], account: { status: "chatgpt", email, name: "test" } }, state.profiles[1],
  ] });
  vi.mocked(api.chatGptState).mockResolvedValue(logged("first@example.com"));
  vi.mocked(api.chatGptQuota).mockResolvedValue([{ remaining: 78, minutes: 300, resetsAt: null }]);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  expect(api.chatGptQuota).not.toHaveBeenCalled();
  await act(async () => { await button("查询 Codex 额度").props.onClick(); });
  expect(api.chatGptQuota).toHaveBeenCalledWith("a");
  const remaining = () => renderer.root.findAll(node => node.children.includes("剩余 78%"));
  expect(remaining()).toHaveLength(1);
  vi.mocked(api.chatGptState).mockResolvedValue(logged("second@example.com"));
  await act(async () => { button("刷新").props.onClick(); });
  expect(remaining()).toHaveLength(0);
});

it("previews real messages without choosing a target or starting a transfer", async () => {
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  expect(api.chatGptConversation).toHaveBeenCalledWith("a", "record", "v1");
  expect(renderer.root.findAllByProps({ className: "chatgpt-message-text" }).map(node => node.props.children)).toEqual(["Real question", "Real answer"]);
  expect(renderer.root.findAllByType(Checkbox).find(node => node.props.label === "复制完成后打开目标会话")!.props.checked).toBe(false);
  expect(api.chatGptPreview).not.toHaveBeenCalled();
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
  expect(api.chatGptBatchCreate).not.toHaveBeenCalled();
  expect(button("复制所选会话").props.disabled).toBe(true);
});

it("keeps preview focus separate from checked conversations and searches question summaries", async () => {
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items: [history.items[0], { ...history.items[0], key: "second", title: "Another", summary: "验证码交互", revision: "v2" }] });
  vi.mocked(api.chatGptConversation).mockImplementation(async (_source, key) => ({ key, title: key, workspace: "/project", threadId: key, modifiedAt: 1, messages: [{ role: "user", text: key, timestamp: null }], truncated: false }));
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  await act(async () => { renderer.root.findAllByProps({ className: "chatgpt-conversation-select" })[1].props.onClick(); });
  expect(api.chatGptConversation).toHaveBeenLastCalledWith("a", "second", "v2");
  const choices = renderer.root.findAllByType(Checkbox).filter(node => node.props["aria-label"]?.startsWith("选择会话："));
  expect(choices.every(node => !node.props.checked)).toBe(true);
  act(() => choices[0].props.onChange({ currentTarget: { checked: true } }));
  expect(api.chatGptConversation).toHaveBeenCalledTimes(2);
  act(() => renderer.root.findAllByType(TextInput).find(node => node.props.label === "查找会话")!.props.onChange({ currentTarget: { value: "验证码" } }));
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-title" }).map(node => node.props.children)).toEqual(["Another"]);
});

it("does not replace the selected conversation with a late preview from another source", async () => {
  const late = deferred<Awaited<ReturnType<typeof api.chatGptConversation>>>();
  vi.mocked(api.chatGptConversation).mockReturnValueOnce(late.promise).mockResolvedValue({ key: "record", title: "B", workspace: "/project", threadId: "b", modifiedAt: 1, messages: [{ role: "user", text: "B question", timestamp: null }], truncated: false });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  await act(async () => { select("来源实例").props.onChange("b"); });
  await act(async () => { late.resolve({ key: "record", title: "A", workspace: "/project", threadId: "a", modifiedAt: 1, messages: [{ role: "user", text: "STALE", timestamp: null }], truncated: false }); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-message-text" }).map(node => node.props.children)).toEqual(["B question"]);
});

it("copies without opening the target by default and preserves duplicate-click protection", async () => {
  const job: ChatGptJob = { id: "copy-only", targetId: "b", requests: [{ sourceId: "a", targetId: "b", key: "record", revision: "v1", fingerprint: "hash" }], outcomes: [], cancelled: false };
  vi.mocked(api.chatGptBatchCreate).mockResolvedValue(job);
  vi.mocked(api.chatGptBatchStep).mockResolvedValue({ ...job, outcomes: [{ key: "record", result: { targetThreadId: "copied", duplicate: false, detail: "done" }, error: null }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制所选会话").props.onClick(); });
  await act(async () => { const click = button("确认复制").props.onClick; click(); click(); });
  expect(api.chatGptBatchCreate).toHaveBeenCalledTimes(1);
  expect(api.chatGptOpenThread).not.toHaveBeenCalled();
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
});

it("shows the real copy interruption instead of a generic pause message", async () => {
  const job: ChatGptJob = { id: "failed", targetId: "b", requests: [{ sourceId: "a", targetId: "b", key: "record", revision: "v1", fingerprint: "hash" }], outcomes: [], cancelled: false };
  vi.mocked(api.chatGptBatchCreate).mockResolvedValue(job);
  vi.mocked(api.chatGptBatchStep).mockResolvedValue({ ...job, lastError: "复制未完成：客户端拒绝了该会话。快照已保留，请从恢复列表继续或撤回。" });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制所选会话").props.onClick(); });
  await act(async () => { button("确认复制").props.onClick(); });
  const alerts = renderer.root.findAll(node => node.props.role === "alert").map(node => String(node.props.children)).join(" ");
  expect(alerts).toContain("客户端拒绝了该会话");
  expect(alerts).not.toContain("目标实例尚未打开");
});

it("allows retrying failed read-only previews without changing copy selections", async () => {
  vi.mocked(api.chatGptConversation).mockRejectedValueOnce(new Error("会话已更新"))
    .mockResolvedValue({ key: "record", title: "Current record", workspace: "/project", threadId: "thread", modifiedAt: 1, messages: [], truncated: false });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  expect(button("重试正文预览")).toBeTruthy();
  await act(async () => { button("重试正文预览").props.onClick(); });
  expect(api.chatGptConversation).toHaveBeenCalledTimes(2);
  expect(api.chatGptPreview).not.toHaveBeenCalled();
});

it.each(["E:/项目/接续", "/Users/dev/项目/接续"])("keeps optional project relocation in advanced settings for %s", async workspace => {
  vi.mocked(open).mockResolvedValue(workspace);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  expect(renderer.root.findAllByType(TextInput).some(node => node.props.label === "接续项目目录（可选）")).toBe(false);
  act(() => button("更多设置").props.onClick());
  await act(async () => { button("选择目录").props.onClick(); });
  expect(renderer.root.findAllByType(TextInput).find(node => node.props.label === "接续项目目录（可选）")!.props.value).toBe(workspace);
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制所选会话").props.onClick(); });
  expect(api.chatGptPreview).toHaveBeenCalledWith({ sourceId: "a", targetId: "b", key: "record", revision: "v1", workspace });
  expect(api.chatGptBatchCreate).not.toHaveBeenCalled();
});

it.each(["exe", "app"])("shows each account beside its instance name on the %s client", async extension => {
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, pickerExtensions: [extension], profiles: [
    { ...state.profiles[0], name: "可乐", account: { status: "chatgpt", email: "cola@example.com", name: "kele" } },
    { ...state.profiles[1], name: "小黄", status: "running", account: { status: "chatgpt", email: "yellow@example.com", name: "dreamtrain" } },
  ] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  const headings = renderer.root.findAllByProps({ className: "chatgpt-profile-heading" });
  expect(headings[0].findByProps({ className: "chatgpt-profile-name" }).props.children).toBe("可乐");
  expect(headings[0].findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("kele · cola@example.com");
  expect(headings[1].findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("dreamtrain · yellow@example.com");
  expect(headings[1].findByProps({ className: "chatgpt-profile-account" }).props.title).toContain("授权是否有效以官方客户端为准");
  expect(renderer.root.findByProps({ className: "chatgpt-login-hint" }).props.children).toContain("官方窗口");
});

it.each([
  [{ status: "chatgpt", email: "cola@example.com", name: "kele" }, "kele · cola@example.com"],
  [{ status: "chatgpt", email: "cola@example.com" }, "cola@example.com"],
  [{ status: "chatgpt", email: "cola@example.com", name: "   " }, "cola@example.com"],
] as const)("shows the saved account name and falls back to the email when it is missing", async (account, label) => {
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: [{ ...state.profiles[0], account }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe(label);
});

it.each([
  [{ status: "signedOut" }, "未登录"],
  [{ status: "unavailable" }, "账号暂不可读取"],
  [{ status: "apiKey" }, "API Key 登录"],
  [undefined, "账号暂不可读取"],
] as const)("distinguishes account state %j without inferring identity from the instance name", async (account, label) => {
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: [{ ...state.profiles[0], account }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe(label);
});

it("hides saved account emails during API mode and restores them only in account mode", async () => {
  const profile = { ...state.profiles[0], account: { status: "chatgpt" as const, email: "saved@example.com", name: "saved-name" },
    api: { baseUrl: "https://api.example.com/v1", model: "m", hasKey: true, active: true } };
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: [profile] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("API 模式");
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: [{ ...profile, api: { ...profile.api, active: false } }] });
  await act(async () => { button("刷新").props.onClick(); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("saved-name · saved@example.com");
});

it("refreshes the account name and email after switching accounts and removes them after logout", async () => {
  const next = (email: string, name?: string): ChatGptState => ({ ...state, profiles: [{ ...state.profiles[0], status: "running", account: { status: "chatgpt", email, name } }] });
  vi.mocked(api.chatGptState).mockResolvedValue(next("first@example.com", "first"));
  await act(async () => { renderer = create(<ChatGptPanel />); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("first · first@example.com");
  vi.mocked(api.chatGptState).mockResolvedValue(next("second@example.com", "second"));
  await act(async () => { vi.advanceTimersByTime(15000); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("second · second@example.com");
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: [{ ...state.profiles[0], account: { status: "signedOut" } }] });
  await act(async () => { button("刷新").props.onClick(); });
  expect(renderer.root.findByProps({ className: "chatgpt-profile-account" }).props.children).toBe("未登录");
});

it.each(["running", "background", "closing", "error"] as const)("keeps delete clickable for %s and explains the blocker in a centered dialog", async status => {
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: [{ ...state.profiles[0], status }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const card = renderer.root.findByProps({ className: "chatgpt-profile" });
  const remove = card.findAllByType(Button).find(item => item.props.children === "删除")!;
  expect(remove.props.disabled).toBeUndefined();
  expect(card.findAllByProps({ className: "chatgpt-delete-reason" })).toHaveLength(0);
  act(() => remove.props.onClick());
  const statusDialog = renderer.root.findByType(StatusModal);
  expect(statusDialog.props.variant).toBe("danger");
  const dialog = statusDialog.findByType(Modal);
  expect(dialog.props.opened).toBe(true);
  expect(dialog.props.centered).toBe(true);
  const reason = dialog.findAll(node => typeof node.props.children === "string" && node.props.children.includes("暂时不能删除"))[0].props.children;
  expect(reason).toContain("暂时不能删除");
  expect(reason).toContain(status === "closing" ? "清理后台进程" : status === "error" ? "刷新" : "关闭");
  expect(renderer.root.findAll(node => String(node.type) === "risk-confirm")[0].props.opened).toBe(false);
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
  act(() => button("知道了").props.onClick());
  expect(dialog.props.opened).toBe(false);
});

it("blocks a stale delete confirmation when the instance starts running", async () => {
  await act(async () => { renderer = create(<ChatGptPanel />); });
  act(() => button("删除").props.onClick());
  let confirm = renderer.root.findAll(node => String(node.type) === "risk-confirm")[0];
  expect(confirm.props.disabled).toBe(false);
  vi.mocked(api.chatGptState).mockResolvedValue({ ...state, profiles: state.profiles.map(p => ({ ...p, status: "background" })) });
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  confirm = renderer.root.findAll(node => String(node.type) === "risk-confirm")[0];
  expect(confirm.props.disabled).toBe(true);
  expect(confirm.props.opened).toBe(false);
  expect(renderer.root.findByType(StatusModal).props.opened).toBe(true);
  expect(confirm.props.detail).toContain("后台运行");
  act(() => confirm.props.onConfirm());
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
});

it("distinguishes a hidden background instance and restores it without launching a duplicate", async () => {
  const current: ChatGptState = { ...state, profiles: state.profiles.map(p => ({ ...p, status: p.id === "a" ? "running" : "background" })) };
  vi.mocked(api.chatGptState).mockResolvedValue(current);
  vi.mocked(api.chatGptProfileAction).mockResolvedValue(current);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const cards = renderer.root.findAllByProps({ className: "chatgpt-profile" });
  expect(cards[1].props["data-profile-tone"]).toBe("background");
  expect(cards[1].findByProps({ "aria-label": "实例状态：后台运行" })).toBeTruthy();
  expect(cards[1].findAllByType(Button).some(b => b.props.children === "启动")).toBe(false);
  expect(cards[1].findAllByType(Button).find(b => b.props.children === "删除")!.props.disabled).toBeUndefined();
  await act(async () => { cards[1].findAllByType(Button).find(b => b.props.children === "打开窗口")!.props.onClick(); });
  expect(api.chatGptProfileAction).toHaveBeenCalledWith("b", "focus");
  await act(async () => { cards[1].findAllByType(Button).find(b => b.props.children === "关闭")!.props.onClick(); });
  expect(api.chatGptProfileAction).toHaveBeenCalledWith("b", "stop");
});

it("keeps close feedback busy until the backend confirms exit", async () => {
  const current: ChatGptState = { ...state, profiles: [{ ...state.profiles[0], status: "running" }] };
  const result = deferred<ChatGptState>();
  vi.mocked(api.chatGptState).mockResolvedValue(current);
  vi.mocked(api.chatGptProfileAction).mockReturnValue(result.promise);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("关闭").props.onClick(); });
  const closing = button("正在关闭");
  expect(closing.props["aria-busy"]).toBe(true);
  expect(closing.props.disabled).toBe(true);
  expect(closing.props.leftSection.props.className).toBe("chatgpt-button-spinner");
  await act(async () => { closing.props.onClick(); });
  expect(api.chatGptProfileAction).toHaveBeenCalledTimes(1);
  const stopped: ChatGptState = { ...current, profiles: [{ ...current.profiles[0], status: "stopped" }] };
  vi.mocked(api.chatGptState).mockResolvedValue(stopped);
  await act(async () => { result.resolve(stopped); });
  expect(renderer.root.findAllByType(Button).some(item => String(item.props.children).includes("正在关闭"))).toBe(false);
  expect(button("启动").props["aria-busy"]).toBe(false);
});

it("opens the primary client separately from managed profiles", async () => {
  vi.mocked(api.chatGptOpenPrimary).mockResolvedValue();
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("打开主 ChatGPT").props.onClick(); });
  expect(api.chatGptOpenPrimary).toHaveBeenCalledTimes(1);
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
});

it("configures API login on one stopped instance without exposing an existing key", async () => {
  const configured: ChatGptState = { ...state, profiles: state.profiles.map(p => p.id === "a" ? { ...p, api: { baseUrl: "https://api.example.com/v1", model: "another-model", models: [{ id: "test-model", name: "Test model" }, { id: "another-model", name: "Another model" }], hasKey: true, active: true } } : p) };
  vi.mocked(api.chatGptSaveApiConfig).mockImplementation(async () => { vi.mocked(api.chatGptState).mockResolvedValue(configured); return configured; });
  vi.mocked(api.chatGptDiscoverApiModels).mockResolvedValue([{ id: "test-model", name: "Test model" }, { id: "another-model", name: "Another model" }]);
  vi.mocked(api.chatGptUseAccountLogin).mockImplementation(async () => {
    const account = { ...configured, profiles: configured.profiles.map(p => p.id === "a" ? { ...p, api: { ...p.api!, active: false } } : p) };
    vi.mocked(api.chatGptState).mockResolvedValue(account);
    return account;
  });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const first = renderer.root.findAllByProps({ className: "chatgpt-profile" })[0];
  act(() => first.findAllByType(Button).find(item => item.props.children === "API 配置")!.props.onClick());
  const fields = renderer.root.findAllByType(TextInput);
  act(() => {
    fields.find(item => item.props.label === "API 基础地址")!.props.onChange({ currentTarget: { value: "https://api.example.com/v1" } });
    renderer.root.findByType(PasswordInput).props.onChange({ currentTarget: { value: "sk-test" } });
  });
  await act(async () => { vi.advanceTimersByTime(650); });
  expect(api.chatGptDiscoverApiModels).toHaveBeenCalledWith("a", "https://api.example.com/v1", "sk-test");
  expect(select("默认模型").props.data).toHaveLength(2);
  act(() => select("默认模型").props.onChange("another-model"));
  await act(async () => { button("保存并启用 API").props.onClick(); });
  expect(api.chatGptSaveApiConfig).toHaveBeenCalledWith("a", "https://api.example.com/v1", "another-model", "sk-test", false);
  expect(renderer.root.findAllByProps({ className: "chatgpt-profile-api-mode" })).toHaveLength(1);
  act(() => first.findAllByType(Button).find(item => item.props.children === "API 配置")!.props.onClick());
  expect(renderer.root.findByType(PasswordInput).props.value).toBe("");
  expect(renderer.root.findByType(PasswordInput).props.placeholder).toContain("已保存");
  await act(async () => { button("切回账号登录").props.onClick(); });
  expect(api.chatGptUseAccountLogin).toHaveBeenCalledWith("a");
});

it("shows compatibility only for API login and saves the stopped instance choice", async () => {
  const configured: ChatGptState = { ...state, profiles: state.profiles.map(p => p.id === "a"
    ? { ...p, api: { baseUrl: "https://api.example.com/v1", model: "m", hasKey: true, active: true, compatibilityEnabled: false } }
    : { ...p, api: { baseUrl: "https://api.example.com/v1", model: "m", hasKey: true, active: false, compatibilityEnabled: true } }) };
  vi.mocked(api.chatGptState).mockResolvedValue(configured);
  vi.mocked(api.chatGptSetApiCompatibility).mockImplementation(async () => {
    const updated = { ...configured, profiles: configured.profiles.map(p => p.id === "a" ? { ...p, api: { ...p.api!, compatibilityEnabled: true } } : p) };
    vi.mocked(api.chatGptState).mockResolvedValue(updated);
    return updated;
  });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const switches = renderer.root.findAllByType(Switch);
  expect(switches).toHaveLength(1);
  expect(switches[0].props.checked).toBe(false);
  await act(async () => { switches[0].props.onChange({ currentTarget: { checked: true } }); });
  expect(api.chatGptSetApiCompatibility).toHaveBeenCalledWith("a", true);
  expect(renderer.root.findByType(Switch).props.checked).toBe(true);
});

it("inactive panels do not poll; returning refreshes state", async () => {
  await act(async () => { renderer = create(<ChatGptPanel active={false} />); });
  expect(api.chatGptState).not.toHaveBeenCalled();
  await act(async () => { renderer.update(<ChatGptPanel active />); });
  expect(api.chatGptState).toHaveBeenCalledTimes(1);
  await act(async () => { vi.advanceTimersByTime(15000); });
  expect(api.chatGptState).toHaveBeenCalledTimes(2);
  await act(async () => { renderer.update(<ChatGptPanel active={false} />); });
  await act(async () => { vi.advanceTimersByTime(30000); });
  expect(api.chatGptState).toHaveBeenCalledTimes(2);
});

it("offers close only for a running instance and sends the stop action", async () => {
  const running = { ...state, profiles: state.profiles.map(p => p.id === "a" ? { ...p, status: "running" as const } : p) };
  const result = deferred<ChatGptState>();
  vi.mocked(api.chatGptState).mockResolvedValue(running);
  vi.mocked(api.chatGptProfileAction).mockReturnValue(result.promise);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  expect(renderer.root.findAllByType(Button).filter(item => item.props.children === "关闭")).toHaveLength(1);
  const status = renderer.root.findAllByProps({ className: "chatgpt-runtime-status chatgpt-runtime-running" });
  expect(status).toHaveLength(1);
  expect(renderer.root.findAllByProps({ className: "chatgpt-profile" })[0].props["data-profile-tone"]).toBe("running");
  expect(status[0].props["aria-label"]).toBe("实例状态：窗口已打开");
  expect(status[0].findAllByType("text")).toHaveLength(0);
  expect(renderer.root.findAllByProps({ className: "chatgpt-profile" })[0].findAllByType(Button).find(item => item.props.children === "删除")!.props.disabled).toBeUndefined();
  act(() => { button("关闭").props.onClick(); });
  expect(button("关闭").props.children).toBe("正在关闭…");
  expect(button("关闭").props["aria-busy"]).toBe(true);
  expect(button("关闭").props.disabled).toBe(true);
  await act(async () => { result.resolve(state); });
  expect(api.chatGptProfileAction).toHaveBeenCalledWith("a", "stop");
  expect(renderer.root.findAllByProps({ className: "chatgpt-feedback" })).toHaveLength(0);
});

it("checks profiles automatically without changing other buttons", async () => {
  const result = deferred<{ healthy: boolean; details: string[] }>();
  vi.mocked(api.chatGptDiagnose).mockReturnValueOnce(result.promise).mockResolvedValue({ healthy: true, details: ["目录正常", "服务正常", "已登录"] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  const profiles = renderer.root.findAllByProps({ className: "chatgpt-profile" });
  expect(renderer.root.findAllByType(Button).some(item => item.props.children === "检查隔离与账号")).toBe(false);
  expect(api.chatGptDiagnose).toHaveBeenCalledWith("a");
  expect(profiles[0].findByProps({ className: "chatgpt-health-label chatgpt-health-pending" })).toBeTruthy();
  expect(profiles[0].props["data-profile-tone"]).toBe("checking");
  expect(profiles[0].findAllByType(Button).find(item => item.props.children === "启动")!.props.disabled).toBe(false);
  expect(profiles[0].findAllByType(Button).find(item => item.props.children === "删除")!.props.disabled).toBeUndefined();
  expect(button("刷新").props.disabled).toBeUndefined();
  expect(button("创建实例").props.disabled).toBeUndefined();
  expect(select("来源实例").props.disabled).toBe(false);
  expect(renderer.root.findAllByProps({ className: "chatgpt-feedback" })).toHaveLength(0);
  await act(async () => { result.resolve({ healthy: true, details: ["独立目录检查通过", "官方服务使用此目录", "已登录账号"] }); });
  expect(profiles[0].findByProps({ className: "chatgpt-health-label chatgpt-health-ok" })).toBeTruthy();
  expect(profiles[0].props["data-profile-tone"]).toBe("healthy");
  expect(profiles[1].findByProps({ className: "chatgpt-health-label chatgpt-health-ok" })).toBeTruthy();
  expect(profiles[0].findAll(node => typeof node.props.className === "string" && node.props.className.includes("chatgpt-runtime-healthy"))).toHaveLength(1);
  expect(profiles[0].findAllByProps({ className: "chatgpt-diagnostic" })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ className: "chatgpt-feedback" })).toHaveLength(0);
});

it("opens details in a centered dialog only when an instance needs attention", async () => {
  vi.mocked(api.chatGptDiagnose).mockRejectedValueOnce(new Error("检查失败"));
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const first = renderer.root.findAllByProps({ className: "chatgpt-profile" })[0];
  expect(first.findAllByProps({ className: "chatgpt-diagnostic" })).toHaveLength(0);
  expect(first.findAllByType(Button).find(item => item.props.children === "需处理")).toBeTruthy();
  expect(renderer.root.findAllByType(Modal).find(modal => String(modal.props.title).includes("检查详情"))!.props.opened).toBe(false);
  act(() => first.findAllByType(Button).find(item => item.props.children === "需处理")!.props.onClick());
  expect(renderer.root.findAllByType(Modal).find(modal => String(modal.props.title).includes("检查详情"))!.props.opened).toBe(true);
  expect(renderer.root.findAllByType("text").some(item => String(item.props.children).includes("检查失败"))).toBe(true);
  expect(renderer.root.findAllByProps({ className: "chatgpt-feedback" })).toHaveLength(0);
  await act(async () => { button("重新检查").props.onClick(); });
  expect(api.chatGptDiagnose).toHaveBeenCalledTimes(3);
  expect(first.findByProps({ className: "chatgpt-health-label chatgpt-health-ok" })).toBeTruthy();
  expect(renderer.root.findAllByType(Modal).find(modal => String(modal.props.title).includes("检查详情"))!.props.opened).toBe(false);
});

it("keeps two instance checks independent and hides healthy details", async () => {
  vi.mocked(api.chatGptDiagnose)
    .mockResolvedValueOnce({ healthy: false, details: ["目录正常", "服务正常", "尚未登录"] })
    .mockResolvedValueOnce({ healthy: true, details: ["目录正常", "服务正常", "已登录"] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const profiles = renderer.root.findAllByProps({ className: "chatgpt-profile" });
  expect(api.chatGptDiagnose).toHaveBeenNthCalledWith(1, "a");
  expect(api.chatGptDiagnose).toHaveBeenNthCalledWith(2, "b");
  expect(profiles[0].findAllByType(Button).find(item => item.props.children === "需处理")).toBeTruthy();
  expect(profiles[1].findByProps({ className: "chatgpt-health-label chatgpt-health-ok" })).toBeTruthy();
  expect(renderer.root.findAllByType(Modal).find(modal => String(modal.props.title).includes("检查详情"))!.props.opened).toBe(false);
});

it("labels an isolated instance without a saved account as awaiting login", async () => {
  vi.mocked(api.chatGptDiagnose).mockResolvedValueOnce({ healthy: false, details: ["独立目录、配置与所有权检查通过。", "官方会话服务已确认使用此实例的数据目录。", "客户端未返回已登录账号，请在官方窗口选择账号或 API Key 登录。"] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  const first = renderer.root.findAllByProps({ className: "chatgpt-profile" })[0];
  expect(first.findAllByType(Button).find(item => item.props.children === "待登录")).toBeTruthy();
  expect(first.props["data-profile-tone"]).toBe("warning");
  expect(first.findAllByType(Button).some(item => item.props.children === "需处理")).toBe(false);
  expect(first.findAll(node => typeof node.props.className === "string" && node.props.className.includes("chatgpt-runtime-warning"))).toHaveLength(1);
});

it("queues two profile actions while only their own buttons show progress", async () => {
  const first = deferred<ChatGptState>();
  vi.mocked(api.chatGptProfileAction).mockReturnValueOnce(first.promise).mockResolvedValueOnce(state);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  const profiles = renderer.root.findAllByProps({ className: "chatgpt-profile" });
  act(() => {
    profiles[0].findAllByType(Button).find(item => item.props.children === "启动")!.props.onClick();
    profiles[1].findAllByType(Button).find(item => item.props.children === "启动")!.props.onClick();
  });
  expect(profiles[0].findAllByType(Button).find(item => item.props.children === "启动")!.props["aria-busy"]).toBe(true);
  expect(profiles[1].findAllByType(Button).find(item => item.props.children === "启动")!.props["aria-busy"]).toBe(true);
  expect(button("刷新").props.disabled).toBeUndefined();
  expect(button("创建实例").props.disabled).toBeUndefined();
  expect(select("来源实例").props.disabled).toBe(false);
  await act(async () => { await Promise.resolve(); });
  expect(api.chatGptProfileAction).toHaveBeenCalledTimes(1);
  await act(async () => { first.resolve(state); });
  expect(api.chatGptProfileAction).toHaveBeenCalledTimes(2);
  expect(api.chatGptProfileAction).toHaveBeenNthCalledWith(2, "b", "launch");
});

it("locks copy settings while the selected records are checked", async () => {
  const preview = deferred<Awaited<ReturnType<typeof api.chatGptPreview>>>();
  vi.mocked(api.chatGptPreview).mockReturnValue(preview.promise);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制所选会话").props.onClick(); });
  expect(button("复制所选会话").props["aria-busy"]).toBe(true);
  expect(select("来源实例").props.disabled).toBe(true);
  await act(async () => { preview.resolve({ key: "record", title: "Current record", bytes: 10, images: 0, workspace: "/project", fingerprint: "hash" }); });
  expect(renderer.root.findAllByType(Modal).find(m => m.props.title === "确认复制范围")!.props.opened).toBe(true);
});

it("explains exactly what deleting an instance removes", async () => {
  await act(async () => { renderer = create(<ChatGptPanel />); });
  act(() => button("删除").props.onClick());
  const confirm = renderer.root.findAll(node => String(node.type) === "risk-confirm")[0];
  expect(confirm.props.opened).toBe(true);
  expect(confirm.props.consequences.join(" ")).toContain("登录数据");
  expect(confirm.props.consequences.join(" ")).toContain("外部项目文件");
  expect(confirm.props.consequences.join(" ")).toContain("云端账号");
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
});

it("late history from the previous source cannot replace the selected source", async () => {
  const first = deferred<ChatGptHistory>();
  vi.mocked(api.chatGptHistory).mockReturnValueOnce(first.promise).mockResolvedValueOnce(history);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  act(() => select("来源实例").props.onChange("a"));
  await act(async () => { select("来源实例").props.onChange("b"); });
  await act(async () => { first.resolve({ warnings: ["STALE"], complete: true, items: [] }); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-title" }).map(node => node.props.children).join(" ")).not.toContain("STALE");
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-title" }).map(node => node.props.children).join(" ")).toContain("Current record");
  expect(renderer.root.findAllByProps({ className: "chatgpt-records" })).toHaveLength(1);
  expect(renderer.root.findAllByProps({ className: "chatgpt-records-placeholder" })).toHaveLength(0);
});

it("unsupported histories cannot be transferred", async () => {
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items: [{ ...history.items[0], transferable: false }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  act(() => select("目标实例").props.onChange("b"));
  expect(button("复制所选会话").props.disabled).toBe(true);
  expect(api.chatGptTransfer).not.toHaveBeenCalled();
});

it("preview remains open and double clicks create only one durable queue", async () => {
  const waiting = deferred<Awaited<ReturnType<typeof api.chatGptBatchCreate>>>();
  vi.mocked(api.chatGptBatchCreate).mockReturnValue(waiting.promise);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制所选会话").props.onClick(); });
  expect(api.chatGptPreview).toHaveBeenCalledWith({ sourceId: "a", targetId: "b", key: "record", revision: "v1" });
  expect(renderer.root.findAllByType(Modal).find(m => m.props.title === "确认复制范围")!.props.opened).toBe(true);
  expect(api.chatGptBatchCreate).not.toHaveBeenCalled();
  await act(async () => { const click = button("确认复制").props.onClick; click(); click(); });
  expect(api.chatGptBatchCreate).toHaveBeenCalledTimes(1);
  expect(api.chatGptBatchCreate).toHaveBeenCalledWith([{ sourceId: "a", targetId: "b", key: "record", revision: "v1", fingerprint: "hash" }]);
  await act(async () => { waiting.resolve({ id: "job", targetId: "b", requests: [], outcomes: [], cancelled: false }); });
});

it("restores a saved queue and submits the next step without a new import plan", async () => {
  const job = { id: "saved", targetId: "b", requests: [{ sourceId: "a", targetId: "b", key: "record", revision: "v1", fingerprint: "hash" }], outcomes: [], cancelled: false };
  vi.mocked(api.chatGptBatchList).mockResolvedValue([job]);
  vi.mocked(api.chatGptBatchStep).mockResolvedValue({ ...job, outcomes: [{ key: "record", result: { targetThreadId: "new", duplicate: true, detail: "done" }, error: null }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("目标实例").props.onChange("b"); });
  await act(async () => { button("继续队列").props.onClick(); });
  expect(api.chatGptBatchStep).toHaveBeenCalledWith("b", "saved");
  expect(api.chatGptBatchCreate).not.toHaveBeenCalled();
});

it("discard requires a separate confirmation and targets the pending copy", async () => {
  vi.mocked(api.chatGptPending).mockResolvedValue([{ key: "pending", title: "Interrupted", state: "pending" }]);
  vi.mocked(api.chatGptRecover).mockResolvedValue({ targetThreadId: "", duplicate: false, detail: "discarded" });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("目标实例").props.onChange("b"); });
  act(() => button("撤回未完成副本").props.onClick());
  expect(api.chatGptRecover).not.toHaveBeenCalled();
  await act(async () => { button("确认撤回").props.onClick(); });
  expect(api.chatGptRecover).toHaveBeenCalledWith("b", "pending", true);
});

it("copies only the chosen project and opens a copy when explicitly enabled", async () => {
  const other = { ...history.items[0], key: "other", threadId: "other", workspace: "/other", title: "Other project" };
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items: [history.items[0], other] });
  const job = { id: "project-job", targetId: "b", requests: [{ sourceId: "a", targetId: "b", key: "record", revision: "v1", fingerprint: "hash" }], outcomes: [], cancelled: false };
  vi.mocked(api.chatGptBatchCreate).mockResolvedValue(job);
  vi.mocked(api.chatGptBatchStep).mockResolvedValue({ ...job, outcomes: [{ key: "record", result: { targetThreadId: "new-thread", duplicate: false, detail: "done" }, error: null }] });
  vi.mocked(api.chatGptOpenThread).mockResolvedValue(state);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => button("更多设置").props.onClick());
  act(() => select("复制范围").props.onChange("project"));
  act(() => select("选择项目").props.onChange("/project"));
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props.label === "复制完成后打开目标会话")!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制项目会话").props.onClick(); });
  await act(async () => { button("确认复制").props.onClick(); });
  expect(api.chatGptPreview).toHaveBeenCalledTimes(1);
  expect(api.chatGptBatchCreate).toHaveBeenCalledWith([job.requests[0]]);
  expect(api.chatGptOpenThread).toHaveBeenCalledWith("b", "new-thread");
});

it.each(["running", "background"] as const)("does not close a %s target until the user explicitly confirms", async activeStatus => {
  let running = true;
  vi.mocked(api.chatGptState).mockImplementation(async () => ({ ...state, profiles: state.profiles.map(profile =>
    profile.id === "b" ? { ...profile, status: running ? activeStatus : "stopped" } : profile) }));
  vi.mocked(api.chatGptProfileAction).mockImplementation(async (_id, action) => {
    if (action === "stop") running = false;
    return { ...state, profiles: state.profiles.map(profile =>
      profile.id === "b" ? { ...profile, status: running ? activeStatus : "stopped" } : profile) };
  });
  const job: ChatGptJob = { id: "confirmed", targetId: "b", requests: [{ sourceId: "a", targetId: "b", key: "record", revision: "v1", fingerprint: "hash" }], outcomes: [], cancelled: false };
  vi.mocked(api.chatGptBatchCreate).mockResolvedValue(job);
  vi.mocked(api.chatGptBatchStep).mockResolvedValue({ ...job, outcomes: [{ key: "record", result: { targetThreadId: "copied", duplicate: false, detail: "done" }, error: null }] });
  vi.mocked(api.chatGptOpenThread).mockResolvedValue(state);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制所选会话").props.onClick(); });
  await act(async () => { button("确认复制").props.onClick(); });
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType(Modal).find(modal => modal.props.title === "关闭目标窗口后复制？")!.props.opened).toBe(true);
  act(() => button("暂不关闭").props.onClick());
  expect(api.chatGptProfileAction).not.toHaveBeenCalled();
  expect(api.chatGptPreview).toHaveBeenCalledTimes(1);
  expect(api.chatGptBatchCreate).not.toHaveBeenCalled();
  await act(async () => { button("确认复制").props.onClick(); });
  await act(async () => {
    button("确认关闭并复制").props.onClick();
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(api.chatGptProfileAction).toHaveBeenCalledWith("b", "stop");
  expect(api.chatGptBatchCreate).toHaveBeenCalledWith(job.requests);
  expect(api.chatGptOpenThread).not.toHaveBeenCalled();
});

it("copies all local records through durable 100-item batches", async () => {
  const items = Array.from({ length: 101 }, (_, n) => ({ ...history.items[0], key: `record-${n}`, threadId: `thread-${n}`, title: `Record ${n}` }));
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items });
  const jobs = new Map<string, ChatGptJob>();
  vi.mocked(api.chatGptBatchCreate).mockImplementation(async requests => {
    const job: ChatGptJob = { id: `job-${jobs.size}`, targetId: "b", requests, outcomes: [], cancelled: false };
    jobs.set(job.id, job);
    return job;
  });
  vi.mocked(api.chatGptBatchStep).mockImplementation(async (_targetId, id) => {
    const job = jobs.get(id)!;
    return { ...job, outcomes: job.requests.map(request => ({ key: request.key, result: { targetThreadId: `new-${request.key}`, duplicate: false, detail: "done" }, error: null })) };
  });
  vi.mocked(api.chatGptOpenThread).mockResolvedValue(state);
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => button("更多设置").props.onClick());
  act(() => select("复制范围").props.onChange("all"));
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props.label === "复制完成后打开目标会话")!.props.onChange({ currentTarget: { checked: true } }));
  await act(async () => { button("复制全部会话").props.onClick(); });
  await act(async () => { button("确认复制").props.onClick(); });
  expect(api.chatGptBatchCreate).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.chatGptBatchCreate).mock.calls.map(call => call[0].length)).toEqual([100, 1]);
  expect(vi.mocked(api.chatGptPreviewMany).mock.calls.map(call => call[0].length)).toEqual([100, 1]);
  expect(api.chatGptOpenThread).toHaveBeenCalledWith("b", "new-record-0");
});

it("remembers the selected project for the same account pair", async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  act(() => button("更多设置").props.onClick());
  act(() => select("复制范围").props.onChange("project"));
  act(() => select("选择项目").props.onChange("/project"));
  expect(JSON.parse(saved.get("pathmux:chatgpt-sync:a:b")!).project).toBe("/project");
  act(() => renderer.unmount());
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  expect(select("来源实例").props.value).toBe("a");
  expect(select("目标实例").props.value).toBe("b");
  expect(select("复制范围").props.value).toBe("project");
  expect(select("选择项目").props.value).toBe("/project");
});

it("groups conversations by project with a per-project count", async () => {
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items: [
    { ...history.items[0], key: "a1", threadId: "a1", workspace: "/work/alpha", title: "Alpha one" },
    { ...history.items[0], key: "a2", threadId: "a2", workspace: "/work/alpha", title: "Alpha two" },
    { ...history.items[0], key: "b1", threadId: "b1", workspace: "/work/beta", title: "Beta one" },
  ]});
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-record-group-name" }).map(node => node.props.children)).toEqual(["alpha", "beta"]);
  expect(renderer.root.findAllByProps({ className: "chatgpt-record-group-count" }).map(node => node.props.children)).toEqual([2, 1]);
});

it("keeps long project groups behind an expand control", async () => {
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items: Array.from({ length: 7 }, (_, index) => ({
    ...history.items[0], key: `record-${index}`, threadId: `thread-${index}`, title: `Record ${index}`,
  })) });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-row" })).toHaveLength(5);
  act(() => button("展开显示").props.onClick());
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-row" })).toHaveLength(7);
});

it("does not repeat the title as the summary and explains why copying is blocked", async () => {
  vi.mocked(api.chatGptHistory).mockResolvedValue({ ...history, items: [{
    ...history.items[0], title: "Same text", summary: "Same text", transferable: false,
    detail: "记录超过 512 MB，当前版本无法完整复制",
  }] });
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); select("目标实例").props.onChange("b"); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-summary" })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ className: "chatgpt-copy-reason" }).map(node => node.props.children).join(" ")).toContain("先在左侧勾选");
  act(() => renderer.root.findAllByType(Checkbox).find(node => node.props["aria-label"]?.startsWith("选择会话："))!.props.onChange({ currentTarget: { checked: true } }));
  expect(renderer.root.findAllByProps({ className: "chatgpt-copy-reason" }).map(node => node.props.children).join(" ")).toContain("512 MB");
});

it("keeps the list on screen while refreshing and shows a loading button", async () => {
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-title" }).map(node => node.props.children)).toEqual(["Current record"]);
  const pending = deferred<ChatGptHistory>();
  vi.mocked(api.chatGptHistory).mockReturnValue(pending.promise);
  await act(async () => { button("刷新记录").props.onClick(); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-title" }).map(node => node.props.children)).toEqual(["Current record"]);
  expect(button("刷新中").props["aria-busy"]).toBe(true);
  expect(button("刷新中").props.disabled).toBe(true);
  await act(async () => { pending.resolve({ ...history, items: [{ ...history.items[0], title: "Updated" }] }); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-conversation-title" }).map(node => node.props.children)).toEqual(["Updated"]);
  expect(button("刷新记录").props["aria-busy"]).toBe(false);
});

it("explains that the conversation preview is read-only", async () => {
  await act(async () => { renderer = create(<ChatGptPanel />); });
  await act(async () => { button("接续工作").props.onClick(); });
  await act(async () => { select("来源实例").props.onChange("a"); });
  expect(renderer.root.findAllByProps({ className: "chatgpt-preview-hint" }).map(node => node.props.children).join(" ")).toContain("不会修改来源记录");
});
