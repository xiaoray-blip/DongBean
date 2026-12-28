import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeDiscoveryHtml } from "../lib/hubMining.mjs";
import { findDeepEntry, isDeepEntryUrl } from "../lib/deepEntry.mjs";

const origin = "https://maker.example";
const title = "工具工作台";
const child = (href, extra = {}) => ({
  href, title, bodyText: "原".repeat(300), meta: {}, frameRestricted: false,
  ...extra
});
const link = (href, text = "立即体验") => ({ href: new URL(href, origin).href, text });
function landing(links, options = {}) {
  return {
    href: origin + "/", title: "在线制作工具", frameRestricted: false, bodyText: "欢迎体验",
    discovery: { textLength: 4, ctaCount: 2, links, ...options }
  };
}
const allowed = () => true;

// Labeled synthetic HTML snippets exercising the actual landing-page parser. All probes are local fixtures.
const examples = [
  ["/play", "在线体验", "/play"],
  ["/editor", "Open editor", "/editor"],
  ["/paint/canvas", "开始绘制", "/paint/canvas"],
  ["/color/palette", "Try now", "/color/palette"],
  ["/实验室", "进入实验室", "/实验室"],
  ["/learn/examples", "浏览示例", "/learn/examples"],
  ["/showcase", "Explore gallery", "/showcase"],
  ["/demo", "演示", "/demo"],
  ["/map", "打开地图", "/map"],
  ["/sandbox", "Launch", "/sandbox"],
  ["/audio/studio", "打开工作台", "/audio/studio"],
  ["/en/playground", "Get started", "/en/playground"],
  ["/zh-CN/tools", "查看工具", "/zh-CN/tools"],
  ["/try", "免费试用", "/try"],
  ["/game/puzzle", "立即试玩", "/game/puzzle"],
  ["/calculator", "Start", "/calculator"],
  ["/workspace#first", "Start now", "/workspace"],
  ["/preview", "Try demo", "/preview"],
  ["/login", "登录体验", null],
  ["/pricing", "立即购买", null]
];

test("20 synthetic promotional pages with labeled outcomes, including two with no public entry", async () => {
  let hits = 0;
  for (const [path, text, expected] of examples) {
    const input = landing([]);
    const html = `<header><a href="/signup">开始使用</a></header>
      <main><button>Try now</button><a href="${path}"><span>${text}</span></a></main>
      <a href="/about">了解更多</a><a hidden href="/fake">Try demo</a>`;
    input.discovery = analyzeDiscoveryHtml(html, input.href);
    const result = await findDeepEntry(input, { allowed, probe: async href =>
      child(href, { discovery: analyzeDiscoveryHtml("<main>" + "字".repeat(300) + "</main>", href) })
    });
    assert.equal(result?.href ?? null, expected && new URL(expected, origin).href, path);
    if (result) hits++;
  }
  assert.equal(hits, 18);
  assert.equal(examples.length, 20);
});

test("do not probe outside short landing pages with at least two actions", async () => {
  const links = [link("/demo")];
  let calls = 0;
  const options = { allowed, probe: async href => { calls++; return child(href); } };
  for (const page of [null, {}, landing([]), landing(links, { textLength: 400 }),
    landing(links, { textLength: -1 }), landing(links, { ctaCount: 1 }),
    { ...landing(links), href: origin + "/articles/123" }, { ...landing(links), frameRestricted: true }]) {
    assert.equal(await findDeepEntry(page, options), null);
  }
  assert.equal(calls, 0);
  assert.ok(await findDeepEntry(landing(links, { textLength: 399 }), options));
});

