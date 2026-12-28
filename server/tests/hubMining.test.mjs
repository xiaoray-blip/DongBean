import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeDiscoveryHtml, anchorRelevance, mineHub } from "../lib/hubMining.mjs";

const home = "https://index.example/";
function page(html) {
  return { href: home, discovery: analyzeDiscoveryHtml(html, home) };
}

function directory(n, link = i => '<a href="https://tool' + i + '.example/">工具</a>') {
  return Array.from({ length: n }, (_, i) => link(i)).join("");
}

// Labelled synthetic layouts only. These are regression cases, not a live-site estimate.
const layouts = [
  ["字体", i => '<li><a href="https://font' + i + '.com.cn/">中文字体合集</a></li>'],
  ["地图", i => "<a href='//map" + i + ".org'><b>地图</b> 数据</a>"],
  ["视频", i => '<a HREF=https://video' + i + '.example/watch>视频剪辑</a>'],
  ["编程", i => '<article><a class=x href="https://dev' + i + '.net" target="_blank">编程工具</a></article>'],
  ["设计", i => '<div><A HREF="https://design' + i + '.co.uk">设计素材</A></div>'],
  ["图鉴", i => '<tr><td><a title="3 > 2" href="https://atlas' + i + '.org">自然图鉴</a></td></tr>'],
  ["文献", i => '<p><a href = "https://research' + i + '.edu.cn">文献查询</a></p>'],
  ["Music", i => '<a href="https://audio' + i + '.org"><span>Music</span> &amp; sound</a>'],
  ["Travel", i => '<a href="https://www.guide' + i + '.info/?a=1&amp;b=2">Travel guides</a>'],
  ["数学", i => '<nav><a href="https://数字' + i + '.cn/"><em>数学</em>学习</a></nav>']
];

test("recognizes ten labelled static directory layouts with distinct external sites", () => {
  for (const [label, link] of layouts) {
    const result = mineHub(page("<h1>" + label + "</h1>" + directory(12, link)), [label]);
    assert.equal(result?.length, 10, label);
    assert.ok(result.every(row => row.text.includes(label)), label);
  }
});

test("rejects too few sites, repeated subdomains, low text density and ad-heavy pages", () => {
  assert.equal(mineHub(page(directory(11))), null);
  assert.equal(mineHub(page(directory(15, i => '<a href="https://s' + i + '.one.co.uk/">工具</a>'))), null);
  assert.equal(mineHub(page(directory(11) + '<a href="//sub.index.example/">站内</a>')), null);
  const list = directory(12); // 24 visible characters in links
  assert.equal(mineHub(page(list + "文".repeat(56))), null);
  assert.equal(mineHub(page(list + "文".repeat(55))).length, 10);
  const ad = '<script src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>';
  assert.equal(mineHub(page(ad.repeat(2) + list)).length, 10);
  assert.equal(mineHub(page("<head>" + ad.repeat(2) + "</head><body>" + list +
    "<script>(adsbygoogle = window.adsbygoogle || []).push({});</script></body>")), null);
});

test("prioritizes the strongest allowed link per external site, preserving stable ties", () => {
  const hub = page(directory(12) + '<a href="//tool11.example/start">绘画教程</a>' +
    '<a href="//tool12.example/">Rust compiler</a><a href="//tool13.example/">Rust</a>');
  const top = mineHub(hub, ["绘画"], href => !href.includes("tool0."));
  assert.equal(top[0].href, "https://tool11.example/start");
  assert.equal(top[1].href, "https://tool1.example/");
  assert.equal(top.filter(link => link.href.includes("tool11.")).length, 1);
  assert.ok(!top.some(link => link.href.includes("tool0.")));
  assert.equal(mineHub(hub, ["rust"])[0].href, "https://tool13.example/");
  assert.deepEqual(mineHub(hub, [], () => false), []);
  assert.equal(anchorRelevance("Rust compiler", ["RUST", "compiler"]), 1);
  assert.equal(anchorRelevance("trust", ["rust"]), 0);
  assert.equal(anchorRelevance("绘画教程", ["数据库"]), 0);
  assert.equal(anchorRelevance("Hello", []), 0);
});

