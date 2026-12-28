export type SignalGrade = "noise" | "strong_neg" | "weak_neg" | "neutral" | "weak_pos" | "pos" | "strong_pos";

export type ReadingSignal = {
  healthy: boolean;
  focused: boolean;
  activeMs: number;
  scrollDepth: number;
  clicks: number;
  navigations: number;
  revisits: number;
  explicit?: "like" | "favorite" | "dislike" | "block";
};

/** Explicit controls are authoritative even when a guest cannot be measured. */
export function gradeSignal(s: ReadingSignal): SignalGrade {
  if (s.explicit === "dislike" || s.explicit === "block") return "strong_neg";
  if (s.explicit === "like" || s.explicit === "favorite") return "strong_pos";
  if (!s.healthy || !s.focused || !Number.isFinite(s.activeMs) || s.activeMs <= 0 ||
      !Number.isFinite(s.scrollDepth) || s.scrollDepth < 0 || s.scrollDepth > 1 ||
      [s.clicks, s.navigations, s.revisits].some(n => !Number.isSafeInteger(n) || n < 0)) return "noise";
  if (s.revisits >= 2 || s.navigations >= 2) return "strong_pos";
  if (s.activeMs > 45_000 && s.scrollDepth > 0.35) return "pos";
  if (s.activeMs > 20_000 || s.clicks > 0) return "weak_pos";
  if (s.activeMs >= 1500 && s.activeMs < 4000 && !s.scrollDepth && !s.navigations) return "weak_neg";
  return "neutral";
}