test("do not request cross-origin, unsafe, excluded or nonspecific links even under enticing labels", async () => {
  const unsafe = [
    "/", "/#demo", "//app.maker.example/try", "http://maker.example/play", "https://user@maker.example/try",
    "https://maker.example:8080/play", "/login", "/sign-in/", "/%6cogin", "/%256cogin",
    "/auth/token", "/delete/account", "/demo/download/game", "/try?api_key=key", "/try?sess=key",
    "/try?next=https://other.example", "/cart", "/privacy", "/legal/terms", "/download/file.dmg",
    "/asset/install.exe", "/try/access.pdf", "/plan/checkout", "/try/logout", "/trial/subscribe",
    "/tool/activate", "/redirect", "/reset-password", "/api/v1", "/demo/remove", "/付款/订单"
  ];
  for (const path of unsafe) assert.equal(isDeepEntryUrl(link(path).href, origin), false, path);
  const links = unsafe.map(path => link(path));
  links.push(link("/go", "立即注册"), link("/press", "新闻"), link("/demo", "立即下载"), link("/play"));
  const calls = [];
  const result = await findDeepEntry(landing(links), {
    allowed: href => !href.endsWith("/play"), probe: async href => { calls.push(href); return child(href); }
  });
  assert.deepEqual(calls, []);
  assert.equal(result, null);
});

test("deduplicate, rank by local anchors, stay within two probes and preserve the verified final URL", async () => {
  const links = [link("/demo/audio", "音频演示"), link("/demo/icon", "图标演示"), link("/demo/icon#two", "图标演示"),
    link("/demo/animation", "动画演示")];
  const calls = [];
  const options = { allowed, anchors: ["图标"], probe: async href => {
    calls.push(href);
    if (calls.length === 1) throw Error("404");
    return child(origin + "/live/ready");
  } };
  assert.equal((await findDeepEntry(landing(links), options)).href, origin + "/live/ready");
  assert.deepEqual(calls, [origin + "/demo/icon", origin + "/demo/audio"]);
  let failed = 0;
  assert.equal(await findDeepEntry(landing(links), {
    allowed, probe: async () => { failed++; throw Error("robots denied"); }
  }), null);
  assert.equal(failed, 2);
});

test("refuse disallowed redirects, login walls, empty shells, downloads and dead responses", async () => {
  for (const extra of [
    { href: origin + "/" }, { href: origin + "/private" }, { href: "https://elsewhere.example/demo" },
    { href: origin + "/checkout" }, { title: "登录后使用" }, { title: "Privacy Policy" },
    { bodyText: "请先登录后继续。" + "附".repeat(310) },
    { bodyText: "Sign in to continue. " + "a".repeat(310) }, { bodyText: " ".repeat(345) },
    { bodyText: "短".repeat(299) }, { discovery: { textLength: 299 } },
    { bodyText: "😀".repeat(150) }, { frameRestricted: true }, { status: 403 }, { statusCode: 204 }
  ]) {
    const result = await findDeepEntry(landing([link("/demo")]), {
      allowed: href => !href.endsWith("/private"), probe: async href => child(href, extra)
    });
    assert.equal(result, null, JSON.stringify(extra));
  }
});

test("recheck exclusion policy after a probe, even for the identical URL", async () => {
  let excluded = false;
  const result = await findDeepEntry(landing([link("/demo")]), {
    allowed: () => !excluded, probe: async href => { excluded = true; return child(href); }
  });
  assert.equal(result, null);
});

test("cancellation discards late successes and prevents starting a second probe", async () => {
  for (const when of ["before", "during", "failure"]) {
    const controller = new AbortController();
    if (when === "before") controller.abort();
    let calls = 0;
    await assert.rejects(findDeepEntry(landing([link("/demo"), link("/play")]), {
      signal: controller.signal, allowed, probe: async href => {
        calls++;
        controller.abort();
        if (when === "failure") throw Error("transport closed");
        return child(href);
      }
    }), { name: "AbortError" });
    assert.equal(calls, when === "before" ? 0 : 1);
  }
});

test("readable API demonstrations remain eligible when their titles describe their topic", async () => {
  const entry = await findDeepEntry(landing([link("/playground", "Open API playground")]), {
    allowed, probe: async href => child(href, { title: "Interactive API Playground" })
  });
  assert.equal(entry?.href, origin + "/playground");
});