test("extracts visible text and CTA labels, resolves relative URLs and ignores inactive markup", () => {
  const hidden = '<a href="/hidden">Try now</a>';
  const html = '<head><title>ignored</title></head><body><!--' + hidden + '-->' +
    '<script>const s = \'' + hidden + '\';</script><style>p {color: red}</style>' +
    '<template>' + hidden + '</template><div hidden><p>' + hidden + '</p></div>' +
    '<div aria-hidden="true">' + hidden + '</div><div style="display: none;">' + hidden + '</div>' +
    '<a href="/play?a=1&amp;b=2"> 开始<span>体验</span> </a>' +
    '<button aria-label="Get started"></button><button>Open demo</button><button>About</button>' +
    '<a href="//other.example/learn">Music &amp; sound</a></body>';
  const { links, textLength, ctaCount, adScripts } = analyzeDiscoveryHtml(html, home);
  assert.equal(textLength, "开始体验OpendemoAboutMusic&sound".length);
  assert.equal(ctaCount, 3);
  assert.equal(adScripts, 0);
  assert.deepEqual(links, [
    { href: home + "play?a=1&b=2", text: "开始体验", screenText: "开始 体验", parts: ["开始", "体验"] },
    { href: "https://other.example/learn", text: "Music & sound" }
  ]);
});

test("link text stays intact while tool captions retain short visible fragments and accessible labels", () => {
  const html = '<a href="/csv-to-json" aria-label="  CSV  &amp; JSON ">' +
    '<strong> CSV   to JSON </strong>   <span hidden>unrelated</span>' +
    '<em>In browser</em><span>Free</span><small>Extra</small></a>' +
    '<a href="/notepad" aria-label="Online Notepad"><svg aria-hidden="true"></svg></a>' +
    '<a href="/simple">One<span hidden>second</span>  </a>';
  assert.deepEqual(page(html).discovery.links, [
    { href: home + "csv-to-json", text: "CSV to JSON In browserFreeExtra",
      screenText: "CSV to JSON In browser Free Extra", parts: ["CSV to JSON", "In browser", "Free"], ariaLabel: "CSV & JSON" },
    { href: home + "notepad", text: "", ariaLabel: "Online Notepad" },
    { href: home + "simple", text: "One" }
  ]);
});

test("a tool label must not be manufactured by truncating or skipping a long fragment", () => {
  const card = parts => page('<a href="/timer" aria-label="' + "a".repeat(300) + '">' +
    parts.map(p => '<span>' + p + '</span>').join("") + '</a>').discovery.links[0];
  const limit = "A".repeat(96);
  const long = limit + "B";
  assert.equal(card([long, "Timer", "Free"]).parts, undefined);
  const description = card(["Timer", long + " Sign in to continue"]);
  assert.deepEqual(description.parts, ["Timer", limit]);
  assert.match(description.text, /Sign in to continue/);
  assert.deepEqual(card([limit, "Timer", long, "Extra"]).parts, [limit, "Timer", limit]);
  assert.equal(card(["Timer"]).ariaLabel.length, 240);
});

test("hidden, inactive and auxiliary areas cannot supply alternative entry labels", () => {
  const card = '<a href="/timer" aria-label="Timer"><b>Timer</b><span>Free</span></a>';
  for (const attr of ["hidden", "inert", 'aria-hidden="TRUE"', 'aria-disabled="true"']) {
    assert.deepEqual(page('<section ' + attr + '>' + card + '</section>').discovery.links, [], attr);
  }
  const [footer] = page('<footer>' + card + '</footer>').discovery.links;
  assert.equal(footer.auxiliary, true);
  assert.equal(footer.parts, undefined);
  assert.equal(footer.ariaLabel, undefined);
});

test("visible editing hosts qualify, inactive ancestors block controls until their closing tag", () => {
  for (const attr of ["contenteditable", 'contenteditable=""', 'contenteditable="plaintext-only"', 'contenteditable="TRUE"']) {
    assert.equal(page('<main><div ' + attr + '></div></main>').discovery.hasToolControl, true, attr);
  }
  const controls = '<input type="number"><canvas></canvas><textarea></textarea><div contenteditable="true"></div>';
  for (const wrapper of ["fieldset disabled", 'section aria-disabled="TRUE"', "div inert",
    "section hidden", 'section aria-hidden="TRUE"', 'section style="visibility: hidden"', "footer", "nav"]) {
    const region = '<' + wrapper + '>' + controls + '</' + wrapper.split(" ")[0] + '>';
    assert.ok(!page(region).discovery.hasToolControl, wrapper);
    assert.equal(page(region + '<textarea></textarea>').discovery.hasToolControl, true, wrapper);
  }
  for (const bad of ['<div contenteditable="false"></div>', '<div contenteditable="no"></div>',
    '<textarea inert></textarea>', '<input type="range" aria-disabled="TRUE">',
    '<button>Start</button>', '<script>' + controls + '</script>']) {
    assert.ok(!page(bad).discovery.hasToolControl, bad);
  }
});

