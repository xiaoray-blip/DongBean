// Offline replay. Only catalog metadata and synthetic behavior are used.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { hasEntryCandidate, isDeepEntryUrl } from "../server/lib/deepEntry.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const vite = await createServer({
  root, configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom"
});
after(() => vite.close());
const store = new Map();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value),
  removeItem: key => store.delete(key)
}});
globalThis.window = { location: { href:"file:///fixture/index.html" }, playmateDesktop: { isDesktop: true } };
const load = name => vite.ssrLoadModule("/src/lib/" + name + ".ts");
const { browsePredictor } = await load("browsePrediction");
const { defaultHomeBrowsePrefs, normalizeHomeBrowsePrefs, recordHomeBrowseReaction, isHostBlocked } =
  await load("homeBrowsePrefs");
const {
  buildHomeBrowseSlides, appendMoreHomeBrowseSlidesAsync, rerankBrowseTail, slideHostKey, homeBrowseSlideFromSeed,
  scoreBrowseSlide, chooseReadyBrowseIndex, injectBrowseCandidates, isBrowseSlideEligible
} = await load("homeBrowseFeed");
const { markBrowseHostShown } = await load("homeBrowseSitePool");
const now = Date.now();
function signal(prefs, theme, reaction, host, title, extra = {}, ms = 12000) {
  return recordHomeBrowseReaction(prefs, {
    theme, host, href: "https://" + host + "/", title, ...extra
  }, reaction, ms, now);
}

test("cold start, aging, short swipe noise and hard feedback boundaries", () => {
  const cold = defaultHomeBrowsePrefs();
  const base = buildHomeBrowseSlides(32, cold);
  assert.equal(rerankBrowseTail(base, cold, 2), base);
  let fast = cold;
  for (let i = 0; i < 100; i++) {
    fast = signal(fast, "music", "glance", i + ".test", "Sample " + i, {implicit: true}, 500);
  }
  assert.equal(fast.themeAffinity.music ?? 0.5, 0.5);
  assert.ok(Object.keys(fast.prediction.terms).length <= 160);
  assert.ok(browsePredictor(fast, now).affinity("music") < 0.5);
  assert.equal(browsePredictor(fast, now + 24 * 3600000).affinity("music"), 0.5);

  const liked = signal(cold, "music", "like", "radio.test", "Jazz radio");
  const blocked = signal(liked, "music", "block", "radio.test", "Jazz radio");
  const bounced = signal(blocked, "music", "like", "radio.test", "Jazz radio", {implicit:true});
  assert.equal(isHostBlocked(bounced, "radio.test"), true);
  assert.equal(bounced, blocked);
  assert.ok(!JSON.stringify(liked.prediction).includes("Jazz"), "do not store the title");
  assert.equal(cold.prediction, undefined, "immutable feedback and undo");
  const corrupt = normalizeHomeBrowsePrefs({ prediction: { at:now, themes: {music: [NaN, "x"]}, terms: null } });
  assert.equal(browsePredictor(corrupt, now).affinity("music"), 0.5);
});

test("subtopics, changes of intent and persistence across restarts", () => {
  let prefs = defaultHomeBrowsePrefs();
  prefs.themeAffinity.dev = 0.84;
  prefs = signal(prefs, "music", "like", "first.test", "Indie jazz radio");
  prefs = signal(prefs, "music", "linger", "next.test", "Jazz piano", {implicit:true, bookmarked:true});
  prefs = signal(prefs, "music", "dislike", "avoid.test", "Talk podcast");
  const model = browsePredictor(normalizeHomeBrowsePrefs(JSON.parse(JSON.stringify(prefs))), now);
  assert.ok(model.detail("Jazz guitar") > model.detail("Pop hits"));
  assert.ok(model.detail("Talk show") < model.detail("Pop hits"));
  assert.ok(model.detail("Jazz guitar") > 0);
  const history = ["a", "b"].map(k => ({id:k, href:"https://" + k + ".test/", theme:"dev", title:"Docs"}));
  const free = ["Talk podcast", "Pop news", "Jazz guitar", "Jazz piano"].map((title,i) =>
    ({id:String(i), href:"https://music" + i + ".test/", theme:"music", title}));
  const ordered = rerankBrowseTail([...history, ...free], prefs, history.length);
  assert.deepEqual(ordered.slice(0,2), history);
  assert.match(ordered[2].title, /Jazz/);
  assert.ok(ordered.findIndex(x => x.title === "Talk podcast") > 2);

  const changed = signal(prefs, "music", "like", "third.test", "Jazz classics");
  assert.ok(browsePredictor(changed, now).affinity("music") > browsePredictor(changed, now).affinity("dev"));
  assert.equal(browsePredictor(changed, now + 24*3600000).affinity("music"), changed.themeAffinity.music);
});