test("a long product homepage requires an explicit tool address and a matching action label", async () => {
  const cases = [
    ["/play/", "Playground", true], ["/demo", "View demos", true],
    ["/docs/latest/samples", "Samples", true], ["/syntax/all-examples", "Examples", true],
    ["/editor", "Open editor", true], ["/tools/calculator", "Calculator", true],
    ["/blog/try", "Playground", false], ["/editor", "Contact us", false],
    ["/shop", "Playground", false], ["/docs", "Start", false],
    ["/examples", "See privacy policy", false], ["/editor", "Try now", false]
  ];
  for (const [path, caption, expected] of cases) {
    const html = '<main>' + 'Product features '.repeat(100) + '<a href="' + path + '">' + caption + '</a></main>';
    const input = landing([]);
    input.discovery = analyzeDiscoveryHtml(html, input.href);
    const tried = [];
    const result = await findDeepEntry(input, { allowed, probe: async href => {
      tried.push(href);
      return child(href);
    } });
    assert.equal(!!result, expected, path + " " + caption);
    assert.equal(tried.length, Number(expected));
  }
});

function longProductPage(entries) {
  const page = landing([]);
  const links = entries.map(([path, label]) => `<a href="${path}"><span>${label}</span></a>`).join("");
  const html = `<main><p>${"Product features ".repeat(100)}</p>${links}</main>`;
  page.discovery = analyzeDiscoveryHtml(html, page.href);
  return page;
}

for (const [path, label] of [
  ["/try/", "Try in browser"],
  ["/fiddle", "Try it live!"],
  ["/visualize.html", "Start Visualizing"],
  ["/online-compiler", "Online Compiler"],
  ["/puzzle-solver", "Solve puzzle"]
]) {
  test(`long homepages recognize ${label} at ${path}`, async () => {
    const page = longProductPage([[path, label]]);
    const result = await findDeepEntry(page, { allowed, probe: async href => child(href) });
    assert.equal(result?.href, origin + path);
  });
}

test("long homepages do not probe school demo bookings, restricted actions or misleading matches", async () => {
  const negatives = [
    ["/school/demo", "Book a school demo"],
    ["/demo", "Request a demo for your school"],
    ["/schools/demo", "Schedule a school demo"],
    ["/try/", "Sign in to try in browser"],
    ["/fiddle", "Log in to try it live!"],
    ["/puzzle-solver", "Submit to solve puzzle"],
    ["/online-compiler", "Install online compiler"],
    ["/login/visualize.html", "Start Visualizing"],
    ["/editor", "Try now"],
    ["/fiddler", "Try it live!"],
    ["/online-compiler", "Solve puzzle"],
    ["/puzzle-solver", "Online Compiler"],
    ["/visualize.html", "View project history"],
    ["/features", "Start Visualizing"],
    ["/guide", "Try in browser"],
    ["/community", "Welcome"]
  ];
  for (const [path, label] of negatives) {
    const tried = [];
    const result = await findDeepEntry(longProductPage([[path, label]]), {
      allowed, probe: async href => { tried.push(href); return child(href); }
    });
    assert.deepEqual(tried, [], path + " " + label);
    assert.equal(result, null, path + " " + label);
  }
});

test("a direct editor or compiler takes precedence over earlier example lists", async () => {
  for (const tool of [["/editor", "Open editor"], ["/online-compiler", "Online Compiler"]]) {
    const page = longProductPage([["/examples", "Examples"], ["/docs/latest/samples", "Samples"], tool]);
    const tried = [];
    const result = await findDeepEntry(page, {
      allowed, probe: async href => { tried.push(href); return child(href); }
    });
    assert.deepEqual(tried, [origin + tool[0]]);
    assert.equal(result?.href, origin + tool[0]);
  }
});