test("screens non-public links, bounds work and ignores unterminated scripts", () => {
  const unsafe = ["http://plaintext.example", "//127.0.0.1/", "//host.local/", "//example.com:9000/",
    "javascript:run()", "data:,hi", "//user:pw@site.example/", "//youtube.com", "#nothing"];
  const doc = unsafe.map(h => '<a href="' + h + '">Launch</a>').join("");
  assert.deepEqual(page(doc).discovery.links, []);
  assert.equal(mineHub(page("<script>" + directory(20))), null);
  assert.ok(page(directory(1000)).discovery.links.length <= 512);
  assert.equal(mineHub(page('<a title="'.repeat(40000))), null);
  assert.equal(mineHub(page("x".repeat(800000) + directory(20))), null);
});

test("counts CTA controls with body text only, including documents with omitted closing head tags", () => {
  const labels = ["开始绘制", "进入实验室", "浏览示例", "演示", "打开地图", "打开工作台", "查看工具", "启动", "获取体验"];
  const html = '<!DOCTYPE html><html><head><title>Intro</title><body>' +
    labels.map(label => '<a href="/app">' + label + '</a>').join("") +
    '<button>About</button><input type="button" value="Try now"></body></html>';
  const info = page(html).discovery;
  assert.equal(info.ctaCount, labels.length + 1);
  assert.equal(info.textLength, labels.join("").length + 5);
});

test("incomplete oversized tags do not parse text as links or lose the response bound", () => {
  const malformed = '<a' + '-x'.repeat(150000) + '>';
  assert.equal(mineHub(page(malformed + directory(12))), null);
  assert.equal(mineHub(page('<a href="' + "x".repeat(600000) + '">test</a>')), null);
});

test("static link cards accept only a single literal HTTPS destination, never executable expressions", () => {
  const cards = directory(14, i =>
    '<div class="card" onclick="window.open(&#39;https://t' + i + '.example/info&#39;, &#39;_blank&#39;)"><strong>工具箱 ' + i + '</strong></div>');
  const result = page(cards);
  assert.equal(mineHub(result)?.length, 10);
  assert.equal(result.discovery.links[0].href, "https://t0.example/info");
  assert.equal(result.discovery.links[0].text, "工具箱 0");
  for (const action of [
    "window.open(url)", "window.open('https://okay.example/' + user)",
    "window.open('https://bad.example/');go()", "window.open('http://plain.example/')",
    "window.open('https://127.0.0.1/')", "window.open('https://bad.example/\\x20')",
    "window.open('javascript:foo')", "user.window.open('https://bad.example/')"
  ]) assert.deepEqual(page('<div onclick="' + action + '">Test</div>').discovery.links, []);
});

test("link density includes visible directory labels even if a destination cannot be crawled", () => {
  const mixed = directory(12) + directory(25, i =>
    '<div onclick="window.open(&#39;http://archive' + i + '.example/&#39;)">旧版工具</div>') + "文".repeat(120);
  const info = page(mixed);
  assert.equal(info.discovery.links.length, 12);
  const hits = mineHub(info);
  assert.equal(hits?.length, 10);
  assert.ok(hits.every(row => row.href.startsWith("https://tool")));
  assert.equal(mineHub(page(mixed.replace('https://tool0.example', 'http://tool0.example'))), null);
});

test("a directory dominated by labelled site cards survives long descriptions without accepting a sidebar", () => {
  const cards = n => directory(n, i =>
    '<div onclick="window.open(&#39;https://card' + i + '.example/&#39;)"><span>工具' + i + '</span></div>' +
    '<p>这是在卡片外单独排版的一段说明文字。</p>');
  assert.equal(mineHub(page(cards(30)))?.length, 10);
  assert.equal(mineHub(page(cards(15))), null);
  assert.equal(mineHub(page(cards(30) + '<a href="/docs">手册</a>'.repeat(45))), null);
  assert.equal(mineHub(page(cards(30) + '<script src="/ads.js"></script>'.repeat(3))), null);
  assert.equal(mineHub(page(directory(40, () =>
    '<div onclick="window.open(&#39;https://same.example/&#39;)">同站</div>'))), null);
});

