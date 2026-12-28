import { hostKey, isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { fileOperation, isRestrictedToolAction } from "./deepEntry.mjs";

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const INERT = new Set("script style title noscript template textarea iframe xmp".split(" "));
const AD = /adsbygoogle|doubleclick\.net|googletagservices|googlesyndication|adservice\.|cpro\.baidu|(?:^|\/)ads?(?:\.min)?\.js\b/i;
const CTA = /(?:开始|立即|马上|免费|在线)(?:体验|使用|试用|试玩|创建|打开|玩|制作|绘制|编辑|探索|进入|运行|启动|创作|游戏)|(?:进入|打开|浏览|查看)(?:工具|地图|示例|案例|工作台|实验室|编辑器|画布|项目|应用)|试一试|去体验|获取体验|演示|启动|\b(?:get started|start|try|launch|play|run|demo|explore|create|open)\b/i;

function decode(raw) {
  const named = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  return raw.replace(/&(amp|quot|apos|lt|gt|nbsp|#x[\da-f]{1,6}|#\d{1,7});/gi, (_, name) => {
    const key = name.toLowerCase();
    if (key[0] !== "#") return named[key];
    const code = key[1] === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
  });
}

function attributes(raw) {
  const attrs = Object.create(null);
  const pair = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  for (const [, name, double, single, bare] of raw.matchAll(pair)) {
    attrs[name.toLowerCase()] ??= decode(double ?? single ?? bare ?? "");
  }
  return attrs;
}

function publicLink(raw, base) {
  if (!raw || raw.length > 2048 || !raw.trim() || raw.trimStart().startsWith("#")) return;
  try {
    const { href } = new URL(raw, base);
    if (href.length <= 2048 && !isPrivateOrLocalHost(href) && !isBlockedHost(href)) return href;
  } catch { /* Ignore malformed links. */ }
}

// Some directory cards have only a quoted destination. Treat a single
// literal as data. Never execute code or interpret variables, escapes or concatenation.
function cardDestination(attrs) {
  const action = attrs.onclick;
  if (!action || action.length > 2200) return;
  const literal = /^\s*window\.open\(\s*(['"])(https?:\/\/[^'"\s\\<>]+)\1\s*(?:,\s*(['"])_blank\3\s*)?\)\s*;?\s*$/i.exec(action);
  return literal?.[2];
}

function lengthOf(text) {
  return Array.from(text.replace(/\s+/g, "")).length;
}

// An old directory may print the plain HTTP homepage beside each
// publisher. Use the corroborated hostname solely as a proposed HTTPS
// root. Never return the original link, its path, or a plaintext fallback.
function publicRootHint(value) {
  if (!value || value.length > 263 || !/^http:\/\/[a-z0-9.-]+\/?$/i.test(value)) return;
  const href = "https://" + value.slice(7).toLowerCase().replace(/\/?$/, "/");
  if (!isPrivateOrLocalHost(href) && !isBlockedHost(href)) return href;
}

function finishHint(item, result) {
  const hint = item?.rootHint;
  if (!hint?.text || !hint.confirmed || item.ambiguous || item.links.length) return;
  const itemLength = result.textLength - item.start;
  if (itemLength < lengthOf(hint.text) + hint.href.length + 12) return;
  const hints = result.rootHints ??= [];
  if (hints.length < 512) hints.push({ href: hint.href, text: hint.text, itemLength });
}

// Retain the association with a single list entry, not the surrounding
// page. A name can label a URL, but cannot introduce a destination.
function finishItem(item, end) {
  if (!item?.links.length || item.ambiguous) return;
  const links = item.links;
  if (links.some(link => link.href !== links[0].href)) return;
  const title = item.title.trim().replace(/\s+/g, " ");
  const link = links.find(row => row.text);
  if (!link) return;
  link.itemLength = end - item.start;
  if (title && title.length <= 96 && /^(?:https?:\/\/|www\.)\S+$/i.test(link.text)) {
    link.caption = title;
  }
}

