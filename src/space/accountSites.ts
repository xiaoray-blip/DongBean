type AccountSite = { url: string; title: string; detail: string };

// Only public service entry points. A detected app supplies an ID, never a
// profile, a launch argument, the user's query, a document URL or credentials.
const accounts = new Map<string, AccountSite>();
function add(id: string, url: string, title: string, detail: string) {
  accounts.set(id, { url, title, detail });
}

// Microsoft 365's fixed auth=2 selects the work / school sign-in path.
// Unqualified launch pages can return a product tour when signed out.
add("word", "https://www.microsoft365.com/launch/word?auth=2", "Word 网页版", "用工作或学校账户登录，在线编辑云端文档");
add("excel", "https://www.microsoft365.com/launch/excel?auth=2", "Excel 网页版", "用工作或学校账户登录，在线编辑云端表格，不运行本机宏");
add("ppt", "https://www.microsoft365.com/launch/powerpoint?auth=2", "PowerPoint 网页版", "用工作或学校账户登录，在线制作和演示云端幻灯片");
add("onenote", "https://www.microsoft365.com/launch/onenote?auth=2", "OneNote 网页版", "用工作或学校账户登录，查看和编辑云端笔记本");
add("visio", "https://www.microsoft365.com/launch/visio?auth=2", "Visio 网页版", "用工作或学校账户登录，在线绘图需相应许可");
add("outlook", "https://outlook.live.com/mail/", "Outlook 个人邮箱", "登录个人 Microsoft 账户后使用云端邮箱，无法读取本机邮件存档");
add("powerbi", "https://app.powerbi.com/", "Power BI 在线服务", "用工作或学校账户登录，仅查看和管理获授权的云端报表");

add("tencentdocs", "https://docs.qq.com/desktop/", "腾讯文档", "登录后在线编辑文档、表格和幻灯片，内容保存在云端");
add("kdocs", "https://www.kdocs.cn/latest", "金山文档", "登录后查看最近使用的云文档，上传的文件会保存在金山云端");
add("wps", "https://www.kdocs.cn/latest", "WPS 文字 · 金山文档", "登录金山文档后新建或编辑云端文字文档");
add("et", "https://www.kdocs.cn/latest", "WPS 表格 · 金山文档", "登录金山文档后新建或编辑云端表格");
add("wpp", "https://www.kdocs.cn/latest", "WPS 演示 · 金山文档", "登录金山文档后新建或编辑云端幻灯片");
add("googledocs", "https://docs.google.com/", "Google 文档", "登录 Google 账户后在线编辑文档，内容保存在云端");
add("gcalendar", "https://calendar.google.com/calendar/u/0/r", "Google 日历", "登录 Google 账户后查看和安排云端日程");
add("overleaf", "https://www.overleaf.com/project", "Overleaf 在线项目", "登录后编辑和编译 LaTeX 项目，文件保存在云端");
add("foxit", "https://pdfonline.foxit.com/", "福昕 PDF 在线编辑", "云文档需登录，上传的 PDF 会发送至福昕在线服务");
add("notion", "https://app.notion.com/login", "Notion 网页版", "登录后在云端工作区编写笔记、管理任务和数据库");
add("evernote", "https://app.evernote.com/", "Evernote 网页版", "登录 Evernote 国际版账户后查看和编辑云端笔记");
add("trello", "https://trello.com/login", "Trello 网页版", "登录 Atlassian 账户后查看云端看板和任务");
add("todoist", "https://app.todoist.com/app/", "Todoist 网页版", "登录后查看和更新云端项目及任务清单");

add("feishu", "https://www.feishu.cn/messenger/", "飞书网页版", "登录后使用飞书消息与协作功能，内嵌页不开放麦克风和摄像头");
add("teams", "https://teams.microsoft.com/v2/", "Teams 网页版", "需登录，浏览器支持取决于组织设置，内嵌页不开放麦克风和摄像头");
add("meeting", "https://meeting.tencent.com/user-center/", "腾讯会议 · 会议管理", "登录后查看和管理会议，内嵌页不开放麦克风和摄像头");
add("gmeet", "https://meet.google.com/", "Google Meet 网页入会", "使用会议代码加入，可能需要登录，内嵌页不开放麦克风和摄像头");
add("deepseek", "https://chat.deepseek.com/", "DeepSeek 网页版", "登录后在线提问，发送的内容会提交给 DeepSeek");
add("claude", "https://claude.ai/new", "Claude 网页版", "需登录，发送的内容会提交给 Claude，部分地区不可用");

add("figma", "https://www.figma.com/login", "Figma 网页版", "登录后在线设计和协作，文件保存在云端");
add("canva", "https://www.canva.com/login/", "Canva 网页版", "登录后制作云端设计，上传的素材会发送至 Canva");
add("illustrator", "https://illustrator.adobe.com/", "Illustrator 在线测试版", "登录 Adobe 账户后编辑云端矢量图，需符合订阅和地区条件");
add("xmind", "https://app.xmind.com/", "Xmind 网页版", "登录后在线绘制思维导图，编辑的文件保存在云端");
add("cad", "https://web.autocad.com/", "AutoCAD 网页版", "登录 Autodesk 账户后打开云端图纸，编辑功能可能需要订阅");
add("matlab", "https://matlab.mathworks.com/", "MATLAB Online", "登录 MathWorks 账户后在云端运行计算，使用时长取决于许可");
add("rstudio", "https://posit.cloud/content", "Posit Cloud · RStudio", "登录后在云端创建 RStudio 项目，计算资源和使用时长受套餐限制");
add("arduino", "https://app.arduino.cc/sketches", "Arduino 云端编辑器", "登录后在线编写草图，内嵌页无法通过 USB 向本机开发板烧录");
add("steam", "https://store.steampowered.com/", "Steam 商店与社区", "仅浏览商店和社区，账户功能需登录，不能安装或运行游戏");
add("epic", "https://store.epicgames.com/", "Epic 游戏商城", "仅浏览商城，账户功能需登录，不能安装或运行游戏");

/** Return a separate descriptor so callers cannot mutate later lookups. */
export function accountSite(id: string): AccountSite | undefined {
  const site = accounts.get(id);
  return site && { ...site };
}