test("annotated indexes need many distinct named homepages, not just a bibliography or sidebar", () => {
  const index = (path, caption, n = 30) => directory(n, i =>
    '<a href="https://ref' + i + '.example' + path + '">' + caption(i) + '</a>' +
    '<p>A short description outside each site label.</p>');
  const named = i => "Design tool " + i;
  const qualifying = index("/", named);
  assert.equal(mineHub(page(qualifying))?.length, 10);
  assert.equal(mineHub(page(index("/", named, 23))), null);
  assert.equal(mineHub(page(index("/publication/123", named))), null);
  assert.equal(mineHub(page(index("/", () => "Click here"))), null);
  assert.equal(mineHub(page(qualifying + '<a href="/article">news</a>'.repeat(25))), null);
  assert.equal(mineHub(page(qualifying + '<script src="/ads.js"></script>'.repeat(3))), null);
  assert.equal(mineHub(page(qualifying + "正文".repeat(2200))), null);
});

test("standalone URL labels inherit only their own item name for local ranking", () => {
  const html = directory(30, i => {
    const url = "https://tool" + i + ".example/";
    return '<li><strong>' + (i === 27 ? "WebGL" : "Product " + i) + '</strong>' +
      '<a href="' + url + '">' + url + '</a><p>' + "Overview of the product. ".repeat(6) + '</p></li>';
  });
  const input = page(html);
  const top = mineHub(input, ["WebGL"])?.[0];
  assert.equal(top?.href, "https://tool27.example/");
  assert.equal(top.text, "WebGL");
  assert.equal(input.discovery.links[27].text, "https://tool27.example/", "leave the original anchor intact");
  assert.equal(mineHub(page(html.replaceAll(/<a[^>]*>|<\/a>/g, ""))), null, "bare text URLs are not links");
  const mixed = page('<li><strong>WebGL</strong><a href="https://foo.example/">www.foo.example</a>' +
    '<a href="https://bar.example/">www.bar.example</a></li>');
  assert.ok(mixed.discovery.links.every(link => !link.caption), "do not transfer titles between destinations");
});

test("merge duplicate icon anchors and recognize a list of short names with substantial descriptions", () => {
  const list = (n, icons, description) => directory(n, i => {
    const open = '<a href="https://tool' + i + '.example/">';
    return '<li>' + (icons ? open + '<img src="icon.png"></a>' : '') +
      open + 'T' + i + '</a><p>' + description + '</p></li>';
  });
  const long = "A summary of the main tools and their features. ".repeat(3);
  for (const icons of [true, false]) {
    const items = list(36, icons, long);
    const hits = mineHub(page(items));
    assert.equal(hits?.length, 10);
    assert.ok(hits.every(link => /^T\d+$/.test(link.text)));
    assert.equal(mineHub(page(list(23, icons, long))), null);
    assert.equal(mineHub(page(items + "unrelated ".repeat(2000))), null);
  }
  const duplicates = directory(30, i => {
    const open = '<a href="https://ref' + i + '.example/">';
    return open + '<img src="/logo"></a>' + open + 'Design tool ' + i + '</a>' +
      '<p>A short description outside each site label.</p>';
  });
  assert.ok(mineHub(page(duplicates))?.every(link => link.text));
});

test("sidebars, citations, news, and internal navigation cannot establish a directory", () => {
  for (const region of ["aside", "footer", "cite", 'section role="doc-bibliography"', 'ol class="references"', 'div class="sidebar"']) {
    const input = page('<main>Article</main><' + region + '>' + directory(36) + '</' + region.split(" ")[0] + '>' +
      '<a href="https://normal.example/">Normal</a>');
    assert.equal(mineHub(input), null, region);
    assert.ok(input.discovery.links.slice(0, 36).every(link => link.auxiliary), region);
    assert.deepEqual(input.discovery.links.at(-1), { href: "https://normal.example/", text: "Normal" });
  }
  for (const path of ["/news/local/story", "/articles/headline", "/2025/07/news", "/publications/2024"]) {
    const news = directory(30, i =>
      '<article><a href="https://paper' + i + '.example' + path + '">The latest headline</a></article>');
    assert.equal(mineHub(page(news)), null, path);
  }
  const nav = '<nav>' + directory(20, i => '<a href="/index/' + i + '">Long internal page name</a>') + '</nav>';
  assert.equal(mineHub(page(directory(12) + nav)), null);
  const mixed = page('<aside>' + directory(24, i => '<a href="https://sidebar' + i + '.example/">WebGL</a>') +
    '</aside><nav>' + directory(25, i => '<article><a href="https://normal' + i + '.example/">WebGL tool</a></article>') + '</nav>');
  assert.ok(mineHub(mixed, ["WebGL"])?.every(link => link.href.includes("normal")));
});

