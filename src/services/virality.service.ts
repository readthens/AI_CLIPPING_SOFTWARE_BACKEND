import type { ViralityScore } from "../types/contracts.js";

function clampScore(input: number) {
  return Math.max(0, Math.min(100, Math.round(input)));
}

function keywordSignal(text: string) {
  const hooks = [
    "how to",
    "mistake",
    "secret",
    "before",
    "after",
    "stop doing",
    "do this instead",
    "controversial",
  ];
  const value = hooks.reduce((sum, word) => {
    return text.toLowerCase().includes(word) ? sum + 1 : sum;
  }, 0);
  return clampScore((value / hooks.length) * 100);
}

export function calculateViralityScore(params: {
  transcript: string;
  trendOverlap: number;
  paceScore: number;
  clarity: number;
  sentimentPeak: number;
}): ViralityScore {
  const hookStrength = keywordSignal(params.transcript);
  const trendFit = clampScore(params.trendOverlap);
  const paceScore = clampScore(params.paceScore);
  const clarity = clampScore(params.clarity);
  const sentimentPeak = clampScore(params.sentimentPeak);

  const overall = clampScore(
    hookStrength * 0.22 +
      trendFit * 0.22 +
      paceScore * 0.2 +
      clarity * 0.18 +
      sentimentPeak * 0.18,
  );

  let reason = "Strong hook and pacing potential.";
  if (overall < 45) {
    reason = "Content likely needs a stronger hook and tighter pacing.";
  } else if (trendFit < 35) {
    reason = "Clip is coherent, but trend overlap is currently weak.";
  }

  return {
    overall,
    hookStrength,
    sentimentPeak,
    paceScore,
    trendFit,
    clarity,
    reason,
  };
}
