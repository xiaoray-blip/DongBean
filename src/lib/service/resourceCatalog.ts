import type { Kind } from "../living";
import { OFFICIAL_SITE_REGISTRY } from "../officialSiteRegistry";
import { EMBEDDED_BROWSE_SITES } from "../homeBrowseSitePoolData";
import { safeHttpsUrl } from "../safeUrl";

type Site = { title: string; url: string; detail: string };
type Topic = { query: string; sites: Site[] };

// Static seeds only. Importing the browse service would also bring in remote
// discovery and personalization, neither of which belongs in a workspace label.
const pool = new Map(EMBEDDED_BROWSE_SITES.map(s => [s.id, s]));
const registry = new Map(OFFICIAL_SITE_REGISTRY.map(s => [s.id, s]));

function link(title: string, url: string, detail: string): Site {
  return { title, url, detail };
}
function embedded(id: string, detail: string, title?: string): Site {
  const seed = pool.get(id);
  return link(title || seed?.title || "", seed?.href || "", detail);
}
function official(id: string, detail: string): Site {
  const site = registry.get(id);
  return link(site?.title || "", site ? "https://" + site.host + "/" : "", detail);
}

const sites = {
  books: embedded("book-douban", "按版本、书评和书单挑选读物"),
  library: embedded("nlc", "查馆藏目录、古籍和数字资源"),
  reader: embedded("weread-fresh", "试读章节，整理阅读书架"),
  poem: embedded("gushiwen", "查诗文原句、作者与注释"),
  dictionary: link("汉典", "https://www.zdic.net/", "核对字词、读音和典故"),
  writing: link("中文排版需求", "https://www.w3.org/TR/clreq/", "查标点、换行和中西文混排规范"),
  notes: official("yuque", "按文档和目录组织知识库"),
  article: embedded("sspai-fresh", "参考笔记整理和时间管理实践"),
  collab: official("tencent-docs", "协作编辑表格、清单与会议记录"),
  todo: link("滴答清单", "https://dida365.com/", "按项目、日期和优先级拆解任务"),
  kanban: link("看板实践指南", "https://www.atlassian.com/zh/agile/kanban", "了解如何限制并行任务和跟进进度"),
  calendar: link("日历与提醒帮助", "https://support.google.com/calendar/?hl=zh-Hans", "查重复日程、时区和提醒设置"),
  almanac: link("香港天文台年历", "https://www.hko.gov.hk/sc/gts/time/conversion.htm", "查公历、农历及节气对照"),
  weather: official("weather-cn", "查看天气预报与气象预警"),
  train: official("12306", "查车次、时刻和铁路出行公告"),
  map: official("amap", "规划路线，预估通勤时间"),
  invoice: link("全国增值税发票查验平台", "https://inv-veri.chinatax.gov.cn/", "在税务总局平台核验发票"),
  tax: link("国家税务总局", "https://www.chinatax.gov.cn/", "查办税指引和发票相关政策"),
  accounting: link("财政部会计司", "https://kjs.mof.gov.cn/", "查会计制度及凭证管理文件"),
  stats: link("国家数据", "https://data.stats.gov.cn/", "按地区、年度和指标查统计数据"),
  charts: link("Apache ECharts 示例", "https://echarts.apache.org/examples/zh/index.html", "按图表类型查配置和数据格式"),
  world: embedded("ourworldindata", "下载公开数据并核对图表来源"),
  tables: link("Excel 帮助", "https://support.microsoft.com/zh-cn/excel", "查公式、筛选和数据透视表用法"),
  sqlite: link("SQLite 文档", "https://www.sqlite.org/docs.html", "查建表语法、字段类型和索引"),
  db: link("PostgreSQL 中文社区", "https://www.postgresql.org.cn/", "查关系数据库资料和版本文档"),
  diagram: embedded("diagrams", "绘制流程图、表关系和系统结构"),
  openalex: link("OpenAlex 学术索引", "https://openalex.org/", "查作者、研究机构和引文关系"),
  preprints: link("arXiv 预印本", "https://arxiv.org/", "按学科查论文原文及修订记录"),
  doi: link("Crossref 文献元数据", "https://search.crossref.org/", "核对文章题名、出版年份和 DOI"),
  archive: link("Zenodo 研究资料", "https://zenodo.org/", "查实验数据、代码和版本存档"),
  citation: link("Zotero 中文指南", "https://www.zotero.org/support/zh/start", "整理参考文献、标签和引用格式"),
  ai: embedded("arxiv", "浏览人工智能方向近期预印本", "arXiv 人工智能"),
  hub: official("huggingface", "查模型卡、评测、数据集与许可证"),
  studio: embedded("modelscope", "体验中文模型与开源应用示例"),
  learning: link("动手学深度学习", "https://zh.d2l.ai/", "按章节学习原理并复现实验"),
  science: embedded("kepuchina", "从专业科普了解概念和背景"),
  academy: embedded("cas", "查科研团队、成果和机构动态"),
  museum: embedded("dpm-fresh", "按类别查看馆藏图像和说明"),
  courses: embedded("icourse163", "按学科选择高校课程和公开课"),
  study: embedded("xuetangx", "查课程大纲、开课时间和学习内容"),
  mit: embedded("mit-ocw", "查公开讲义、习题和课程视频", "麻省理工开放课程"),
  words: embedded("iciba", "查单词、音标和双语例句"),
  english: embedded("shanbay", "做词汇复习和分级阅读练习"),
  listening: embedded("ted-ed", "用短片练习听力和内容理解"),
  mdn: embedded("mdn-cn", "查网页接口、语法和浏览器兼容性", "MDN 中文文档"),
  repos: embedded("github-explore", "浏览开源项目、示例和技术主题"),
  code: embedded("gitee", "查中文开源仓库和项目说明"),
  questions: embedded("stackoverflow", "参考开发问题的复现步骤与解法"),
  git: link("Pro Git 中文版", "https://git-scm.com/book/zh/v2", "查分支、版本回退和协作流程"),
  python: link("Python 中文文档", "https://docs.python.org/zh-cn/3/", "查标准库、语法和入门教程"),
  notebook: link("Jupyter", "https://jupyter.org/try", "试用交互笔记本和数据分析示例"),
  pandas: link("pandas 操作手册", "https://pandas.pydata.org/docs/", "查表格读写、分组和清洗示例"),
  shell: link("PowerShell 文档", "https://learn.microsoft.com/zh-cn/powershell/", "查命令参数、管道与脚本示例"),
  commands: link("Windows 命令参考", "https://learn.microsoft.com/zh-cn/windows-server/administration/windows-commands/windows-commands", "查命令行工具的语法和选项"),
  bash: link("GNU Bash 手册", "https://www.gnu.org/software/bash/manual/", "查变量、重定向和条件表达式"),
  tools: embedded("tool-lu", "查时间戳、编码和文本转换方式"),
  regex: embedded("regex101", "用示例验证正则表达式和匹配分组"),
  math: link("GeoGebra 计算器", "https://www.geogebra.org/calculator", "画函数图像并验证几何关系"),
  units: embedded("rapidtables", "查单位换算表和常用公式"),
  windows: link("Windows 使用帮助", "https://support.microsoft.com/zh-cn/windows", "查应用设置、快捷键和系统操作"),
  utils: link("Microsoft PowerToys", "https://learn.microsoft.com/zh-cn/windows/powertoys/", "了解快速启动、窗口布局和批量重命名"),
  projects: embedded("hellogithub", "按用途发现实用开源软件"),
  canvas: embedded("excalidraw-live", "勾画思路、线框和手绘流程"),
  design: embedded("zcool", "按领域浏览插画和视觉设计案例"),
  palette: embedded("color-hunt", "比较配色方案，查颜色值"),
  edit: embedded("photopea-live", "使用图层、选区和蒙版处理图像"),
  sequence: link("Blender 视频序列编辑器", "https://docs.blender.org/manual/zh-hans/latest/editors/video_sequencer/index.html", "认识剪辑区、时间轴、预览和素材条"),
  blender: link("Blender 中文手册", "https://docs.blender.org/manual/zh-hans/latest/", "查建模、材质、灯光和渲染操作"),
  three: link("Three.js 示例", "https://threejs.org/examples/", "查看三维场景、材质和交互实例"),
  game: embedded("indienova", "浏览独立游戏和开发日志"),
  players: embedded("gcores", "查游戏专题、访谈和深度评测"),
  chess: link("Lichess 棋局训练", "https://lichess.org/training", "练习棋局判断和战术推演"),
  four: link("四子连珠棋局分析", "https://connect4.gamesolver.org/", "摆出局面，比较每一步的得分"),
  godot: link("Godot 中文文档", "https://docs.godotengine.org/zh_CN/stable/", "学习场景、角色控制与物理交互"),
  film: embedded("douban-movie", "按类型、地区和评分选片"),
  cinema: embedded("1905", "查国产影片、演员资料和电影专题"),
  tv: official("qq-video", "找电影、剧集和纪录片"),
  audio: embedded("xiaoyuzhou", "按专题查播客和节目笔记"),
  music: embedded("douban-music", "读乐评，核对专辑与曲目信息"),
  songs: official("neteasecloud", "浏览专辑和歌单"),
  radio: official("qq-music", "查歌手、单曲及发行信息"),
};