test("repeated themes leave room for discovery, with a fixed work limit per update", () => {
  const prefs = signal(defaultHomeBrowsePrefs(), "dev", "like", "python.test", "Python handbook");
  const input = Array.from({length:45}, (_,i) => ({
    id:String(i), theme:i%6 === 0 ? "game" : "dev",
    title:i%6 === 0 ? "Play games" : "Python docs", href:"https://p" + i + ".test/"
  }));
  const ranked = rerankBrowseTail(input, prefs, 1);
  assert.equal(ranked[0], input[0]);
  assert.equal(ranked[1].theme, "dev");
  assert.ok(ranked.slice(1,5).some(x => x.theme === "game"));
  assert.deepEqual(ranked.slice(21), input.slice(21));
});

test("fallback honors explicit theme allow-list, site blocks and cooldowns", () => {
  const prefs = defaultHomeBrowsePrefs();
  const allowedThemes = new Set(["music"]);
  const sites = buildHomeBrowseSlides(512, prefs, {allowedThemes});
  assert.ok(sites.length >= 3 && sites.length < 18, "a small theme must exercise refill");
  prefs.hostBlockedAt[slideHostKey(sites[0])] = now;
  prefs.hostCooldownUntil[slideHostKey(sites[1])] = now + 60000;
  const allowed = buildHomeBrowseSlides(512, prefs, {allowedThemes});
  assert.ok(allowed.length > 0);
  assert.ok(allowed.every(s => s.theme === "music"));
  assert.ok(allowed.every(s => s.href !== sites[0].href && s.href !== sites[1].href));
});

test("refill honors the latest rejection even when it was previously a top candidate", async () => {
  const prefs = defaultHomeBrowsePrefs();
  const first = buildHomeBrowseSlides(777, prefs);
  const original = await appendMoreHomeBrowseSlidesAsync(first, 888, prefs);
  assert.ok(original.slides.length >= 10);
  const excluded = new Set(original.slides.slice(0, 5).map(slideHostKey));
  const updated = normalizeHomeBrowsePrefs(prefs);
  for (const host of excluded) updated.hostBlockedAt[host] = now;
  const refill = await appendMoreHomeBrowseSlidesAsync(first, 888, updated);
  assert.ok(refill.slides.length >= 10);
  const all = [...first, ...refill.slides].map(slideHostKey);
  assert.ok(all.every(host => !excluded.has(host)));
  assert.equal(new Set(all).size, all.length);
});

function site(id, theme, qualityScore = 0.88, details = {}) {
  return { id, title:id, href:"https://" + id + ".test/", theme, qualityScore, ...details };
}
const slide = (id, theme, quality, details) => homeBrowseSlideFromSeed(site(id, theme, quality, details), 0);

test("13 core, 4 adjacent, 3 discovery when all three bands have supply", async () => {
  const prefs = defaultHomeBrowsePrefs();
  prefs.themeAffinity = {dev:0.9, music:0.87, game:0.86};
  const first = buildHomeBrowseSlides(151, prefs);
  const next = await appendMoreHomeBrowseSlidesAsync(first, 713, prefs);
  assert.equal(next.slides.length, 20);
  for (const window of [[...first, ...next.slides].slice(0,20), next.slides]) {
    const bands = window.map(item => scoreBrowseSlide(item, prefs).band);
    assert.deepEqual(["core","adjacent","explore"].map(b => bands.filter(x => x === b).length), [13,4,3]);
  }
  assert.equal(scoreBrowseSlide(slide("documentation","learn"),prefs).band,"adjacent");
  assert.equal(scoreBrowseSlide(slide("regional","food"),prefs).band,"explore");
});

