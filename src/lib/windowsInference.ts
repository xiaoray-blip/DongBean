import type { SceneHint } from "./store";
import { nudgeUsageAxis, type UsageAxisKey } from "./usageAxes";

/** 将前台推断出的情境微量写入 App 品类画像（仅本机、可关） */
export function applyWindowsBlendToUsage(
  signals: Record<UsageAxisKey, number>,
  inferredScene: SceneHint,
  strength: number
): Record<UsageAxisKey, number> {
  if (inferredScene === "none") return signals;
  let s = signals;
  if (inferredScene === "win_work") {
    s = nudgeUsageAxis(s, "tool", strength);
    s = nudgeUsageAxis(s, "read", strength * 0.7);
  } else if (inferredScene === "win_relax") {
    s = nudgeUsageAxis(s, "music", strength);
    s = nudgeUsageAxis(s, "feed", strength * 0.4);
  }
  return s;
}
