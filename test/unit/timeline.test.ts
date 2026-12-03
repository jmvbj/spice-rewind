import { describe, expect, it } from "vitest";
import {
  INITIAL_TIMELINE,
  fileBaseName,
  timelineReducer as r,
  type VersionMeta,
} from "../../src/renderer/state/timeline";

const v = (seq: number): VersionMeta => ({
  seq,
  timestamp: "2026-01-01T10:20:30.000Z",
  sourceName: `n${seq}.net`,
  componentCount: 1,
  netCount: 2,
});

describe("timeline reducer", () => {
  it("loaded sorts newest first and selects latest vs previous", () => {
    const s = r(INITIAL_TIMELINE, { type: "loaded", versions: [v(1), v(3), v(2)] });
    expect(s.versions.map((x) => x.seq)).toEqual([3, 2, 1]);
    expect([s.newSeq, s.oldSeq]).toEqual([3, 2]);
  });

  it("single version has no old", () => {
    const s = r(INITIAL_TIMELINE, { type: "loaded", versions: [v(1)] });
    expect([s.newSeq, s.oldSeq]).toEqual([1, null]);
  });

  it("versionAdded prepends, flashes, selects the newest against its predecessor, ignores duplicates", () => {
    let s = r(INITIAL_TIMELINE, { type: "loaded", versions: [v(1), v(2)] });
    s = r(s, { type: "select", seq: 1 });
    s = r(s, { type: "versionAdded", meta: v(3) });
    expect(s.versions[0]?.seq).toBe(3);
    expect([s.newSeq, s.oldSeq, s.flashSeq]).toEqual([3, 2, 3]);
    expect(r(s, { type: "versionAdded", meta: v(3) })).toBe(s);
    expect(r(s, { type: "clearFlash" }).flashSeq).toBeNull();
  });

  it("select compares the chosen version with the previous one by time", () => {
    let s = r(INITIAL_TIMELINE, { type: "loaded", versions: [v(1), v(2), v(3), v(4)] });
    s = r(s, { type: "select", seq: 3 });
    expect([s.newSeq, s.oldSeq]).toEqual([3, 2]);
    s = r(s, { type: "select", seq: 1 });
    expect([s.newSeq, s.oldSeq]).toEqual([1, null]);
    expect(r(s, { type: "select", seq: 99 })).toBe(s);
  });
  it("records skipped parse errors with file name and line, and dismisses", () => {
    let s = r(INITIAL_TIMELINE, {
      type: "skipped",
      filePath: "C:\\x\\bad.net",
      error: { message: "boom", line: 12 },
    });
    expect(s.notices[0]).toMatchObject({ fileName: "bad.net", line: 12, message: "boom" });
    s = r(s, { type: "dismissNotice", id: s.notices[0]!.id });
    expect(s.notices).toEqual([]);
  });

  it("records change counts and fileBaseName handles both separators", () => {
    const s = r(INITIAL_TIMELINE, { type: "recordChanges", seq: 2, count: 5 });
    expect(s.changes[2]).toBe(5);
    expect(fileBaseName("a/b\\c.net")).toBe("c.net");
  });
});
