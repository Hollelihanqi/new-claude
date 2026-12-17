import { browserStorage } from "../safeStorage";
import type { ChatGptProfile } from "../api";

export type InstancePreference = { pinned?: boolean; note?: string };
export type InstancePreferences = Record<string, InstancePreference>;
const key = "pathmux.instance-layout.v1";
export function readPreferences(): InstancePreferences {
  try {
    const raw = JSON.parse(browserStorage.getItem(key) || "{}");
    return Object.fromEntries(Object.entries(raw).map(([id, pref]) => {
      const item = pref as InstancePreference;
      return [id, { pinned: item?.pinned === true, note: typeof item?.note === "string" ? item.note.slice(0, 60) : "" }];
    }));
  } catch { return {}; }
}
export function savePreferences(value: InstancePreferences) {
  browserStorage.setItem(key, JSON.stringify(value));
}
export function sortedProfiles(profiles: ChatGptProfile[], prefs: InstancePreferences, sort: string) {
  return [...profiles].sort((a, b) => {
    const pinOrder = Number(!!prefs[b.id]?.pinned) - Number(!!prefs[a.id]?.pinned);
    if (pinOrder) return pinOrder;
    if (sort === "name") return a.name.localeCompare(b.name, "zh-CN", { numeric: true });
    if (sort === "running") return Number(b.status === "running") - Number(a.status === "running");
    return 0;
  });
}
