import { describe, expect, it } from "vitest";
import { creditsFromGcashCents, planCredits } from "../src/services/billing.service.js";

describe("billing helpers", () => {
  it("calculates gcash credits by pack", () => {
    expect(creditsFromGcashCents(600)).toBe(100);
    expect(creditsFromGcashCents(1200)).toBe(200);
    expect(creditsFromGcashCents(599)).toBe(0);
  });

  it("returns plan credits", () => {
    expect(planCredits("starter")).toBe(120);
    expect(planCredits("pro")).toBe(360);
    expect(planCredits("business")).toBe(4000);
  });
});
