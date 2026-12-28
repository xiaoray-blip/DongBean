// Only the launcher can tell which origins have been pinned. It supplies
// URL.origin after the dwell timer, never a title, document or navigation URL.
type Visit = { id: string; at: number; linked: boolean };
export type Habits = { version: 1; events: Visit[]; breakNext?: true };
const apps = new Set(["home", "study", "code", "lab", "physics", "room", "studio", "media", "play"]);
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const CAP = 120;
const RETAIN = 30 * DAY;
const GAP = 45 * MINUTE;
const DWELL = 5_000;

function validId(id: unknown): id is string {
  if (typeof id !== "string" || !id || id.length > 320) return false;
  if (apps.has(id)) return true;
  try {
    const u = new URL(id);
    return id === u.origin && (u.protocol === "https:" ||
      (u.protocol === "http:" && /^(localhost|127(\.\d+){3}|\[::1\])$/.test(u.hostname)));
  } catch { return false; }
}

export function emptyHabits(): Habits {
  return { version: 1, events: [] };
}

function bounded(events: Visit[], breakNext = false): Habits {
  const kept = events.slice(-CAP);
  if (kept[0]?.linked) kept[0] = { ...kept[0], linked: false };
  return breakNext && kept.length ? { version: 1, events: kept, breakNext: true }
    : { version: 1, events: kept };
}

export function restoreHabits(value: unknown): Habits {
  const raw = value as Partial<Habits> | null;
  if (raw?.version !== 1 || !Array.isArray(raw.events)) return emptyHabits();
  const now = Date.now();
  const events: Visit[] = [];
  let interrupted = false;
  for (const v of raw.events.slice(-CAP)) {
    const prev = events.at(-1);
    const at = Number.isSafeInteger(v?.at) ? Math.floor(v.at / 1000) * 1000 : NaN;
    if (!validId(v?.id) || !Number.isFinite(at) || at < now - RETAIN || at > now ||
        (prev && (at - prev.at < DWELL || (v.linked && prev.id === v.id && at - prev.at < GAP)))) {
      interrupted = true;
      continue;
    }
    const linked = !!prev && !interrupted && v.linked === true && at - prev.at < GAP;
    events.push({ id: v.id, at, linked });
    interrupted = false;
  }
  return bounded(events, interrupted || raw.breakNext === true);
}

export function learn(h: Habits, id: string, now: number): Habits {
  if (!validId(id) || !Number.isSafeInteger(now) || now < 0 || now > 8.64e15) return h;
  const at = Math.floor(now / 1000) * 1000;
  const prev = h.events.at(-1);
  if (prev && (at - prev.at < DWELL || (!h.breakNext && prev.id === id && at - prev.at < GAP))) return h;
  const linked = !!prev && !h.breakNext && at - prev.at < GAP;
  return bounded([...h.events.filter(v => at - v.at <= RETAIN), { id, at, linked }]);
}

export function forget(h: Habits, id: string): Habits {
  if (!h.events.some(v => v.id === id)) return h;
  const events: Visit[] = [];
  let cut = false;
  for (const v of h.events) {
    if (v.id === id) {
      cut = true;
    } else {
      // Removing B from A → B → C must never teach a new A → C link.
      events.push(cut ? { ...v, linked: false } : v);
      cut = false;
    }
  }
  return bounded(events, cut || h.breakNext);
}

// Seven-day half-life. The shorter recency term lets a newly discovered
// activity appear promptly without permanently displacing a regular one.
const weight = (age: number) => 2 ** (-age / (7 * DAY));
const period = (at: number) => Math.floor(new Date(at).getHours() / 6);
const recent = (h: Habits, now: number) => h.events.filter(v => v.at <= now && now - v.at <= RETAIN);

export function recommend(h: Habits, currentId?: string): { id: string; reason: string }[] {
  const now = Date.now();
  const slot = period(now);
  const visits = recent(h, now);
  const counts = new Map<string, { total: number; sameTime: number; follows: number; last: number }>();
  visits.forEach((v, i) => {
    if (v.id === currentId) return;
    const count = counts.get(v.id) ?? { total: 0, sameTime: 0, follows: 0, last: v.at };
    const w = weight(now - v.at);
    count.total += w;
    if (period(v.at) === slot) count.sameTime += w;
    if (i && v.linked && visits[i - 1].id === currentId) count.follows += w;
    count.last = v.at;
    counts.set(v.id, count);
  });
  return Array.from(counts, ([id, c]) => {
    const score = Math.log1p(c.total) + 0.75 * Math.log1p(c.sameTime) +
      1.8 * Math.log1p(c.follows) + 0.45 * 2 ** (-(now - c.last) / (2 * 60 * MINUTE));
    const reason = c.follows > 1 ? "用完当前应用后常打开" : c.follows > 0.25 ? "曾在当前应用之后打开" :
      c.sameTime > 1 ? "这个时段常用" : c.total > 1 ? "近期常用" : "最近用过";
    return { id, reason, score, last: c.last };
  }).sort((a, b) => b.score - a.score || b.last - a.last)
    .slice(0, 6).map(({ id, reason }) => ({ id, reason }));
}

export function suggestFlow(h: Habits): string[] {
  const now = Date.now();
  const visits = recent(h, now);
  const chains = new Map<string, { ids: string[]; count: number; score: number; last: number }>();
  for (let i = 0; i < visits.length; i++) {
    const ids = [visits[i].id];
    for (let j = i + 1; j < Math.min(i + 4, visits.length); j++) {
      const v = visits[j];
      if (!v.linked || ids.includes(v.id)) break;
      ids.push(v.id);
      const key = ids.join(" ");
      const chain = chains.get(key) ?? { ids: [...ids], count: 0, score: 0, last: -Infinity };
      // A burst of switching back and forth is not a recurring routine.
      if (visits[i].at - chain.last < 30_000) continue;
      chain.count++;
      chain.last = v.at;
      chain.score += weight(now - v.at) * (visits[i].linked ? 1 : 1.1) * (ids.length - 1);
      chains.set(key, chain);
    }
  }
  return Array.from(chains.values()).filter(c => c.count >= 2)
    .sort((a, b) => b.score - a.score || b.last - a.last)[0]?.ids ?? [];
}
