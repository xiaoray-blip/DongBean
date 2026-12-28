import { createBrowseThemeRules, type BrowseThemeId, type Rule } from "./browseThemeRules";
export {
  type BrowseThemeId,
  type BrowseThemeSource,
  BROWSE_THEME_ORDER,
  shuffleBrowseThemes,
  orderBrowseThemesByAffinity,
  seedMatchesTheme
} from "./browseThemeRules";

export const BROWSE_THEME_LABELS: Record<BrowseThemeId, string> = {
  video: "视频影视",
  anime: "动漫二次元",
  music: "音乐电台",
  ai: "AI 助手",
  game: "游戏娱乐",
  dance: "舞蹈才艺",
  funny: "搞笑沙雕",
  livestream: "直播秀场",
  wallpaper: "壁纸美图",
  shop: "购物种草",
  social: "社交热点",
  news: "新闻资讯",
  literature: "网络文学",
  encyclopedia: "百科词典",
  read: "阅读文化",
  travel: "旅游攻略",
  food: "美食吃喝",
  life: "生活服务",
  weather: "天气预报",
  map: "地图导航",
  sports: "体育赛事",
  fitness: "健身运动",
  health: "医疗健康",
  parent: "亲子育儿",
  fashion: "时尚穿搭",
  beauty: "美妆护肤",
  learn: "学习课程",
  dev: "编程技术",
  tool: "在线工具",
  design: "设计创意",
  photography: "摄影",
  science: "科普科技",
  auto: "汽车驾驶",
  finance: "理财股票",
  home: "房屋装修",
  job: "招聘工作",
  gossip: "明星八卦",
  pet: "宠物萌物",
  other: "综合浏览"
};

