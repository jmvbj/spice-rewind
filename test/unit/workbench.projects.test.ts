import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeView, INITIAL_WORKBENCH } from "../../src/renderer/state/workbench";
import { notificationText } from "../../src/main/notifyText";

const samples = join(__dirname, "..", "..", "samples");
const A = readFileSync(join(samples, "versionA.net"), "utf8");
const B = readFileSync(join(samples, "versionB.net"), "utf8");
const OTHER = A.split("RP2354A").join("STM32F103C8");

describe("workbench refuses to compare different projects", () => {
  it("compares two versions of the same project", () => {
    const view = computeView({ ...INITIAL_WORKBENCH, old: { name: "a.net", text: A }, new: { name: "b.net", text: B } });
    expect(view.projectMismatch).toBeNull();
    expect(view.diff).not.toBeNull();
  });

  it("blocks the diff when the main chips differ, but still renders the new version", () => {
    const view = computeView({ ...INITIAL_WORKBENCH, old: { name: "a.net", text: A }, new: { name: "x.net", text: OTHER } });
    expect(view.projectMismatch).toEqual({ oldName: "RP2354A", newName: "STM32F103C8" });
    expect(view.diff).toBeNull();
    expect(view.diffCounts).toBeNull();
    expect(view.spice).not.toBeNull();
    expect(view.findings.length).toBeGreaterThan(0);
  });

  it("has no mismatch with a single file", () => {
    const view = computeView({ ...INITIAL_WORKBENCH, new: { name: "a.net", text: A } });
    expect(view.projectMismatch).toBeNull();
  });
});

describe("notification text with a project name", () => {
  it("includes the project name and the per-project revision", () => {
    expect(notificationText(3, "board.net", 2, 5, "RP2354A")).toEqual({
      title: "SPICE Rewind \u2014 RP2354A \u00b7 version #3",
      body: "board.net: 5 changed components vs #2",
    });
  });
});