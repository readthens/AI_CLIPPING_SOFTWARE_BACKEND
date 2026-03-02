import { describe, expect, it } from "vitest";
import { calculateViralityScore } from "../src/services/virality.service.js";

describe("calculateViralityScore", () => {
  it("returns bounded weighted scores", () => {
    const score = calculateViralityScore({
      transcript: "How to avoid mistakes and do this instead",
      trendOverlap: 65,
      paceScore: 74,
      clarity: 81,
      sentimentPeak: 77,
    });

    expect(score.overall).toBeGreaterThanOrEqual(0);
    expect(score.overall).toBeLessThanOrEqual(100);
    expect(score.hookStrength).toBeGreaterThan(0);
  });
});