function auxiliaryArea(name, attrs) {
  return /^(?:aside|footer|cite)$/.test(name) ||
    /^(?:complementary|contentinfo|doc-bibliography)$/i.test(attrs.role || "") ||
    /(?:^|[\s_-])(?:sidebar|references|bibliography|footnotes)(?:$|[\s_-])/i.test((attrs.id || "") + " " + (attrs.class || ""));
}

function hiddenByAttributes(attrs) {
  return "hidden" in attrs || "inert" in attrs || /(?:^|\s)(?:hidden|d-none)(?:$|\s)/i.test(attrs.class || "") ||
     attrs["aria-hidden"]?.toLowerCase() === "true" ||
    /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style);
}

function disabledByAttributes(attrs) {
  return "disabled" in attrs || attrs["aria-disabled"]?.toLowerCase() === "true";
}

function isToolControl(name, attrs) {
  if ("readonly" in attrs) return false;
  if (name === "input") return /^(?:color|range|number|file|date|time|datetime-local)$/i.test(attrs.type);
  return name === "textarea" || name === "canvas" ||
    (!VOID.has(name) && name !== "button" && /^(?:true|plaintext-only)?$/i.test(attrs.contenteditable));
}

// Keep the original text for screening. A description may be long, but
// never turn an arbitrary prefix of the first fragment into a tool name.
function rememberFragment(active, text) {
  if ((!active.href && !active.converter) || active.screenText.length > 512) return;
  const part = text.trim().replace(/\s+/g, " ");
  // Keep word boundaries across all fragments, including after the title.
  active.screenText += (active.screenText ? " " : "") + part.slice(0, 513 - active.screenText.length);
  if (!active.parts || active.parts.length === 3) return;
  if (!active.parts.length && part.length > 96) active.parts = null;
  else active.parts.push(part.slice(0, 96));
}

