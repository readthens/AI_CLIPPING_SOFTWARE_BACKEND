import { describe, expect, it } from "vitest";
import { buildRenderedFileName } from "../src/utils/ffmpeg.js";

describe("buildRenderedFileName", () => {
  it("returns a portable file name without path separators", () => {
    const output = buildRenderedFileName("clip_abc", "9:16");
    expect(output).toBe("clip_abc_9x16.mp4");
    expect(output.includes("/")).toBe(false);
    expect(output.includes("\\")).toBe(false);
  });
});