test("a like fills the first free slot and moves discovery one place without taking its quota", () => {
  const prefs = signal(defaultHomeBrowsePrefs(), "dev", "like", "b.test", "TypeScript handbook");
  const source = ["travel", "dev", "music", "sports", "food", "pet", "life", "news", "tool", "dev",
    "map", "learn", "design", "dev", "fitness", "science", "dev"].map((theme,i) =>
    slide(String.fromCharCode(97 + i), theme, 0.9, {title:theme === "dev" ? "TypeScript handbook" : "Article"}));
  const normal = injectBrowseCandidates(source, [], prefs, 4);
  assert.equal(scoreBrowseSlide(normal[4], prefs).band, "explore");
  const boosted = injectBrowseCandidates(source, [], prefs, 4, { likedTheme: "dev" });
  assert.deepEqual(boosted.slice(0,4), source.slice(0,4));
  assert.equal(boosted[4].theme, "dev");
  assert.equal(scoreBrowseSlide(boosted[5], prefs).band, "explore");
  assert.deepEqual(boosted.map(s => s.id).sort(), source.map(s => s.id).sort());
});

test("host affinity keeps the negative scale while rewarding positive preferences", () => {
  const item = slide("affinity", "dev", 0.9);
  const host = slideHostKey(item);
  function rate(value, blocked = false) {
    const prefs = defaultHomeBrowsePrefs();
    if (value != null) prefs.hostAffinity[host] = value;
    if (blocked) prefs.hostBlockedAt[host] = now;
    return scoreBrowseSlide(item, prefs, {current:true});
  }
  const neutral = rate(0.5);
  assert.deepEqual(rate(), neutral);
  for (let n = 8; n <= 50; n++) {
    const value = n / 100;
    const before = Math.round((0.5 - value) * 32);
    assert.equal(rate(value).negative, before, "legacy penalty for " + value);
    assert.equal(rate(value).interest, neutral.interest);
  }
  assert.deepEqual([0.08, 0.5, 1, 1.35].map(v => rate(v).interest), [50, 50, 57, 62]);
  const values = Array.from({length:128}, (_, i) => rate((i + 8) / 100));
  for (let i = 1; i < values.length; i++) assert.ok(values[i].score >= values[i-1].score);
  assert.ok(rate(1.35).score > rate(1).score && rate(1).score > neutral.score);
  assert.equal(rate(1.35).negative, 0);
  assert.equal(rate(1.35, true).eligible, false);
  assert.equal(rate(0.08).eligible, false);
});

test("quality boundaries, score formula, explicit terms and freshness", () => {
  const prefs = signal(defaultHomeBrowsePrefs(), "dev", "like", "old.test", "Python");
  for (const [q, grade] of [[0.9,"S"], [80,"A"], [0.70,"B"], [0.60,"C"], [0.59,"D"]]) {
    const item = slide("numeric", "dev", q);
    const points = scoreBrowseSlide(item, prefs);
    assert.equal(points.grade,grade);
    const sum = points.interest * 0.35 + points.intent * 0.20 + points.quality * 0.15 +
      points.loading * 0.15 + points.freshness * 0.10 + points.exploration * 0.05 - points.negative - points.fatigue;
    assert.equal(points.score,Math.round(sum));
    assert.equal(points.eligible, grade !== "D");
    assert.equal(isBrowseSlideEligible(item,prefs,{pressure:true}), grade !== "D" && grade !== "C");
  }
  const tagged = slide("tagged","dev",0.9,{tags:["Python"]});
  const plain = slide("plain","dev",0.9);
  assert.ok(scoreBrowseSlide(tagged,prefs).intent > scoreBrowseSlide(plain,prefs).intent);
  const measured = scoreBrowseSlide(tagged, prefs);
  markBrowseHostShown(tagged.href);
  const stale = scoreBrowseSlide(tagged,prefs);
  assert.ok(stale.score < measured.score);
  assert.equal(scoreBrowseSlide(tagged,prefs,{current:true}).score,measured.score);
});

