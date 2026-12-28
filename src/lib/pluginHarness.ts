/**
 * 万物皆可插件化执行框架（Agent Harness Plugin System）
 *
 * 核心理念（Harness Engineering）：
 * - 统一插件契约：内置改造与大模型即时生成的网页改造遵循同一套声明、执行、观测、验证、自动修复与可逆回滚机制。
 * - 自动打标与无损回滚：注入的样式与节点自动标记 `data-dongbean-plugin="<id>"`，无需刷新页面即可一键撤销或开关。
 * - 可持久化与自动生效：任意一次成功的网页改造，都可保存并设为“该站点自动生效”或“所有网页自动生效”。
 */

export type HarnessPluginScope = "page" | "host" | "global";

export type HarnessPlugin = {
  id: string;
  name: string;
  description: string;
  scope: HarnessPluginScope;
  hostPattern?: string;
  autoApply: boolean;
  code: string;
  revertCode?: string;
  builtin?: boolean;
  createdAt: number;
};

export type HarnessExecResult = {
  ok: boolean;
  pluginId: string;
  changed: boolean;
  addedNodes: number;
  message: string;
  error?: string;
};

const STORAGE_KEY = "playmate-harness-plugins-v1";

/** 内置可逆插件库：全部通过统一 Harness 运行与一键回滚 */
export const BUILTIN_HARNESS_PLUGINS: HarnessPlugin[] = [
  {
    id: "builtin-clean-reader",
    name: "沉浸阅读",
    description: "隐藏侧边栏、广告与悬浮挂件，让正文居中更易读",
    scope: "page",
    autoApply: false,
    builtin: true,
    createdAt: 0,
    code: `
      var s = document.createElement('style');
      s.textContent = \`
        aside, [class*="sidebar"], [id*="sidebar"], [class*="ad-"], [class*="advert"],
        [class*="banner"], [class*="recommend"], [class*="float"], [class*="popup"],
        [class*="cookie"], iframe[src*="ad"] { display: none !important; }
        article, main, [role="main"], .content, .post-content, .article-content {
          max-width: 820px !important;
          margin-left: auto !important;
          margin-right: auto !important;
          line-height: 1.85 !important;
          font-size: 17px !important;
        }
      \`;
      document.head.appendChild(s);
      return "已开启沉浸阅读模式";
    `
  },
  {
    id: "builtin-dark-eye",
    name: "暗黑护眼",
    description: "智能深色护眼主题，保持图片与视频原色不反色",
    scope: "page",
    autoApply: false,
    builtin: true,
    createdAt: 0,
    code: `
      var s = document.createElement('style');
      s.textContent = \`
        html { filter: invert(0.92) hue-rotate(180deg) !important; background: #111 !important; }
        img, video, picture, canvas, svg, [style*="background-image"] {
          filter: invert(1) hue-rotate(180deg) !important;
        }
      \`;
      document.head.appendChild(s);
      return "已开启暗黑护眼模式";
    `
  },
  {
    id: "builtin-popup-clear",
    name: "去弹窗解锁",
    description: "移除登录遮罩、弹窗覆盖层并恢复页面自由滚动",
    scope: "page",
    autoApply: false,
    builtin: true,
    createdAt: 0,
    code: `
      var removed = 0;
      document.querySelectorAll('div, section, aside').forEach(function(el) {
        try {
          var cs = getComputedStyle(el);
          if ((cs.position === 'fixed' || cs.position === 'sticky') && parseInt(cs.zIndex || '0', 10) >= 99) {
            var r = el.getBoundingClientRect();
            var cls = (String(el.className || '') + ' ' + String(el.id || '')).toLowerCase();
            var suspicious = /modal|dialog|popup|mask|overlay|login|signin|passport|paywall|cookie|banner/.test(cls);
            if (suspicious || (r.width > window.innerWidth * 0.65 && r.height > window.innerHeight * 0.55)) {
              el.setAttribute('data-dongbean-hidden-by', 'builtin-popup-clear');
              el.style.setProperty('display', 'none', 'important');
              removed++;
            }
          }
        } catch(e) {}
      });
      var s = document.createElement('style');
      s.textContent = 'html, body { overflow: auto !important; position: static !important; }';
      document.head.appendChild(s);
      return removed > 0 ? ('已清理 ' + removed + ' 个遮罩/弹窗并解锁滚动') : '已解锁页面滚动与遮罩限制';
    `,
    revertCode: `
      document.querySelectorAll('[data-dongbean-hidden-by="builtin-popup-clear"]').forEach(function(el) {
        el.style.removeProperty('display');
        el.removeAttribute('data-dongbean-hidden-by');
      });
    `
  },
  {
    id: "builtin-widescreen",
    name: "宽屏满视野",
    description: "放宽窄版页面容器，充分利用桌面大屏空间",
    scope: "page",
    autoApply: false,
    builtin: true,
    createdAt: 0,
    code: `
      var s = document.createElement('style');
      s.textContent = \`
        main, article, .container, .wrapper, .content, #main, #content {
          max-width: min(1440px, 94vw) !important;
          width: auto !important;
        }
      \`;
      document.head.appendChild(s);
      return "已切换宽屏满视野布局";
    `
  },
  {
    id: "builtin-big-font",
    name: "大字舒适排版",
    description: "适度放大正文字号与行距，缓解长时间阅读疲劳",
    scope: "page",
    autoApply: false,
    builtin: true,
    createdAt: 0,
    code: `
      var s = document.createElement('style');
      s.textContent = \`
        p, li, dd, blockquote, article {
          font-size: max(17px, 1.08em) !important;
          line-height: 1.85 !important;
        }
      \`;
      document.head.appendChild(s);
      return "已放大正文字号与行距";
    `
  },
  {
    id: "builtin-outline-nav",
    name: "悬浮目录",
    description: "自动提取页面各级标题生成可跳转的悬浮目录",
    scope: "page",
    autoApply: false,
    builtin: true,
    createdAt: 0,
    code: `
      var hs = Array.from(document.querySelectorAll('h1, h2, h3'))
        .filter(function(h){ return (h.innerText || '').trim().length >= 2 && h.getBoundingClientRect().height > 0; })
        .slice(0, 24);
      if (!hs.length) return "当前页面未检测到可提取的标题结构";
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;top:68px;right:18px;z-index:2147483640;width:230px;max-height:62vh;overflow:auto;padding:12px 14px;border-radius:14px;background:rgba(15,23,42,0.88);backdrop-filter:blur(12px);color:#f8fafc;font:13px/1.5 system-ui,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.12);';
      var title = document.createElement('div');
      title.textContent = '页面目录 (' + hs.length + ')';
      title.style.cssText = 'font-weight:700;margin-bottom:8px;font-size:12px;color:#5eead4;';
      box.appendChild(title);
      hs.forEach(function(h) {
        var btn = document.createElement('button');
        btn.textContent = (h.tagName === 'H3' ? '  · ' : '') + h.innerText.trim().slice(0, 36);
        btn.style.cssText = 'display:block;width:100%;text-align:left;background:transparent;border:none;color:#e2e8f0;padding:4px 6px;border-radius:6px;cursor:pointer;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        btn.onmouseenter = function(){ btn.style.background = 'rgba(255,255,255,0.12)'; };
        btn.onmouseleave = function(){ btn.style.background = 'transparent'; };
        btn.onclick = function(){ h.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
        box.appendChild(btn);
      });
      document.body.appendChild(box);
      return '已生成包含 ' + hs.length + ' 个章节的悬浮目录';
    `
  }
];

