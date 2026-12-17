import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { UsageStats } from "../api";
import UsagePanel from "./UsagePanel";

const loaded = vi.hoisted(() => vi.fn());
const Chart = vi.hoisted(() => () => null);
vi.mock("./UsageChart", () => {
  loaded();
  return { default: Chart };
});
vi.mock("./StableRefreshButton", () => ({ default: () => null }));
vi.mock("@mantine/dates", () => ({ DatePicker: "date-picker" }));
vi.mock("@mantine/core", () => ({
  ...Object.fromEntries(["Stack", "Group", "Card", "Text", "SimpleGrid", "Button", "Alert", "Select"]
    .map(name => [name, name.toLowerCase()])),
  Popover: Object.assign(({ children }: { children: React.ReactNode }) => children,
    { Target: "target", Dropdown: "dropdown" }),
}));

let renderer: ReactTestRenderer;
afterEach(() => { act(() => renderer?.unmount()); vi.unstubAllGlobals(); });

it("空统计不加载图表，有用量时再加载趋势和占比", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const empty: UsageStats = {
    daily: [], conversations: [], totalInput: 0, totalOutput: 0, totalRequests: 0, totalConversations: 0,
  };
  const panel = (data: UsageStats) => <UsagePanel data={data} busy={false} autoSec={0} err=""
    configuredProfiles={["a"]} onRefresh={vi.fn()} onAutoChange={vi.fn()} />;
  await act(async () => { renderer = create(panel(empty)); });
  expect(loaded).not.toHaveBeenCalled();
  await act(async () => {
    renderer.update(panel({
      ...empty, daily: [{ profile: "a", datetime: new Date().toISOString().slice(0, 13), model: "test",
        input: 15, output: 20, cacheRead: 0, cacheCreate: 0, requests: 1 }],
    }));
    await vi.dynamicImportSettled();
  });
  expect(loaded).toHaveBeenCalledOnce();
  const charts = renderer.root.findAllByType(Chart);
  expect(charts.map(chart => chart.props.option.series[0].type)).toEqual(["line", "pie"]);
  expect(charts[1].props.option.series[0].data).toEqual([{ name: "test", value: 35 }]);
});
