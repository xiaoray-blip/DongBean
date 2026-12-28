import { compareForCycle } from "../comparisonCycle";
import { compareTables, formatComparison, makeCard, readPassages, type Card, type CleanStep, type Comparison } from "../serviceDesk";
import { runListTool, type ListStages } from "./listTool";
import { check, route, type Payload } from "./protocol";

function input(value: unknown, max: number) {
  check(typeof value === "string" && value.length > 0 && value.length <= max && !value.includes("\0"),
    "请检查材料是否为空、过长或包含二进制数据。");
  return value;
}

// A candidate controls batching and aggregation, never the source alignment.
// Rows only contain scalars. Share the immutable parsed view with the verifier.
export function comparisonSource(left:string,right:string) {
  const matched=compareForCycle(left,right,"units");
  const literal=matched.headers.left.columns.length===2&&matched.headers.right.columns.length===2;
  const rows=matched.rows.map(row=>Object.freeze(formatComparison(row,literal)));
  return Object.freeze({rows:Object.freeze(rows),literal,converted:matched.stats.converted});
}
type ComparisonSource=ReturnType<typeof comparisonSource>;
export function verifyComparison(result: Comparison, source?:ComparisonSource) {
  const issue="表格行未能完整对齐。";
  check(result&&Array.isArray(result.rows)&&result.rows.length>0&&typeof result.literal==="boolean",issue);
  const {rows,literal,converted}=result;
  if(source)check(source.rows.length===rows.length&&source.literal===literal&&source.converted===converted,issue);
  let equal=0,changed=0;
  const names=new Set<string>();
  for(let i=0;i<rows.length;i++){
    const row=rows[i],expected=source?.rows[i];
    check(row&&row.name&&!names.has(row.name)&&(row.linesA||row.linesB),issue);
    names.add(row.name);
    if(expected&&expected!==row)check(row.name===expected.name&&row.a===expected.a&&row.b===expected.b&&
      row.status===expected.status&&row.reason===expected.reason&&row.linesA===expected.linesA&&row.linesB===expected.linesB,issue);
    if(row.status==="equal")equal++;
    else if(row.status==="different")changed++;
    else check(row.status==="missing"||row.status==="duplicate"||row.status==="review",issue);
  }
  check(equal===result.equal&&changed===result.changed&&rows.length-equal-changed===result.review&&
    Number.isSafeInteger(converted)&&converted>=0&&converted<=equal+changed,issue);
}

export function heading(block: string) {
  const first = block.replace(/^#+\s*/, "").split(/[。！？!?；]/, 1)[0] || block;
  // At most 68 UTF-16 units are needed for 34 intact code points. Keep
  // another two to detect truncation without scanning the entire passage.
  const points = Array.from(first.slice(0,70));
  return points.slice(0, 34).join("") + (points.length > 34 ? "…" : "");
}

const stopWord = /^(?:以及|可以|因为|所以|一个|这个|没有|我们|the|and|that|this|with)$/i;

// Manual selections trim outside whitespace. Automatic cards instead refer to
// exact code-point slices, including a space on either side of a long split.
export function passageCard(block:string,key:string):Card {
  const card=makeCard(block,key);
  return card.excerpt===block?card:{key:card.key,excerpt:block,front:block.split(card.key).join("____")};
}

function studyCards(blocks: string[]) {
  const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
  const cards: Card[] = [];
  for (const block of blocks.slice(0, 160)) {
    if (cards.length === 12) break;
    const words = Array.from(segmenter.segment(block)).filter(word => word.isWordLike && word.segment.length <= 32);
    if (words.length < 2) continue;
    const candidate = words.find(word => word.segment.length >= 2 && !stopWord.test(word.segment));
    const key = (candidate ?? words[0]).segment;
    if (!/[\p{L}\p{N}]/u.test(block.split(key).join(""))) continue;
    cards.push(passageCard(block, key));
  }
  return cards;
}

export function verifyStudy(blocks: string[], outline: string[], cards: Card[],source?:readonly string[]) {
  const issue="练习内容与原文不一致。";
  check(Array.isArray(blocks)&&blocks.length>0&&Array.isArray(outline)&&outline.length===blocks.length&&
    Array.isArray(cards)&&cards.length<=12,issue);
  const sources=new Set(source??blocks);
  check(sources.size===blocks.length,issue);
  let index=0;
  for(const passage of sources){
    check(typeof passage==="string"&&passage&&blocks[index]===passage&&outline[index]===heading(passage),issue);
    index++;
  }
  let next=0;
  for(const card of cards){
    const at=card?blocks.indexOf(card.excerpt,next):-1;
    check(at>=next&&at<160&&typeof card.key==="string"&&card.key&&card.key===card.key.trim()&&
      card.key.length<=32&&/[\p{L}\p{N}]/u.test(card.key)&&card.excerpt.includes(card.key)&&
      card.excerpt.split(card.key).join("____")===card.front&&/[\p{L}\p{N}]/u.test(card.front),issue);
    next=at+1;
  }
}

export type StudyStages = {
  prepare?:(source:string[])=>{blocks:string[];outline:string[]};
  finish?:(blocks:string[])=>Card[];
};
export type ExecutionSteps={list?:ListStages;study?:StudyStages;compare?:(left:string,right:string,source?:ComparisonSource)=>Comparison};
export function study(text: string,program:StudyStages={}) {
  const source = readPassages(text);
  const prepared=program.prepare?.(source.slice());
  if(program.prepare)check(prepared&&Array.isArray(prepared.blocks)&&Array.isArray(prepared.outline),"练习内容与原文不一致。");
  const blocks = prepared?.blocks??Array.from(new Set(source));
  const outline = prepared?.outline??blocks.map(heading);
  const cards = program.finish?program.finish(blocks.slice()):studyCards(blocks);
  verifyStudy(blocks, outline, cards,source);
  if(program.finish&&!cards.length)check(!studyCards(blocks).length,"练习内容与原文不一致。");
  return { blocks, outline, cards, removed: source.length - blocks.length };
}

// Pure execution cannot open a ticket. It returns a verified result even if
// the host has no profile, has withheld consent or cannot access its journal.
export function executeService(req: Payload, saved?: CleanStep[], program:ExecutionSteps={}) {
  const { kind } = req;
  const base = { ok: true, verified: true, session: "" } as const;
  switch (kind) {
    case "compare": {
      const left=input(req.left,65536),right=input(req.right,65536);
      const source=program.compare?comparisonSource(left,right):undefined;
      const result=program.compare?program.compare(left,right,source):compareTables(left,right);
      verifyComparison(result,source);
      return { ...base, kind, route: "existing", steps: route(kind), result } as const;
    }
    case "study": {
      const result = study(input(req.text, 1048576),program.study);
      return { ...base, kind, route: "compose", steps: route(kind), result } as const;
    }
    case "create": {
      const job = runListTool(input(req.text, 65536), req.rules, saved,program.list);
      return { ...base, kind, ...job } as const;
    }
    default:
      throw Error("请在对应空间继续操作。");
  }
}

export type VerifiedRun = ReturnType<typeof executeService>;
