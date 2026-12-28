/**
 * 主页搜索「官网直达」本地清单。
 *
 * 设计目标：用户搜「腾讯视频/B站/12306/知乎」这类站名查询时，第一刷直接给官网首页，
 * 而不是某个搜索引擎的结果页。也不依赖网络/LLM 即可工作（LLM 仅作未命中时的兜底）。
 *
 * 匹配规则（按优先级）：
 *  1. 查询整体（去空白、小写）与某条目的某个 alias 精确相等
 *  2. 查询包含某条目的某个 alias（且 alias 长度 ≥ 2，避免「网」「视」误匹配）
 *  3. 查询包含某条目的主域名片段（如「v.qq.com」「bilibili」）
 *
 * alias 务必同时收录：中文常用名、英文常用名、英文域名前缀。
 * 命中后产出 https://主域名/ 作为官网入口。
 */

export type OfficialSiteEntry = {
  /** 稳定 id，用作 slide id 前缀 */
  id: string;
  /** 展示标题（中文名优先） */
  title: string;
  /** 官方主域名，例如 "v.qq.com" / "bilibili.com" */
  host: string;
  /** 一句话说明，用作 slide blurb 兜底 */
  blurb: string;
  /** 别名（中英文皆可），用于匹配；越多越准；至少包含 title 本身 */
  aliases: string[];
};

