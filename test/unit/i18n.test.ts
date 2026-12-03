import { describe, expect, it, vi } from "vitest";
import {
  htmlLangFor,
  LANG_STORAGE_KEY,
  loadWebLang,
  mergeStrings,
  parseLang,
  resolveStrings,
  saveWebLang,
  translate,
} from "../../src/renderer/i18n";
import { STRINGS } from "../../src/renderer/i18n/strings";
import { ZH } from "../../src/renderer/i18n/zh";

function leafPaths(o: unknown, prefix = ""): string[] {
  if (typeof o === "string") return [prefix];
  if (typeof o !== "object" || o === null) return [];
  return Object.entries(o).flatMap(([k, v]) => leafPaths(v, prefix ? `${prefix}.${k}` : k));
}

describe("i18n", () => {
  it("defaults resolve to English", () => {
    expect(resolveStrings("en")).toEqual(STRINGS);
  });

  it("every English key exists with a non-empty string for zh", () => {
    const zh = resolveStrings("zh");
    for (const path of leafPaths(STRINGS)) {
      const v = path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], zh);
      expect(typeof v, path).toBe("string");
      expect((v as string).length, path).toBeGreaterThan(0);
    }
    expect(leafPaths(ZH).sort()).toEqual(leafPaths(STRINGS).sort());
  });

  it("falls back to English for a missing key", () => {
    const partial = { timeline: { title: "时间轴" } };
    const merged = resolveStrings("zh", partial);
    expect(merged.timeline.title).toBe("时间轴");
    expect(merged.timeline.empty).toBe(STRINGS.timeline.empty);
    expect(translate("zh", "diff.title", partial)).toBe(STRINGS.diff.title);
    expect(translate("zh", "no.such.key", partial)).toBe("no.such.key");
    expect(mergeStrings(STRINGS, undefined)).toEqual(STRINGS);
  });

  it("translates UI chrome but keeps the product name", () => {
    expect(translate("zh", "timeline.title")).toBe("时间轴");
    expect(ZH.product).toBe("SPICE REWIND");
  });

  it("persists the web language, defaulting to en and tolerating bad storage", () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(loadWebLang(store)).toBe("en");
    saveWebLang("zh", store);
    expect(mem.get(LANG_STORAGE_KEY)).toBe("zh");
    expect(loadWebLang(store)).toBe("zh");
    mem.set(LANG_STORAGE_KEY, "fr");
    expect(loadWebLang(store)).toBe("en");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadWebLang(broken)).toBe("en");
    expect(() => saveWebLang("zh", broken)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
    expect(htmlLangFor("zh")).toBe("zh-CN");
    expect(htmlLangFor("en")).toBe("en");
    expect(parseLang(undefined)).toBe("en");
  });
});