test("functional entry hints need a matching static path and visible controls at the final destination", async () => {
  const usableHtml = control => "<main>" + "This utility operates in the browser. ".repeat(15) + control + "</main>";
  for (const [path, label, control] of [
    ["/tools/counter.html", "Online counter", '<input type="number">'],
    ["/color-picker/", "Color picker", '<input type="color">'],
    ["/compress-image", "Compress image", '<input type="file">'],
    ["/json-to-csv", "JSON to CSV", "<textarea></textarea>"],
    ["/units/converter", "Unit Converter", '<select><option>m</option></select><input type="number">']
  ]) {
    const page = longProductPage([[path, label]]);
    const attempt = async markup => findDeepEntry(page, { allowed, probe: async href => child(href, {
      discovery: analyzeDiscoveryHtml(usableHtml(markup), href)
    }) });
    assert.equal((await attempt(control))?.href, origin + path, path);
    for (const bad of ["", "<aside>" + control + "</aside>", "<div hidden>" + control + "</div>",
        "<template>" + control + "</template>", '<input type="search"><button>Search</button>',
        '<input type="number" disabled>', "<textarea hidden></textarea>"]) {
      assert.equal(await attempt(bad), null, path + " " + bad);
    }
    assert.equal(await findDeepEntry(page, { allowed, probe: async href => child(href, {
      bodyText: "Sign in to continue", discovery: analyzeDiscoveryHtml(usableHtml(control), href)
    }) }), null);
  }
});

test("functional entry hints never promote unrelated actions, help pages or auxiliary links", async () => {
  const pairs = [
    ["/export-csv", "Export CSV"], ["/tools/backup", "Start recovery"], ["/reset-password", "Reset password"],
    ["/docs/pdf-to-png", "PDF to PNG"], ["/merge-image", "Merge PDF"], ["/delete/image", "Delete image"],
    ["/install/image-converter", "Install image converter"], ["/tools/picker", "Sign in to use picker"],
    ["/apps/status", "Status"], ["/json-to-csv", "How to convert JSON to CSV"]
  ];
  const page = longProductPage(pairs);
  page.discovery.links.push({ href: origin + "/demo", text: "Demo", auxiliary: true });
  const calls = [];
  await findDeepEntry(page, { allowed, probe: async href => { calls.push(href); return child(href); } });
  assert.deepEqual(calls, []);
});

test("a weak tool hint cannot outrank a known editor or claim a redirect to an unrelated control", async () => {
  const page = longProductPage([["/tools/counter.html", "Online counter"], ["/editor", "Open editor"]]);
  const checked = [];
  const result = await findDeepEntry(page, { allowed, probe: async href => { checked.push(href); return child(href); } });
  assert.equal(result.href, origin + "/editor");
  assert.equal(checked.length, 1);
  const redirected = await findDeepEntry(longProductPage([["/tools/counter.html", "Online counter"]]), {
    allowed, probe: async () => child(origin + "/store", { discovery: { textLength: 500, hasToolControl: true } })
  });
  assert.equal(redirected, null);
});

function handshakeReset() {
  return Object.assign(Error("connection reset"), { code: "ECONNRESET", crawlPhase: "tls_handshake" });
}

test("a first TLS handshake reset may spend only the second child slot on the same destination", async () => {
  for (const fallback of [[], [link("/demo", "Demo")]]) {
    const input = landing([link("/play", "Play"), ...fallback]);
    for (const secondReset of [false, true]) {
      const visits = [];
      const result = await findDeepEntry(input, { allowed, probe: async href => {
        visits.push(href);
        if (visits.length === 1 || secondReset) throw handshakeReset();
        return child(href);
      } });
      assert.deepEqual(visits, [origin + "/play", origin + "/play"]);
      assert.equal(result?.href ?? null, secondReset ? null : origin + "/play");
    }
  }
});

test("unmarked errors never retry the source and a late handshake reset cannot add a third slot", async () => {
  const input = landing([link("/play", "Play"), link("/demo", "Demo")]);
  for (const error of [
    Error("ECONNRESET during TLS handshake"), Object.assign(Error(), { code: "ECONNRESET" }),
    Object.assign(handshakeReset(), { code: "ETIMEDOUT" }),
    Object.assign(handshakeReset(), { crawlPhase: "response" }), Error("robots_disallow")
  ]) {
    const calls = [];
    const result = await findDeepEntry(input, { allowed, probe: async href => {
      calls.push(href);
      throw calls.length === 1 ? error : handshakeReset();
    } });
    assert.equal(result, null);
    assert.deepEqual(calls, [origin + "/play", origin + "/demo"]);
  }
});

