/**
 * Runtime label getters (add-on). Chinese originals stay in lib/*.ts.
 */
import { isEnglishLocale } from "../lib/appLocale";
import { DIRECTION_LABELS } from "../lib/interestVector";
import {
  RESTRAINT_HARDNESS_LABEL,
  type RestraintHardness
} from "../lib/restraintPrefs";
import {
  TIME_OF_DAY_HOURS,
  TIME_OF_DAY_LABELS,
  type TimeOfDayId
} from "../lib/timeOfDay";
import { BUILTIN_DISGUISE_LABEL, type BuiltinDisguiseId } from "../lib/moyuPrefs";

const TIME_OF_DAY_LABELS_EN: Record<TimeOfDayId, string> = {
  morning: "Morning",
  noon: "Midday break",
  afternoon: "Afternoon",
  evening: "Evening",
  late: "Late night"
};

const TIME_OF_DAY_HOURS_EN: Record<TimeOfDayId, string> = {
  morning: "6:00–11:30",
  noon: "11:30–14:00",
  afternoon: "14:00–18:00",
  evening: "18:00–22:00",
  late: "22:00–6:00 next day"
};

const RESTRAINT_HARDNESS_LABEL_EN: Record<RestraintHardness, string> = {
  soft: "Soft (hint only)",
  mid: "Medium (pause card)",
  strict: "Strict (timed lock)"
};

const DIRECTION_LABELS_EN: Record<string, string> = {
  shortForm: "Short-form / scroll",
  tool: "Productivity tools",
  social: "Social connection",
  wellness: "Wellness rhythm",
  create: "Creative expression"
};

const BUILTIN_DISGUISE_LABEL_EN: Record<BuiltinDisguiseId, string> = {
  blank: "Blank screen",
  excel: "Excel spreadsheet",
  terminal: "Terminal",
  vscode: "VS Code"
};

export function timeOfDayLabel(id: TimeOfDayId): string {
  return isEnglishLocale() ? TIME_OF_DAY_LABELS_EN[id] : TIME_OF_DAY_LABELS[id];
}

export function timeOfDayHours(id: TimeOfDayId): string {
  return isEnglishLocale() ? TIME_OF_DAY_HOURS_EN[id] : TIME_OF_DAY_HOURS[id];
}

export function restraintHardnessLabel(h: RestraintHardness): string {
  return isEnglishLocale() ? RESTRAINT_HARDNESS_LABEL_EN[h] : RESTRAINT_HARDNESS_LABEL[h];
}

export function directionLabel(key: string): string {
  return isEnglishLocale() ? (DIRECTION_LABELS_EN[key] ?? key) : (DIRECTION_LABELS[key] ?? key);
}

export function directionLabels(): Record<string, string> {
  return isEnglishLocale() ? DIRECTION_LABELS_EN : DIRECTION_LABELS;
}

export function builtinDisguiseLabel(id: BuiltinDisguiseId): string {
  return isEnglishLocale() ? BUILTIN_DISGUISE_LABEL_EN[id] : BUILTIN_DISGUISE_LABEL[id];
}
