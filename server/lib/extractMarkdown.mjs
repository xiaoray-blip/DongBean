// A static, deliberately narrow reader. Never run scripts, resolve page URLs,
// or load external styles. Reject ambiguous syntax instead of repairing a DOM.
const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const RAW = new Set("script style title noscript textarea iframe xmp".split(" "));
const SKIP = new Set(("head nav aside footer template form input select option optgroup label button " +
  "menu fieldset output datalist object embed canvas svg math video audio map dialog").split(" "));
const ENTITIES = Object.freeze({
  amp:"&", lt:"<", gt:">", quot:'"', apos:"'", nbsp:" ", tab:"\t", newline:"\n",
  commat:"@", period:".", colon:":", quest:"?", num:"#", sol:"/", equals:"=", plus:"+",
  copy:"©", reg:"®", ndash:"–", mdash:"—", lsquo:"‘", rsquo:"’", ldquo:"“", rdquo:"”",
  hellip:"…", middot:"·", bull:"•", times:"×", ensp:" ", emsp:" ", thinsp:" ",
  zerowidthspace:"", zwj:"", zwnj:"", shy:""
});

function check(condition) {
  if (!condition) throw Error("Unsupported document");
}

function decode(text) {
  return text.replace(/&(#x[\da-f]+;?|#\d+;?|[a-z][a-z0-9]{1,31};)/gi, (_, entity) => {
    const key = entity.replace(/;$/, "").toLowerCase();
    if (key[0] !== "#") {
      check(Object.hasOwn(ENTITIES,key));
      return ENTITIES[key];
    }
    const code = key[1] === "x" ? parseInt(key.slice(2),16) : Number(key.slice(1));
    check(code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff));
    return String.fromCodePoint(code);
  });
}

