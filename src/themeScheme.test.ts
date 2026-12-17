import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCHEME,
  readStoredScheme,
  storeScheme,
  THEME_SCHEME_STORAGE_KEY,
} from "./themeScheme";

function memoryStorage(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(THEME_SCHEME_STORAGE_KEY, initial);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe("theme scheme persistence", () => {
  it("restores the previously selected scheme", () => {
    expect(readStoredScheme(memoryStorage("ocean"))).toBe("ocean");
    expect(readStoredScheme(memoryStorage("sakura"))).toBe("sakura");
    expect(readStoredScheme(memoryStorage("mint"))).toBe("mint");
    expect(readStoredScheme(memoryStorage("midautumn"))).toBe("midautumn");
  });

  it("migrates the previous two accent-only themes", () => {
    expect(readStoredScheme(memoryStorage("a"))).toBe("sunset");
    expect(readStoredScheme(memoryStorage("b"))).toBe("ocean");
  });

  it("migrates the retired warm-sand style to the Apple style", () => {
    expect(readStoredScheme(memoryStorage("sand"))).toBe("apple");
  });

  it("falls back safely for missing or invalid values", () => {
    expect(readStoredScheme(memoryStorage())).toBe(DEFAULT_SCHEME);
    expect(readStoredScheme(memoryStorage("unexpected"))).toBe(DEFAULT_SCHEME);
  });

  it("stores a new selection", () => {
    const storage = memoryStorage();
    storeScheme(storage, "dragonboat");
    expect(readStoredScheme(storage)).toBe("dragonboat");
  });

  it("always uses the stored theme, including on holidays", () => {
    const storage = memoryStorage("sakura");
    expect(readStoredScheme(storage)).toBe("sakura");
  });
});