test("a handshake retry honors cancellation, changed exclusions, and final page checks", async () => {
  const input = landing([link("/play", "Play")]);
  for (const block of ["cancel", "exclude", "foreign", "short", "login"]) {
    const ctl = new AbortController();
    let n = 0;
    const result = findDeepEntry(input, { signal: ctl.signal, allowed: () => !n || block !== "exclude",
      probe: async href => {
        if (++n === 1) {
          if (block === "cancel") ctl.abort();
          throw handshakeReset();
        }
        if (block === "foreign") return child("https://elsewhere.example/play");
        if (block === "short") return child(href, { bodyText: "abc" });
        return child(href, { title: "Login required" });
      }
    });
    if (block === "cancel") await assert.rejects(result, { name: "AbortError" });
    else assert.equal(await result, null);
    assert.equal(n, ["cancel", "exclude"].includes(block) ? 1 : 2, block);
  }
});

function toolPage(href, control = "<textarea></textarea>") {
  const html = "<main>" + "Use this utility in your browser. ".repeat(16) + control + "</main>";
  return child(href, { discovery: analyzeDiscoveryHtml(html, href) });
}

test("a matching card heading, format pair or accessible name can identify a utility", async () => {
  for (const [path, caption] of [
    ["/tools/notepad.html", "<b>Online notePad</b><small>Write a note</small>"],
    ["/units/converter", "<span>Unit converter</span><span>Length or weight</span>"],
    ["/json-to-csv", "<strong>JSON</strong><em>CSV</em><small>Export tabular text</small>"],
    ["/png-to-webp", "PNG to WebP Converter"],
    ["/online-stopwatch", "Online Stopwatch"], ["/counter", "Counter online"],
    ["/music/metronome", "Metronome"], ["/dice/", "Dice Roller"],
    ["/lists/", "List randomizer"], ["/scrambler", "Scrambler"]
  ]) {
    const page = longProductPage([[path, caption]]);
    const result = await findDeepEntry(page, { allowed, probe: async href => toolPage(href) });
    assert.equal(result?.href, origin + path, path);
    assert.equal(await findDeepEntry(page, { allowed, probe: async href => toolPage(href, "<input type=search>") }), null, path);
  }
  const page = longProductPage([]);
  page.discovery = analyzeDiscoveryHtml("x".repeat(700) +
    '<a href="/color-picker" aria-label="Color Picker"><svg></svg></a>', page.href);
  const result = await findDeepEntry(page, { allowed, probe: async href => toolPage(href, "<input type=color>") });
  assert.equal(result?.href, origin + "/color-picker");
});

test("card fragments cannot conceal a restriction, reverse the conversion or turn a guide into a tool", async () => {
  const page = longProductPage([
    ["/png-to-webp", "<b>WebP</b><span>PNG</span><small>Export</small>"],
    ["/xml-to-csv", "<b>XML</b><span>CSV</span><em>Upload first</em>"],
    ["/tools/notepad", "<b>Notepad</b><small>Sign in to use</small>"],
    ["/tools/timer", "<strong>Guide</strong><span>Timer</span>"],
    ["/guides/timer", "<b>Timer</b><span>Quick start</span>"],
    ["/unknown-to-csv", "<b>unknown</b><span>CSV</span>"],
    ["/requests", "Request Randomizer"],
    ["/lists", "Password list randomizer"], ["/editor", "<b>Editor</b><span>Login required</span>"]
  ]);
  page.discovery.links.push({ ...link("/timer", "Timer"), ariaLabel: "Buy the timer" },
    { ...link("/notepad", "Documentation"), ariaLabel: "Notepad" });
  const tries = [];
  await findDeepEntry(page, { allowed, probe: async href => { tries.push(href); return null; } });
  assert.deepEqual(tries, []);
});

