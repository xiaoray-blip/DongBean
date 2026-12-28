/**
 * English add-on: re-exports onboarding logic from the Chinese edition;
 * only display labels differ.
 */
export type {
  RoleId,
  FreeTimeBucket,
  PrimaryIntent,
  OnboardingAnswers,
  OnboardingState
} from "./onboarding";

export {
  ACTIVITIES,
  defaultOnboardingState,
  normalizeOnboardingState,
  applyOnboardingPrefill
} from "./onboarding";

export const ROLE_LABELS = {
  reading: "Read", organize: "Organize tasks", create: "Create", leisure: "Relax", custom: "No preference"
} as const;

export const ROLE_HINTS = {
  reading: "Reading and reference", organize: "Useful tools", create: "Design and photography",
  leisure: "Videos, music and games", custom: "Leave topics blank"
} as const;

export const FREE_TIME_LABELS = {
  morning: "Morning", noon: "Midday", afternoon: "Afternoon", evening: "Evening", late: "Late night", anytime: "Any time"
} as const;

export const INTENT_LABELS = {
  relax: "Entertainment", learn: "Learning", news: "News", discover: "Discovery"
} as const;
