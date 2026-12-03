import { describe, expect, it } from "vitest";
import { CORE_VERSION } from "../../src/core/index";

describe("scaffold smoke", () => {
  it("loads the core entry point", () => {
    expect(CORE_VERSION).toBe("0.1.0");
  });
});