// Never submit a form or expose its values. A select needs two options
// and a matching operation in the same complete, same-origin GET form.
function sensitiveDateField(text) {
  return /\b(?:birth(?:day|date)?|dob|reservation|reserve|booking|appointment|check[ -]?(?:in|out))\b|生日|出生|预[约订]/i.test(
    text.replace(/[_/.-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"));
}

function beginForm(attrs, href) {
  const form = { blocked: true, control: false, choices: false, operation: false };
  try {
    const dest = new URL(attrs.action || href, href);
    if (dest.origin !== new URL(href).origin || dest.href !== dest.origin + dest.pathname ||
        dest.pathname.includes("%") || isRestrictedToolAction(dest.pathname) ||
        attrs.role?.toLowerCase() === "search") return form;
    form.blocked = false;
    form.get = (attrs.method || "get").toLowerCase() === "get";
    if (sensitiveDateField(dest.pathname)) form.blocked = true;
  } catch { /* An invalid action cannot prove a usable tool. */ }
  return form;
}

function observeOperation(form, label) {
  if (label.length > 256 || isRestrictedToolAction(label)) form.blocked = true;
  else if (/\b(?:roll|draw|flip|shuffle|randomi[sz]e|generate|calculate|compute|convert|solve|play|start|run)\b|投掷|掷骰|抽取|洗牌|随机|生成|计算|转换|求解|播放|开始|运行/i.test(label)) {
    form.operation = true;
    if (/\b(?:calculate|compute)\b|计算/i.test(label)) form.calculate = true;
  }
}

function observeFormControl(form, name, attrs, usable) {
  if (!/^(?:form|button|select|input)$/.test(name)) return;
  const type = attrs.type?.toLowerCase();
  if (name === "input" && /^(?:password|search|email|tel)$/.test(type)) form.blocked = true;
  if (!usable) return;
  if ("form" in attrs || "formaction" in attrs || "formmethod" in attrs) {
    form.blocked = true;
    return;
  }
  const description = [attrs.name, attrs.id, attrs["aria-label"], attrs.title].join(" ");
  if (isRestrictedToolAction(description) || sensitiveDateField(description)) form.blocked = true;
  // A pair of split calendar fields is stronger than six arbitrary text
  // boxes. Check the part, index and placeholder without reading values.
  if (name === "input" && (!type || type === "text") && !("readonly" in attrs)) {
    const date = /^([dmy])([12])$/i.exec(attrs.name);
    const hint = attrs.placeholder?.toLowerCase();
    if (date && ({ d: "dd", m: "mm", y: "yyyy" })[date[1].toLowerCase()] === hint) {
      (form.dateParts ??= new Set()).add(attrs.name.toLowerCase());
    }
  }
  if (name === "input" && type === "submit") observeOperation(form, attrs.value || attrs["aria-label"] || "");
  if (name === "button" && (!type || type === "submit")) return { label: attrs["aria-label"] || "", text: "", joined: "" };
}

// Some client-side converters expose three ordinary buttons and keep
// the native file input hidden. Require all three in one closed local
// container. Don't combine evidence from separate forms or sections.
function observeConverter(stack, attrs, operation) {
  if (isRestrictedToolAction([attrs.id, attrs.name, attrs.title].join(" "))) return;
  if (attrs.type?.toLowerCase() !== "button" || "form" in attrs || "formaction" in attrs || "formmethod" in attrs) return;
  const label = (attrs["aria-label"] || "").trim();
  if (!label || label.length > 96) return;
  const format = /^(input|output) format:\s*([a-z0-9]{2,8})(?:\.\s*click to change\.?)?$/i.exec(label);
  if (!format && !/^(?:select|choose|pick) files?$/i.test(label)) return;
  if (format && operation?.output) {
    const expected = format[1].toLowerCase() === "input" ? operation.format : operation.output;
    if (format[2].toLowerCase() !== expected) return;
  }
  for (let i = stack.length - 1; i >= 0 && i >= stack.length - 8; i--) {
    const owner = stack[i];
    if (/^(?:body|main|html|button|a)$/.test(owner.name)) break;
    const boundary = /^(?:section|article|fieldset|li|td|dialog)$/.test(owner.name);
    if (owner.name === "div" || boundary) {
      const part = owner.converter ??= {};
      if (format) part[format[1].toLowerCase()] = format[2].toLowerCase();
      else part.chooser = true;
    }
    if (boundary) break;
  }
}

// A scripted picker can have no native visible input. Look for an
// explicitly inert chooser plus a matching drop instruction in the
// same closed widget. This never turns the placeholder into a URL.
function isFilePicker(name, attrs) {
  if ("onclick" in attrs || "form" in attrs || "formaction" in attrs || "formmethod" in attrs ||
      isRestrictedToolAction([attrs.title, attrs["aria-label"], attrs.id].join(" "))) return false;
  if (name === "button") return attrs.type?.toLowerCase() === "button";
  return name === "a" && /^(?:pick|choose|select)[-_]?files?$/i.test(attrs.id) &&
    /^(?:#|javascript:;?)?$/i.test(attrs.href || "");
}

function rememberControl(form, result) {
  // Wait for the closing tag: an account or checkout field may follow.
  if (form) form.control = true;
  else result.hasToolControl = true;
}

function finishField(frame, result, parent) {
  const { name, form, option, select } = frame;
  if (name === "option" && option && select && form) {
    const value = (option.value ?? option.text).trim();
    if (value && option.text.trim()) {
      if (select.first === undefined) select.first = value;
      else if (select.first !== value) form.choices = true;
    }
  }
  if (name === "button" && frame.button && form) {
    // Screen both the visual fragments and the contiguous DOM text.
    const { label, text, joined } = frame.button;
    for (const value of [label, text, joined]) observeOperation(form, value);
  }
  if (frame.dropOwner && frame.drop.choose && frame.drop.hint) result.hasToolControl = true;
  const widget = frame.converter;
  if (widget) {
    const pair = widget.input && widget.output && widget.input !== widget.output;
    if (widget.chooser && (pair || widget.formatToolbar)) result.hasToolControl = true;
    // A complete format toolbar may sit next to the chooser. Only the
    // immediately enclosing widget can use that pair, never another section.
    if (name === "section" && pair && parent?.name === "div") (parent.converter ??= {}).formatToolbar = true;
  }
  if (name === "form" && form && !form.blocked &&
      (form.control || (form.get && form.choices && form.operation) ||
        (form.get && form.calculate && form.dateParts?.size === 6))) result.hasToolControl = true;
  if (name === "h1" && !result.h1 && frame.headline?.text.trim()) {
    result.h1 = frame.headline.text.trim().replace(/\s+/g, " ").slice(0, 200);
  }
}

// A bounded static scan only. Never executes code or accepts a document's base
// override. All chosen URLs still require the crawler's per-hop network policy.
export function analyzeDiscoveryHtml(html, href, { expanded = false, onVisibleText } = {}) {
  const result = { textLength: 0, contentLength: 0, links: [], adScripts: 0, ctaCount: 0, unlistedLabelLength: 0 };
  if (typeof html !== "string" || html.length > (expanded ? 1_300_000 : 650_000)) return result;
  const tag = /<(\/?)([a-z][\w:-]{0,63})(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>\x00])*)>/iy;
  const stack = [];
  let active, hidden = false, enteredBody = false;
  const file = URL.canParse(href) ? fileOperation(new URL(href).pathname) : null;
  const format = file?.format;
  function finish(closed) {
    const text = active.text.trim().replace(/\s+/g, " ");
    if (closed && active.converter && !active.auxiliary && active.text.length < 256 && active.screenText.length <= 512 &&
        !isRestrictedToolAction(text) && !isRestrictedToolAction(active.screenText)) {
      observeConverter(stack.slice(0, active.depth), active.converter, file);
    }
    if (closed && active.picker && !active.auxiliary && active.text.length < 256) {
      const choose = /^(?:select|pick|choose) ([a-z0-9]+) files?$/i.exec(text);
      if (choose && choose[1].toLowerCase() === format) active.picker.choose = true;
    }
    if (!active.auxiliary && (CTA.test(text) || CTA.test(active.label))) result.ctaCount++;
    // Non-crawlable web links still have visible labels. Count text only,
    // without returning their URLs or admitting them as external hosts.
    if (active.unlisted && !active.auxiliary) {
      result.unlistedLabelLength += lengthOf(text);
      if (active.hint && text.length <= 96) active.hint.text = text;
    }
    if (active.href && result.links.length < 512) {
      const row = { href: active.href, text };
      if (active.card) row.card = true;
      if (active.menu) row.menu = true;
      if (active.auxiliary) row.auxiliary = true;
      else {
        if (active.parts?.length >= 2) row.parts = active.parts;
        const label = active.label.trim().replace(/\s+/g, " ");
        if (label) row.ariaLabel = label.slice(0, 240);
        if (label.length > 240 || active.screenText.length > 512) row.incompleteLabel = true;
        else if (active.screenText !== text) row.screenText = active.screenText;
        active.item?.links.push(row);
      }
      result.links.push(row);
    }
    active = undefined;
  }
  let pos = 0;
  for (let tokens = 0; pos < html.length && tokens < 24_000; tokens++) {
    const start = html.indexOf("<", pos);
    if (!hidden) {
      const text = decode(html.slice(pos, start < 0 ? html.length : start));
      const count = lengthOf(text);
      result.textLength += count;
      const owner = stack.at(-1);
      if (owner?.option) owner.option.text += text.slice(0, 96 - owner.option.text.length);
      if (count && !owner?.auxiliary && !owner?.menu && !owner?.select) {
        if (!active && owner?.drop && !owner.disabled && !owner.form && text.length <= 96) {
          const instruction = /^(?:or )?drop ([a-z0-9]+?)s? here[.!]?$/i.exec(text.trim());
          if (instruction && instruction[1].toLowerCase() === format) owner.drop.hint = true;
        }
        if (owner?.button && owner.button.text.length <= 256) {
          owner.button.text += " " + text.trim().slice(0, 257);
          owner.button.joined += text.slice(0, 257 - owner.button.joined.length);
        }
        if (owner?.headline) owner.headline.text += text.slice(0, 256 - owner.headline.text.length);
        result.contentLength += count;
        onVisibleText?.(text);
      }
      if (!active && owner?.item?.rootHint && !owner.auxiliary && !owner.menu && !owner.disabled &&
          publicRootHint(text.trim()) === owner.item.rootHint.href) owner.item.rootHint.confirmed = true;
      if (active) {
        active.text += text.slice(0, 256 - active.text.length);
        if (count && (owner?.auxiliary || owner?.disabled)) active.auxiliary = true;
        if (count && !active.auxiliary) rememberFragment(active, text);
      } else if (owner?.heading && !owner.auxiliary) {
        owner.item.title += text.slice(0, 97 - owner.item.title.length);
      }
    }
    if (start < 0) break;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end < 0) break;
      pos = end + 3;
      continue;
    }
    if (html.startsWith("<!", start) || html.startsWith("<?", start)) {
      const end = html.indexOf(">", start + 2);
      if (end < 0) break;
      pos = end + 1;
      continue;
    }
    tag.lastIndex = start;
    const match = tag.exec(html);
    if (!match) {
      if (/^<[a-z]/i.test(html.slice(start, start + 2))) break;
      pos = start + 1;
      continue;
    }
    const [, closing, rawName, rawAttrs] = match;
    const name = rawName.toLowerCase();
    pos = tag.lastIndex;
    // HTML permits omission of an option end tag before another option.
    if (!closing && name === "option" && stack.at(-1)?.name === "option") {
      const prior = stack.pop();
      hidden = prior.hidden;
      finishField(prior, result);
    }
    if (name === "body") enteredBody = true;
    if (closing || name === "body") {
      // HTML permits an omitted </head> immediately before <body>.
      const closeName = closing ? name : "head";
      const index = stack.findLastIndex(frame => frame.name === closeName);
      if (index >= 0) {
        if (active && active.depth >= index) finish(active.depth === index);
        for (let j = stack.length - 1; j >= index; j--) {
          if (j === index || stack[j].name === "option") finishField(stack[j], result, stack[j - 1]);
          if (stack[j].isItem) {
            finishItem(stack[j].item, result.textLength);
            if (j === index) finishHint(stack[j].item, result);
          }
        }
        hidden = stack[index].hidden;
        stack.length = index;
      }
      if (closing) continue;
    }
    if (INERT.has(name)) {
      const end = new RegExp("</" + name + "\\s*>", "ig");
      end.lastIndex = pos;
      const close = end.exec(html);
      if (!close) break;
      if (name === "title" && !enteredBody && !result.title && stack.every(f => f.name === "head" || f.name === "html")) {
        result.title = decode(html.slice(pos, Math.min(close.index, pos + 1024))).replace(/\s+/g, " ").trim().slice(0, 160);
      }
      const owner = stack.at(-1);
      if (name === "textarea" && !hidden && !owner?.auxiliary && !owner?.menu && !owner?.disabled && rawAttrs.length <= 8192) {
        const attrs = attributes(rawAttrs);
        if (!hiddenByAttributes(attrs) && !disabledByAttributes(attrs) && isToolControl(name, attrs) && !("form" in attrs)) rememberControl(owner?.form, result);
      }
      if (name === "script" && AD.test(rawAttrs + " " + html.slice(pos, close.index))) result.adScripts++;
      pos = end.lastIndex;
      continue;
    }
    if (rawAttrs.length > 8192 || stack.length >= 96) break;
    const attrs = attributes(rawAttrs);
    // SVG descriptions label an icon but are not rendered beside it.
    const inSvg = name === "svg" || !!stack.at(-1)?.inSvg;
    const invisible = hidden || name === "head" || (inSvg && name === "desc") ||
      (name === "dialog" && !("open" in attrs)) || hiddenByAttributes(attrs);
    const parent = stack.at(-1);
    const auxiliary = !!parent?.auxiliary || auxiliaryArea(name, attrs);
    const menu = !!parent?.menu || name === "nav" || attrs.role?.toLowerCase() === "navigation";
    const disabled = !!parent?.disabled || disabledByAttributes(attrs);
    const usable = !invisible && !disabled && !auxiliary && !menu;
    const form = name === "form" ? beginForm(attrs, href) : parent?.form;
    if (usable && isToolControl(name, attrs) && !("form" in attrs)) rememberControl(form, result);
    const operation = form && observeFormControl(form, name, attrs, usable);
    const button = name === "button" ? operation : parent?.button;
    if (VOID.has(name)) {
      if (!invisible && !disabled && !auxiliary && name === "input" && /^(button|submit)$/i.test(attrs.type) && CTA.test(attrs.value)) {
        result.ctaCount++;
      }
      continue;
    }
    const dropOwner = format && !form && usable && /^(?:section|div|fieldset)$/.test(name) &&
      /(?:^|\s)(?:drop[-_]?(?:zone|area)|uploader)(?:\s|$)/i.test([attrs.id, attrs.class].join(" "));
    const region = /^(?:section|article|fieldset|li|form|dialog|td)$/.test(name);
    const drop = dropOwner ? {} : region ? undefined : parent?.drop;
    const isItem = !invisible && !auxiliary && /^(li|article|tr|dd)$/.test(name);
    // An enclosing item cannot also claim its children's text.
    if (isItem && parent?.item) parent.item.ambiguous = true;
    const item = isItem ? { start: result.textLength, title: "", links: [] } : parent?.item;
    const heading = item && !isItem && (parent.heading || /^(?:h[1-6]|strong|b)$/.test(name));
    if (!invisible && !disabled && !active) {
      const raw = name === "a" && attrs.href ? attrs.href : cardDestination(attrs);
      const link = publicLink(raw, href);
      const unlisted = !link && !!raw && /^https?:\/\//i.test(raw);
      if (link || unlisted || name === "a" || name === "button" || attrs.role === "button") {
        let hint;
        if (!link && raw && item) {
          const root = name === "a" && !menu && unlisted && publicRootHint(raw);
          if (!root || item.rootHint) item.ambiguous = true;
          else hint = item.rootHint = { href: root };
        } else if (item?.rootHint && raw) item.ambiguous = true;
        const converter = name === "button" && !form && usable && attrs["aria-label"] ? attrs : undefined;
        const picker = drop && !form && usable && isFilePicker(name, attrs) ? drop : undefined;
        active = { item, hint, menu, picker, converter, auxiliary, depth: stack.length, label: attrs["aria-label"] || "", text: "", href: link,
          screenText: "", parts: link && !auxiliary ? [] : null, card: name !== "a" && !!link, unlisted };
      }
    }
    const select = name === "select"
      ? { enabled: usable && !!form && !("form" in attrs) } : parent?.select;
    const option = name === "option"
      ? (usable && select?.enabled ? { value: attrs.value, text: "" } : undefined) : parent?.option;
    const headline = name === "h1" ? { text: "" } : parent?.headline;
    stack.push({ name, hidden, item, isItem, heading, auxiliary, menu, disabled, form, select,
      option, headline, button, dropOwner, drop, inSvg });
    hidden = invisible;
  }
  if (active) finish();
  return result;
}