type TopicSpec = [query: string, ...sources: (keyof typeof sites)[]];
const defaults: Record<Kind, TopicSpec> = {
  pad: ["中文写作 笔记整理", "dictionary", "writing", "notes", "article"],
  library: ["图书 文献管理", "library", "reader", "citation", "books"],
  dev: ["编程开发 开源项目", "mdn", "repos", "code", "questions"],
  game: ["四子连珠 棋类策略", "four", "chess", "game", "players"],
  data: ["数据分析 图表实例", "charts", "stats", "tables", "world"],
  record: ["实验设计 研究数据复现", "archive", "preprints", "openalex", "citation"],
  web: ["知识科普 数字馆藏", "science", "museum", "academy", "library"],
  board: ["绘图 三维建模 配色", "canvas", "palette", "blender", "design"],
  life: ["日历 日程提醒", "calendar", "almanac", "weather", "todo"],
  todo: ["任务管理 看板方法", "todo", "kanban", "collab", "article"],
  player: ["电影 纪录片 播客", "film", "cinema", "tv", "audio"],
  records: ["数据库 表结构设计", "sqlite", "diagram", "db", "tables"],
  terminal: ["命令行 脚本参考", "shell", "commands", "bash", "git"],
  forge: ["开发工具 文本处理", "tools", "regex", "python", "projects"],
  talk: ["科普讨论 观点与证据", "science", "academy", "world", "listening"],
  launch: ["桌面应用 效率工具", "windows", "utils", "projects", "article"],
};