const HOST_RULES: Rule[] = [
  // 视频
  { theme: "video", re: /bilibili|youtube|youku|iqiyi|mgtv|v\.qq\.com|tudou|vimeo|le\.com|1905\.com|pptv|wasu|movie\.douban/i },
  // 动漫
  { theme: "anime", re: /acfun|comic\.qq|ac\.qq|dmzj|u17|kuaikanmanhua|dongman|manhua|pixiv|anime1|nyaa|bangumi|moegirl|nicovideo|funshion|copymanga|mangabz|dilidili|cnacg|361tk|qq\.com\/cartoon/i },
  // 音乐 / 电台
  { theme: "music", re: /music\.163|y\.qq\.com|kugou|kuwo|xiami|spotify|soundcloud|ximalaya|lizhi\.fm|qingting|xiaoyuzhoufm/i },
  // AI 助手
  { theme: "ai", re: /doubao|chatgpt|openai|claude\.ai|anthropic|gemini\.google|deepseek|moonshot|kimi|tongyi|yiyan\.baidu|yuanbao\.tencent|chatglm|midjourney|perplexity|huggingface|cursor\.com|cursor\.sh/i },
  // 游戏
  { theme: "game", re: /4399|7k7k|taptap|3dmgame|gamersky|17173|duowan|miyoushe|mihoyo|wegame|steampowered|epic|battle\.net|pcgames\.com|game\.qq/i },
  // 舞蹈才艺
  { theme: "dance", re: /dance\.bilibili|bilibili\.com\/v\/dance|tv\.cctv\.com\/dance|wedance|dance\.5sing|hotbody|dancetv|wodejia\.tv\/dance|56\.com\/dance/i },
  // 搞笑沙雕
  { theme: "funny", re: /qiushibaike|gaoxiao\.com|biaoqingdou|fabiaoqing|sogou\.com\/biaoqing|kuaibao|kuangs\.com|chouti|haha\.mx|baozoumanhua|fun\.tv|kuaixiao|joke\.4399|kuaizi|laowoo|hahaer|xiaohua|joke/i },
  // 直播秀场
  { theme: "livestream", re: /huya|douyu|yy\.com|kuaishou|live\.bilibili|live\.qq|live\.kuaishou|liveme|chushou|huomao|panda\.tv|longzhu|qf\.56\.com|inke|momo|9158|nono|ku6live/i },
  // 壁纸 / 美图 / 插画
  { theme: "wallpaper", re: /wallhaven|pixiv|artstation|deviantart|alphacoders|wallpaperscraft|wallpaperflare|zerochan|safebooru|gelbooru|konachan|yande\.re|bizhi\.sogou|netbian|3gbizhi|win4000|umei\.cc|bizhizu|7\.bdstatic|ivsky|bizhicool|mmonly|wallpaperhub|wallhere|simpledesktops|hippopx|setupwallpaper/i },
  // 购物
  { theme: "shop", re: /taobao|tmall|jd\.com|pinduoduo|vip\.com|suning|dangdang|amazon|kaola|smzdm|goofish|xianyu/i },
  // 理财 / 财经（!!! 必须排在 social 之前——许多财经站标题含"论坛/话题"会被泛社交误捕）
  { theme: "finance", re: /eastmoney|xueqiu|10jqka|gtja|finance\.sina|finance\.qq|finance\.163|finance\.sohu|cnstock|yicai|caixin|stockstar|hexun|jisilu|cninfo|sse\.com\.cn|szse\.cn|cs\.com\.cn|stcn|ccstock|fund\.|jrj\.com|p5w\.net|wallstreetcn|jiemian|cls\.cn|gtja\.com|cmschina|guojin|haitong/i },
  // 招聘
  { theme: "job", re: /zhipin|liepin|lagou|zhaopin|51job|jiaoba|nowcoder/i },
  // 房屋装修
  { theme: "home", re: /ke\.com|lianjia|anjuke|fang\.com|tubatu|to8to|haomeili|qijia|haogongzhang/i },
  // 汽车
  { theme: "auto", re: /autohome|bitauto|dongchedi|pcauto|xcar|cheshi|auto\.qq|auto\.sina|auto\.163|auto\.sohu/i },
  // 社交（!!! 排在 finance/job/home/auto 之后，避免泛社交语义吞掉具体的财经/招聘等）
  { theme: "social", re: /weibo|xiaohongshu|douban\.com|zhihu|tieba\.baidu|tianya|maimai|linkedin|facebook|twitter|x\.com|instagram|reddit|douyin/i },
  // 新闻
  { theme: "news", re: /xinhua|chinanews|huanqiu|cctv\.com$|people\.com|news\.cn|toutiao|thepaper|36kr|huxiu|ifeng|news\.qq|news\.sina|news\.163|news\.sohu|solidot|bbc|reuters/i },
  // 网络文学
  { theme: "literature", re: /qidian|zongheng|jjwxc|17k\.com|hongxiu|chuangshi\.qq|book\.douban|read\.douban|xxsy|yueshu/i },
  // 百科词典
  { theme: "encyclopedia", re: /baike\.baidu|baike\.so|baike\.sogou|wikipedia|wiktionary|zdic|gushiwen/i },
  // 阅读 / 图书馆 / 博物馆
  { theme: "read", re: /nlc\.cn|imslp|archive\.org|loc\.gov|europeana|si\.edu|metmuseum|nga\.gov|gutenberg|dpm\.org/i },
  // 旅游
  { theme: "travel", re: /ctrip|qunar|fliggy|tuniu|tongcheng|qyer|mafengwo/i },
  // 美食
  { theme: "food", re: /xiachufang|meishichina|haodou|douguo|meishij|dianping/i },
  // 生活服务
  { theme: "life", re: /meituan|ele\.me|eleme|12306|didi|alipay|weixin\.qq/i },
  // 天气
  { theme: "weather", re: /weather\.com\.cn|tianqi\.com|weather\.qq|weather\.sina|weather\.com$/i },
  // 地图
  { theme: "map", re: /amap|map\.baidu|map\.qq|openstreetmap/i },
  // 体育
  { theme: "sports", re: /hupu|zhibo8|dongqiudi|sports\.qq|sports\.sina|sports\.163|sports\.sohu|nba\.com|fifa|olympic/i },
  // 健身
  { theme: "fitness", re: /gotokeep|keep\.com|jianshen|muscleworld|runtastic|fitnessblender/i },
  // 医疗
  { theme: "health", re: /dxy\.com|haodf|guahao|39\.net|xywy|bohe\.cn|chunyuyisheng/i },
  // 亲子
  { theme: "parent", re: /babytree|pcbaby|qbaobei|ci123|mama\.cn|0-6\.com/i },
  // 时尚
  { theme: "fashion", re: /bazaar\.com|elle\.com|vogue\.com|cosmopolitan|haibao|gqchina/i },
  // 美妆
  { theme: "beauty", re: /meiyou|yokacn|beauty321|55haitao/i },
  // 学习
  { theme: "learn", re: /icourse163|xuetangx|chinesemooc|luogu|brilliant|duolingo|shanbay|ocw\.mit|imooc|zhihuishu/i },
  // 编程
  { theme: "dev", re: /github|gitee|gitlab|stackoverflow|juejin|developer\.mozilla|devdocs|rust-lang|golang|python\.org|kotlin|swift\.org|php\.net|ruby-lang|nodejs|npmjs|deno\.land|segmentfault|v2ex|cnblogs|learnku|docker|kubernetes|terraform|ansible|nginx|postgresql|sqlite|redis|elastic|grafana|prometheus|apache\.org|eclipse|fsf\.org|kernel\.org|debian|archlinux|ubuntu|fedora|anquanke|freebuf/i },
  // 工具
  { theme: "tool", re: /regex101|excalidraw|diagrams|photopea|tinypng|ilovepdf|smallpdf|caniuse|carbon\.now|runoob|w3school/i },
  // 设计
  { theme: "design", re: /zcool|huaban|tuchong|behance|dribbble|figma|canva|pexels|unsplash/i },
  // 摄影
  { theme: "photography", re: /poco\.cn|500px|fengniao|xitek|dpnet/i },
  // 科普 / 科研
  { theme: "science", re: /nature\.com|arxiv|nasa|esa|noaa|cdc|who\.int|usgs|guokr|kepuchina|cas\.cn|kxue/i },
  // 明星八卦
  { theme: "gossip", re: /ent\.qq|ent\.sina|ent\.163|ent\.sohu|ent\.ifeng|yule\.sohu|bazaar|izeze/i },
  // 宠物
  { theme: "pet", re: /boqii|goumin|petsanjia|chongwujia|maoyq/i }
];

