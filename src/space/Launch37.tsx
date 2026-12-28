import { useState, type ReactNode } from "react";
import { panels, type Kind } from "../lib/living";
import "./Launch37.css";

type Props = {
  query: string;
  favorites: string[];
  launch: (k: Kind) => void;
  pin: (k: Kind) => void;
  items: Kind[];
};

const words:Record<Kind,string> = {
  pad: "笔记 记事本 便签 文本 写作 写字 日记 文档 笔记本 notepad notes editor markdown word",
  library: "本地文件 资源 文件夹 书架 阅读 读书 论文 文献 电子书 pdf docs files explorer",
  dev: "代码 写代码 编程 运行 程序 编辑器 实验 调试 vscode visualstudiocode ide javascript js",
  terminal: "命令行 控制台 命令提示符 终端机 cmd shell powershell console",
  web: "资料 参考 网页 网址 搜索 网络 web",
  data: "数据分析 图表 表格 数据处理 统计 excel csv tsv sheet spreadsheet",
  record: "研究 科研 实验室 模拟 计算 数学 波形 物理 笔记 lab experiment",
  records: "记账 账本 收支 记录 收集 表单 库存 档案 管理 database notion",
  life: "日历 提醒 时间 计划 安排 生活 闹钟 calendar schedule",
  todo: "任务 计划 待办 清单 列表 打卡 todo tasks",
  board: "画图 画画 绘画 图像 画布 设计 创意 创作 白板 建模 3d paint draw canvas",
  forge: "制作工具 开发工具 软件 创作 应用 创造 工坊 换算 自动化 tools maker",
  launch: "应用库 项目 工作流 工具箱 启动 任务 flow apps workflow",
  game: "游戏 玩游戏 下棋 娱乐 四子棋 棋盘 连珠 connect4 play",
  player: "音乐 视频 播放器 电影 听歌 声音 媒体 娱乐 audio video media mp3 mp4",
  talk: "咚豆 助手 人工智能 对话 聊天 伙伴 交流 智能问答 ai chat llm assistant"
};
const clean=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[\s._-]+/g,"");
const index=Object.fromEntries((Object.keys(words) as Kind[]).map(k=>[k,clean([panels[k][0],k,words[k]].join("/"))]));