export const OFFICIAL_SITE_REGISTRY: OfficialSiteEntry[] = [
  // —— 视频 ——
  { id: "qq-video", title: "腾讯视频", host: "v.qq.com", blurb: "腾讯视频官方网站。", aliases: ["腾讯视频", "qq视频", "v.qq.com", "tencent video"] },
  { id: "iqiyi", title: "爱奇艺", host: "www.iqiyi.com", blurb: "爱奇艺官方网站。", aliases: ["爱奇艺", "iqiyi", "iq.com"] },
  { id: "youku", title: "优酷", host: "www.youku.com", blurb: "优酷官方网站。", aliases: ["优酷", "youku"] },
  { id: "mango", title: "芒果TV", host: "www.mgtv.com", blurb: "芒果TV官方网站。", aliases: ["芒果tv", "芒果", "mgtv", "湖南卫视"] },
  { id: "bilibili", title: "哔哩哔哩", host: "www.bilibili.com", blurb: "B站官方网站。", aliases: ["哔哩哔哩", "b站", "bilibili", "bili"] },
  { id: "douyin", title: "抖音", host: "www.douyin.com", blurb: "抖音官方网站。", aliases: ["抖音", "douyin"] },
  { id: "kuaishou", title: "快手", host: "www.kuaishou.com", blurb: "快手官方网站。", aliases: ["快手", "kuaishou"] },
  { id: "youtube", title: "YouTube", host: "www.youtube.com", blurb: "YouTube 官方网站。", aliases: ["youtube", "油管"] },
  { id: "netflix", title: "Netflix", host: "www.netflix.com", blurb: "Netflix 官方网站。", aliases: ["netflix", "网飞", "奈飞"] },

  // —— 音乐 ——
  { id: "neteasecloud", title: "网易云音乐", host: "music.163.com", blurb: "网易云音乐官方网站。", aliases: ["网易云", "网易云音乐", "网易音乐", "music.163"] },
  { id: "qq-music", title: "QQ音乐", host: "y.qq.com", blurb: "QQ 音乐官方网站。", aliases: ["qq音乐", "y.qq.com"] },
  { id: "kugou", title: "酷狗音乐", host: "www.kugou.com", blurb: "酷狗音乐官方网站。", aliases: ["酷狗", "酷狗音乐", "kugou"] },
  { id: "spotify", title: "Spotify", host: "open.spotify.com", blurb: "Spotify 官方网站。", aliases: ["spotify", "声破天"] },

  // —— 购物 ——
  { id: "taobao", title: "淘宝", host: "www.taobao.com", blurb: "淘宝官方网站。", aliases: ["淘宝", "taobao"] },
  { id: "tmall", title: "天猫", host: "www.tmall.com", blurb: "天猫官方网站。", aliases: ["天猫", "tmall"] },
  { id: "jd", title: "京东", host: "www.jd.com", blurb: "京东官方网站。", aliases: ["京东", "jd", "jd.com"] },
  { id: "pdd", title: "拼多多", host: "www.pinduoduo.com", blurb: "拼多多官方网站。", aliases: ["拼多多", "pdd", "pinduoduo"] },
  { id: "xianyu", title: "闲鱼", host: "www.goofish.com", blurb: "闲鱼（咸鱼）官方网站。", aliases: ["闲鱼", "咸鱼", "goofish", "xianyu"] },
  { id: "amazon", title: "亚马逊", host: "www.amazon.cn", blurb: "亚马逊中国官方网站。", aliases: ["亚马逊", "amazon"] },
  { id: "meituan", title: "美团", host: "www.meituan.com", blurb: "美团官方网站。", aliases: ["美团", "meituan"] },
  { id: "eleme", title: "饿了么", host: "www.ele.me", blurb: "饿了么官方网站。", aliases: ["饿了么", "ele.me", "eleme"] },

  // —— 社交 / 内容 ——
  { id: "zhihu", title: "知乎", host: "www.zhihu.com", blurb: "知乎官方网站。", aliases: ["知乎", "zhihu"] },
  { id: "weibo", title: "微博", host: "weibo.com", blurb: "新浪微博官方网站。", aliases: ["微博", "新浪微博", "weibo"] },
  { id: "xiaohongshu", title: "小红书", host: "www.xiaohongshu.com", blurb: "小红书官方网站。", aliases: ["小红书", "rednote", "xiaohongshu", "xhs"] },
  { id: "douban", title: "豆瓣", host: "www.douban.com", blurb: "豆瓣官方网站。", aliases: ["豆瓣", "douban"] },
  { id: "tieba", title: "百度贴吧", host: "tieba.baidu.com", blurb: "百度贴吧官方网站。", aliases: ["贴吧", "百度贴吧", "tieba"] },
  { id: "tianya", title: "天涯社区", host: "www.tianya.cn", blurb: "天涯社区官方网站。", aliases: ["天涯", "天涯社区"] },

  // —— 出行 / 政务 / 生活 ——
  { id: "12306", title: "中国铁路 12306", host: "www.12306.cn", blurb: "中国铁路 12306 官方购票网站。", aliases: ["12306", "铁路", "高铁购票", "火车票"] },
  { id: "ctrip", title: "携程", host: "www.ctrip.com", blurb: "携程官方网站。", aliases: ["携程", "ctrip", "trip.com"] },
  { id: "qunar", title: "去哪儿", host: "www.qunar.com", blurb: "去哪儿官方网站。", aliases: ["去哪儿", "qunar"] },
  { id: "amap", title: "高德地图", host: "www.amap.com", blurb: "高德地图官方网站。", aliases: ["高德", "高德地图", "amap"] },
  { id: "baidu-map", title: "百度地图", host: "map.baidu.com", blurb: "百度地图官方网站。", aliases: ["百度地图", "map.baidu"] },
  { id: "didi", title: "滴滴", host: "www.didiglobal.com", blurb: "滴滴出行官方网站。", aliases: ["滴滴", "didi"] },
  { id: "weixin", title: "微信", host: "weixin.qq.com", blurb: "微信官方网站。", aliases: ["微信", "weixin", "wechat"] },
  { id: "alipay", title: "支付宝", host: "www.alipay.com", blurb: "支付宝官方网站。", aliases: ["支付宝", "alipay"] },

  // —— 新闻 / 媒体 ——
  { id: "cctv", title: "央视网", host: "www.cctv.com", blurb: "央视网官方网站。", aliases: ["央视", "央视网", "cctv", "中央电视台"] },
  { id: "people", title: "人民网", host: "www.people.com.cn", blurb: "人民网官方网站。", aliases: ["人民网", "人民日报"] },
  { id: "xinhua", title: "新华网", host: "www.xinhuanet.com", blurb: "新华网官方网站。", aliases: ["新华网", "新华社", "xinhua"] },
  { id: "thepaper", title: "澎湃新闻", host: "www.thepaper.cn", blurb: "澎湃新闻官方网站。", aliases: ["澎湃", "澎湃新闻", "thepaper"] },
  { id: "huxiu", title: "虎嗅", host: "www.huxiu.com", blurb: "虎嗅网官方网站。", aliases: ["虎嗅", "huxiu"] },
  { id: "36kr", title: "36氪", host: "www.36kr.com", blurb: "36氪官方网站。", aliases: ["36氪", "36kr"] },

  // —— 搜索引擎 ——
  { id: "baidu", title: "百度", host: "www.baidu.com", blurb: "百度搜索官方网站。", aliases: ["百度", "baidu"] },
  { id: "bing", title: "必应", host: "www.bing.com", blurb: "必应搜索官方网站。", aliases: ["必应", "bing"] },
  { id: "google", title: "Google", host: "www.google.com", blurb: "Google 官方网站。", aliases: ["google", "谷歌"] },

  // —— 工具 / 开发 ——
  { id: "github", title: "GitHub", host: "github.com", blurb: "GitHub 官方网站。", aliases: ["github"] },
  { id: "gitee", title: "Gitee", host: "gitee.com", blurb: "Gitee 官方网站。", aliases: ["gitee", "码云"] },
  { id: "stackoverflow", title: "Stack Overflow", host: "stackoverflow.com", blurb: "Stack Overflow 官方网站。", aliases: ["stackoverflow", "stack overflow"] },
  { id: "mdn", title: "MDN", host: "developer.mozilla.org", blurb: "MDN Web 开发文档官方网站。", aliases: ["mdn", "mdn 文档"] },
  { id: "wikipedia", title: "维基百科", host: "zh.wikipedia.org", blurb: "维基百科官方网站。", aliases: ["维基", "维基百科", "wikipedia", "wiki"] },
  { id: "notion", title: "Notion", host: "www.notion.so", blurb: "Notion 官方网站。", aliases: ["notion"] },
  { id: "juejin", title: "掘金", host: "juejin.cn", blurb: "掘金官方网站。", aliases: ["掘金", "juejin"] },
  { id: "csdn", title: "CSDN", host: "www.csdn.net", blurb: "CSDN 官方网站。", aliases: ["csdn"] },
  { id: "jianshu", title: "简书", host: "www.jianshu.com", blurb: "简书官方网站。", aliases: ["简书", "jianshu"] },

  // —— AI 助手 / 模型 ——
  { id: "doubao", title: "豆包", host: "www.doubao.com", blurb: "字节跳动豆包官方网站。", aliases: ["豆包", "doubao"] },
  { id: "chatgpt", title: "ChatGPT", host: "chatgpt.com", blurb: "OpenAI ChatGPT 官方网站。", aliases: ["chatgpt", "openai", "gpt"] },
  { id: "claude", title: "Claude", host: "claude.ai", blurb: "Anthropic Claude 官方网站。", aliases: ["claude", "anthropic", "克劳德"] },
  { id: "gemini", title: "Gemini", host: "gemini.google.com", blurb: "Google Gemini 官方网站。", aliases: ["gemini", "bard"] },
  { id: "deepseek", title: "DeepSeek", host: "www.deepseek.com", blurb: "DeepSeek 官方网站。", aliases: ["deepseek", "深度求索"] },
  { id: "kimi", title: "Kimi", host: "kimi.moonshot.cn", blurb: "月之暗面 Kimi 官方网站。", aliases: ["kimi", "月之暗面", "moonshot"] },
  { id: "qwen", title: "通义千问", host: "www.tongyi.com", blurb: "阿里通义千问官方网站。", aliases: ["通义", "通义千问", "qwen", "tongyi"] },
  { id: "wenxin", title: "文心一言", host: "yiyan.baidu.com", blurb: "百度文心一言官方网站。", aliases: ["文心一言", "文心", "yiyan", "ernie"] },
  { id: "hunyuan", title: "腾讯元宝", host: "yuanbao.tencent.com", blurb: "腾讯元宝官方网站。", aliases: ["元宝", "腾讯元宝", "yuanbao", "混元"] },
  { id: "zhipu", title: "智谱清言", host: "chatglm.cn", blurb: "智谱清言官方网站。", aliases: ["智谱", "智谱清言", "chatglm", "glm"] },
  { id: "midjourney", title: "Midjourney", host: "www.midjourney.com", blurb: "Midjourney 官方网站。", aliases: ["midjourney", "mj"] },
  { id: "perplexity", title: "Perplexity", host: "www.perplexity.ai", blurb: "Perplexity 官方网站。", aliases: ["perplexity"] },
  { id: "huggingface", title: "Hugging Face", host: "huggingface.co", blurb: "Hugging Face 官方网站。", aliases: ["huggingface", "hugging face", "hf"] },
  { id: "cursor", title: "Cursor", host: "www.cursor.com", blurb: "Cursor 官方网站。", aliases: ["cursor"] },

  // —— 工具 / 协作 / 设计 ——
  { id: "feishu", title: "飞书", host: "www.feishu.cn", blurb: "飞书官方网站。", aliases: ["飞书", "feishu", "lark"] },
  { id: "dingtalk", title: "钉钉", host: "www.dingtalk.com", blurb: "钉钉官方网站。", aliases: ["钉钉", "dingtalk"] },
  { id: "wework", title: "企业微信", host: "work.weixin.qq.com", blurb: "企业微信官方网站。", aliases: ["企业微信", "wework"] },
  { id: "yuque", title: "语雀", host: "www.yuque.com", blurb: "语雀官方网站。", aliases: ["语雀", "yuque"] },
  { id: "shimo", title: "石墨文档", host: "shimo.im", blurb: "石墨文档官方网站。", aliases: ["石墨", "石墨文档", "shimo"] },
  { id: "tencent-docs", title: "腾讯文档", host: "docs.qq.com", blurb: "腾讯文档官方网站。", aliases: ["腾讯文档", "docs.qq"] },
  { id: "wps", title: "WPS", host: "www.wps.cn", blurb: "WPS 官方网站。", aliases: ["wps", "金山文档"] },
  { id: "figma", title: "Figma", host: "www.figma.com", blurb: "Figma 官方网站。", aliases: ["figma"] },
  { id: "canva", title: "Canva 可画", host: "www.canva.cn", blurb: "Canva 可画官方网站。", aliases: ["canva", "可画"] },
  { id: "modao", title: "墨刀", host: "modao.cc", blurb: "墨刀官方网站。", aliases: ["墨刀", "modao"] },
  { id: "lanhuapp", title: "蓝湖", host: "lanhuapp.com", blurb: "蓝湖官方网站。", aliases: ["蓝湖", "lanhu"] },

  // —— 邮箱 / 云盘 ——
  { id: "163mail", title: "网易邮箱", host: "mail.163.com", blurb: "网易邮箱官方网站。", aliases: ["网易邮箱", "163邮箱", "163"] },
  { id: "qqmail", title: "QQ 邮箱", host: "mail.qq.com", blurb: "QQ 邮箱官方网站。", aliases: ["qq邮箱", "qq mail"] },
  { id: "gmail", title: "Gmail", host: "mail.google.com", blurb: "Gmail 官方网站。", aliases: ["gmail", "谷歌邮箱"] },
  { id: "outlook", title: "Outlook", host: "outlook.live.com", blurb: "Outlook 官方网站。", aliases: ["outlook", "hotmail"] },
  { id: "baidu-pan", title: "百度网盘", host: "pan.baidu.com", blurb: "百度网盘官方网站。", aliases: ["百度网盘", "百度云", "pan.baidu"] },
  { id: "aliyun-pan", title: "阿里云盘", host: "www.aliyundrive.com", blurb: "阿里云盘官方网站。", aliases: ["阿里云盘", "阿里网盘", "aliyundrive"] },
  { id: "tencent-pan", title: "腾讯微云", host: "www.weiyun.com", blurb: "腾讯微云官方网站。", aliases: ["微云", "腾讯微云", "weiyun"] },

  // —— 其他常用 ——
  { id: "weather-cn", title: "中国天气网", host: "www.weather.com.cn", blurb: "中国天气网官方网站。", aliases: ["中国天气", "天气网"] },
  { id: "boss", title: "BOSS 直聘", host: "www.zhipin.com", blurb: "BOSS 直聘官方网站。", aliases: ["boss直聘", "boss", "zhipin"] },
  { id: "lagou", title: "拉勾", host: "www.lagou.com", blurb: "拉勾官方网站。", aliases: ["拉勾", "lagou"] },
  { id: "liepin", title: "猎聘", host: "www.liepin.com", blurb: "猎聘官方网站。", aliases: ["猎聘", "liepin"] },
  { id: "linkedin", title: "领英", host: "www.linkedin.com", blurb: "领英官方网站。", aliases: ["领英", "linkedin"] },
  { id: "maimai", title: "脉脉", host: "maimai.cn", blurb: "脉脉官方网站。", aliases: ["脉脉", "maimai"] },
  { id: "leetcode", title: "力扣", host: "leetcode.cn", blurb: "力扣官方网站。", aliases: ["力扣", "leetcode", "lc"] }
];