test("expanded HTML scanning is opt-in, bounded, and streams only decoded visible text", () => {
  const chunks = [];
  const options = { expanded: true, onVisibleText: text => chunks.push(text) };
  const markup = '<head>not visible</head><body><script>' + "X".repeat(660000) + '</script>' +
    '<p hidden>invisible</p><span>Math &amp; Art</span><main>text</main></body>';
  assert.equal(analyzeDiscoveryHtml(markup, home).textLength, 0);
  const info = analyzeDiscoveryHtml(markup, home, options);
  assert.equal(info.textLength, 12);
  assert.equal(chunks.join(""), "Math & Arttext");
  chunks.length = 0;
  assert.equal(analyzeDiscoveryHtml("x".repeat(1_300_001), home, options).textLength, 0);
  assert.deepEqual(chunks, []);
  assert.equal(analyzeDiscoveryHtml("x".repeat(1_300_000), home, { expanded: true }).textLength, 1_300_000);
  assert.ok(analyzeDiscoveryHtml(directory(900), home, { expanded: true }).links.length <= 512);
});

test("named index ratios use text labels but a wall of unnamed icons remains ineligible", () => {
  const index = directory(32, i => '<a href="https://index' + i + '.example/">Design tool ' + i +
    '</a><p>A short description outside each site label.</p>');
  const internal = directory(16, i => '<a href="/group/' + i + '">Group</a>');
  const icons = n => directory(n, i => '<a href="/icon/' + i + '"><img src="/icon.png"></a>');
  const named = index + internal;
  assert.equal(mineHub(page(named))?.length, 10);
  assert.equal(mineHub(page(named + icons(3)))?.length, 10);
  assert.equal(mineHub(page(named + icons(3) + '<a href="/group/more">More</a>')), null);
  assert.equal(mineHub(page(named + icons(33))), null);
  assert.equal(mineHub(page(named + icons(3) + '<script src="/ads.js"></script>'.repeat(3))), null);
});

test("only a usable choice and a submit control in the same safe form establish a selector tool", () => {
  const choices = '<option value="1">One</option><option value="2">Two</option>';
  const select = '<select name="count">' + choices + '</select>';
  const run = '<input type="submit" value="Roll">';
  for (const content of [select + run, '<button type="submit">Draw</button>' + select,
    '<select><option>Red</option><option>Green</option></select>' + run]) {
    assert.equal(page('<form method="get" action="/draw">' + content + '</form>').discovery.hasToolControl, true);
  }
  for (const html of [
    select + run, '<form>' + select + '</form><form>' + run + '</form>',
    '<form><select><option>Only one</option></select>' + run + '</form>',
    '<form><select><option value="x">A</option><option value="x">B</option></select>' + run + '</form>',
    '<form><select><option>Red</option><option disabled>Green</option></select>' + run + '</form>',
    '<form><select disabled>' + choices + '</select>' + run + '</form>',
    '<form>' + select + '<input type=submit disabled></form>',
    '<form>' + select + '<button type="button">Sign up</button></form>',
    '<form>' + select + run + '<input type="password"></form>',
    '<form action="https://else.example/run">' + select + run + '</form>',
    '<form method=post>' + select + run + '</form>', '<nav><form>' + select + run + '</form></nav>',
    '<form role=search>' + select + run + '</form>', '<form action="/login">' + select + run + '</form>',
    '<form>' + select + '<input type=search>' + run + '</form>', '<form>' + select + run
  ]) assert.ok(!page(html).discovery.hasToolControl, html);
});

test("sibling hosts can describe an index but never count as independent external destinations", () => {
  const external = n => directory(n, i => '<a href="https://external' + i + '.example/">Service ' +
    i + '</a><p>Service documentation and details.</p>');
  const related = n => directory(n, i => '<a href="https://team' + i + '.index.example/">Lab</a>');
  const local = n => directory(n, i => '<a href="/team/' + i + '">Team</a>');
  const hits = mineHub(page(external(36) + related(15) + local(12)));
  assert.equal(hits?.length, 10);
  assert.ok(hits.every(hit => hit.href.startsWith("https://external")));
  assert.equal(mineHub(page(external(36) + local(27))), null);
  assert.equal(mineHub(page(external(24) + related(25))), null);
  assert.equal(mineHub(page(external(23) + related(8))), null);
  assert.equal(mineHub(page(related(60))), null);
});