test("a duplicate generic CTA cannot remove the control requirement for an identified tool", async () => {
  const links = [link("/counter", "Counter"), link("/counter", "Open")];
  for (const order of [links, [...links].reverse()]) {
    const calls = [];
    const result = await findDeepEntry(landing(order), { allowed, probe: async href => {
      calls.push(href);
      return child(href);
    } });
    assert.deepEqual(calls, [origin + "/counter"]);
    assert.equal(result, null);
  }
});

test("select a named utility before generic galleries without displacing an explicit editor", async () => {
  const page = longProductPage([["/samples", "Samples"], ["/examples", "Examples"],
    ["/color-picker", "Color picker"], ["/editor", "Editor"]]);
  const tries = [];
  const found = await findDeepEntry(page, { allowed, probe: async href => {
    tries.push(href);
    return href.endsWith("/editor") ? null : toolPage(href);
  } });
  assert.deepEqual(tries, [origin + "/editor", origin + "/color-picker"]);
  assert.equal(found.href, origin + "/color-picker");
});

test("screen every visible card fragment before probing and refuse incomplete labels", async () => {
  for (const extra of ["<b>Login required</b>", "<b>Upload file</b>", "<span>Buy</span>",
    "<em>Sign</em><strong>in</strong>", "<p>" + "x".repeat(550) + "</p>"]) {
    const input = longProductPage([["/timer", "<b>Timer</b><span>Simple</span><span>Web</span>" + extra]]);
    const calls = [];
    await findDeepEntry(input, { allowed, probe: async href => { calls.push(href); return toolPage(href); } });
    assert.deepEqual(calls, [], extra.slice(0, 20));
  }
  const input = longProductPage([]);
  input.discovery = analyzeDiscoveryHtml("x".repeat(600) +
    '<a href="/timer" aria-label="' + "x".repeat(241) + ' Login required">Timer</a>', input.href);
  let tried = false;
  await findDeepEntry(input, { allowed, probe: async () => { tried = true; } });
  assert.equal(tried, false);
});

test("void elements with an editing attribute cannot prove the presence of a tool", async () => {
  const input = longProductPage([["/timer", "Timer"]]);
  for (const tag of ["img", "br", "meta", "link", "hr"]) {
    const result = await findDeepEntry(input, { allowed, probe: async href => toolPage(href, "<" + tag + " contenteditable>") });
    assert.equal(result?.href, undefined, tag);
  }
});

test("an explicit no-login statement for a tool does not cancel an actual access restriction", async () => {
  const page = longProductPage([["/notepad", "Notepad"]]);
  const probe = description => async href => ({ ...toolPage(href), meta: { description } });
  for (const description of ["No login required.", "No registration or login required", "No authentication required."]) {
    assert.ok(await findDeepEntry(page, { allowed, probe: probe(description) }), description);
  }
  for (const description of ["Login required", "No, login required", "No login required. Sign in to continue.",
    "No login required for samples. Membership required", "No subscription required. Please login to access."]) {
    assert.equal(await findDeepEntry(page, { allowed, probe: probe(description) }), null, description);
  }
  assert.equal(await findDeepEntry(page, { allowed, probe: async href => ({
    ...toolPage(href), meta: { description: "No" }, bodyText: "Login required. " + "Text ".repeat(100)
  }) }), null);
});

test("a contextual calculator needs both the section and the exact function in the label", async () => {
  const list = longProductPage([
    ["/dates/elapsed.html", "Elapsed calculator for dates"], ["/dates/period.html", "Date Calculator"],
    ["/dates/summary", "Summary Calculator"], ["/blog/date/duration", "Date duration calculator"]
  ]);
  const calls = [];
  const found = await findDeepEntry(list, { allowed, probe: async href => { calls.push(href); return toolPage(href); } });
  assert.deepEqual(calls, [origin + "/dates/elapsed.html"]);
  assert.equal(found.href, calls[0]);
  assert.equal(await findDeepEntry(list, { allowed, probe: async href => child(href) }), null);
});

