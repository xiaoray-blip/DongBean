export interface RankFeatures {
  score: number
  interest: number
  intent: number
  quality: number
  loading: number
  freshness: number
  exploration: number
  negative: number
  fatigue: number
  liveBoost: number
  hostNorm: number
  anchorMatch: number
  band: 'core' | 'adjacent' | 'explore'
  state: 'balanced' | 'flow' | 'breakout'
  hour: number
}

export interface RankModel {
  version: 1
  weights: number[]
}

export function rankVector(features: RankFeatures): number[] | null
export function nextAlpha(current?: number, eligible?: boolean, g4Passed?: boolean): number
export function fuseTop<T extends { features: RankFeatures }>(
  candidates: readonly T[],
  model: RankModel | null | undefined,
  alpha?: number,
): T[]
