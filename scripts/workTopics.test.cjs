// Usage: node scripts/workTopics.test.cjs
// Build against the actual project registry, without copying source or writing to it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const project = path.resolve(process.argv[2] || path.join(__dirname,".."));
const source = path.join(project, "src/space");
const esbuild = require(require.resolve("esbuild", { paths: [project] }));
const bundle = esbuild.buildSync({
  stdin: {
    contents: fs.readFileSync(path.join(source, "workTopics.ts"), "utf8"),
    loader: "ts", resolveDir: source
  }, platform: "node", format: "cjs", write: false, bundle: true,
});
const compiled = {};
new Function("module", bundle.outputFiles[0].text)(compiled);
const {workTopic} = compiled.exports;

const names = {
  terminal:"沙箱终端", life:"日程与提醒", records:"自定义数据库", library:"资料与文件",
  pad:"手记", todo:"行动清单", web:"网页工具", dev:"开发与仿真", data:"数据表",
  record:"实验记录", forge:"创造工具", board:"画板与三维", game:"四子连珠",
  player:"影音", talk:"一起讨论", launch:"应用与计划",
};
const probes = ["书目文献检索","ＡＩ研究","文献综述","英语精读","游戏开发","网课","出差",
  "报销发票","Python","3D渲染","图像处理","单位换算","图书阅读","播客","游戏","日程","电影",
  "下棋","任务清单","数据库","代码","统计报表","复现","启动器","终端","写作"];
const marker = "秘密A503924Z";
const bad = marker+" alice@example.invalid https://secret.invalid/path?q="+marker;
function check(kind,title){
  const topic = workTopic(kind,title);
  assert(!JSON.stringify(topic).includes(marker));
  assert.match(topic.query,/^[\p{L}\d ]{2,32}$/u);
  assert(topic.sites.length>=3 && topic.sites.length<=6,title);
  assert.equal(new Set(topic.sites.map(s=>s.url)).size,topic.sites.length);
  for(const site of topic.sites){
    const u = new URL(site.url);
    assert(u.protocol==="https:" && !u.username && !u.password && !u.port && !u.hostname.endsWith(".invalid"));
    assert(site.title && site.detail && /[\u4e00-\u9fff]/u.test(site.detail));
  }
  return topic;
}
const unique = new Set();
for (const [kind,name] of Object.entries(names)) {
  const blank = check(kind,"");
  unique.add(blank.query);
  assert.deepEqual(check(kind,name),blank);
  assert.deepEqual(check(kind,bad),blank);
  for(const probe of probes){
    const expected = check("web",probe);
    assert.notEqual(expected.query,workTopic("web","").query,probe);
    assert.deepEqual(check(kind,probe+" "+bad),expected);
  }
}
assert.equal(unique.size,16);
assert.deepEqual(check("__proto__",bad),workTopic("web",""));
assert.deepEqual(check("pad","email 排版"),workTopic("pad",""));
assert.equal(check("dev","").query,"编程开发 开源项目");
const papers = check("dev","书目文献检索");
assert.deepEqual(papers,check("library","文献综述"));
assert.equal(papers.query,"学术论文 引文检索");
assert.deepEqual(papers.sites.slice(0,2).map(s=>s.url),["https://openalex.org/","https://arxiv.org/"]);
assert.match(check("web","AI 论文").query,/人工智能/);
assert.match(check("web","论文阅读").query,/学术/);
console.log("Verified 16 kinds and "+probes.length+" local subjects, fixed queries and public HTTPS links.");
