#!/usr/bin/env node
/** 将站点池中境内不可达条目替换为大陆可访问的替代站 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hostKey, isBlockedHost } from "./cn-blocked-hosts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** id -> { title, href }，保持 id 不变以便用户书签/偏好仍有效 */
const REPLACEMENTS = {
  "wiki-zh": { title: "百度百科", href: "https://baike.baidu.com/" },
  "wiki-en": { title: "搜狗百科", href: "https://baike.sogou.com/" },
  vscode: { title: "Gitee", href: "https://gitee.com/explore" },
  chromedev: { title: "菜鸟教程", href: "https://www.runoob.com/" },
  webdev: { title: "W3School 中文", href: "https://www.w3school.com.cn/" },
  "wiktionary-zh": { title: "汉典", href: "https://www.zdic.net/hans/" },
  hn: { title: "Solidot", href: "https://www.solidot.org/" },
  archive: { title: "国家图书馆", href: "https://www.nlc.cn/" },
  bbc: { title: "新华网", href: "https://www.news.cn/" },
  "youtube-trend": { title: "AcFun", href: "https://www.acfun.cn/" },
  khan: { title: "中国大学 MOOC", href: "https://www.icourse163.org/" },
  coursera: { title: "学堂在线", href: "https://www.xuetangx.com/" },
  edx: { title: "好大学在线", href: "https://www.chinesemooc.org/" },
  brilliant: { title: "洛谷", href: "https://www.luogu.com.cn/" },
  duolingo: { title: "扇贝英语", href: "https://www.shanbay.com/" },
  openlibrary: { title: "豆瓣读书", href: "https://book.douban.com/" },
  gutenberg: { title: "古诗文网", href: "https://www.gushiwen.cn/" },
  "flickr-cc": { title: "图虫", href: "https://tuchong.com/" },
  unsplash: { title: "花瓣网", href: "https://huaban.com/" },
  pexels: { title: "站酷", href: "https://www.zcool.com.cn/" },
  wikivoyage: { title: "马蜂窝", href: "https://www.mafengwo.cn/" },
  observatory: { title: "安全客", href: "https://www.anquanke.com/" },
  haveibeenpwned: { title: "补天漏洞响应", href: "https://www.butian.net/" },
  privacyguides: { title: "FreeBuf", href: "https://www.freebuf.com/" },
  eff: { title: "安全内参", href: "https://www.secrss.com/" },
  wikihow: { title: "百度经验", href: "https://jingyan.baidu.com/" },
  reuters: { title: "新华网", href: "https://www.xinhuanet.com/" },
  apnews: { title: "中国新闻网", href: "https://www.chinanews.com.cn/" },
  guardian: { title: "环球网", href: "https://www.huanqiu.com/" },
  economist: { title: "第一财经", href: "https://www.yicai.com/" },
  ft: { title: "证券时报", href: "https://www.stcn.com/" },
  aljazeera: { title: "央视网", href: "https://www.cctv.com/" },
  dw: { title: "中国日报", href: "https://www.chinadaily.com.cn/" },
  france24: { title: "人民网英文", href: "https://en.people.com.cn/" },
  cna: { title: "观察者网", href: "https://www.guancha.cn/" },
  cloudflare: { title: "阿里云", href: "https://www.aliyun.com/" },
  fastly: { title: "腾讯云", href: "https://cloud.tencent.com/" },
  akamai: { title: "华为云", href: "https://www.huaweicloud.com/" },
  digitalocean: { title: "青云 QingCloud", href: "https://www.qingcloud.com/" },
  linode: { title: "UCloud", href: "https://www.ucloud.cn/" },
  hetzner: { title: "浪潮云", href: "https://cloud.inspur.com/" },
  vultr: { title: "天翼云", href: "https://www.ctyun.cn/" },
  flyio: { title: "阿里云函数计算", href: "https://fcnext.console.aliyun.com/" },
  render: { title: "火山引擎函数", href: "https://www.volcengine.com/product/vefaas" },
  railway: { title: "阿里云 Serverless", href: "https://serverless.aliyun.com/" },
  vercel: { title: "CODING DevOps", href: "https://coding.net/" },
  netlify: { title: "京东云", href: "https://www.jdcloud.com/" },
  scholar: { title: "百度学术", href: "https://xueshu.baidu.com/" },
  arstechnica: { title: "IT之家", href: "https://www.ithome.com/" },
  theverge: { title: "36氪", href: "https://36kr.com/" },
  wired: { title: "虎嗅", href: "https://www.huxiu.com/" },
  techcrunch: { title: "爱范儿", href: "https://www.ifanr.com/" },
  "coursera-blog": { title: "慕课网", href: "https://www.imooc.com/" },
  wirecutter: { title: "什么值得买", href: "https://www.smzdm.com/" },
  "wiki-ja": { title: "沪江小D（日）", href: "https://dict.hjenglish.com/jp/" },
  "wiki-de": { title: "德语助手", href: "https://www.godic.net/" },
  "wiki-fr": { title: "法语助手", href: "https://www.frdic.com/" },
  "wiki-es": { title: "西语助手", href: "https://es.dict.cn/" },
  "wiki-ru": { title: "俄语助手", href: "https://ru.dict.cn/" },
  "wiki-pt": { title: "葡语助手", href: "https://pt.dict.cn/" },
  "wiki-it": { title: "意语助手", href: "https://it.dict.cn/" },
  "wiki-ko": { title: "韩语词典", href: "https://korean.dict.cn/" },
  "wiki-ar": { title: "阿拉伯语词典", href: "https://arabic.dict.cn/" },
  "figma-community": { title: "即时设计", href: "https://js.design/" },
  medium: { title: "简书", href: "https://www.jianshu.com/" },
  substack: { title: "知乎专栏", href: "https://zhuanlan.zhihu.com/" },
  washpost: { title: "澎湃新闻", href: "https://www.thepaper.cn/" },
  latimes: { title: "新京报", href: "https://www.bjnews.com.cn/" },
};

function patchEmbedded() {
  const file = path.join(root, "src/lib/homeBrowseSitePoolData.ts");
  let text = fs.readFileSync(file, "utf8");
  let n = 0;
  for (const [id, rep] of Object.entries(REPLACEMENTS)) {
    const re = new RegExp(
      `(\\{\\s*id:\\s*"${id}"\\s*,\\s*title:\\s*")([^"]*)("\\s*,\\s*href:\\s*")([^"]*)(")`,
      "g"
    );
    const next = text.replace(re, `$1${rep.title}$3${rep.href}$5`);
    if (next !== text) {
      n++;
      text = next;
    }
  }
  fs.writeFileSync(file, text);
  return n;
}

function patchBatches() {
  let n = 0;
  for (let i = 1; i <= 20; i++) {
    const p = path.join(root, `public/browse-sites/batch-${i}.json`);
    if (!fs.existsSync(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    let changed = false;
    for (const s of j.sites) {
      const rep = REPLACEMENTS[s.id];
      if (!rep) continue;
      if (s.title !== rep.title || s.href !== rep.href) {
        s.title = rep.title;
        s.href = rep.href;
        changed = true;
        n++;
      }
    }
    if (changed) fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
  }
  return n;
}

const emb = patchEmbedded();
const bat = patchBatches();
console.log("patched embedded entries:", emb);
console.log("patched batch entries:", bat);

const { execSync } = await import("node:child_process");
try {
  execSync("node scripts/audit-cn-access.mjs", { cwd: root, stdio: "inherit" });
} catch {
  process.exitCode = 1;
}