/** 把查询规范化用于比较：全角→半角、去空白、小写 */
export function normalizeQueryForRegistry(q: string): string {
  return q
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, "")
    .toLowerCase();
}

function aliasNormalized(alias: string): string {
  return normalizeQueryForRegistry(alias);
}

/**
 * 在本地清单里找官网。命中返回 entry，没命中返回 null。
 * 不调用网络。
 */
export function findOfficialSiteLocal(query: string): OfficialSiteEntry | null {
  const q = normalizeQueryForRegistry(query);
  if (!q) return null;

  // 1) 精确等于 alias
  for (const e of OFFICIAL_SITE_REGISTRY) {
    for (const a of e.aliases) {
      if (aliasNormalized(a) === q) return e;
    }
  }

  // 2) 查询包含 alias（alias 至少 2 字符，避免「网/视/音」误匹配）
  // 3) 查询包含主域名片段
  // 同步在一轮里挑「最长匹配」赢家，避免「腾讯视频」被「腾讯」抢
  let best: { entry: OfficialSiteEntry; matchLen: number } | null = null;
  for (const e of OFFICIAL_SITE_REGISTRY) {
    let local: number = 0;
    for (const a of e.aliases) {
      const na = aliasNormalized(a);
      if (na.length >= 2 && q.includes(na) && na.length > local) local = na.length;
    }
    // 主域名前缀（取 host 第一段 / 二段，去掉 www）
    const hostKey = e.host.replace(/^www\./, "").split(".")[0];
    if (hostKey.length >= 3 && q.includes(hostKey) && hostKey.length > local) local = hostKey.length;
    if (local > 0 && (!best || local > best.matchLen)) {
      best = { entry: e, matchLen: local };
    }
  }
  return best?.entry ?? null;
}