// 文本规则匹配顺序很重要：先匹配「主题信号词足够明确」的规则，再回落到泛社交语义。
// 否则财经站标题里的"论坛/话题/博主"会被泛 social 直接吞掉。
const TEXT_RULES: Rule[] = [
  { theme: "video", re: /视频|追剧|影视|短视频|电视剧|综艺|纪录片|长视频|院线|直播/i },
  { theme: "anime", re: /动漫|番剧|漫画|动画|二次元|追番|cosplay|动画片|萌娘|绘师|画师|本子|p站|pixiv|手办|声优|乙女/i },
  { theme: "music", re: /音乐|电台|播客|曲库|FM|歌单|专辑|主播|有声/i },
  { theme: "ai", re: /大模型|AI助手|智能对话|ChatGPT|Claude|豆包|Kimi|通义|文心|GPT|LLM/i },
  { theme: "game", re: /游戏|手游|网游|主机|攻略|开黑|英雄联盟|王者|原神|崩坏|电竞|主播/i },
  { theme: "dance", re: /跳舞|宅舞|街舞|爵士舞|kpop|舞蹈|舞团|翻跳|舞见|cover.*dance|dance.*cover|popping|locking|breaking|hiphop.*舞/i },
  { theme: "funny", re: /搞笑|沙雕|鬼畜|段子|表情包|斗图|笑话|爆笑|奇葩|整活|玩梗|梗图|烂梗|笑死|哈哈|猎奇/i },
  { theme: "livestream", re: /直播间|秀场|PK|连麦|开播|斗鱼|虎牙|YY直播|快手直播|抖音直播|陪玩|榜一|大哥|刷礼物|签约主播/i },
  { theme: "wallpaper", re: /壁纸|桌面|锁屏|高清图|插画|绘画|原创插画|手绘|约稿|图集|写真|图包|妹子图|美女图|图片站|高清美图|4k.*壁纸/i },
  { theme: "shop", re: /购物|商城|商品|网购|优惠|促销|秒杀|拼团|二手|海淘|种草/i },
  // ↓↓↓ 财经/招聘/房产/汽车 排在 social 之前 —— 这些品类标题常含"论坛/话题"等泛社交词
  { theme: "finance", re: /股票|基金|理财|证券|大盘|港股|美股|期货|投资|私募|公募|债券|银行理财|理财师|财经|金融|金价|外汇|宏观|央行|加息|降息|新股|可转债|涨停|跌停|套利|净值|ETF|沪深|创业板/i },
  { theme: "job", re: /招聘|求职|简历|面试|岗位|猎头|薪资|职场|内推|HR|社招|校招/i },
  { theme: "home", re: /房子|租房|二手房|新房|装修|户型|楼盘|家居|建材|房价|首付|房贷/i },
  { theme: "auto", re: /汽车|新车|二手车|车型|车评|试驾|养车|买车|改装|车主|越野/i },
  { theme: "dev", re: /开发|编程|代码|文档|API|框架|前端|后端|DevOps|数据库|容器|内核|开源|网络安全|漏洞/i },
  { theme: "learn", re: /课程|学习|教育|MOOC|学堂|刷题|考试|备考/i },
  { theme: "science", re: /科学|科普|健康|航天|地质|海洋|论文|arXiv|Nature|学术/i },
  { theme: "tool", re: /工具|调试|压缩|PDF|兼容|编辑|转换|去水印/i },
  { theme: "design", re: /设计|素材|图库|花瓣|站酷|配色|图标|UI|交互/i },
  { theme: "photography", re: /摄影|相机|镜头|后期|风光|人像|纪实|约拍/i },
  { theme: "news", re: /新闻|资讯|日报|央视|新华|观察|时政|国际新闻|要闻/i },
  { theme: "literature", re: /小说|网文|连载|玄幻|言情|穿越|架空|起点|晋江|纵横/i },
  { theme: "encyclopedia", re: /百科|词典|条目|释义|查词|wiki/i },
  { theme: "read", re: /图书|藏书|古籍|博物馆|展览|文化馆|图书馆|期刊|乐谱/i },
  { theme: "travel", re: /旅行|旅游|攻略|景点|酒店|订票|自驾|出境游|机票|酒店预订/i },
  { theme: "food", re: /美食|菜谱|食谱|烹饪|餐厅|外卖|做饭|烘焙|下厨|食材/i },
  { theme: "life", re: /外卖|打车|网约车|搬家|生活服务|缴费|快递|本地生活/i },
  { theme: "weather", re: /天气|预报|气温|降雨|空气质量|台风|霾/i },
  { theme: "map", re: /地图|导航|路线|公交|地铁|出行规划/i },
  { theme: "sports", re: /体育|赛事|比赛|球队|联赛|比分|奥运|世界杯|足球|篮球/i },
  { theme: "fitness", re: /健身|跑步|瑜伽|马拉松|训练|减脂|增肌|塑形|私教/i },
  { theme: "health", re: /医院|医生|挂号|疾病|症状|用药|体检|疫苗|医保/i },
  { theme: "parent", re: /育儿|宝宝|孕期|早教|辅食|奶粉|婴幼儿|亲子|学龄前/i },
  { theme: "fashion", re: /时尚|穿搭|潮流|秀场|奢侈品|品牌|搭配|高定/i },
  { theme: "beauty", re: /美妆|护肤|化妆|彩妆|口红|面膜|香水|护发/i },
  { theme: "gossip", re: /明星|八卦|绯闻|娱乐圈|偶像|爱豆|综艺|追星/i },
  { theme: "pet", re: /宠物|狗|猫|铲屎官|喵|汪|宠物医院|养宠|猫粮|狗粮/i },
  // 社交退到最后兜底 —— 关键词收紧到"真社交"才命中
  // 去掉了泛用词「论坛/话题/帖子/圈子/博主」（财经/招聘/汽车类标题里常见）
  { theme: "social", re: /微博|朋友圈|热搜|社交|抖音|快手|小红书|知乎热榜|脉脉/i }
];

export const { inferBrowseTheme, browseThemeLabel } =
  createBrowseThemeRules(BROWSE_THEME_LABELS, HOST_RULES, TEXT_RULES);