// More specific subjects precede broader matches, to keep explicit requests relevant
const subjects: [RegExp, TopicSpec][] = [
  [/视频剪辑|剪片|剪视频|视频编辑/, ["视频剪辑 学习 时间轴", "sequence", "courses", "study", "blender"]],
  [/发票|报销|凭证|开票|增值税|税务|财务|记账|财会|账本/, ["发票查验 会计凭证", "invoice", "tax", "accounting", "tables"]],
  [/人工智能|机器学习|深度学习|神经网络|大模型|生成式|自然语言处理|计算机视觉|大语言模型|chatgpt|deepseek|pytorch|transformer|\b(?:ai|llms?|rag|nlp|aigc|gpt)\b/i,
    ["人工智能 模型研究", "studio", "hub", "ai", "learning"]],
  [/论文|预印本|文献|引文|学术|期刊|综述|参考书目|arxiv|\bdoi\b/i,
    ["学术论文 引文检索", "openalex", "preprints", "doi", "citation", "archive"]],
  [/英语|英文|外语|背词|单词|雅思|托福|四六级|翻译|听力|english|ielts|toefl/i,
    ["英语词汇 听力练习", "words", "english", "listening"]],
  [/编程游戏|游戏开发|游戏制作|游戏设计|godot|unity|unreal/i,
    ["游戏设计 开发教程", "godot", "game", "three", "repos"]],
  [/课程|慕课|网课|公开课|课堂|课件|课表|复习|备考|mooc/i,
    ["大学公开课 课程讲义", "courses", "study", "mit"]],
  [/出行|出差|旅[游行]|火车|车票|高铁|路线|航班|通勤|行程|天气|12306/,
    ["出行时刻 天气预报", "train", "map", "weather"]],
  [/日程|日历|提醒|农历|节假日|倒计时/, defaults.life],
  [/待办|任务清单|任务管理|项目计划|时间管理|看板|\btodo\b/i, defaults.todo],
  [/数据库|建表|关系表|数据建模|sqlite|mysql|postgres|\bsql\b/i, defaults.records],
  [/python|jupyter|pandas|numpy/i, ["Python 数据处理", "python", "pandas", "notebook", "repos"]],
  [/表格|报表|图表|统计|数据分析|可视化|数据表|\b(?:csv|excel|xlsx)\b/i, defaults.data],
  [/命令行|终端|控制台|powershell|bash|shell|linux|\bcmd\b/i, defaults.terminal],
  [/代码|编程|程序设计|开发|前端|后端|源码|github|javascript|typescript|react|\b(?:html|css|git|java|rust|vue)\b/i, defaults.dev],
  [/三维建模|渲染|动画制作|blender|three\.js|3d/i, ["三维建模 材质渲染", "blender", "three", "palette", "design"]],
  [/画板与三维/, defaults.board],
  [/画板|绘图|绘画|画布|插画|草图|平面设计|配色|海报|修图|图像处理/,
    ["创意绘图 设计配色", "canvas", "palette", "design", "edit", "diagram"]],
  [/数学|几何|公式|计算器|函数图|单位换算/, ["数学函数 单位换算", "math", "units", "courses"]],
  [/阅读|图书|读书|小说|书单|书籍|书评|电子书/, ["图书阅读 书评", "reader", "books", "library", "poem"]],
  [/写作|写稿|排版|笔记|诗词|文章/, defaults.pad],
  [/影视|电影|看剧|剧集|追剧|纪录片|视频|综艺|电视剧|影评/, defaults.player],
  [/音乐|歌曲|歌单|乐评|专辑|播客|电台/, ["音乐专辑 播客", "music", "songs", "radio", "audio"]],
  [/游戏|电竞|手游|主机游戏/, ["独立游戏 游戏评测", "game", "players", "chess"]],
  [/四子|下棋|棋局|棋类/, defaults.game],
  [/实验|复现|研究数据/, defaults.record],
  [/启动器|快捷键|桌面应用|效率软件/, defaults.launch],
];