test("account, payment, destructive and language forms are not evidence of an interactive tool", () => {
  const options = '<option value="a">A</option><option value="b">B</option>';
  const select = '<select name="count">' + options + '</select>';
  const run = '<button type="submit"><strong>Roll</strong> dice</button>';
  const form = (action, body) => '<form action="' + action + '">' + body + '</form>';
  for (const path of ["/log-in", "/pay", "/buy", "/delete", "/settings/language", "/sign_in", "/subscribe", "/oauth"]) {
    assert.ok(!page(form(path, select + run)).discovery.hasToolControl, path);
  }
  for (const body of [
    select + '<button type="submit"><b>Log</b> in</button>',
    select + '<button>Choose language</button>',
    select + '<button>Go</button>',
    select + '<button aria-label="Buy a plan">Start</button>',
    select + '<input type=submit value="Delete">',
    select + '<input type=submit value="Subscribe">',
    select + '<button>Start <b>subscription</b></button>',
    select.replace("count", "language") + run, select.replace("count", "locale") + run,
    select + '<input type=password>' + run,
    '<input type=number><input type=password>' + run,
    '<textarea></textarea><button>Log in</button>'
  ]) assert.ok(!page(form("/timer", body)).discovery.hasToolControl, body);
  assert.equal(page(form("/dice", select + run)).discovery.hasToolControl, true);
  assert.equal(page(form("/dice", select + '<input type=submit value="Roll again">')).discovery.hasToolControl, true);
  assert.equal(page(form("/log-in", select + run) + '<main><textarea></textarea></main>').discovery.hasToolControl, true);
});

test("the same destination in navigation and page content keeps both sources distinguishable", () => {
  const link = '<a href="/tools/timer">Timer</a>';
  const links = page('<nav><span>' + link + '</span></nav><div role="navigation">' + link +
    '</div><main>' + link + '</main>').discovery.links;
  assert.deepEqual(links.map(l => l.menu), [true, true, undefined]);
});

test("a converter needs a visible file chooser and paired format selectors within one widget", () => {
  const button = label => '<button type="button" aria-label="' + label + '"></button>';
  const source = button("Input format: GIF. Click to change.");
  const target = button("Output format: PNG. Click to change.");
  const choose = button("Select file");
  const panel = children => '<section><div>' + children + '</div></section>';
  const controls = source + target + choose;
  const has = html => !!page(html).discovery.hasToolControl;
  assert.ok(has(panel('<div>' + source + target + '</div><div>' + choose + '</div><input type=file hidden>')));
  assert.ok(has(panel(button("Choose files") + button("Output format: WAV") + button("Input format: MP3"))));
  for (const bad of [
    source + target, source + choose, source + source + choose, target + choose,
    controls.replace("PNG", "GIF"), controls.replace("Select file", "Upload file"),
    controls.replace("Select file", "Select file and buy"), controls.replace("Select file", "Select file source"),
    controls.replace("Input", "Select"), controls.replace("Output", "Current"),
    controls.replace('type="button"', 'type="submit"'), controls.replace('aria-label', 'form="order" aria-label'),
    controls.replace("<button", "<button disabled"), controls.replace("<button", "<button hidden"),
    controls.replace("<button", '<button formaction="/checkout"'),
    controls.replace("Select file", "Login to select file"), source + target + '<input type="file" class="hidden">',
    '<nav>' + controls + '</nav>', '<form action="/pay">' + controls + '</form>',
    '<aside>' + controls + '</aside>', '<dialog>' + controls + '</dialog>',
    '<section>' + source + target + '</section><section>' + choose + '</section>'
  ]) assert.equal(has(panel(bad)), false, bad);
  assert.equal(has('<div>' + controls), false);
});

test("a submit override, external form owner or split restricted operation invalidates a form", () => {
  const form = action => '<form action="/run"><input type="number">' + action + '</form>';
  for (const action of [
    '<button type="submit" formaction="/checkout">Buy</button>',
    '<button type="submit" formmethod="post">Run</button>',
    '<input type="submit" formaction="/account" value="Run">',
    '<button form="other">Calculate</button>',
    '<button><span>Sub</span><span>scribe</span></button>',
    '<button aria-label="Run">Lo<b>gin</b></button>',
    '<button><span>Start</span><b> payment</b></button>'
  ]) assert.ok(!page(form(action)).discovery.hasToolControl, action);
  assert.ok(page(form("<button>Cal<b>culate</b></button>")).discovery.hasToolControl);
});

test("a closed format toolbar can share a file chooser with its direct widget only", () => {
  const button = text => '<button type="button" aria-label="' + text + '"></button>';
  const pair = button("Input format: MP3") + button("Output format: WAV");
  const toolbar = '<section>' + '<div>'.repeat(7) + pair + '</div>'.repeat(7) + '</section>';
  const choose = '<div>' + button("Select file") + '</div>';
  assert.ok(page('<main><div>' + toolbar + choose + '</div></main>').discovery.hasToolControl);
  assert.ok(!page('<main>' + toolbar + choose + '</main>').discovery.hasToolControl);
  assert.ok(!page('<div><div>' + toolbar + '</div>' + choose + '</div>').discovery.hasToolControl);
  assert.ok(!page('<div>' + toolbar.replace("</section>", "") + choose + '</div>').discovery.hasToolControl);
});

