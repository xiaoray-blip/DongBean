/** Deterministic, local pre-processing. Never interpret text as instructions or code. */
export type ToolMode = "auto" | "find" | "calc" | "todo" | "off";
type Result = { name: string; result: string };

const format = (n: number) => Number(n.toPrecision(14)).toString();

function calculate(expr: string): string {
  if (expr.length > 240) return "算式过长，请限制在 240 个字符以内。";
  let cursor = 0;
  const peek = () => {
    while (cursor < expr.length && /\s/.test(expr[cursor])) cursor++;
    return expr[cursor];
  };
  const bad = "请输入完整的四则算式，例如 (12 + 3) × 4 ÷ 2。";
  const check = (n: number) => {
    if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new Error("数值过大，无法可靠计算。");
    return n;
  };

  // A deliberately small grammar: signed decimals, parentheses and four operators.
  function operand(): number {
    const c = peek();
    if (c === "+" || c === "-") {
      cursor++;
      return (c === "-" ? -1 : 1) * operand();
    }
    if (c === "(") {
      cursor++;
      const n = sum();
      if (peek() !== ")") throw new Error(bad);
      cursor++;
      return n;
    }
    const match = /^(?:\d+\.?\d*|\.\d+)/.exec(expr.slice(cursor));
    if (!match) throw new Error(bad);
    cursor += match[0].length;
    return check(Number(match[0]));
  }
  function product(): number {
    let n = operand();
    while (peek() === "*" || peek() === "/") {
      const op = expr[cursor++];
      const next = operand();
      if (op === "/" && next === 0) throw new Error("除数不能为零。");
      n = check(op === "/" ? n / next : n * next);
    }
    return n;
  }
  function sum(): number {
    let n = product();
    while (peek() === "+" || peek() === "-") {
      const op = expr[cursor++];
      const next = product();
      n = check(op === "+" ? n + next : n - next);
    }
    return n;
  }
  try {
    const n = sum();
    if (peek() !== undefined) return bad;
    const rounded = format(n);
    return expr + (Number(rounded) === n ? " = " : " ≈ ") + rounded;
  } catch (e) {
    return e instanceof Error ? e.message : bad;
  }
}

function mathInput(question: string) {
  if (question.length > 768) return { expr: question, auto: false };
  // Convert only full-width ASCII. NFKC would incorrectly turn e.g. 2² into 22.
  const q = question.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .trim().replace(/\s+/g, " ");
  const prefix = /^(?:(?:请|能不能|可以|帮我|给我)\s*)*(?:计算器?|算一算|算算|算出|算|求值|求解|calculate|calc)(?:一下子?)?\s*[:,]?\s*/i;
  const expr = q.replace(prefix, "").replace(/[\s?。!]+$/, "")
    .replace(/(?:结果|的值)?\s*(?:等于|是|=)?\s*(?:多少|几)?$/, "").trim()
    .replace(/乘以?|[×·]/g, "*").replace(/除以|÷/g, "/")
    .replace(/加上?|➕/g, "+").replace(/减去?|−/g, "-");
  const looksLikeDate = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(expr);
  const math = /^[\d.()+*/\s-]+$/.test(expr) && /\d/.test(expr) && /[+*/-]/.test(expr);
  return { expr, auto: math && (!looksLikeDate || prefix.test(q)) };
}

function keywords(question: string): string[] {
  const q = question.toLowerCase().slice(0, 512)
    .replace(/帮我|请问|请从|根据|查找|检索|寻找|查询|找出|搜索|请解释|是什么|在哪里|有哪些|为什么|如何|什么|哪个|多少|提到|这份|这段|关于|材料|原文|文档|资料|里面|相关|内容|的|了|吗|呢|请|中有|中的|一下/g, " ");
  const parts = q.match(/[\p{Script=Han}]+|[a-z0-9_]+/gu) || [];
  const tokens = new Set<string>();
  for (const part of parts) {
    if (/^[a-z0-9_]/.test(part)) {
      if (!/^(a|an|the|in|is|find|show|what|where|of|for|this|and|are|to)$/.test(part)) tokens.add(part);
    } else if (part.length <= 2) {
      tokens.add(part);
    } else {
      for (let j = 0; j < part.length - 1; j++) tokens.add(part.slice(j, j + 2));
    }
  }
  return [...tokens].slice(0, 36);
}

