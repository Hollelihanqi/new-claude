import { afterEach, expect, it, vi } from "vitest";
import { groups, initialView, parentView, VIEW_KEY } from "./navigation";
import { readPreferences, savePreferences, sortedProfiles } from "./components/profilePreferences";
import type { ChatGptProfile } from "./api";

afterEach(() => vi.unstubAllGlobals());

it("五个主入口能还原二级页面，未知值回到 Claude Code", () => {
  expect(Object.keys(groups)).toHaveLength(5);
  const localStorage = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => localStorage.get(key) } });
  for (const page of ["plugins", "mcp", "agents"]) {
    localStorage.set(VIEW_KEY, page);
    expect(initialView()).toBe(page);
    expect(parentView(initialView())).toBe("extensions");
  }
  localStorage.set(VIEW_KEY, "diagnostics");
  expect(parentView(initialView())).toBe("settings");
  for (const stale of ["constructor", "__proto__", "missing", "guide"]) {
    localStorage.set(VIEW_KEY, stale);
    expect(initialView()).toBe("environment");
  }
});

it("实例备注与置顶按 ID 保留，排序不会改变原列表", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
  } });
  const list: ChatGptProfile[] = ["z", "y", "a"].map(id => ({
    id, name: id, createdAt: 1, directory: id, status: id === "y" ? "running" : "stopped", pid: null, issue: null,
  }));
  savePreferences({ z: { pinned: true, note: "研发" } });
  const prefs = readPreferences();
  expect(prefs.z.note).toBe("研发");
  expect(sortedProfiles(list, prefs, "name").map(p => p.id)).toEqual(["z", "a", "y"]);
  expect(sortedProfiles(list, {}, "running").map(p => p.id)).toEqual(["y", "z", "a"]);
  expect(list.map(p => p.id)).toEqual(["z", "y", "a"]);
});