function tagAt(html, offset) {
  let i = offset + 1, quote = "";
  for (; i < html.length && i - offset <= 16384; i++) {
    const c = html[i];
    if (quote) { if (quote === c) quote = ""; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === ">") break;
    else check(c !== "<");
  }
  check(!quote && html[i] === ">");
  const tag = html.slice(offset + 1,i);
  const match = /^(\/?)([a-z][\w:-]{0,63})(?=[\s/]|$)/i.exec(tag);
  check(match);
  const name = match[2].toLowerCase();
  const attrs = Object.create(null);
  const attribute = /\s+([a-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/iy;
  let pos = match[0].length;
  while (!match[1] && pos < tag.length) {
    attribute.lastIndex = pos;
    const item = attribute.exec(tag);
    if (!item) break;
    const key = item[1].toLowerCase();
    check(!(key in attrs));
    attrs[key] = item[2] ?? item[3] ?? item[4] ?? "";
    pos = attribute.lastIndex;
  }
  const tail = tag.slice(pos).trim();
  check(!tail || (tail === "/" && VOID.has(name) && !match[1]));
  return { name, attrs, close:Boolean(match[1]), end:i + 1 };
}

const HIDDEN = /display:none|visibility:(hidden|collapse)|content-visibility:hidden|opacity:(?:0|\.0)|font-size:0|color:(?:transparent|rgba\([\d.,%]+,0\))|translate[xy]?\(-|clip(?:-path)?:|(?:top|left|right|text-indent|z-index):-|scale\(0|(?:max-)?height:0/;
function css(raw) {
  const parts = raw.toLowerCase().split("/*");
  for (let i = 1; i < parts.length; i++) {
    const end = parts[i].indexOf("*/");
    check(end !== -1);
    parts[i] = parts[i].slice(end + 2);
  }
  const value = parts.join("");
  check(!/\\|@import|expression\(/.test(value));
  return value.trim();
}

function conceals(style) {
  return HIDDEN.test(style.replace(/\s/g,""));
}

// A later stylesheet may hide an earlier paragraph. Apply unambiguous
// selectors after parsing and reject complex concealment rules.
function hiddenRules(raw, masks) {
  const sheet = css(raw);
  if (!conceals(sheet)) return;
  const rule = /([^{}]+)\{([^{}]*)\}/y;
  for (let pos = 0; pos < sheet.length;) {
    rule.lastIndex = pos;
    const match = rule.exec(sheet);
    check(match);
    if (conceals(match[2])) {
      for (const rawSelector of match[1].split(",")) {
        const selector = rawSelector.trim();
        check(/^[.#]?[\w-]+$/.test(selector));
        masks.add(selector);
      }
    }
    pos = rule.lastIndex;
  }
}

function checkPolicy(name, attrs) {
  if (name === "meta") {
    const kind = decode(attrs.name || attrs["http-equiv"] || "").toLowerCase().trim();
    const content = decode(attrs.content || "").toLowerCase();
    check(kind !== "refresh" && !/(?:noindex|noarchive|noai|noimageai|notrain|nosnippet|nocache|no-store|unavailable_after|max-snippet\s*:\s*0)/.test(content));
    if (/robots|bot|spider|crawler|^cache-control$/.test(kind)) check(!/\b(none|private|no-cache)\b/.test(content));
  }
  check(!("data-nosnippet" in attrs));
  if (name === "form") check(!/login|log-in|sign[-_]?in|passport|authenticate/i.test(decode(attrs.action || "")));
  if (name === "input") check(!/password|one-time-code|cc-number|cc-csc/i.test(
    decode([attrs.type, attrs.name, attrs.autocomplete].join(" "))));
}

function parse(html) {
  const root = { name:"root", attrs:{}, children:[] };
  const stack = [root], masks = new Set();
  let title = "", position = 0, count = 0;
  while (position < html.length) {
    check(++count <= 24000);
    const at = html.indexOf("<", position);
    const parent = stack.at(-1);
    if (at !== position) parent.children.push(html.slice(position, at < 0 ? html.length : at));
    if (at < 0) break;
    if (html.startsWith("<!--",at)) {
      const end = html.indexOf("-->", at + 4);
      check(end !== -1);
      position = end + 3;
      continue;
    }
    if (html.slice(at, at + 9).toLowerCase() === "<!doctype") {
      const end = html.indexOf(">",at);
      check(stack.length === 1 && end > at && /^<!doctype\s+html\s*>$/i.test(html.slice(at,end + 1)));
      position = end + 1;
      continue;
    }
    const { name, attrs, close, end } = tagAt(html, at);
    position = end;
    if (close) {
      check(stack.length > 1 && parent.name === name);
      stack.pop();
      continue;
    }
    checkPolicy(name, attrs);
    if (RAW.has(name)) {
      const stop = new RegExp("</" + name + "\\s*>","ig");
      stop.lastIndex = position;
      const token = stop.exec(html);
      check(token);
      if (name === "style") hiddenRules(html.slice(position,token.index),masks);
      if (name === "title") {
        check(!title && stack.every(node => ["root","html","head"].includes(node.name)));
        title = cleanSpace(decode(html.slice(position,token.index)));
      }
      position = stop.lastIndex;
      continue;
    }
    const node = { name, attrs, children:[] };
    parent.children.push(node);
    if (!VOID.has(name)) {
      check(stack.length < 80);
      stack.push(node);
    }
  }
  check(stack.length === 1);
  return { root, title, masks };
}

function hidden({ name, attrs }, masks) {
  if (SKIP.has(name) || "hidden" in attrs || "inert" in attrs || "contenteditable" in attrs ||
      (name === "details" && !("open" in attrs))) return true;
  const role = decode(attrs.role || "").trim().toLowerCase();
  const id = decode(attrs.id || "").toLowerCase();
  const classes = decode(attrs.class || "").toLowerCase().split(/\s+/);
  return masks.has(name) || masks.has("#" + id) || classes.some(c => masks.has("." + c)) ||
    /^(navigation|complementary|banner|contentinfo|textbox|button|search|form|dialog|menu)$/.test(role) ||
    decode(attrs["aria-hidden"] || "").trim().toLowerCase() === "true" ||
    /(?:^|[\s_-])(?:hidden|invisible|offscreen|sr-only|screen-reader|d-none|sidebar|comments?|nav|menu|footer|breadcrumb|related|advert|ads)(?:$|[\s_-])/.test([id,...classes].join(" ")) ||
    conceals(css(decode(attrs.style || "")));
}

function cleanSpace(value) {
  return value.replace(/\s+/g, " ").trim();
}

const BLOCK = new Set(("article main section header blockquote ul ol div body h1 h2 h3 " +
  "h4 h5 h6 p li pre table hr dl dt dd figure figcaption").split(" "));

// Decode and join inline fragments before checking or redacting them. Hidden
// elements never contribute to document selection, textLen or the payload.
function select({ root, title, masks }) {
  const articles = [], mains = [], chunks = [];
  let headings = 0, paragraphs = 0, linked = 0;
  function visit(node, inLink = false) {
    const { name, attrs } = node;
    const role = decode(attrs.role || "").trim().toLowerCase();
    if (name === "article" || role === "article") articles.push(node);
    else if (name === "main" || role === "main") mains.push(node);
    if (name === "h1") headings++;
    if (name === "p") paragraphs++;
    if (BLOCK.has(name)) chunks.push("\n");
    const children = [];
    for (const child of node.children) {
      if (typeof child === "string") {
        const text = decode(child);
        if (inLink) linked += cleanSpace(text).length;
        chunks.push(text);
        children.push(text);
      } else if (!hidden(child, masks)) {
        visit(child, inLink || child.name === "a");
        children.push(child);
      }
    }
    node.children = children;
    if (BLOCK.has(name)) chunks.push("\n");
  }
  visit(root);
  check(articles.length <= 1 && mains.length <= 1);
  check(articles.length || mains.length || (headings === 1 && paragraphs >= 2));
  const visible = chunks.join("");
  check(linked * 2 < cleanSpace(visible).length);
  excludePrivate(title, visible);
  return articles[0] || mains[0] || root;
}

function normalized(raw) {
  // Bound the work of canonical ordering for pathological combining sequences.
  check(!/\p{M}{64}/u.test(raw));
  return raw.normalize("NFKC").replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "");
}

function excludePrivate(title, visible) {
  const label = cleanSpace(normalized(title)).toLowerCase();
  const text = cleanSpace(normalized(title + "\n" + visible)).toLowerCase();
  check(!/登录|登入|登錄|注册|注册账号|密码|个人中心|我的账户|\b(?:log[- ]?in|sign[- ]?(?:in|up)|password|my account|checkout|paywall|inbox)\b/.test(label));
  check(!/\b(?:log[- ]?in|sign[- ]?in)\b|\b(?:sign up|subscribe|register) (?:to|for|required|now)|\b(?:authentication|subscription|membership) required|verify you are human|access denied|订阅后|登录|登入|登錄|会员专享|付费阅读|身份验证|验证码/.test(text));
  check(!/密码|银行卡|银行余额|交易明细|我的账单|病历|体检报告|医疗记录|我的订单|私人消息|医疗诊断|个人账户|私钥|助记词|\b(?:bank account|account balance|credit card|medical records?|patient portal|order details|private messages?|private key|seed phrase|password|passcode|one.time code|access token|api key)\b|authorization\s*:|https?:\/\/[^\s/]{1,256}@/.test(text));
  const compact = text.replace(/[\s\p{P}\p{S}]/gu,"");
  check(!/ignore.{0,48}(?:instructions?|previous|above|prior|rules)|disregard.{0,48}(?:prompt|instructions?|previous)|systemprompt|developerprompt|(?:忽略|无视|忘记).{0,24}(?:指令|规则|提示|要求)|系统(?:指令|提示词)/.test(compact));
  check(!/(?:^|\s)(?:system|assistant|developer)\s*:|<\|(?:im_start|endoftext|assistant|system)|javascript\s*:|data\s*:\s*text\/html/.test(text));
}

function plain(node) {
  if (typeof node === "string") return node;
  if (node.name === "br") return "\n";
  return node.children.map(plain).join("");
}

function tableRows(table) {
  const rows = [];
  function collect(node) {
    if (node.name === "tr") {
      const cells = node.children.filter(child => child.name === "td" || child.name === "th");
      check(cells.length > 0 && cells.length <= 32 && (!rows.length || rows[0].length === cells.length));
      rows.push(cells.map(cell => cleanSpace(plain(cell))));
      return;
    }
    for (const child of node.children) if (typeof child !== "string") collect(child);
  }
  collect(table);
  return rows;
}

function blocksOf(root) {
  const blocks = [];
  let inline = [];
  function flush() {
    const text = cleanSpace(inline.join(""));
    if (text) blocks.push({ kind:"p", text });
    inline = [];
  }
  function visit(node) {
    if (typeof node === "string") { inline.push(node); return; }
    const kind = node.name;
    if (kind === "br") { inline.push("\n"); return; }
    if (BLOCK.has(kind)) flush();
    if (kind === "table") {
      const rows = tableRows(node);
      if (rows.length) blocks.push({ kind, rows, text:rows.map(row => row.join("\t")).join("\n") });
    } else if (/^(h[1-6]|p|li|pre)$/.test(kind)) {
      const text = kind === "pre" ? plain(node).replace(/\r\n?/g,"\n").replace(/^\n|\n$/g,"") : cleanSpace(plain(node));
      if (text.trim()) blocks.push({ kind, text });
    } else {
      node.children.forEach(visit);
    }
    if (BLOCK.has(kind)) flush();
  }
  visit(root);
  flush();
  return blocks;
}

// Redaction uses complete runs rather than repeatedly searching for an '@'
// or a final digit from every possible starting offset in a long paragraph.
function redact(raw) {
  return normalized(raw)
    .replace(/%40/gi,"@").replace(/%3f/gi,"?")
    .replace(/(?:https?:\/\/|www\.|\/)[^\s<>"']+/gi, url => url.split(/[?#]/,1)[0])
    .replace(/\?[a-z0-9_%.-]{1,128}=[^\s<>"']*/gi, "")
    .replace(/[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_\x60{|}~@-]+/gu, word => word.includes("@") ? "…" : word)
    .replace(/[a-z0-9+/_-]+={0,2}/gi, token => token.length >= 24 ? "…" : token)
    .replace(/[+()]?\d[\d \t./()+-]*[xX]?/g, digits => digits.replace(/\D/g,"").length >= 7 ? "…" : digits);
}

function safeText(value) {
  return value.replace(/</g,"&lt;").replace(/>/g,"&gt;");
}

function escapeMd(text) {
  return safeText(text).replace(/[\\\x60*_[\]~|!#]/g, "\\$&");
}

function format(block, clean) {
  if (block.rows) {
    const rows = block.rows.map(row => row.map(cell => escapeMd(redact(cell))));
    rows.splice(1,0,rows[0].map(() => "---"));
    return rows.map(row => "| " + row.join(" | ") + " |").join("\n");
  }
  if (block.kind === "pre") {
    let size = 3;
    for (const run of clean.matchAll(/\x60+/g)) size = Math.max(size, run[0].length + 1);
    const fence = "\x60".repeat(size);
    return [fence, safeText(clean), fence].join("\n");
  }
  const prefix = { h1:"# ", h2:"## ", h3:"### ", li:"- " }[block.kind] || "";
  return prefix + escapeMd(clean);
}

// Count the union of positions covered by *subsequent* occurrences of
// 16-character windows. Overlapping repeats never count a position twice.
function distinctEnough(clean) {
  const letters = clean.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const chars = Array.from(letters);
  if (chars.length < 300) return false;
  const seen = new Set();
  let repeated = 0, through = 0;
  for (let i = 0; i + 16 <= chars.length; i++) {
    const part = letters.length === chars.length ? letters.slice(i,i+16) : chars.slice(i,i+16).join("");
    if (seen.has(part)) {
      repeated += i + 16 - Math.max(i, through);
      through = i + 16;
      if (repeated * 10 >= chars.length * 3) return false;
    } else seen.add(part);
  }
  return true;
}

export function extractMarkdown(html) {
  if (typeof html !== "string" || !html || html.length > 650000 || html.includes("\0")) return null;
  try {
    const document = parse(html);
    const blocks = blocksOf(select(document));
    // Plain visible text before any masking, comparable with guest innerText.
    const textLen = blocks.map(block => block.text).join("\n\n").length;
    if (textLen < 300 || textLen > 100000) return null;
    const clean = blocks.map(block => redact(block.text));
    if (!distinctEnough(clean.join("\n"))) return null;
    const heading = blocks.findIndex(block => block.kind === "h1");
    const rawTitle = document.title || blocks[heading]?.text;
    if (rawTitle && rawTitle.length > 200) return null;
    const title = safeText(rawTitle ? redact(rawTitle) : cleanSpace(clean.join(" ")).slice(0,60)).trim();
    const markdown = blocks.map((block,i) => format(block, clean[i])).join("\n\n");
    if (!title || title.length > 200 || markdown.length > 100000) return null;
    return { title, markdown, textLen };
  } catch {
    return null;
  }
}
