import { describe, expect, it } from "vitest";
import { naturalCompare, naturalSort } from "../../src/core/naturalSort";

describe("naturalSort", () => {
  it("orders integer suffix numerically", () => {
    expect(naturalSort(["R10", "R2", "R1"])).toEqual(["R1", "R2", "R10"]);
  });

  it("orders by alphabetic prefix first", () => {
    expect(naturalSort(["U1", "R20", "C3", "R3"])).toEqual(["C3", "R3", "R20", "U1"]);
  });

  it("is deterministic for ties and does not mutate input", () => {
    const input = ["R01", "R1"];
    expect(naturalSort(input)).toEqual(naturalSort([...input].reverse()));
    expect(input).toEqual(["R01", "R1"]);
  });

  it("handles names without digits and empty strings", () => {
    expect(naturalSort(["B", "", "A1", "A"])).toEqual(["", "A", "A1", "B"]);
    expect(naturalCompare("X", "X")).toBe(0);
  });
});