test("split date controls need two complete matching dates and an explicit safe calculation", () => {
  const date = i => ['dd','mm','yyyy'].map(p =>
    '<input type=text placeholder="' + p + '" name="' + p[0] + i + '">').join("");
  const run = '<input type=submit value="Calculate duration">';
  const form = fields => '<form action="/date/difference" method=get>' + fields + '</form>';
  const both = date(1) + date(2);
  const check = html => !!page(html).discovery.hasToolControl;
  const valid = form(both + run);
  assert.ok(check(valid));
  assert.ok(check(form(date(2) + date(1) + '<button>Compute days</button>')));
  for (const invalid of [
    form(date(1) + run), form(date(1) + date(1) + run), form(date(1)) + form(date(2) + run),
    form(both), form(both + '<button>Start</button>'), form(both + '<button>Calculate and pay</button>'),
    form(both + run + '<input type=password>'), form(both + run + '<input type=email>'),
    form(both + run + '<input name="birthday">'), form(both + run + '<input name="booking">'),
    valid.replace("method=get", "method=post"), valid.replace("m2", "m3"),
    valid.replace("d1", "y1"), valid.replace('name="y2"', 'name="y2" readonly'),
    valid.replace('name="m1"', 'name="m1" hidden'), valid.replace('name="y2"', 'name="y2" disabled'),
    valid.replace("/date/difference", "/checkout"), valid.replace("/date/difference", "/reservation"),
    valid.replace("/date/difference", "https://other.example/"), valid.replace("</form>", "")
  ]) assert.equal(check(invalid), false, invalid);
});

function oldIndex(n, address = i => 'http://press' + i + '.example/', label = i => 'Daily ' + i) {
  return directory(n, i => '<li><h4><a href="' + address(i) + '">' + label(i) +
    '</a></h4><p><strong>' + address(i) + '</strong><br>Local papers, editorial news and features.</p></li>');
}

test("a legacy catalogue can suggest HTTPS roots without returning or following HTTP links", () => {
  const doc = page(oldIndex(28));
  assert.deepEqual(doc.discovery.links, []);
  const checked = [];
  let measure;
  const choices = mineHub(doc, ["Daily 18"], href => {
    checked.push(href);
    return !href.includes('press0.');
  }, stats => { measure = stats; });
  assert.equal(choices?.length, 10);
  assert.equal(choices[0].href, 'https://press18.example/');
  assert.ok(choices.every(l => l.href.startsWith('https:') && !l.href.includes('press0.')));
  assert.equal(checked.length, 28);
  assert.ok(checked.every(href => /^https:\/\/press\d+\.example\/$/.test(href)));
  assert.equal(measure.externalSites, 0);
  assert.equal(measure.httpsRootHints, 28);
  assert.deepEqual(mineHub(doc, [], () => false), []);
  assert.ok(!mineHub(page(oldIndex(12) + directory(12)))?.some(l => l.href.includes("press")));
});

test("a bare name cannot upgrade a link without an unambiguous annotated catalogue", () => {
  const input = oldIndex(28);
  for (const html of [
    oldIndex(23), oldIndex(30, undefined, () => "Publisher"),
    oldIndex(30, i => "http://press" + i + ".one.co.uk/"),
    input.replaceAll("<strong>http://", "<strong>https://not-"),
    input.replaceAll("<strong>", "<strong hidden>"), input.replaceAll("<p>", "<p><a href='/ad'>See more</a>"),
    input.replaceAll("</li>", ""), input.replaceAll("<li>", "<li hidden>"),
    input.replaceAll("http://", "http://user@"), input.replaceAll(".example/", ".example:80/"),
    input.replaceAll(".example/", ".example/?id=1"), input.replaceAll(".example/", ".example/#hash"),
    input.replaceAll(".example/", ".example/article"), input.replaceAll(".example/", ".internal/"),
    input.replaceAll(".example/", ".youtube.com/"), input.replaceAll(".example/", ".index.example/"),
    '<nav>' + input + '</nav>', '<aside>' + input + '</aside>', input + '<script src="/ads.js"></script>'.repeat(3),
    input + 'Article text. '.repeat(1200)
  ]) {
    const doc = page(html);
    assert.equal(mineHub(doc), null, html.slice(0, 90));
    assert.ok(!doc.discovery.links.some(l => l.href.startsWith("http:")));
  }
});