// The launcher uses its own small, two-tone glyphs. No app is started to render one.
const marks: Record<Kind, [string,string,ReactNode]> = {
  pad:["#ffefcb","#b9751a",<>
    <rect x="5" y="3" width="15" height="18" rx="3" fill="white"/>
    <path d="M9 7h7M9 11h4M9 15h2"/>
    <path fill="#ffd174" d="M14 18l5-6 2 2-5 6-3 1z"/>
  </>],
  library:["#ffead4","#c47626",<>
    <path d="M2 8V6a2 2 0 0 1 2-2h5l3 3h8q2 0 2 2v9H2Z" fill="#ffd695"/>
    <path d="M6 11V8h12v4" fill="#fff" strokeWidth="1.2"/>
    <path d="M2 10h20l-1 8q0 2-2 2H5q-2 0-2-2Z" fill="#fff6df"/>
    <path d="M12 14h5"/>
  </>],
  dev:["#e1eaff","#426bcd",<>
    <path d="M7.5 6.5L2 12l5.5 5.5M16.5 6.5L22 12l-5.5 5.5" strokeWidth="2.3"/>
    <path d="M14 4l-4 16" stroke="#7698ed" strokeWidth="2"/>
  </>],
  terminal:["#e1e9ef","#355068",<>
    <rect x="2" y="4" width="20" height="16" rx="3" fill="#405d75"/>
    <path stroke="#c0f2e0" d="M6 9l3.5 3L6 15"/>
    <path stroke="white" d="M13 15h4.5"/>
  </>],
  web:["#d8f4f9","#187da0",<>
    <circle cx="12" cy="12" r="9.5" fill="#f3feff"/>
    <path stroke="#62b8cf" d="M3 12h18M12 2.5c5.6 5.5 5.6 13.5 0 19-5.6-5.5-5.6-13.5 0-19"/>
    <path d="M4.5 6.5Q12 10 19.5 6.5M4.5 17.5Q12 14 19.5 17.5" strokeWidth="1.3"/>
  </>],
  data:["#d9f2e5","#24845f",<>
    <rect x="2.5" y="3" width="19" height="18" rx="3" fill="#f1fff5"/>
    <path fill="#6ec79a" d="M3 8V6q0-3 3-3h12q3 0 3 3v2z"/>
    <path d="M3 14h18M9 8v12M15 8v12" strokeWidth="1.35"/>
  </>],
  record:["#e6edff","#5767ba",<>
    <path d="M9 3v6L3.5 18q-1 3 2 3h13q3 0 2-3L15 9V3M7 3h10" fill="white"/>
    <path d="M7.7 13.5q5-1.8 8.7.3l3 5.2H4.7Z" fill="#93a7f0" stroke="none"/>
    <path d="M10 17h.2M13 11h.2"/>
  </>],
  records:["#f0e5fa","#815cb1",<>
    <path d="M3.5 6v12a8.5 3.5 0 0 0 17 0V6" fill="#faf4ff"/>
    <ellipse cx="12" cy="6" rx="8.5" ry="3.5" fill="#c8a8ec"/>
    <path d="M3.5 12a8.5 3.5 0 0 0 17 0"/>
  </>],
  life:["#ffe3e1","#bf5555",<>
    <rect x="3" y="4.5" width="18" height="17" rx="3" fill="#fff9f7"/>
    <path d="M3 10h18M8 2v5M16 2v5"/>
    <path d="M8 14h1M12 14h1M16 14h1M8 18h1M12 18h1" strokeWidth="2" stroke="#ea8081"/>
  </>],
  todo:["#d8f3ef","#197e73",<>
    <rect x="4" y="3.5" width="16" height="18" rx="3" fill="#f5ffff"/>
    <rect x="9" y="2" width="6" height="4" rx="1.5" fill="#83d4be"/>
    <path d="M8 12.5l3 3 5-6" strokeWidth="2.3"/>
  </>],
  board:["#fae1eb","#b15382",<>
    <path d="M19 3q1-1 2 0t0 2l-9 12-5-5Z" fill="#fffbf6"/>
    <path d="M8 12c-5 0-3 6-6 7 6 3 10 1 10-3Z" fill="#eb8cb1"/>
    <path d="M11 9l4 4"/>
  </>],
  forge:["#ece4ff","#7a55b6",<>
    <path d="M10 4Q10 12 2 13q8 1 8 9 1-8 9-9-8-1-9-9Z" fill="#fffaff"/>
    <path stroke="#ac82da" d="M18 2v6m-3-3h6M19 17v4m-2-2h4"/>
  </>],
  launch:["#e1f1f5","#397994",<>
    <rect x="3" y="3" width="7" height="7" rx="2" fill="#91c5da"/>
    <rect x="14" y="3" width="7" height="7" rx="2" fill="#f8fdff"/>
    <rect x="3" y="14" width="7" height="7" rx="2" fill="#f8fdff"/>
    <path d="M17.5 14v7M14 17.5h7"/>
  </>],
  game:["#ebe5ff","#7055ad",<>
    <path d="M7 6h10c3 0 5 4 5 10q0 4-3 3l-4-4H9l-4 4q-3 1-3-3c0-6 2-10 5-10Z" fill="#fbf9ff"/>
    <path d="M5.5 11h4M7.5 9v4"/>
    <circle cx="15.5" cy="11.5" r=".9" fill="#8d6ad1" stroke="none"/>
    <circle cx="18" cy="9.5" r="1" fill="#8d6ad1" stroke="none"/>
  </>],
  player:["#ffe1d7","#c15c45",<>
    <rect x="2" y="4" width="20" height="16" rx="4" fill="#fff4ea"/>
    <path fill="#e88268" stroke="#e88268" d="M10 8.5v7l6-3.5z"/>
  </>],
  talk:["#d8f1df","#26795a",<>
    <path d="M12 4a9 7.8 0 0 1 0 15.6q-2 0-3-.5L4 21l.8-4.4A7.8 7.8 0 0 1 12 4Z" fill="#f6fff6"/>
    <path d="M9 10v1m6-1v1m-5 3q2 2 4 0"/>
    <path fill="#7aba78" stroke="#7aba78" d="M12 4q1-4 5-3-1 4-5 3Z"/>
  </>]
};

export function Launch37({query,favorites,launch,pin,items}:Props){
  const [fixed,filter]=useState(false);
  const needle=clean(query);
  const matches=items.filter(k=>index[k].includes(needle));
  const list=fixed?matches.filter(k=>favorites.includes(k)):matches;
  return <section className="launch37" aria-label="应用库">
    <div className="l37-head">
      <h2>应用库</h2>
      <div role="group" aria-label="筛选应用">
        <button type="button" aria-pressed={!fixed} onClick={()=>filter(false)}>全部</button>
        <button type="button" aria-pressed={fixed} onClick={()=>filter(true)}>已固定</button>
      </div>
    </div>
    {list.length?<div className="l37-grid">
      {list.map(k=>{
        const [surface,ink,mark]=marks[k];
        const name=panels[k][0],favorite=favorites.includes(k);
        const hint=(favorite?"取消固定":"固定")+name;
        return <div key={k} className="l37-entry">
          <button type="button" data-launch37={k} onClick={()=>launch(k)} title={name}>
            <span className="l37-icon" aria-hidden style={{backgroundColor:surface,color:ink}}>
              <svg viewBox="0 0 24 24" width="23" height="23" stroke="currentColor" fill="none"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{mark}</svg>
            </span>
            <span className="l37-name">{name}</span>
          </button>
          <button type="button" data-pin37={k} aria-pressed={favorite} title={hint} aria-label={hint} onClick={()=>pin(k)}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill={favorite?"currentColor":"none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
              <path d="M12 2.6l3 6.25 6.9.95-5 4.86 1.2 6.9-6.1-3.27-6.1 3.27 1.2-6.9-5-4.86L9 8.85Z"/>
            </svg>
          </button>
        </div>;
      })}
    </div>:<div role="status" className="l37-empty">
      {fixed&&matches.length?<>
        {needle?"匹配的应用还没有固定。":"点应用旁边的星标，就能固定到这里。"}
        <button type="button" onClick={()=>filter(false)}>查看全部</button>
      </>:needle?"没有匹配的应用，换个关键词试试。":"暂时没有可用应用。"}
    </div>}
  </section>;
}
