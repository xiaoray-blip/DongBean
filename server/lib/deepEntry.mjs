import { isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";

// Avoid following calls to action that sign in, transact, change state or download files.
const AUTH = /\b(?:log\s*(?:in|out)|sign\s*(?:in|up|out)|register|registration|auth|oauth2?|sso|account|password|session|token|activate|verify|invite|callback)\b|登录|登陆|注册|授权|退出|注销|密码/i;
const BILLING = /\b(?:pricing|plans?|buy|order|cart|payment|pay|billing|checkout|subscribe|subscription|upgrade)\b|付款|购买|支付|充值|订单|订阅|续费|会员专享/i;
const ACTION = /\b(?:download|downloads|install|reset|delete|remove|unsubscribe|submit|send|upload|save|cancel)\b|下载|安装|删除|上传|提交|重置/i;
const INFO = /\b(?:contact|about|careers|blog|news|help|privacy|legal|polic(?:y|ies)|terms|license)\b|隐私|条款|协议|关于我们|联系我们/i;
const BOOKING = /\b(?:book|reserve|request|schedule|booking|appointment)\b.{0,48}\b(?:demo|trial|session|call|consultation)\b|\b(?:demo|trial)\s+(?:request|booking)\b|预约|申请试用|申请演示/i;
const INTERNAL_PATH = /\b(?:api|admin|redirect|settings)\b/i;
const ENTRY = /\b(?:play|playground|game|games|tool|tools|studio|edit|editor|demo|demos|example|examples|samples?|sandbox|try|launch|open|explore|start|started|preview|calculator|workspace|gallery|canvas|create|app|lab)\b|体验|试玩|尝试|在线使用|开始|创作|绘制|打开|进入|工作台|实验室|工具|演示|示例|预览|编辑|画布/i;
const WALL = /(?:please\s+)?(?:sign\s*in|log\s*in|register|subscribe|create an account)\s+(?:to|for|before)\b|(?:login|authentication|subscription|membership) required|请(?:先)?(?:登录|登陆|注册|订阅)|(?:登录|登陆|注册|订阅|付费)后|仅限会员|会员专享|访问受限/i;
// Keep in sync with canUpgradeHomepage in homeBrowseFeed.ts.
const HOME = /^\/(?:index\.html?|home|(?:en|zh|es|fr|de|it|ja|ko|pt|ru|ar|hi|nl|pl|tr|sv|th|vi|id|uk)(?:-[a-z]{2})?(?:\/(?:index\.html?|home))?)\/?$/i;

function skip(value) {
  return AUTH.test(value) || BILLING.test(value) || ACTION.test(value) || INFO.test(value) || BOOKING.test(value);
}

function words(value) {
  return value.normalize("NFKC").replace(/[-_./]+/g, " ");
}

// The scanner uses the same exclusions for form paths and control labels.
export function isRestrictedToolAction(value) {
  const text = words(value.replace(/([a-z])([A-Z])/g, "$1 $2"));
  return skip(text) || INTERNAL_PATH.test(text) ||
    /\b(?:search|lang|language|locale|localization|menu|navigation|currency|newsletter)\b|语言|語言|搜索|导航|切换地区/i.test(text);
}

// Also used by the caller on *each* redirect, before the next connection.
export function isDeepEntryUrl(href, parentHref) {
  if (typeof href !== "string" || href.length > 2048 || isPrivateOrLocalHost(href) || isBlockedHost(href)) return false;
  try {
    const url = new URL(href);
    const parent = new URL(parentHref);
    if (url.origin !== parent.origin || url.pathname === parent.pathname || url.search) return false;
    // Static path only. Avoid opaque query parameters and multiply encoded paths.
    const path = decodeURIComponent(url.pathname);
    if (path === "/" || HOME.test(path) || path.includes("//") || /[%\\?#;\x00-\x1f]/.test(path) || INTERNAL_PATH.test(words(path)) || skip(words(path))) return false;
    return !/\.[a-z0-9]{1,8}$/i.test(path) || /\.html?$/i.test(path);
  } catch {
    return false;
  }
}

// A long homepage is not a landing page by default. Require the same
// specific tool or example intent in both visible text and path.
const intents = [
  [/\b(?:play|playground|sandbox)\b/i, /\b(?:play|playground|sandbox)\b|在线试用|演练场|代码沙盒/i],
  [/\btry\b/i, /\btry\b|在线试用|立即体验/i],
  [/\bfiddle\b/i, /\b(?:fiddle|try (?:it )?(?:live|online|in (?:the )?browser))\b|在线运行/i],
  [/\bvisuali[sz](?:e|er|ation)\b/i, /\bvisuali[sz](?:e|er|ation|ing)\b|可视化/i],
  [/\bcompiler\b/i, /\b(?:compile|compiler)\b|编译器/i],
  [/\bsolver\b/i, /\b(?:solve|solver)\b|求解/i],
  [/\bgenerator\b/i, /\b(?:generate|generator)\b|生成器/i],
  [/\bsimulator\b/i, /\b(?:simulate|simulator)\b|模拟器/i],
  [/\bformatter\b/i, /\b(?:format|formatter)\b|格式化/i],
  [/\b(?:editor|edit|studio|canvas)\b/i, /\b(?:editor|edit|studio|canvas)\b|编辑器|画布|工作室/i],
  [/\bcalculator\b/i, /\bcalculator\b|计算器/i]
];
function intentRank(path, label) {
  if (intents.some(([pathPattern, labelPattern]) => pathPattern.test(path) && labelPattern.test(label))) return 3;
  // An example gallery is useful, but an interactive tool is more direct.
  return /\b(?:demos?|examples?|samples?)\b/i.test(path) &&
    /\b(?:demos?|examples?|samples?)\b|演示|示例/i.test(label) ? 2 : 0;
}

// Utility names can be a short heading above a description. Use the first
// visible fragment for evidence, but screen all labels for restricted actions.
const FORMATS = /^(?:pdf|docx?|txt|html|csv|json|xml|yaml|xlsx?|pptx?|png|webp|jpe?g|svg|gif|avif|mp[34]|wav|image|video|audio)$/;
const UTILITY = /\b(?:converter|picker|counter|timer|stopwatch|notepad|recorder|tuner|plotter|mixer|sequencer|sketchpad|whiteboard|metronome|piano|randomizer|scrambler|roller)$/;

// Shared by the anchor selector and the static control scanner.
export function fileOperation(pathname) {
  const leaf = pathname.replace(/\/+$/, "").split("/").at(-1).replace(/\.html?$/i, "");
  const key = words(leaf).toLowerCase();
  const pair = key.split(" to ");
  if (pair.length === 2 && pair.every(f => FORMATS.test(f))) {
    return { action: "convert", format: pair[0], output: pair[1] };
  }
  const match = /^(edit|compress|merge|split|crop|rotate|resize|convert) (\w+)$/.exec(key);
  return match && FORMATS.test(match[2]) ? { action: match[1], format: match[2] } : null;
}

// Specific operations with both a subject and an action outrank generic
// utility names. Both grades still require a control at the final URL.
function utilitySpecificity(pathname, label, parts) {
  if (/\b(?:docs?|support|tutorials?|forum|pricing|articles?|guides?|account|store|shop)\b/i.test(words(pathname))) return 0;
  const path = pathname.replace(/\/+$/, "").split("/");
  const key = words(path.at(-1).replace(/\.html?$/i, "")).trim().toLowerCase();
  const group = words(path.at(-2) || "").trim().toLowerCase();
  if (!key) return 0;
  const captions = new Set();
  for (const text of [label, parts[0]]) {
    if (!text || text.length > 64) continue;
    const name = text.trim().toLowerCase();
    captions.add(name);
    captions.add(name.replace(/^(?:(?:free|online|open|use) )+/, "").replace(/ online$/, ""));
  }

  // A pair of format badges must agree with the direction in the URL.
  const conversion = key.split(" to ");
  if (conversion.length === 2 && conversion.every(x => FORMATS.test(x))) {
    return Number(captions.has(key) || captions.has(key + " converter") ||
      conversion.every((format, i) => parts[i]?.toLowerCase() === format));
  }
  if (fileOperation(pathname)) return Number(captions.has(key));
  if (UTILITY.test(key)) {
    return Number(captions.has(key) || captions.has(group + " " + key) || captions.has(group.replace(/s$/, "") + " " + key));
  }
  // Some calculators file the operation under its subject, e.g. /dates/elapsed.
  if (/^(?:dates?|times?|lengths?|distances?|weights?|temperatures?|angles?)$/.test(group) &&
      /^(?:duration|elapsed|difference|interval|range|conversion|offset)$/.test(key)) {
    for (const caption of captions) {
      const tokens = caption.split(/[^a-z]+/).map(t => t.replace(/s$/, ""));
      if (tokens.includes("calculator") && tokens.includes(group.replace(/s$/, "")) && tokens.includes(key)) return 2;
    }
  }
  // Some randomization tools name only the object in the path.
  for (const caption of captions) {
    const object = /^(dice|coin|cards?|lists?|numbers?|words?|names?) (?:roller|randomizer|scrambler|picker|shuffler|flipper)$/.exec(caption);
    if (object && object[1].replace(/s$/, "") === key.replace(/s$/, "")) {
      return object[1] === key ? 1 : 0.5;
    }
  }
  return 0;
}

// With no local preference, use a neutral calculation as a tie-breaker.
// An exact subject in *both* label and path avoids a financial or medical
// calculator qualifying just because its description mentions percentages.
const GENERAL_MATH = /^(?:arithmetic|maths?|mathematics|algebra|geometry|scientific|graphing|trigonometry|matrix|statistics|probability|fractions?|ratios?|decimals?|integers?|percent(?:ages?)?|logarithm|binary|units?|length|distance|temperature|angle|volume|area) (?:calculator|converter)$/i;

function simpleDefault(pathname, label) {
  const leaf = pathname.replace(/\/+$/, "").split("/").at(-1).replace(/\.html?$/i, "");
  const key = words(leaf).toLowerCase();
  // Without a stated preference, favor a fixed conversion or compression
  // over an operation needing a selection, ordering, angle or crop region.
  const operation = fileOperation(pathname);
  if (operation?.output || operation?.action === "compress") return true;
  return GENERAL_MATH.test(key) && label.trim().toLowerCase() === key;
}

function isEntryHomepage(page) {
  const info = page?.discovery;
  if (!info || isPrivateOrLocalHost(page.href) || isBlockedHost(page.href)) return false;
  const url = new URL(page.href);
  return url.href === url.origin + url.pathname && (url.pathname === "/" || HOME.test(url.pathname)) &&
    Array.isArray(info.links) && Number.isInteger(info.textLength) && info.textLength >= 0 &&
    Number.isInteger(info.ctaCount) && info.ctaCount >= 0 && !page.frameRestricted;
}

function choices(page, anchors, allowed) {
  const shortPitch = (page.discovery.contentLength ?? page.discovery.textLength) < 400 && page.discovery.ctaCount >= 2;
  const terms = anchors.slice(0, 6).filter(a => typeof a === "string" && a.trim()).map(a => a.trim().toLowerCase());
  const scores = new Map();
  const bodyOrder = new Map();
  for (const link of page.discovery.links.slice(0, 256)) {
    if (link?.auxiliary || link?.incompleteLabel || !isDeepEntryUrl(link?.href, page.href)) continue;
    const url = new URL(link.href);
    url.hash = "";
    if (!allowed(url.href)) continue;
    const label = words(String(link.text || "").slice(0, 256));
    const accessible = words(String(link.ariaLabel || "").slice(0, 240));
    const parts = (link.parts ?? []).slice(0, 3).map(words);
    if ([label, accessible, words(link.screenText || ""), parts.join(" ")].some(skip)) continue;
    const pathname = decodeURIComponent(url.pathname);
    const path = words(pathname);
    // An "edit <format>" page belongs to the same file workflow as
    // rotate/crop. The generic editor rule must not waive its control check.
    const file = fileOperation(pathname);
    const match = file ? 0 : intentRank(path, label);
    // A short body card may lack the operation specified by the menu.
    // It can corroborate an already eligible URL but never create one.
    if (!link.menu && label.trim() && !bodyOrder.has(url.href)) bodyOrder.set(url.href, bodyOrder.size);
    const specificity = match ? 0 : utilitySpecificity(pathname, label || accessible, parts);
    const functional = specificity > 0;
    if ((!shortPitch || file) && !match && !functional) continue;
    // Prefer an explicit tool, then a utility with a corroborating name,
    // then example lists or a generic short landing-page CTA.
    const rank = match === 3 ? 4 : functional ? 3 : match || Number(ENTRY.test(label) || ENTRY.test(path));
    if (!rank) continue;
    const haystack = ((label || accessible) + " " + path).toLowerCase();
    const score = rank + 2 * terms.filter(a => haystack.includes(a)).length;
    const prior = scores.get(url.href);
    // A duplicate "Open" link must not waive a tool's control check.
    const general = !terms.length && simpleDefault(pathname, label || accessible);
    if (!prior || prior.rank < rank || (prior.rank === rank && prior.score < score)) {
      scores.set(url.href, { href: url.href, rank, score, functional, specificity, general });
    } else if (prior.rank === rank && prior.score === score && general) {
      prior.general = true;
    }
  }
  // Use the first visible content occurrence for ties. Moving an item
  // in the global navigation must not change the order of the body cards.
  return [...scores.values()].sort((a, b) =>
    b.score - a.score || b.rank - a.rank ||
    Number(bodyOrder.has(b.href)) - Number(bodyOrder.has(a.href)) ||
    b.specificity - a.specificity || Number(b.general) - Number(a.general) ||
    (bodyOrder.get(a.href) ?? bodyOrder.size) - (bodyOrder.get(b.href) ?? bodyOrder.size));
}

function entryIssue(page, choice) {
  if (page.frameRestricted || (page.status ?? 200) !== 200 || (page.statusCode ?? 200) !== 200) return "unavailable";
  const body = String(page.bodyText || "");
  const length = page.discovery?.contentLength ?? page.discovery?.textLength ?? Array.from(body.replace(/\s/g, "")).length;
  if (!Number.isInteger(length) || length < 300 || !body.trim()) return "short_body";
  const heading = [page.title, page.meta?.h1, page.meta?.ogTitle].filter(Boolean).join(" ");
  if (skip(words(heading))) return "restricted_action";
  // A tool may explicitly state that login is unnecessary. Remove only
  // that statement within a single field, never a wall in a different field.
  const description = String(page.meta?.description || "");
  const screenWall = text => page.discovery?.hasToolControl === true
    ? text.replace(/\bno\s+(?:(?:registration|sign[- ]?up)\s+or\s+)?(?:login|authentication|subscription|membership)\s+required\b/gi, "")
    : text;
  if (WALL.test([heading, screenWall(description), screenWall(body)].join(" "))) return "access_wall";
  if (choice.functional) {
    const path = href => new URL(href).pathname.replace(/\/+$/, "");
    if (path(page.href) !== path(choice.href)) return "changed_destination";
    if (page.discovery?.hasToolControl !== true) return "no_tool_control";
  }
  return null;
}

export function hasEntryCandidate(page, allowed) {
  return isEntryHomepage(page) && choices(page, [], allowed).length > 0;
}

// The injected probe owns robots, TLS, per-hop checks, timeouts and final content screening.
// Returning null keeps the original page in the caller's ordinary screening path.
export async function findDeepEntry(page, { probe, allowed, anchors = [], signal, onReject, onRanked }) {
  signal?.throwIfAborted();
  if (!isEntryHomepage(page)) return null;

  const ranked = choices(page, anchors, allowed);
  const candidates = ranked.slice(0, 2);
  // Diagnostic observers only see a frozen copy after the choices are fixed.
  onRanked?.(Object.freeze(ranked.map(choice => choice.href)));
  for (let i = 0; i < candidates.length; i++) {
    const choice = candidates[i];
    const { href } = choice;
    signal?.throwIfAborted();
    if (!allowed(href)) continue;
    let result;
    try {
      result = await probe(href);
    } catch (error) {
      signal?.throwIfAborted();
      // Only a fresh connection lost before TLS completed can spend the
      // second slot on the same choice. The caller still owns the job cap.
      if (i === 0 && error?.code === "ECONNRESET" && error.crawlPhase === "tls_handshake") {
        candidates[1] = choice;
      }
      continue;
    }
    signal?.throwIfAborted();
    if (!isDeepEntryUrl(result?.href, page.href) || !allowed(result.href)) continue;
    const issue = entryIssue(result, choice);
    if (!issue) return result;
    onReject?.(issue);
  }
  return null;
}
