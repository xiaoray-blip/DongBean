import { cleaningSteps, type CleanStep } from "../serviceDesk";
import { check } from "./protocol";

export const labels: Record<CleanStep, string> = {
  trim: "去除首尾空白",
  compact: "合并连续空格",
  unique: "保留首次出现的行",
  sort: "按自然顺序排列",
  number: "添加序号"
};

// These bits are a persistence format. New display order or additional tools
// must not change how existing encrypted profiles decode their saved choices.
const bits: Record<CleanStep, number> = { trim: 1, compact: 2, unique: 4, sort: 8, number: 16 };

export function encodeRecipe(rules: readonly CleanStep[]) {
  return rules.reduce((mask, step) => mask | bits[step], 0);
}

export function decodeRecipe(mask: unknown): CleanStep[] | undefined {
  if (typeof mask !== "number" || !Number.isInteger(mask) || mask < 1 || mask > 31) return;
  return cleaningSteps.filter(step => (mask & bits[step]) !== 0);
}

function recipe(raw: unknown) {
  check(Array.isArray(raw) && raw.length >= 1 && raw.length <= cleaningSteps.length, "请至少选择一道整理步骤。");
  const rules = cleaningSteps.filter(step => raw.includes(step));
  check(rules.length === raw.length, "整理步骤无效或重复。");
  return rules;
}

// Only the five predefined operations run here. Imported rules never supply
// a regular expression, callback, path or executable source.
const byName = new Intl.Collator("zh", { numeric: true });
export type ListStages = {
  prepare?:(rows:string[],rules:CleanStep[])=>string[];
  finish?:(rows:string[],rules:CleanStep[])=>string[];
};
export function transform(source: string[], rules: CleanStep[], program:ListStages={}) {
  let rows = source.filter(line => line.trim());
  // The verifier retains the requested rule set even if a stage mutates its
  // own arguments. Only the private row buffer is shared between stages.
  if(program.prepare)rows=program.prepare(rows,rules.slice());
  for (const rule of rules) {
    if(rule==="sort"||rule==="number"){
      if(program.finish)continue;
    }else if(program.prepare)continue;
    switch (rule) {
      case "trim": rows = rows.map(line => line.trim()); break;
      case "compact": rows = rows.map(line => line.replace(/[ \t　]+/g, " ")); break;
      case "unique": rows = Array.from(new Set(rows)); break;
      case "sort": rows.sort(byName.compare); break;
      case "number": rows = rows.map((line, i) => (i + 1) + ". " + line); break;
    }
  }
  return program.finish?program.finish(rows,rules.slice()):rows;
}

// Independently derive expected lines in a single pass over the original.
export function verifyRows(source: string[], rules: CleanStep[], rows: string[]) {
  const seen = new Set<string>();
  const expected: string[] = [];
  for (const raw of source) {
    if (!raw.trim()) continue;
    let line = rules.includes("trim") ? raw.trim() : raw;
    if (rules.includes("compact")) line = line.split(/[ \t　]+/).join(" ");
    if (!rules.includes("unique") || !seen.has(line)) expected.push(line);
    seen.add(line);
  }
  if (rules.includes("sort")) expected.sort(byName.compare);
  const numbered = rules.includes("number");
  check(expected.length === rows.length && expected.every((line, i) =>
    rows[i] === (numbered ? (i + 1) + ". " : "") + line), "整理结果与所选规则不符。");
}

const samples = [["  z", "a", "a", "  "], ["12", "2", "2"], ["甲  乙", "甲\t乙", " 甲  乙 "]];

export function runListTool(text: string, requested: unknown, saved?: CleanStep[], program?:ListStages) {
  const rules = recipe(requested ?? saved ?? ["trim", "unique"]);
  const reused = saved !== undefined && rules.join() === saved.join();
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  check(lines.length <= 4096, "请每次整理不超过 4096 行。");
  for (const sample of samples) verifyRows(sample, rules, transform(sample, rules,program));
  const rows = transform(lines, rules,program);
  check(rows.length, "没有可整理的行。");
  verifyRows(lines, rules, rows);
  return {
    route: reused ? "reuse" : "create",
    steps: [reused ? "使用已保存的整理工具" : "生成整理工具", ...rules.map(key => labels[key]), "完成样例测试和原文核对"],
    result: { output: rows.join("\n"), rules, removed: lines.length - rows.length, tests: samples.length + 1 }
  } as const;
}