test("live candidates respect exclusions, protected history, stable IDs and pressure", () => {
  const prefs = signal(defaultHomeBrowsePrefs(), "dev", "like", "example.test", "Python");
  markBrowseHostShown("https://old.test/");
  prefs.hostBlockedAt["denied.test"] = now;
  prefs.hostCooldownUntil["cooldown.test"] = now + 30000;
  prefs.themeAffinity.music = 0.09;
  const base = [slide("current","game"),slide("reserved","dev"),slide("warm","tool"),
    slide("more","food"),slide("unrelated","music")];
  const seeds = [
    site("live","dev",0.94,{tags:["Python"]}),site("denied","dev"),site("reserved","dev"),
    site("excluded","tool"),site("weak","dev",0.62),site("cooldown","dev"),site("unwanted","music"),
    site("wrong","food"),site("old","dev"),site("untested","dev",null),site("live","dev",0.7),
    site("seen","dev"), site("ignored","dev",0.9,{href:"http://ignored.test/"})
  ];
  const options = {pressure:true, blockedThemes:new Set(["tool"]), seenHosts:new Set(["seen.test"])};
  const ranked = injectBrowseCandidates(base,seeds,prefs,3,options);
  assert.deepEqual(ranked.slice(0,3),base.slice(0,3));
  assert.equal(ranked.length,base.length+1);
  assert.equal(ranked[3].origin,"live");
  assert.equal(ranked[3].qualityScore,0.94);
  assert.equal(injectBrowseCandidates(base,seeds.slice().reverse(),prefs,3,options)[3].id,ranked[3].id);
  assert.equal(injectBrowseCandidates(ranked,seeds,prefs,4,options).length, ranked.length);
  assert.deepEqual(injectBrowseCandidates(ranked,[],prefs,4,options).slice(0,4),ranked.slice(0,4));
  const restricted = injectBrowseCandidates(base,seeds,prefs,3,{ ...options, allowedThemes:new Set(["pet"]) });
  assert.equal(restricted.length, base.length);
  assert.equal(chooseReadyBrowseIndex(ranked,[4,3],prefs),3);
  assert.equal(chooseReadyBrowseIndex(ranked,[4],prefs),4,"never pick an unready matching guest");
  assert.equal(chooseReadyBrowseIndex([slide("low","dev",0.65)],[0],prefs,{pressure:true}),null);
});

test("synthetic replay on the real built-in pool, the first seven sites stay locked", () => {
  // Each profile has three long-term interests. Vote on the first site and then
  // count same-topic recommendations in the next four *movable* positions.
  const groups = [["dev","music","game"], ["video","anime","music"], ["ai","dev","tool"], ["music","game","ai"]];
  let before = 0, after = 0, trials = 0;
  const targets = new Set();
  for (const group of groups) {
    for (let seed = 1; seed <= 12; seed++) {
      const prefs = defaultHomeBrowsePrefs();
      prefs.themeAffinity = Object.fromEntries(group.map(theme => [theme, 0.66]));
      const batch = buildHomeBrowseSlides(101 * seed, prefs);
      assert.ok(batch.length >= 11);
      const item = batch[0];
      const target = item.theme;
      targets.add(target);
      const updated = signal(prefs, target, "like", slideHostKey(item), item.title, { blurb:item.blurb });
      const ranked = rerankBrowseTail(batch, updated, 7);
      assert.deepEqual(ranked.slice(0,7), batch.slice(0,7));
      assert.deepEqual(ranked.map(s => s.id).sort(), batch.map(s => s.id).sort());
      assert.equal(new Set(ranked.map(slideHostKey)).size, ranked.length);
      const hits = list => list.slice(7,11).filter(s => s.theme === target).length;
      before += hits(batch);
      after += hits(ranked);
      trials++;
    }
  }
  console.log(JSON.stringify({ metric: "sameThemeInFirst4Movable", trials, targets: [...targets],
    positions: trials * 4, unchangedOrder: before, personalizedOrder: after }));
  assert.ok(targets.size >= 3);
  assert.ok(after > before);
});

