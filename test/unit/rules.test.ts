import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, isAutoNet, isGroundNet, isPowerNet } from "../../src/core/rules";

describe("rules predicates", () => {
  it("detects ground nets case-insensitively", () => {
    for (const n of ["GND", "agnd", "PGND", "DGnd", "0"]) expect(isGroundNet(n)).toBe(true);
    for (const n of ["GND1", "VCC", "", null, undefined]) expect(isGroundNet(n)).toBe(false);
  });

  it("matches power nets including * wildcard", () => {
    expect(isPowerNet("+3.3V")).toBe(true);
    expect(isPowerNet("vbus")).toBe(true);
    expect(isPowerNet("LDO_1V1")).toBe(true);
    expect(isPowerNet("+3V3")).toBe(false);
    expect(isPowerNet("XVCC")).toBe(false);
    expect(isPowerNet("A", ["A*"])).toBe(true);
    expect(isPowerNet(undefined)).toBe(false);
  });

  it("detects auto nets", () => {
    expect(isAutoNet("$1N154")).toBe(true);
    expect(isAutoNet("Net-(R1-Pad1)")).toBe(true);
    expect(isAutoNet("IO1")).toBe(false);
    expect(isAutoNet("$1Nabc")).toBe(false);
  });

  it("exposes the default rule table", () => {
    expect(DEFAULT_RULES.minDecoupling).toBe(1);
    expect(DEFAULT_RULES.pullupMinOhms).toBe(1000);
    expect(DEFAULT_RULES.pullupMaxOhms).toBe(10000);
  });
});
