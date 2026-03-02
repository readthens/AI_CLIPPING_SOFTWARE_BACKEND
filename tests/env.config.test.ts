import { describe, expect, it } from "vitest";

async function loadBooleanParser() {
  process.env.DATABASE_URL =
    process.env.DATABASE_URL ??
    "postgresql://postgres:postgres@localhost:5432/clipping_saas?schema=public";
  const module = await import("../src/config/env.js");
  return module.parseBooleanEnvValue;
}

describe("parseBooleanEnvValue", () => {
  it("parses true-like values", async () => {
    const parseBooleanEnvValue = await loadBooleanParser();
    expect(parseBooleanEnvValue("true")).toBe(true);
    expect(parseBooleanEnvValue("1")).toBe(true);
    expect(parseBooleanEnvValue("yes")).toBe(true);
    expect(parseBooleanEnvValue("on")).toBe(true);
  });

  it("parses false-like values", async () => {
    const parseBooleanEnvValue = await loadBooleanParser();
    expect(parseBooleanEnvValue("false")).toBe(false);
    expect(parseBooleanEnvValue("0")).toBe(false);
    expect(parseBooleanEnvValue("no")).toBe(false);
    expect(parseBooleanEnvValue("off")).toBe(false);
  });

  it("leaves unknown values untouched", async () => {
    const parseBooleanEnvValue = await loadBooleanParser();
    expect(parseBooleanEnvValue("maybe")).toBe("maybe");
  });
});