test("body links break utility ties, but an explicit local preference still wins", async () => {
  const links = [
    { ...link("/counter", "Counter"), menu: true },
    { ...link("/notepad", "Notepad"), menu: true },
    link("/whiteboard", "Whiteboard")
  ];
  const page = landing(links, { textLength: 800 });
  for (const anchors of [[], ["counter"]]) {
    const attempts = [];
    await findDeepEntry(page, { allowed, anchors, probe: async href => { attempts.push(href); return null; } });
    assert.deepEqual(attempts, (anchors.length ? ["/counter", "/whiteboard"] : ["/whiteboard", "/counter"])
      .map(p => origin + p));
  }
});

test("a specific calculator linked in the body and menu keeps the control requirement", async () => {
  const target = "/times/interval.html";
  const links = [
    link("/timer", "Timer"),
    { ...link(target, "Time to Time Calculator (interval)"), menu: true },
    { ...link(target, "Time to Time CalculatorMeasure between two times"),
      parts: ["Time to Time Calculator", "Measure between two times"] }
  ];
  for (const reversed of [false, true]) {
    const page = landing(reversed ? [...links].reverse() : links, { textLength: 600 });
    const tried = [];
    const found = await findDeepEntry(page, { allowed, probe: async href => {
      tried.push(href);
      return href.endsWith(target) ? child(href) : toolPage(href);
    } });
    assert.deepEqual(tried, [origin + target, origin + "/timer"]);
    assert.equal(found.href, origin + "/timer");
  }
  // The body text alone does not establish the missing operation.
  const only = landing([links[2]], { textLength: 600 });
  let probes = 0;
  assert.equal(await findDeepEntry(only, { allowed, probe: async () => probes++ }), null);
  assert.equal(probes, 0);
});

test("neutral calculations win ties on an unpersonalized page without defeating local anchors", async () => {
  const page = longProductPage([
    ["/loan-calculator", "Loan calculator"], ["/bmi-calculator", "BMI calculator"],
    ["/geometry-calculator", "Geometry calculator"], ["/units-calculator", "Units calculator"]
  ]);
  for (const anchors of [[], ["loan"], ["bmi"]]) {
    const result = await findDeepEntry(page, { allowed, anchors, probe: async href => toolPage(href) });
    assert.equal(result.href, origin + "/" + (anchors[0] || "geometry") + "-calculator");
  }
  const other = await findDeepEntry(page, {
    allowed: href => !href.includes("geometry"), probe: async href => toolPage(href)
  });
  assert.equal(other.href, origin + "/units-calculator");
  const blocked = longProductPage([["/units-calculator", "Sign up to use the units calculator"]]);
  let count = 0;
  await findDeepEntry(blocked, { allowed, probe: async () => count++ });
  assert.equal(count, 0);
});

test("the ranking observer sees a read-only deduplicated snapshot, never a way to change probes", async () => {
  const page = longProductPage([
    ["/cards", "Card shuffler"], ["/cards#more", "Card shuffler"],
    ["/words", "Word picker"], ["/names", "Name picker"],
    ["/delete", "Delete"], ["/user", "Login"], ["/timer", "Timer"]
  ]);
  const order = ["/cards", "/words", "/names"].map(p => origin + p);
  let observed = 0;
  const visits = [];
  const result = await findDeepEntry(page, {
    allowed: href => !href.endsWith("/timer"),
    onRanked(hrefs) {
      observed++;
      assert.ok(Object.isFrozen(hrefs));
      assert.deepEqual(hrefs, order);
      assert.throws(() => hrefs.reverse(), TypeError);
      return [...hrefs].reverse();
    },
    probe: async href => { visits.push(href); return null; }
  });
  assert.equal(observed, 1);
  assert.deepEqual(visits, order.slice(0, 2));
  assert.equal(result, null);
});

