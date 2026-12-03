import { describe, expect, it } from "vitest";
import { INITIAL_TIMELINE, previousInProject, timelineReducer as r, type ProjectMeta, type VersionMeta } from "../../src/renderer/state/timeline";

const v = (seq: number, projectId: string, rev: number): VersionMeta => ({
  seq,
  timestamp: "2026-01-01T10:20:30.000Z",
  sourceName: `f${seq}.net`,
  componentCount: 3,
  netCount: 2,
  projectId,
  rev,
});
const project = (id: string, latestSeq: number, n: number): ProjectMeta => ({
  id,
  name: id.toUpperCase(),
  nameLocked: false,
  versionCount: n,
  latestSeq,
  latestTimestamp: "2026-01-01T10:20:30.000Z",
});

// Project p1: seq 1, 2, 4. Project p2: seq 3, 5.
const all = [v(1, "p1", 1), v(2, "p1", 2), v(3, "p2", 1), v(4, "p1", 3), v(5, "p2", 2)];
const projects = [project("p2", 5, 2), project("p1", 4, 3)];

describe("timeline with projects", () => {
  it("previousInProject ignores versions of other projects", () => {
    const sorted = [...all].sort((a, b) => b.seq - a.seq);
    expect(previousInProject(sorted, 4)).toBe(2);
    expect(previousInProject(sorted, 5)).toBe(3);
    expect(previousInProject(sorted, 1)).toBeNull();
    expect(previousInProject(sorted, 99)).toBeNull();
  });

  it("loaded selects the latest version against the previous one of its own project", () => {
    const s = r(INITIAL_TIMELINE, { type: "loaded", versions: all, projects });
    expect([s.newSeq, s.oldSeq]).toEqual([5, 3]);
    expect(s.projects).toEqual(projects);
  });

  it("selecting a version in another project resets old to that project's previous version", () => {
    let s = r(INITIAL_TIMELINE, { type: "loaded", versions: all, projects });
    s = r(s, { type: "select", seq: 4 });
    expect([s.newSeq, s.oldSeq]).toEqual([4, 2]);
  });

  it("a new version of another project becomes the current one", () => {
    let s = r(INITIAL_TIMELINE, { type: "loaded", versions: all, projects });
    s = r(s, { type: "select", seq: 2 });
    s = r(s, { type: "versionAdded", meta: v(6, "p2", 3) });
    expect([s.newSeq, s.oldSeq]).toEqual([6, 5]);
  });

  it("projectsChanged keeps the selected version and recomputes its predecessor", () => {
    let s = r(INITIAL_TIMELINE, { type: "loaded", versions: all, projects });
    s = r(s, { type: "select", seq: 4 });
    const same = r(s, { type: "projectsChanged", versions: all, projects });
    expect([same.newSeq, same.oldSeq]).toEqual([4, 2]);
    // Version 2 was split off into its own project: the predecessor of 4 inside p1 is now version 1.
    const split = all.map((x) => (x.seq === 2 ? v(2, "p3", 1) : x));
    const after = r(s, { type: "projectsChanged", versions: split, projects });
    expect([after.newSeq, after.oldSeq]).toEqual([4, 1]);
    // The selected version disappeared: fall back to the latest one.
    const gone = r(s, { type: "projectsChanged", versions: all.filter((x) => x.seq !== 4), projects });
    expect([gone.newSeq, gone.oldSeq]).toEqual([5, 3]);
  });
  it("setProjects only replaces the project list", () => {
    const s = r(INITIAL_TIMELINE, { type: "loaded", versions: all, projects });
    const t = r(s, { type: "setProjects", projects: [project("p1", 4, 3)] });
    expect(t.versions).toBe(s.versions);
    expect(t.projects).toHaveLength(1);
  });

  describe("pair mode (pick any two versions)", () => {
    const start = () => r(r(INITIAL_TIMELINE, { type: "loaded", versions: all, projects }), { type: "setPairMode", value: true });

    it("two clicks in one project compare them in time order, whatever the click order", () => {
      let s = start();
      s = r(s, { type: "select", seq: 4 });
      expect([s.newSeq, s.oldSeq]).toEqual([4, null]);
      s = r(s, { type: "select", seq: 1 });
      expect([s.newSeq, s.oldSeq]).toEqual([4, 1]);
    });

    it("the pair does not have to be adjacent", () => {
      let s = start();
      s = r(s, { type: "select", seq: 1 });
      s = r(s, { type: "select", seq: 4 });
      expect([s.newSeq, s.oldSeq]).toEqual([4, 1]);
      expect(previousInProject([...all].sort((a, b) => b.seq - a.seq), 4)).toBe(2);
    });

    it("a click in another project starts a new pair, and a third click restarts", () => {
      let s = start();
      s = r(s, { type: "select", seq: 1 });
      s = r(s, { type: "select", seq: 3 });
      expect([s.newSeq, s.oldSeq]).toEqual([3, null]);
      s = r(s, { type: "select", seq: 5 });
      expect([s.newSeq, s.oldSeq]).toEqual([5, 3]);
      s = r(s, { type: "select", seq: 1 });
      expect([s.newSeq, s.oldSeq]).toEqual([1, null]);
    });

    it("clicking the same version twice does not make a pair", () => {
      let s = start();
      s = r(s, { type: "select", seq: 2 });
      s = r(s, { type: "select", seq: 2 });
      expect([s.newSeq, s.oldSeq]).toEqual([2, null]);
    });

    it("a new version does not disturb a hand-picked pair", () => {
      let s = start();
      s = r(s, { type: "select", seq: 1 });
      s = r(s, { type: "select", seq: 4 });
      s = r(s, { type: "versionAdded", meta: v(6, "p1", 4) });
      expect([s.newSeq, s.oldSeq]).toEqual([4, 1]);
      expect(s.versions[0]?.seq).toBe(6);
    });

    it("leaving pair mode goes back to the previous version of the selected one", () => {
      let s = start();
      s = r(s, { type: "select", seq: 1 });
      s = r(s, { type: "select", seq: 4 });
      s = r(s, { type: "setPairMode", value: false });
      expect([s.pairMode, s.newSeq, s.oldSeq]).toEqual([false, 4, 2]);
    });

    it("a hand-picked pair survives project edits while it stays in one project", () => {
      let s = start();
      s = r(s, { type: "select", seq: 1 });
      s = r(s, { type: "select", seq: 4 });
      const same = r(s, { type: "projectsChanged", versions: all, projects });
      expect([same.newSeq, same.oldSeq]).toEqual([4, 1]);
      const split = all.map((x) => (x.seq === 1 ? v(1, "p3", 1) : x));
      const after = r(s, { type: "projectsChanged", versions: split, projects });
      expect([after.newSeq, after.oldSeq]).toEqual([4, 2]);
    });
  });
});
