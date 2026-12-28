const test = require("node:test");
const assert = require("node:assert/strict");
const { outputFiles } = require("esbuild").buildSync({
  stdin: {
    contents: [
      'export * from "./src/lib/serviceIntent";',
      'export * from "./src/lib/dialogue37";',
      'export * from "./src/lib/serviceDesk";'
    ].join("\n"), resolveDir: process.cwd()
  },
  platform: "node", bundle: true, format: "cjs", write: false
});
const mod = { exports: {} };
new Function("module", "require", outputFiles[0].text)(mod, require);
const { inferService, routeFiles, answer37, begin37, fileAccept, recipes } = mod.exports;
const labels = text => answer37(begin37(), text).groups.flatMap(group => group.steps.map(step => step.label));
const file = (name, size = 8, type = "") => ({ name, size, type });

test("one local suggestion works with the interview's actual step labels", () => {
  for (const [kind, inputs] of Object.entries({
    study: ["读文档，然后做笔记", "阅读文章", "我想看一本书", "读一篇文章", "学知识", "学点东西", "复习", "读这份材料", "看原文并摘录"],
    compare: ["本地两表比对", "比较两份 ＣＳＶ 的差异", "核对两张表格", "帮我比一下两份数据"],
    media: ["学习视频剪辑", "学习剪辑视频", "学习如何剪辑视频", "播放", "播放本地音乐", "休息日看电影", "看一段视频"],
    focus: ["专注", "休息一下", "安静一点就好", "番茄钟"],
    create: ["创作小工具", "制作一个小工具", "整理文本", ...Object.values(recipes).map(r => r.name)]
  })) {
    for (const input of inputs) {
      const picked = inferService(input, labels(input));
      assert.equal(picked?.kind, kind, input);
      assert.ok(picked.reason);
    }
  }
  const steps = labels("读文档，然后做笔记");
  assert.deepEqual(steps, ["读文档", "做笔记"]);
  assert.equal(inferService("", Object.freeze(steps)).kind, "study");
});

test("unknown, conflicting, compound or declined goals stay with the full interview", () => {
  for (const text of [
    "", "我还在想", "做个计划", "设计海报", "写一份周报", "我想给项目排期",
    "看书还是看电影", "核对两张表，然后写总结", "读文档，喝茶", "先看视频再读资料",
    "不学视频剪辑", "别看电影", "我不需要学习", "取消专注", "不想听歌，我想看文档",
    "周末看视频，工作日写代码", "用浏览器看电影", "删除笔记", "给我下载个小工具",
    "比对两表并发给同事", "学习下棋", "视频会议", "安装软件播放视频",
    "学习，剪辑视频", "读书并写日记", "看书和做饭", "先读书再去跑步", "打开微信看视频", "打开网址看视频",
    "别写笔记", "我不 想学习", "帮我下 载电影"
  ]) assert.equal(inferService(text), null, text);
  for (const steps of [["读书"], ["新建图层"], ["看电影", "发邮件"], [""], [null], Array(33).fill("看电影")])
    assert.equal(inferService("看电影", steps), null);
  assert.equal(inferService("看电影" + "a".repeat(650)), null);
});

test("private data, URLs and untrusted syntax are never used for suggestions", () => {
  for (const extra of [
    "https://example.org", "example.test", "example.edu", "127.0.0.1", "file:///sample.mp4", "C:\\a.pdf",
    "demo@example.invalid", "ＡＰＩ＿ＫＥＹ", "Bearer sample", "凭证", "我的密码", "私钥",
    "验证码", "我叫某某", "<script>", "\u202e", "\u0000"
  ]) {
    assert.equal(inferService("阅读 " + extra), null, extra);
    assert.equal(inferService("阅读", ["阅读 " + extra]), null, extra);
  }
  assert.deepEqual(inferService("阅读未公开的样章"), inferService("读书"));
  assert.deepEqual(routeFiles([file("暂存材料.md")]), inferService("读书"));
});

test("all desk imports route from metadata alone and only tables take a pair", () => {
  for (const [kind, accept] of Object.entries(fileAccept)) {
    for (const ext of accept.split(",")) {
      const item = file("示例" + ext.toUpperCase());
      assert.equal(routeFiles([item])?.kind, kind, ext);
      if (kind !== "compare") assert.equal(routeFiles([item, item]), null);
    }
  }
  const pair = Object.freeze([file("a.csv", 256 * 1024, "text/csv"), file("b.tsv")]);
  assert.equal(routeFiles(pair).kind, "compare");
  assert.equal(routeFiles([file("片段.mp4", 4 * 1024 ** 3, "video/mp4")]).kind, "media");
  assert.equal(routeFiles([...pair, file("c.csv")]), null);
  assert.equal(routeFiles([pair[0], file("b.txt")]), null);
});

test("oversize imports, active formats, paths and bad metadata are not auto-routed", () => {
  for (const [name, kib] of [["a.csv", 256], ["a.md", 1024], ["a.pdf", 8192], ["a.dbtool.json", 16]]) {
    assert.ok(routeFiles([file(name, kib * 1024)]));
    assert.equal(routeFiles([file(name, kib * 1024 + 1)]), null);
  }
  for (const bad of [
    [], [null], [file("a.txt", 0)], [file("a.pdf", NaN)], [file("clip.mov", -1)], [file("a.md", 1.5)],
    [file("../a.tsv")], [file("folder\\a.md")], [file("a\u202e.mp4")], [file("a.md ")],
    [file("a.pdf.exe")], [file("x.json")], [file("x.html")], [file("a.md", 1, "text/html")],
    [file("a.mp4", 1, "application/x-msdownload")], [file("a.csv"), file("b.tsv", 0)]
  ]) assert.equal(routeFiles(bad), null);
});