/** 将任意插件脚本包装为可观测、可自动打标、可无损回滚的 Harness 执行体 */
export function wrapHarnessApplyCode(pluginId: string, rawCode: string): string {
  const safeId = JSON.stringify(pluginId);
  return `(async function(){
    var __pid = ${safeId};
    try {
      document.querySelectorAll('[data-dongbean-plugin=' + JSON.stringify(__pid) + ']').forEach(function(el){
        try { el.remove(); } catch(e) {}
      });
    } catch(e) {}
    var __changed = false;
    var __added = 0;
    var __observer = new MutationObserver(function(muts){
      __changed = true;
      for (var i = 0; i < muts.length; i++) {
        var nodes = muts[i].addedNodes;
        for (var j = 0; j < nodes.length; j++) {
          var n = nodes[j];
          if (n && n.nodeType === 1) {
            __added++;
            if (!n.getAttribute('data-dongbean-plugin')) {
              try { n.setAttribute('data-dongbean-plugin', __pid); } catch(e) {}
            }
          }
        }
      }
    });
    __observer.observe(document.documentElement || document, {
      subtree: true,
      attributes: true,
      characterData: true,
      childList: true
    });
    try {
      var __ret = await (async function(){
${rawCode}
      })();
      var __recs = __observer.takeRecords();
      if (__recs.length > 0) {
        __changed = true;
        for (var r = 0; r < __recs.length; r++) {
          var an = __recs[r].addedNodes;
          for (var k = 0; k < an.length; k++) {
            var el = an[k];
            if (el && el.nodeType === 1) {
              __added++;
              if (!el.getAttribute('data-dongbean-plugin')) {
                try { el.setAttribute('data-dongbean-plugin', __pid); } catch(e) {}
              }
            }
          }
        }
      }
      return {
        ok: true,
        pluginId: __pid,
        changed: __changed,
        addedNodes: __added,
        message: __ret == null ? '' : String(__ret)
      };
    } catch (err) {
      return {
        ok: false,
        pluginId: __pid,
        changed: __changed,
        addedNodes: __added,
        message: '',
        error: err && err.message ? String(err.message) : String(err)
      };
    } finally {
      __observer.disconnect();
    }
  })()`;
}