const todoMarker = /(?:^\s*(?:(?:[-*+]|\d+[.)、])\s*)?(?:\[\s*\]|☐|□)|\bTODO\b|\bFIXME\b|待办(?:事项)?|待处理|行动项|未完成|下一步[：:]|(?:^|[：:，,。；;])\s*(?:请|务必|记得|需要|需在|必须|计划在)\S)/i;
const closed = /\[[xX✓✔]\]|☑|✅|已(?:经)?(?:办结|完成|解决|取消|关闭)|无需处理|暂无待办|没有待办|不必再/;
const generic = /总结|摘要|概括|梳理|概览|整理|归纳|提炼|出题|练习|翻译|讲解|复述|大意|主要内容|summari[zs]e|overview/i;

type Snippet = { line: number; text: string; score: number };
// A search preview may abbreviate its rows. A workflow reuses the marker
// rule only, never the shortened representation or its textual footer.
export function openTaskOffset(line:string){
  return closed.test(line)?-1:line.search(todoMarker);
}
function extracts(question: string, lines: string[], tasks: boolean, budget: number): string {
  if (!lines.length) return "请先添加或粘贴要分析的资料。";
  const terms = keywords(question);
  const overview = !terms.length || generic.test(question);
  const hits: Snippet[] = [];
  let count = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) continue;
    if (tasks) {
      const at = openTaskOffset(line);
      if (at === -1) continue;
      count++;
      if (hits.length < 20) {
        const start = Math.max(0, at - 48);
        hits.push({ line: index + 1, text: (start ? "…" : "") + line.slice(start, start + 250).trim() +
          (line.length > start + 250 ? "…" : ""), score: 1 });
      }
      continue;
    }
    // Overlapping windows keep a late match in a long line visible, without relabelling lines.
    let best: Snippet | undefined;
    for (let offset = 0; offset < line.length; offset += 188) {
      const raw = line.slice(offset, offset + 240);
      const lower = raw.toLowerCase();
      let score = 0;
      for (const term of terms) if (lower.includes(term)) score += Math.min(4, term.length);
      if ((score > 0 || overview) && (!best || score > best.score)) {
        best = { line: index + 1, score, text: (offset ? "…" : "") + raw.trim() +
          (offset + 240 < line.length ? "…" : "") };
      }
      if (offset + 240 >= line.length) break;
    }
    if (best) hits.push(best);
  }
  if (!hits.length) return tasks ? "未找到标有 TODO、未勾选框或明确待办措辞的行。" : "原文没有匹配到问题中的关键词。";
  if (!tasks) {
    if (overview && !hits.some(h => h.score > 0)) {
      // Even sampling avoids silently reporting only the opening of a long document.
      const n = Math.min(hits.length, Math.max(2, Math.floor(budget / 254)));
      const picks = Array.from({ length: n }, (_, i) => hits[Math.round(i * (hits.length - 1) / Math.max(n - 1, 1))]);
      hits.splice(0, hits.length, ...picks);
    } else {
      hits.sort((a, b) => b.score - a.score);
    }
  }
  let text = "";
  let shown = 0;
  for (const hit of hits) {
    const row = "第 " + hit.line + " 行 · " + hit.text + "\n";
    if (text.length + row.length + 30 > budget) break;
    text += row;
    shown++;
  }
  if (tasks && shown < count) text += "另有 " + (count - shown) + " 行匹配，未展开。";
  else if (!tasks && (shown < hits.length || overview)) text += "以上为原文选段。";
  return text.trim();
}

export function useTools(mode: ToolMode, question: string, source: string): Result[] {
  if (mode === "off") return [];
  const math = mathInput(question);
  const wantsTodo = mode === "todo" || (mode === "auto" &&
    /待办|待做|行动项|任务清单|未完成|待处理|TODO|action items?/i.test(question));
  const wantsFind = mode === "find" || (mode === "auto" && !wantsTodo && !!source.trim());
  const results: Result[] = [];
  if (mode === "calc" || (mode === "auto" && math.auto)) {
    results.push({ name: "四则运算", result: calculate(math.expr) });
  }
  if (wantsFind || wantsTodo) {
    const lines = source.trim() ? source.split(/\r\n?|\n/) : [];
    results.push({ name: wantsTodo ? "待办提取" : "原文检索",
      result: extracts(question, lines, wantsTodo, 1980 - (results[0]?.result.length || 0)) });
  }
  return results;
}
