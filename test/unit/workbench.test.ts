import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildReport,
  buildReviewPack,
  computeView,
  INITIAL_WORKBENCH,
  summarizeFindings,
  workbenchReducer,
  type WorkbenchState,
} from "../../src/renderer/state/workbench";

const read = (n: string) => readFileSync(`src/web/samples/${n}`, "utf8");
const loaded: WorkbenchState = workbenchReducer(INITIAL_WORKBENCH, {
  type: "dropFiles",
  files: [
    { name: "versionA.net", text: read("versionA.net") },
    { name: "versionB.net", text: read("versionB.net") },
  ],
});

describe("workbench diff mode and changed-nets filter", () => {
  it("defaults to designator mode, filter off", () => {
    const v = computeView(loaded);
    expect(v.diffMode).toBe("designator");
    expect(v.changedNetsOnly).toBe(false);
  });

  it("switches diff mode through the reducer and recomputes the diff", () => {
    const s = workbenchReducer(loaded, { type: "setDiffMode", mode: "topology" });
    expect(s.old).toBe(loaded.old);
    const v = computeView(s);
    expect(v.diffMode).toBe("topology");
    expect(v.diff).not.toBeNull();
    expect(buildReviewPack(v)).toContain("=== DIFF REPORT (mode: topology) ===");
  });

  it("changed-nets-only keeps findings on touched nets and drops the IO2 floating warning", () => {
    const all = computeView(loaded).findings;
    expect(all.some((f) => f.ruleId === "floating-pin" && f.nets.includes("IO2"))).toBe(true);

    const v = computeView(workbenchReducer(loaded, { type: "setChangedNetsOnly", value: true }));
    expect(v.changedNetsOnly).toBe(true);
    // Removing R13 touches +3.3V and IO1: the decoupling note on +3.3V stays, the unrelated IO2 warning goes.
    expect(v.findings.some((f) => f.ruleId === "decoupling-count" && f.nets.includes("+3.3V"))).toBe(true);
    expect(v.findings.some((f) => f.nets.includes("IO2"))).toBe(false);
    expect(v.findings.length).toBeLessThan(all.length);
    expect(buildReviewPack(v)).toContain("=== AUDIT FINDINGS (changed nets only) ===");
    expect(summarizeFindings(v.findings).error).toBe(0);
  });

  it("filter has no effect without a diff", () => {
    const s = workbenchReducer(INITIAL_WORKBENCH, { type: "setChangedNetsOnly", value: true });
    const one = workbenchReducer(s, {
      type: "setFile",
      slot: "new",
      file: { name: "versionB.net", text: read("versionB.net") },
    });
    const v = computeView(one);
    expect(v.diff).toBeNull();
    expect(v.changedNetsOnly).toBe(false);
    expect(v.findings.some((f) => f.nets.includes("IO2"))).toBe(true);
  });
});


describe("workbench dual-mode diff counts", () => {
  const files = (a: string, b: string) =>
    workbenchReducer(INITIAL_WORKBENCH, {
      type: "dropFiles",
      files: [
        { name: a, text: read(a) },
        { name: b, text: read(b) },
      ],
    });

  it("A->B has equal counts in both modes (no re-annotation)", () => {
    const c = computeView(files("versionA.net", "versionB.net")).diffCounts;
    expect(c).not.toBeNull();
    expect(c?.designator).toBe(c?.topology);
    expect(c?.designator).toBeGreaterThan(0);
  });

  it("B->C: designator noise, zero topology changes, regardless of active mode", () => {
    const s = files("versionB.net", "versionC.net");
    for (const mode of ["designator", "topology"] as const) {
      const v = computeView(workbenchReducer(s, { type: "setDiffMode", mode }));
      expect(v.diffCounts?.topology).toBe(0);
      expect(v.diffCounts?.designator).toBeGreaterThan(0);
    }
  });

  it("has no counts without both files", () => {
    expect(computeView(INITIAL_WORKBENCH).diffCounts).toBeNull();
  });
});

describe("workbench ASCII view", () => {
  it("defaults to the first touched net (IO1) for A->B and feeds the pack and report", () => {
    const v = computeView(loaded);
    expect(v.asciiSelection).toEqual({ kind: "net", id: "IO1" });
    expect(v.asciiError).toBeNull();
    const pack = buildReviewPack(v);
    expect(pack).toContain("[NET IO1]");
    expect(pack).toContain("R13");
    expect(buildReport(v, undefined, "t")).toContain("[NET IO1]");
  });

  it("explicit selection overrides the default; unknown ids give an inline NOT_FOUND", () => {
    const comp = computeView(workbenchReducer(loaded, { type: "selectAscii", selection: { kind: "component", id: "U4" } }));
    expect(comp.asciiView).toContain("[COMP U4]");
    const bad = computeView(workbenchReducer(loaded, { type: "selectAscii", selection: "NOPE" }));
    expect(bad.asciiView).toBeNull();
    expect(bad.asciiError?.code).toBe("NOT_FOUND");
  });

  it("has no selection without a diff or error finding, and none without a new model", () => {
    expect(computeView(INITIAL_WORKBENCH).asciiView).toBeNull();
  });
});