/** 生成对应插件的无损回滚脚本 */
export function wrapHarnessRevertCode(pluginId: string, revertCode?: string): string {
  const safeId = JSON.stringify(pluginId);
  return `(function(){
    var __pid = ${safeId};
    var removed = 0;
    try {
      document.querySelectorAll('[data-dongbean-plugin=' + JSON.stringify(__pid) + ']').forEach(function(el){
        try { el.remove(); removed++; } catch(e) {}
      });
    } catch(e) {}
    try {
${revertCode || ""}
    } catch(e) {}
    return { ok: true, removed: removed };
  })()`;
}

export function listSavedHarnessPlugins(): HarnessPlugin[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HarnessPlugin[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p) => Boolean(p && typeof p.id === "string" && typeof p.code === "string"));
  } catch {
    return [];
  }
}

function persistPlugins(list: HarnessPlugin[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 60)));
  } catch {
    /* ignore */
  }
}

export function saveHarnessPlugin(plugin: HarnessPlugin): HarnessPlugin[] {
  const cur = listSavedHarnessPlugins();
  const next = [plugin, ...cur.filter((p) => p.id !== plugin.id)].slice(0, 60);
  persistPlugins(next);
  return next;
}

export function deleteHarnessPlugin(id: string): HarnessPlugin[] {
  const next = listSavedHarnessPlugins().filter((p) => p.id !== id);
  persistPlugins(next);
  return next;
}

export function getAutoApplyPluginsForHost(host: string): HarnessPlugin[] {
  const h = (host || "").toLowerCase().replace(/^www\./, "");
  return listSavedHarnessPlugins().filter((p) => {
    if (!p.autoApply) return false;
    if (p.scope === "global") return true;
    if (p.scope === "host" && p.hostPattern && h) {
      const pat = p.hostPattern.toLowerCase().replace(/^www\./, "");
      return h === pat || h.endsWith(`.${pat}`);
    }
    return false;
  });
}

export function findBuiltinHarnessPlugin(id: string): HarnessPlugin | undefined {
  return BUILTIN_HARNESS_PLUGINS.find((p) => p.id === id);
}
