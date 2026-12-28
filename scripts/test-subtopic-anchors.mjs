// Offline, synthetic catalog metadata only. Run with node --test scripts/test-subtopic-anchors.mjs.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom"
});
after(() => vite.close());
const { SubtopicAnchors } = await vite.ssrLoadModule("/src/lib/subtopicAnchors.ts");

test("session anchors combine public title, tags and blurb without redundant Chinese substrings", () => {
  const session = new SubtopicAnchors();
  session.remember("dev", "one.example", {
    title: "机器学习 | ＷｅｂＧＬ 官网", tags: ["GPU", "gpu"], blurb: "开源 图形学"
  });
  assert.deepEqual(new Set(session.read("dev")), new Set(["机器学习", "webgl", "gpu", "图形学"]));
  assert.deepEqual(session.read("other"), []);
  session.remember("music", "music.example", { title: "Violin" });
  assert.deepEqual(session.read("music"), ["violin"]);
  assert.ok(!session.read("dev").includes("violin"));
});

test("cross-site evidence outweighs repeated boilerplate on one host, top six are stable", () => {
  const session = new SubtopicAnchors();
  session.remember("dev", "a.test", { title: "Shaders WebGL", blurb: "Promotion ".repeat(10000) });
  session.remember("dev", "b.test", { title: "WebGL Textures" });
  session.remember("dev", "c.test", { title: "WebGL Canvas Fractals Matrix Geometry Graphics" });
  const ranked = session.read("dev");
  assert.equal(ranked.length, 6);
  assert.equal(ranked[0], "webgl");
  assert.equal(new Set(ranked).size, 6);
  assert.deepEqual(ranked, session.read("dev"));
});

test("links, addresses, token-like strings and generic terms do not become anchors", () => {
  const session = new SubtopicAnchors();
  session.remember("dev", "one.test", {
    title: "首页 官方网站 热门推荐 the and for website",
    tags: ["viewer+demo@secret.test", "https://private.test/account?token=example", "www.example.net/home"],
    blurb: "private.test/settings 13812345678 A091ba841bc723944ed1b347b77cd9 １２３４５６ XyzAbcDefGhiJklMnoPqrStu"
  });
  assert.deepEqual(session.read("dev"), []);
});

test("only the latest ten distinct sites count, revisits replace old terms, forgetting is immediate", () => {
  const session = new SubtopicAnchors();
  session.remember("dev", "a.test", { title: "Obsolete" });
  session.remember("music", "b.test", { title: "Violin" });
  for (let i = 0; i < 8; i++) session.remember("game", i + ".test", { title: "Chess" });
  session.remember("dev", "A.TEST", { title: "Rust" });
  assert.deepEqual(session.read("dev"), ["rust"]);
  assert.deepEqual(session.read("music"), ["violin"]);
  session.remember("game", "added.test", { title: "Racing" });
  assert.deepEqual(session.read("music"), []);
  session.forget("a.test");
  assert.deepEqual(session.read("dev"), []);
  assert.ok(session.read("game").length);
  session.clear();
  assert.deepEqual(session.read("game"), []);
  assert.deepEqual(new SubtopicAnchors().read("game"), []);
});

test("long Chinese phrases yield useful 2–4 character anchors without sliding-window fragments", () => {
  const session = new SubtopicAnchors();
  session.remember("dev", "one.test", { title: "机器学习算法与深度学习" });
  const terms = session.read("dev");
  assert.ok(terms.includes("机器学习") && terms.includes("算法") && terms.includes("深度学习"));
  assert.ok(terms.every(term => [...term].length >= 2 && [...term].length <= 4));
  assert.ok(!terms.includes("器学习算") && !terms.includes("学习算法"));
});

test("URL parameters and partially clipped email addresses cannot leak into keywords", () => {
  const session = new SubtopicAnchors();
  session.remember("dev", "one.test", {
    title: "https://example.test/article;secret=value,foo?query=private",
    blurb: " ".repeat(234) + "person@example.test"
  });
  assert.deepEqual(session.read("dev"), []);
});