// Sparse binary cosine avoids hash collisions and repetition bonuses. Han
// bigrams allow a short anchor to match inside a longer unsegmented phrase.
function terms(text) {
  const words = new Set();
  for (const [word] of text.slice(0, 512).normalize("NFKC").toLowerCase().matchAll(/\p{Script=Han}+|[a-z0-9]+/gu)) {
    if (/^[a-z0-9]/.test(word)) words.add(word);
    else {
      const chars = Array.from(word);
      for (let i = 1; i < chars.length; i++) words.add(chars[i - 1] + chars[i]);
    }
  }
  return words;
}

export function anchorRelevance(text, anchors = []) {
  if (!text || !anchors.length) return 0;
  const query = terms(anchors.slice(0, 6).join(" "));
  const document = terms(text);
  if (!query.size || !document.size) return 0;
  let matches = 0;
  for (const word of query) if (document.has(word)) matches++;
  return matches / Math.sqrt(query.size * document.size);
}

// Conservative site grouping for common two-level country suffixes. This
// affects diversity only and is never used to authorize a destination.
function site(href) {
  const labels = hostKey(href).split(".");
  const country = labels.at(-1).length === 2 && /^(co|com|edu|ac|gov|net|org|or|ne|go|mil|nom)$/.test(labels.at(-2));
  return labels.slice(country ? -3 : -2).join(".");
}

