type EmbeddedSite = { url: string; title: string; detail: string };

// Exact IDs from electron/workApps.cjs. A public tool may cover only one
// desktop task. Name that task explicitly, including cloud upload boundaries.
// Never substitute a store, product tour, authentication page or other vendor.
const online = new Map<string, EmbeddedSite>([
  ["code", {
    url: "https://vscode.dev/",
    title: "VS Code 网页版",
    detail: "浏览与编辑代码，终端和本机扩展请用桌面版"
  }],
  ["github", {
    url: "https://github.com/explore",
    title: "GitHub 项目浏览",
    detail: "查找开源项目、阅读代码和提交记录"
  }],
  ["drawio", {
    url: "https://app.diagrams.net/",
    title: "draw.io 在线绘图",
    detail: "新建或打开流程图、结构图和思维导图"
  }],
  ["excalidraw", {
    url: "https://excalidraw.com/",
    title: "Excalidraw 在线白板",
    detail: "在空白画布上绘制草图和线框"
  }],
  ["photoshop", {
    url: "https://photoshop.adobe.com/",
    title: "Photoshop 网页版",
    detail: "在线修图，选取的图片可能上传至 Adobe，部分功能需要账户"
  }],
  ["acrobat", {
    url: "https://www.adobe.com/acrobat/online/pdf-editor.html",
    title: "Acrobat 在线 PDF 编辑",
    detail: "添加批注或填写表格，选取的 PDF 会上传至 Adobe"
  }],
  ["reader", {
    url: "https://www.adobe.com/acrobat/online/pdf-editor.html",
    title: "Acrobat 在线阅读与批注",
    detail: "阅读并标注 PDF，选取的文件会上传至 Adobe"
  }],
  ["wpspdf", {
    url: "https://pdf.wps.cn/",
    title: "金山 PDF 在线工具",
    detail: "转换、合并或拆分 PDF，选取的文件会上传至金山"
  }],
  ["zotero", {
    url: "https://zbib.org/",
    title: "ZoteroBib 参考书目",
    detail: "输入 DOI、书名或网址生成引文，无法访问本机文献库"
  }],
  ["scholar", {
    url: "https://scholar.google.com/",
    title: "Google 学术",
    detail: "检索论文、引用和相关研究"
  }],
  ["zoom", {
    url: "https://app.zoom.us/wc/join",
    title: "Zoom 网页入会",
    detail: "输入会议号加入允许网页参会的会议，内嵌页不开放麦克风和摄像头"
  }],
  ["music", {
    url: "https://music.163.com/",
    title: "网易云音乐网页版",
    detail: "查找音乐、专辑和歌单，播放权限以平台为准"
  }],
  ["qqmusic", {
    url: "https://y.qq.com/",
    title: "QQ 音乐网页版",
    detail: "浏览歌手、专辑和排行榜，播放权限以平台为准"
  }],
  ["chatgpt", {
    url: "https://chatgpt.com/",
    title: "ChatGPT 网页版",
    detail: "向在线服务提问，部分地区或功能需要登录"
  }],
  ["lichess", {
    url: "https://lichess.org/",
    title: "Lichess 在线棋盘",
    detail: "练习国际象棋、对局或分析棋谱"
  }]
]);

/** Pure lookup. No context, file names, account IDs or search terms enter a URL. */
export function embeddedSite(id: string): EmbeddedSite | undefined {
  const site = online.get(id);
  return site && { ...site };
}