// Frozen identifiers are local to this catalog revision. A serialized label,
// copied descriptor or previous catalog cannot authorize a public projection.
export type CatalogTopic=Readonly<TopicSpec>;
const topics=new Set<CatalogTopic>([...Object.values(defaults),...subjects.map(([,spec])=>spec)]);
for(const topic of topics)Object.freeze(topic);

export function catalogTopic(kind:string,title:string):CatalogTopic {
  const label = title.slice(0, 160).normalize("NFKC");
  const fallback = Object.hasOwn(defaults, kind) ? defaults[kind as Kind] : defaults.web;
  const neutral=fallback[0]===label?fallback:subjects.find(([,spec])=>spec[0]===label)?.[1];
  return neutral ?? subjects.find(([pattern]) => pattern.test(label))?.[1] ?? fallback;
}
export function publicSites(topic:CatalogTopic) {
  if(!topics.has(topic))return [];
  const [, ...keys]=topic;
  const result: Site[] = [];
  // Only allowlisted descriptors are returned. Never append the label, even
  // to links for search forms, and never dereference a URL found in the label.
  for (const key of keys) {
    const site = sites[key];
    const url = safeHttpsUrl(site.url);
    if (!site.title || !url || result.some(s => s.url === url)) continue;
    result.push({ ...site, url });
  }
  return result;
}

export function workTopic(kind: string, title: string): Topic {
  const topic=catalogTopic(kind,title);
  return { query:topic[0], sites:publicSites(topic) };
}
