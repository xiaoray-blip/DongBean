/** 每条推荐：多维情绪标签 + 可选「App 品类轴」，供本机抖音式排序学习 */
export type Moment = {
  id: string;
  title: string;
  hint: string;
  /**
   * 可选：HTTPS 外链。电脑版在未开隐私模式且前台场景匹配时参与推荐排序。
   * 定位为扩展当前前台应用能力的网页侧功能；点「打开网页使用」在新窗口打开（第三方站点，请以各站为准）。
   */
  externalUrl?: string;
  /** 情绪/气质标签，与 prefs 同维度 */
  tags: Record<string, number>;
  /**
   * App 品类权重（短内容、地图、工具等）。
   * 真机可由 Windows 侧「应用使用/活动」聚合而来；本页用停留+反馈 + 手动画像模拟。
   */
  appAxes?: Record<string, number>;
  surprise: number;
};

export const TAG_LABELS: Record<string, string> = {
  calm: "安静",
  energy: "动一动",
  social: "连接他人",
  create: "创造",
  body: "身体",
  mind: "思考",
  play: "玩心",
  nature: "自然",
  routine: "日常小确幸"
};

/** 本地精品库：以「App 发现」为主，保留少量生活方式条目作多样性 */
export const CATALOG: Moment[] = [
  {
    id: "app-feed-1",
    title: "短内容信息流（类抖音/快手气质）",
    hint: "你在卡片上停得越久、点「超爱」，本机越敢推同类；Edge/Chrome 读不到其他桌面软件，此处只学你在本页里的行为。",
    tags: { energy: 0.85, play: 0.75, social: 0.35, mind: 0.2 },
    appAxes: { feed: 1, music: 0.12 },
    surprise: 0.88
  },
  {
    id: "app-feed-2",
    title: "中长视频与社区（类 B 站气质）",
    hint: "偏深度一点的刷：教程、实况、连载；停留时长会抬高「feed + create」组合权重。",
    tags: { create: 0.75, mind: 0.55, play: 0.65, calm: 0.2 },
    appAxes: { feed: 0.75, photo: 0.25, tool: 0.15 },
    surprise: 0.72
  },
  {
    id: "app-music-1",
    title: "音乐与播客",
    hint: "Windows「办公学习」情境下本机会略抬高音乐/地图类；隐私模式仍只在本机排序。",
    tags: { calm: 0.65, routine: 0.45, energy: 0.35 },
    appAxes: { music: 1, feed: 0.12, maps: 0.1 },
    surprise: 0.42
  },
  {
    id: "app-maps-1",
    title: "地图导航与本地生活",
    hint: "路线、到店、打车聚合；真机可由定位或日历情境增强，此处用 Windows 情境按钮演示。",
    tags: { routine: 0.55, energy: 0.4, nature: 0.35 },
    appAxes: { maps: 1, shop: 0.25, tool: 0.2 },
    surprise: 0.38
  },
  {
    id: "app-health-1",
    title: "运动健康与睡眠节律",
    hint: "休息情境会略抬高 health / music；类比 Windows 上健康类应用的本机摘要。",
    tags: { body: 0.9, calm: 0.35, routine: 0.4 },
    appAxes: { health: 1, music: 0.2 },
    surprise: 0.48
  },
  {
    id: "app-read-1",
    title: "阅读、资讯与稍后读",
    hint: "长停留 +「不错」近似「完读」信号；快滑走会压低该轴。",
    tags: { mind: 0.85, calm: 0.55, routine: 0.35 },
    appAxes: { read: 1, tool: 0.2 },
    surprise: 0.5
  },
  {
    id: "app-social-1",
    title: "通讯与熟人社交",
    hint: "IM、语音、小群协作；与「短内容刷」轴解耦，避免全推成信息流。",
    tags: { social: 0.95, routine: 0.4, calm: 0.25 },
    appAxes: { social: 1, feed: 0.15, tool: 0.2 },
    surprise: 0.35
  },
  {
    id: "app-photo-1",
    title: "剪辑、相册与视觉创作",
    hint: "偏 create / photo；喜欢会同时抬高创造类情绪标签与影像轴。",
    tags: { create: 0.9, play: 0.45, mind: 0.35 },
    appAxes: { photo: 1, feed: 0.18, tool: 0.22 },
    surprise: 0.68
  },
  {
    id: "app-tool-1",
    title: "笔记、文档与效率工具",
    hint: "番茄钟、白板、任务看板；适合「工具 + 思考」画像。",
    tags: { mind: 0.75, routine: 0.65, create: 0.35 },
    appAxes: { tool: 1, read: 0.2, social: 0.12 },
    surprise: 0.45
  },
  {
    id: "app-shop-1",
    title: "电商比价与本地团购",
    hint: "购物轴与 routine 绑定；可用手动「我常开」纠偏冷启动。",
    tags: { routine: 0.8, mind: 0.3, energy: 0.25 },
    appAxes: { shop: 1, feed: 0.2, maps: 0.15 },
    surprise: 0.55
  },
  {
    id: "life-m1",
    title: "整理首屏：只留 8 个图标",
    hint: "任务栏与「已固定」首屏就是推荐位；你在教系统什么是高频桌面入口——与 tool / routine 画像一致。",
    tags: { routine: 0.85, mind: 0.55, calm: 0.35 },
    appAxes: { tool: 0.45, read: 0.2, social: 0.15 },
    surprise: 0.4
  },
  {
    id: "life-m2",
    title: "给未来的自己录 20 秒语音备忘录",
    hint: "非软件安利，用来打散「纯刷」疲劳；仍贡献少量 create / social 轴。",
    tags: { create: 0.7, mind: 0.55, social: 0.35 },
    appAxes: { tool: 0.35, social: 0.25, photo: 0.2 },
    surprise: 0.62
  },
  {
    id: "web-excalidraw",
    title: "Excalidraw：手绘白板（免费网页）",
    hint: "扩展会议与文档应用：协作白板与随手架构草图；纯前端、无需安装。",
    externalUrl: "https://excalidraw.com",
    tags: { create: 0.85, mind: 0.55, play: 0.35, calm: 0.25 },
    appAxes: { tool: 0.55, read: 0.2, social: 0.12 },
    surprise: 0.72
  },
  {
    id: "web-diagrams",
    title: "diagrams.net：流程图/UML（免费网页）",
    hint: "扩展画图/文档工具：泳道图、UML、网络拓扑；可存本地或云盘。外链以各站条款为准。",
    externalUrl: "https://app.diagrams.net",
    tags: { create: 0.75, mind: 0.65, routine: 0.35 },
    appAxes: { tool: 0.5, read: 0.18, social: 0.1 },
    surprise: 0.58
  },
  {
    id: "web-vscode-dev",
    title: "VS Code for the Web：浏览器里写代码",
    hint: "扩展本地 IDE：浏览器里临时改仓库、看 diff；适合「就改两行」。登录策略以微软站点为准。",
    externalUrl: "https://vscode.dev",
    tags: { mind: 0.8, create: 0.55, routine: 0.3 },
    appAxes: { tool: 0.85, read: 0.15, social: 0.08 },
    surprise: 0.65
  },
  {
    id: "web-regex101",
    title: "regex101：在线调正则",
    hint: "扩展脚本与配置编辑：在线解释正则匹配步骤，少在生产环境试错。",
    externalUrl: "https://regex101.com",
    tags: { mind: 0.85, create: 0.35, calm: 0.3 },
    appAxes: { tool: 0.7, read: 0.12 },
    surprise: 0.55
  },
  {
    id: "web-tinypng",
    title: "TinyPNG：压缩 PNG/JPEG（免费额度）",
    hint: "扩展发图链路：发聊天/邮件前压一手体积；有批量与 API（付费项可忽略）。",
    externalUrl: "https://tinypng.com",
    tags: { routine: 0.55, create: 0.45, body: 0.2 },
    appAxes: { photo: 0.75, tool: 0.35, feed: 0.1 },
    surprise: 0.48
  },
  {
    id: "web-ilovepdf",
    title: "iLovePDF：合并/拆分 PDF（免费网页）",
    hint: "扩展 Office 与 PDF 工作流：常见 PDF 操作集合；敏感文件请自行评估是否上传第三方。",
    externalUrl: "https://www.ilovepdf.com/zh-cn",
    tags: { routine: 0.65, mind: 0.45, create: 0.3 },
    appAxes: { tool: 0.65, read: 0.25 },
    surprise: 0.5
  },
  {
    id: "web-photopea",
    title: "Photopea：浏览器里的「类 PS」修图",
    hint: "扩展修图/看图软件：图层、蒙版、常见格式的小改导出；重活仍建议本地专业软件。",
    externalUrl: "https://www.photopea.com",
    tags: { create: 0.9, play: 0.35, mind: 0.3 },
    appAxes: { photo: 0.85, tool: 0.3 },
    surprise: 0.68
  },
  {
    id: "web-bing-translator",
    title: "必应翻译：网页免费翻译",
    hint: "扩展浏览器与阅读器：段落与网页翻译入口以微软当前产品为准。",
    externalUrl: "https://www.bing.com/translator",
    tags: { mind: 0.7, routine: 0.45, social: 0.25 },
    appAxes: { read: 0.45, tool: 0.35, social: 0.15 },
    surprise: 0.42
  }
];
