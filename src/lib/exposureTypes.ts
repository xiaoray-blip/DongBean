import type { SignalGrade } from "./signalGrader";
import type { MomentumMode } from "./momentumState";
import type { BrowseBand } from "./browseScoring";

export type ExposureOutcome = {
  label: SignalGrade;
  activeMs: number;
  waitMs?: number;
  dwellMs: number;
  scroll: number;
};

export type Arm = "A" | "B" | "base";
export type Exposure = {
  eventId: string;
  sid: string;
  ts: number;
  pos: number;
  host: string;
  theme: string;
  state: MomentumMode;
  band: BrowseBand;
  score: number;
  policy: string;
  arm: Arm;
  experiment: boolean;
  independent: boolean;
  origin: "pool" | "discovered" | "live" | "llm";
  // Indices in the actual eligible ready set, conditional on session arm and history.
  choices: string[];
  probabilities: number[];
  pExpose: number;
  outcome?: ExposureOutcome;
};