export function mineHub(page, anchors = [], allowed = () => true, onMeasure) {
  const info = page.discovery;
  if (!info?.textLength || info.adScripts >= 3) return null;
  const source = site(page.href);
  const sourceHost = hostKey(page.href);
  const external = new Set();
  const homepages = new Set();
  const names = new Set();
  let namedExternal = 0, namedLinks = 0, namedOutbound = 0;
  const described = new Map();
  const describedNames = new Set();
  const cardSites = new Set();
  let labelledCards = 0;
  const ranked = new Map();
  let linked = info.unlistedLabelLength ?? 0;
  const labelled = new Set(info.links.filter(l => !l.auxiliary && l.text).map(l => l.href));
  let total = 0;
  for (const raw of info.links) {
    if (raw.auxiliary || (!raw.text && labelled.has(raw.href))) continue;
    total++;
    if (raw.text) namedLinks++;
    const key = site(raw.href);
    const url = new URL(raw.href);
    if (/^\/(?:news|articles?|publications?|20\d{2}\/\d{1,2})\//i.test(url.pathname)) continue;
    // Links to sibling services are layout evidence only. No sibling
    // counts towards independent sites, text density or ranked results.
    if (raw.text && hostKey(raw.href) !== sourceHost) namedOutbound++;
    if (key === source) continue;
    linked += lengthOf(raw.text);
    const link = raw.caption ? { ...raw, text: raw.caption } : raw;
    external.add(key);
    if (link.text) {
      namedExternal++;
      if (url.pathname === "/" && !url.search) {
        homepages.add(key);
        names.add(link.text.toLowerCase());
        if (link.itemLength >= lengthOf(raw.text) + 12) {
          described.set(key, Math.max(described.get(key) || 0, link.itemLength));
          describedNames.add(link.text.toLowerCase());
        }
      }
    }
    if (link.card && link.text) {
      cardSites.add(key);
      labelledCards++;
    }
    if (!allowed(link.href)) continue;
    const score = anchorRelevance(link.text, anchors);
    if (!ranked.has(key) || score > ranked.get(key).score) ranked.set(key, { link, score });
  }
  // In card grids the site description is often outside the clickable
  // label. Require twice the host diversity and a card-dominated layout.
  const cardGrid = cardSites.size >= 24 && labelledCards * 3 >= total * 2;
  // In annotated indexes, descriptions sit beside the names. Require
  // a large collection of distinct named roots, not deep article citations.
  const namedIndex = homepages.size >= 24 && names.size >= 24 &&
    // Compare labelled links with labelled links. Named external links
    // must also be a majority overall, so an icon gallery cannot qualify.
    namedOutbound * 3 >= namedLinks * 2 && namedExternal * 2 > total && linked * 20 >= info.textLength * 3;
  // Descriptions must belong to single-destination rows, not the article
  // around a collection of links. Credit at most one row per external site.
  const describedIndex = described.size >= 24 && describedNames.size >= 24 &&
    [...described.values()].reduce((sum, size) => sum + size, 0) * 3 >= info.textLength * 2;
  const standard = external.size >= 12 &&
    (cardGrid || namedIndex || describedIndex || linked * 10 > info.textLength * 3);
  // Keep inferred hosts out of every normal link and density test. Only
  // allow a separate, dominant list of described, distinct homepages.
  const roots = new Map();
  if (!standard && info.rootHints?.length >= 24) {
    for (const hint of info.rootHints) {
      const key = site(hint.href);
      if (key !== source && !roots.has(key)) roots.set(key, hint);
    }
  }
  const hints = [...roots.values()];
  const legacyIndex = hints.length >= 24 && new Set(hints.map(h => h.text.toLowerCase())).size >= 24 &&
    hints.reduce((n, h) => n + h.itemLength, 0) * 3 >= info.textLength * 2;
  onMeasure?.({ externalSites: external.size, namedHomeSites: homepages.size, namedOutbound,
    namedExternal, namedLinks, total, linkedText: linked, cardGrid, namedIndex, describedIndex,
    httpsRootHints: hints.length, legacyIndex });
  if (!standard && !legacyIndex) return null;
  if (legacyIndex) {
    for (const [key, link] of roots) {
      if (!ranked.has(key) && allowed(link.href)) ranked.set(key, { link, score: anchorRelevance(link.text, anchors) });
    }
  }
  return [...ranked.values()].sort((a, b) => b.score - a.score).slice(0, 10).map(item => item.link);
}