test("a file drop area requires two visible, matching format cues and a non-navigating chooser", () => {
  const doc = (body, leaf = "rotate_png") => analyzeDiscoveryHtml(body, home + leaf);
  const start = '<div class="drop-zone">', end = '</div>';
  const button = '<a id="select-files" href="javascript:;"><span>Choose PNG file</span></a>';
  const hint = '<div>Or drop PNGs here</div>';
  const valid = start + button + hint + end;
  assert.equal(doc(valid).hasToolControl, true);
  assert.deepEqual(doc(valid).links, []);
  assert.ok(doc(valid.replace(button, '<button type="button">Pick PNG files</button>')).hasToolControl);
  assert.ok(doc(valid.replace("drop-zone", "uploader").replace("javascript:;", "#")).hasToolControl);
  for (const path of ["merge_pdf","tools/picker","examples", "signup", ""]) assert.ok(!doc(valid, path).hasToolControl);
  for (const blocked of [
    button + hint, start + button + end, start + hint + end, start + button + hint,
    start + button + end + start + hint + end, '<form action="/submit">' + valid + '</form>',
    '<nav>' + valid + '</nav>', '<aside>' + valid + '</aside>', '<div inert>' + valid + '</div>',
    valid.replace("PNGs", "JPGs"), valid.replace("Choose", "Upload"), valid.replace("Choose", "Login to choose"),
    valid.replace("select-files", "login"), valid.replace('href=', 'title="Buy" href='),
    valid.replace("javascript:;", "javascript:pay()"), valid.replace("javascript:;", "/upload"),
    valid.replace("javascript:;", "https://other.example/"), valid.replace("<a ", "<a disabled "),
    valid.replace("<a ", "<a onclick='go()' "), valid.replace("<span>", "<span hidden>"),
    valid.replace("<div>Or", "<div hidden>Or"), valid.replace("</a>", "")
  ]) assert.ok(!doc(blocked).hasToolControl, blocked);
});

test("a missing or relative source still permits text inspection without inferring a file operation", () => {
  for (const source of [undefined, "", "/crop-image", "not a url"]) {
    assert.equal(analyzeDiscoveryHtml("<main>Example</main>", source).contentLength, 7);
  }
});

test("nested list items cannot claim the same descriptions repeatedly", () => {
  const nested = oldIndex(26).replaceAll("</li>", "") + "</li>".repeat(26);
  assert.equal(mineHub(page("Article text. ".repeat(130) + nested)), null);
  assert.equal(mineHub(page('<li><ul>' + oldIndex(26) + '</ul></li>'))?.length, 10);
});

test("drop actions keep visible text separate from vector descriptions and section boundaries", () => {
  const input = '<button type="button"><svg><desc>Attach a file</desc><path/></svg>Select CSV files</button>';
  const note = '<span>Drop CSV here</span>';
  const widget = body => analyzeDiscoveryHtml('<div class="droparea">' + body + '</div>', home + 'compress-csv');
  const info = widget(input + note);
  assert.equal(info.hasToolControl, true);
  assert.equal(info.contentLength, "SelectCSVfilesDropCSVhere".length);
  assert.equal(widget(input.replace("<desc>", "<text>").replace("</desc>", "</text>") + note).hasToolControl, undefined);
  assert.equal(analyzeDiscoveryHtml("<desc>Shown</desc>", home).contentLength, 5);
  for (const tag of ["section", "article", "li", "fieldset"]) {
    const wrap = value => "<" + tag + ">" + value + "</" + tag + ">";
    assert.ok(!widget(wrap(input) + wrap(note)).hasToolControl);
  }
});

test("a format label cannot hide a different direction or a restricted visible action", () => {
  const pair = '<div><button type=button aria-label="Input format: GIF">GIF</button>' +
    '<button type=button aria-label="Output format: PNG">PNG</button>' +
    '<button type=button aria-label="Select file">Choose a file</button></div>';
  const has = (markup, path = 'gif-to-png') => !!analyzeDiscoveryHtml(markup, home + path).hasToolControl;
  assert.ok(has(pair));
  assert.ok(!has(pair, "png-to-gif"));
  assert.ok(!has(pair, "mp3-to-wav"));
  for (const action of ["Buy", "Sign in", "Lo<b>gin</b>", "Submit", "Sub<span>scribe</span>"]) {
    assert.ok(!has(pair.replace("Choose a file", action)), action);
  }
  for (const attr of ['name="purchase-payment"', 'title="Subscribe"', 'id="checkout"']) {
    assert.ok(!has(pair.replace('type=button', attr + ' type=button')));
  }
});
