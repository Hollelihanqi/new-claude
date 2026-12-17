import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button, Modal } from "@mantine/core";
import { open } from "@tauri-apps/plugin-dialog";
import SettingsPanel from "./SettingsPanel";
import { api, type RestorePreview } from "../api";

vi.mock("@mantine/core", () => Object.fromEntries(
  ["Alert", "Badge", "Button", "Group", "Modal", "Stack", "Switch", "Text"].map(name => [name, name.toLowerCase()])
));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../api", () => ({ api: { restoreConfig: vi.fn() } }));
vi.mock("./CaCertButton", () => ({ default: () => null }));

const changed = vi.fn();
const preview: RestorePreview = {
  revision: "snapshot", skipped: ["old"],
  additions: [{ name: "new", type: "account", baseUrl: "", hasToken: false, opusModel: "", sonnetModel: "", haikuModel: "" }],
};
let renderer: ReactTestRenderer;
const button = (label: string) => renderer.root.findAllByType(Button).find(b => b.children.includes(label))!;
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(open).mockResolvedValue("backup.json");
  vi.mocked(api.restoreConfig).mockResolvedValue(preview);
  await act(async () => {
    renderer = create(<SettingsPanel env={null} scheme="ocean" setScheme={vi.fn()} followsSystemColorScheme={false}
      setFollowsSystemColorScheme={vi.fn()} appVersion="test" onCheckUpdate={vi.fn()} onEnvironmentChanged={changed} />);
  });
});
afterEach(() => { act(() => renderer.unmount()); vi.unstubAllGlobals(); });

it("预览和取消不写入，确认时提交同一备份的修订号", async () => {
  await act(async () => { button("预览恢复").props.onClick(); });
  expect(api.restoreConfig).toHaveBeenCalledWith("backup.json");
  expect(renderer.root.findByType(Modal).props.opened).toBe(true);
  act(() => button("取消").props.onClick());
  expect(api.restoreConfig).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  await act(async () => { button("预览恢复").props.onClick(); });
  await act(async () => { button("确认新增 ").props.onClick(); });
  expect(api.restoreConfig).toHaveBeenLastCalledWith("backup.json", "snapshot");
  expect(changed).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType(Modal).props.opened).toBe(false);
});

it("全部冲突时禁用写入", async () => {
  vi.mocked(api.restoreConfig).mockResolvedValue({ ...preview, additions: [] });
  await act(async () => { button("预览恢复").props.onClick(); });
  expect(button("确认新增 ").props.disabled).toBe(true);
  expect(changed).not.toHaveBeenCalled();
});
