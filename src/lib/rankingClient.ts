import type { RankFeatures } from "../../server/lib/rankFusion.mjs";
import type { Exposure } from "./exposureTypes";
import type { HomeBrowseSlide, scoreBrowseSlide } from "./homeBrowseFeed";
import { SubtopicAnchors } from "./subtopicAnchors";

export type RankSummary = {
  samples:number; train:number; holdout:number; baseline:number|null; accuracy:number|null;
  lower:number|null; upper:number|null; eligible:boolean; trained:boolean;
};
type Rating = ReturnType<typeof scoreBrowseSlide>;
type ReadySample = Pick<Exposure,"sid"|"eventId"|"host"|"theme"|"ts"|"pExpose"> & {
  anchors:string[]; ready:true; features:RankFeatures;
};
export type RankSubmission = ReadySample & {label:string};
export type RankTicket = Promise<ReadySample | undefined>;

async function digest(term:string) {
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(term));
  return Array.from(new Uint8Array(hash,0,8),byte=>byte.toString(16).padStart(2,"0")).join("");
}

// Called once after a healthy front presentation. The experiment log is
// purpose-limited and is never read back for training.
export function rankingTicket(event:Exposure, item:HomeBrowseSlide, rating:Rating, context:readonly string[]):RankTicket|undefined {
  const permit = window.playmateDesktop?.rankPermit;
  if (!permit || event.origin === "llm" || !rating.eligible || event.host.length > 253 ||
      item.source.startsWith("llm-") || event.score !== rating.score || event.band !== rating.band) return;
  const {sid,eventId,host,theme,ts,pExpose,state,band,score} = event;
  const {interest,intent,quality,loading,freshness,exploration,negative,fatigue,liveBoost,hostNorm} = rating;
  const metadata = {title:item.title,tags:item.tags?.slice(0,10),blurb:item.blurb};
  const prior = new Set(context);
  const category = item.theme;
  return permit(ts).then(async allowed => {
    if (!allowed) return;
    const vocabulary = new SubtopicAnchors();
    vocabulary.remember(category,host,metadata);
    const terms = vocabulary.read(category);
    if (!terms.length) return;
    const anchorMatch = terms.filter(term=>prior.has(term)).length / terms.length;
    const anchors = await Promise.all(terms.map(digest));
    const features:RankFeatures = {score,interest,intent,quality,loading,freshness,exploration,
      negative,fatigue,liveBoost,hostNorm,anchorMatch,band,state,hour:new Date(ts).getHours()};
    return {sid,eventId,host,theme,ts,pExpose,ready:true as const,anchors,features};
  }).catch(()=>undefined);
}

export function finishRanking(ticket:RankTicket|undefined,label:string) {
  if (!ticket || !["strong_neg","weak_neg","pos","strong_pos"].includes(label)) return;
  void ticket.then(sample=>sample && window.playmateDesktop?.offerRanking?.({...sample,label})).catch(()=>{});
}
