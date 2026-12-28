export type InterestFloorOptions = {
  enabled: boolean;
  threshold: number;
  maxWaitMs: number;
};

const validScore = (value: number) => Number.isFinite(value) && value >= 0 && value <= 100;

/**
 * One swipe, one budget. The caller supplies distinct, currently eligible
 * candidates and owns the original deadline, cancellation and final recheck.
 * Progress is the fraction of verified readiness stages, never network bytes.
 */
export function interestFloorWaitMs(
  readyScores: readonly number[],
  pending: readonly { score: number; progress: number | null }[],
  { enabled = true, threshold = 42, maxWaitMs = 2500 }: Partial<InterestFloorOptions> = {}
): number {
  if (enabled !== true || !validScore(threshold) || !Number.isFinite(maxWaitMs) || maxWaitMs <= 0 ||
      readyScores.length !== 1 || !validScore(readyScores[0]!) || readyScores[0]! >= threshold) return 0;
  const better = pending.some(({ score, progress }) =>
    validScore(score) && score >= 60 && score > readyScores[0]! &&
    typeof progress === "number" && progress > 0.70 && progress < 1
  );
  return better ? Math.min(2500, Math.floor(maxWaitMs)) : 0;
}