test("a restricted or incomplete body alias cannot elevate a menu tool", async () => {
  const page = landing([
    { ...link("/counter", "Counter"), menu: true },
    link("/timer", "Timer"),
    link("/counter", "Sign in to count"),
    { ...link("/counter", "Count"), incompleteLabel: true },
    { ...link("/counter", "Count"), auxiliary: true }
  ], { textLength: 900 });
  const result = await findDeepEntry(page, { allowed, probe: async href => toolPage(href) });
  assert.equal(result.href, origin + "/timer");
});

test("a general calculation needs the same neutral subject in the path and caption to break a tie", async () => {
  const page = longProductPage([
    ["/duration-calculator", "Duration calculator"], ["/debt-calculator", "Geometry calculator"],
    ["/algebra-calculator", "Investment calculator"], ["/fee-calculator", "Fee calculator with percentage details"]
  ]);
  const result = await findDeepEntry(page, { allowed, probe: async href => toolPage(href) });
  assert.equal(result.href, origin + "/duration-calculator");
});

test("a named file editor still needs the stated format and a usable control", async () => {
  for (const [path, title] of [["/edit-image", "Edit image"], ["/edit_audio", "Edit Audio"]]) {
    const page = longProductPage([[path, title]]);
    assert.equal(await findDeepEntry(page, { allowed, probe: async href => child(href) }), null);
    const result = await findDeepEntry(page, { allowed, probe: async href => toolPage(href) });
    assert.equal(result?.href, origin + path);
  }
  for (const name of ["Edit a document", "Edit PDF", "How to edit video"]) {
    const page = longProductPage([["/edit-video", name]]);
    let called = false;
    await findDeepEntry(page, { allowed, probe: async () => { called = true; } });
    assert.equal(called, false);
  }
});

test("equal file operations follow the visible body order even when the menu is reordered", async () => {
  const links = [
    link("/edit-video", "Edit video"), link("/rotate-video", "Rotate video"),
    link("/resize-video", "Resize video"), link("/crop-video", "Crop video")
  ];
  for (const menu of [links, [...links].reverse()]) {
    const page = landing([...menu.map(l => ({ ...l, menu: true })), links[2], links[3], links[1], links[0]],
      { textLength: 800 });
    for (const anchors of [[], ["rotate"]]) {
      const calls = [];
      await findDeepEntry(page, { anchors, allowed, probe: async href => { calls.push(href); return null; } });
      assert.deepEqual(calls, anchors.length ? [links[1].href, links[2].href] : [links[2].href, links[3].href]);
    }
  }
});

test("prefer the literal object to a singularized match without dropping useful variants", async () => {
  const page = longProductPage([["/words", "Word picker"], ["/cards", "Cards shuffler"]]);
  for (const anchors of [[], ["word"]]) {
    const calls = [];
    await findDeepEntry(page, { anchors, allowed, probe: async href => { calls.push(new URL(href).pathname); return null; } });
    assert.deepEqual(calls, anchors.length ? ["/words", "/cards"] : ["/cards", "/words"]);
  }
});

test("fully specified one-step file operations break ties without overriding a preference", async () => {
  const cases = [
    [["/crop-image", "Crop Image"], ["/compress-image", "Compress Image"]],
    [["/edit-audio", "Edit Audio"], ["/wav-to-mp3", "WAV to MP3"]]
  ];
  for (const items of cases) {
    const page = longProductPage(items);
    const verb = items[0][1].split(" ")[0].toLowerCase();
    for (const anchors of [[], [verb]]) {
      const result = await findDeepEntry(page, { allowed, anchors, probe: async href => toolPage(href) });
      assert.equal(result.href, origin + items[anchors.length ? 0 : 1][0]);
    }
  }
});

test("a short pitch cannot use a generic CTA to avoid a file operation check", async () => {
  for (const path of ["/compress-image", "/rotate_png", "/audio-to-mp3", "/edit-video"]) {
    const page = landing([link(path, "Open")]);
    let called = 0;
    const found = await findDeepEntry(page, { allowed, probe: async href => { called++; return child(href); } });
    assert.equal(found, null, path);
    assert.equal(called, 0);
  }
});