test("only a verified same-origin entry can replace an untouched homepage in the movable tail", () => {
  const prefs = defaultHomeBrowsePrefs();
  const list = [slide("active", "dev"), slide("warm", "dev"), slide("editor", "dev")];
  const options = { seenHosts: new Set(["active.test", "warm.test", "editor.test"]) };
  const entry = id => site(id, "dev", 0.95, {href: "https://" + id + ".test/demo", directEntry: true});
  const run = (seed, input = list) => injectBrowseCandidates(input, [seed], prefs, 2, options);
  const ranked = run(entry("editor"));
  assert.deepEqual(ranked.slice(0, 2), list.slice(0, 2));
  assert.equal(ranked.length, list.length);
  assert.equal(ranked[2].href, entry("editor").href);
  assert.equal(ranked[2].openHref, entry("editor").href);
  assert.equal(list[2].href, "https://editor.test/");
  assert.deepEqual(run(entry("active")), list);
  assert.deepEqual(run(entry("warm")), list);
  assert.deepEqual(run({ ...entry("editor"), directEntry: false }), list);
  assert.deepEqual(run({ ...entry("editor"), href: "https://www.editor.test/demo" }), list);
  assert.deepEqual(run({ ...entry("editor"), href: "https://editor.test/play" }, ranked), ranked);
  prefs.hostBlockedAt["editor.test"] = now;
  assert.deepEqual(run(entry("editor")), list);
});

test("discovery and feed agree on which static landing pages can be upgraded", () => {
  const base = "https://localized.test";
  const candidate = site("localized", "dev", 0.95, { href: base + "/editor", directEntry: true });
  const cases = [
    [true, ["/", "/index.htm", "/INDEX.HTML/", "/home", "/en", "/en/", "/pt-BR", "/zh-CN/home/",
      "/ja/INDEX.htm", "/fr-ca/index.HTML", "/uk/index.html/", "/HOME/"]],
    [false, ["//", "/en//", "/zh-CN//index.htm", "/index.html//", "/go", "/ui/", "/js/home",
      "/article", "/tools/editor", "/game/index.htm", "/en/examples/", "/en-us/home/more",
      "/?", "/#", "/index.html?from=menu", "/zh-CN/#section", "/fr?", "/fr#"]]
  ];
  for (const [expected, paths] of cases) {
    for (const path of paths) {
      const href = base + path;
      const parent = { href, discovery: { textLength: 600, ctaCount: 0,
        links: [{ href: candidate.href, text: "Open editor" }] } };
      const previous = slide("localized", "dev", 0.9, { href });
      const [next] = injectBrowseCandidates([previous], [candidate], defaultHomeBrowsePrefs(), 0);
      assert.equal(next.href, expected ? candidate.href : href, "feed " + path);
      assert.equal(next.openHref, next.href, "external destination " + path);
      assert.equal(hasEntryCandidate(parent, () => true), expected, "discovery " + path);
      if (expected) assert.equal(isDeepEntryUrl(href, base + "/en/"), false, "home as child " + path);
    }
  }
});

test("localized upgrades preserve the active page, protected tail, history and original origin", () => {
  const base = "https://translated.test";
  const previous = slide("translated", "dev", 0.9, { href: base + "/en/index.html" });
  const seed = site("translated", "dev", 0.95, { href: base + "/play", directEntry: true });
  const prefs = defaultHomeBrowsePrefs();
  const run = (extra = {}, options = {}, start = 0, item = previous) =>
    injectBrowseCandidates([item], [{ ...seed, ...extra }], prefs, start, options)[0];
  assert.equal(run().href, seed.href);
  assert.equal(run({}, {}, 1), previous);
  assert.equal(run({ directEntry: false }), previous);
  assert.equal(run({ qualityScore: 0.69 }), previous);
  assert.equal(run({}, { seenHrefs: new Set([seed.href]) }), previous);
  for (const href of ["https://www.translated.test/play", "https://person@translated.test/play",
    base + "/en/", base + "/home", base + "/index.htm", base + "/play?", base + "/play#",
    base + "/play?q=1", base + "/play#open", base + "//play"]) {
    assert.equal(run({ href }), previous, href);
  }
  const substitute = { ...previous, openHref: "https://different.test/" };
  assert.equal(run({}, {}, 0, substitute), substitute);
  prefs.hostLastAt["translated.test"] = now;
  assert.equal(run(), previous);
  delete prefs.hostLastAt["translated.test"];
  prefs.hostBlockedAt["translated.test"] = now;
  assert.equal(run(), previous);
});
