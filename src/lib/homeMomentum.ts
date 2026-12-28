import type { MomentumPlan } from "./momentumState";
import type { HomeBrowsePrefs } from "./homeBrowsePrefs";
import { chooseReadyBrowseIndex, isBrowseSlideEligible, scoreBrowseSlide, type BrowseRankOptions, type HomeBrowseSlide } from "./homeBrowseFeed";
import { interestFloorWaitMs } from "./interestFloor";

export type Selection = {index:number|null; independent:boolean};
export function planReady(
  slides: HomeBrowseSlide[], ready: number[], prefs: HomeBrowsePrefs, options: BrowseRankOptions,
  originalPool: readonly HomeBrowseSlide[], plan: MomentumPlan, afterHold = false
): Selection {
  if (plan.independent) {
    const readyItems = new Set(ready.map(index => slides[index]));
    const match = originalPool.find(item => readyItems.has(item) && isBrowseSlideEligible(item,prefs,options));
    if (match) return {index:slides.indexOf(match),independent:true};
  }
  // If we waited for a stronger page, a band preference alone cannot put
  // the weak page ahead of it again once both are actually ready.
  if (afterHold && ready.length > 1) {
    const stronger = ready.filter(index => {
      const item = slides[index];
      if (!item) return false;
      const rating = scoreBrowseSlide(item,prefs,options);
      return rating.eligible && rating.score >= 60;
    });
    if (stronger.length) ready = stronger;
  }
  const index = chooseReadyBrowseIndex(slides,ready,prefs,{ ...options, plan });
  return {index,independent:false};
}

type Preloads = {
  preloadProgress(href:string, query:string, key:string):number|null;
  isPreloadReady(href:string, query:string):boolean;
};

// The only optional wait is for a materially stronger, nearly usable guest.
// A provisional readiness event or an estimated network percentage is insufficient.
export function recommendedHold(
  frame: Preloads, sites: HomeBrowseSlide[], prefs: HomeBrowsePrefs, options: BrowseRankOptions
) {
  const ready: number[] = [];
  const pending: {score:number;progress:number}[] = [];
  const hosts = new Set<string>();
  for (const site of sites) {
    if (hosts.has(site.href)) continue;
    hosts.add(site.href);
    const warmed = frame.isPreloadReady(site.href, site.query);
    const progress = warmed ? null : frame.preloadProgress(site.href, site.query, site.id);
    if (!warmed && progress == null) continue;
    const rating = scoreBrowseSlide(site,prefs,options);
    if (!rating.eligible) continue;
    if (warmed) ready.push(rating.score);
    else if (progress != null) pending.push({score:rating.score,progress});
  }
  const env = import.meta.env;
  return interestFloorWaitMs(ready,pending,{
    enabled:env.VITE_INTEREST_FLOOR !== "0",
    threshold:Number(env.VITE_INTEREST_THRESHOLD ?? 42),
    maxWaitMs:Number(env.VITE_INTEREST_WAIT_MS ?? 2500)
  });
}

export class WaitBudget {
  private hold?: {ticket:symbol;start:number;deadline:number};
  private delays:number[] = [];
  private disabled = false;
  private finished?: symbol;

  remaining(ticket:symbol,now:number,requested:number) {
    if (ticket === this.finished || this.disabled || !Number.isFinite(requested) || requested <= 0) return 0;
    if (this.hold?.ticket !== ticket) {
      this.hold = {ticket,start:now,deadline:now + Math.min(2500,requested)};
    }
    return Math.max(0,this.hold.deadline - now);
  }

  end(ticket:symbol,now:number) {
    if (this.hold?.ticket !== ticket) return;
    this.delays.push(Math.max(0, now - this.hold.start));
    this.finished = ticket;
    this.hold = undefined;
    if (this.delays.length < 20) return;
    // Guard the added hold time separately from renderer and network time.
    // Stop waiting for this session if its rolling p95 exceeds 150 ms.
    if (this.delays.slice().sort((a,b)=>a-b)[18]! > 150) this.disabled = true;
    this.delays.shift();
  }
}
