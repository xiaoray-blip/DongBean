const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame && location.protocol === "file:" && !location.search) {
  contextBridge.exposeInMainWorld("dongBeanWork",{
    onHelp:fn=>{
      if(typeof fn!=="function")return;
      const handler=()=>fn();
      ipcRenderer.on("dongbean:help-key",handler);
      return ()=>ipcRenderer.removeListener("dongbean:help-key",handler);
    },
    onLink:fn=>{
      if(typeof fn!=="function")return;
      const handler=(_,url)=>fn(url);
      ipcRenderer.on("dongbean:inside-link",handler);
      return ()=>ipcRenderer.removeListener("dongbean:inside-link",handler);
    },
    attach:(key,bounds)=>navigator.userActivation.isActive&&!document.hidden
      ? ipcRenderer.invoke("dongbean:attach",key,bounds):Promise.resolve(false),
    layout:(key,bounds)=>ipcRenderer.invoke("dongbean:layout",key,bounds),
    detach:key=>ipcRenderer.invoke("dongbean:detach",key),
    revoke:()=>ipcRenderer.invoke("dongbean:work-revoke"),
    leave: key=>ipcRenderer.invoke("dongbean:work-leave",key)
  });
  contextBridge.exposeInMainWorld("dongBeanVideo", {
    list: (refresh=false) => ipcRenderer.invoke("dongbean:video-list",refresh===true),

  });
  contextBridge.exposeInMainWorld("dongBeanBackground", {
    read: (source,rev) => ["folder","system"].includes(source)
      ? ipcRenderer.invoke("dongbean:wallpaper",source,typeof rev==="string"?rev.slice(0,64):"") : Promise.resolve(null),
    choose: () => ipcRenderer.invoke("dongbean:wallpaper","choose"),
    open: () => ipcRenderer.invoke("dongbean:wallpaper","open"),
    reset: () => ipcRenderer.invoke("dongbean:wallpaper","reset")
  });
  contextBridge.exposeInMainWorld("dongBeanEngine", {
    dispatch: async request => {
      const result = await ipcRenderer.invoke("dongbean:engine", request, "notice-v1");
      if (result?.dongBeanRefusal === true) throw new Error(result.message);
      return result;
    },
    onLocalDownload: fn => {
      if(typeof fn!=="function")return;
      const listener=(_,url,status)=>fn(url,status);
      ipcRenderer.on("dongbean:local-download",listener);
      return ()=>ipcRenderer.removeListener("dongbean:local-download",listener);
    },
    onServiceProgress: fn => {
      if(typeof fn!=="function")return;
      const listener=(_,message)=>fn(message);
      ipcRenderer.on("dongbean:service-progress",listener);
      return ()=>ipcRenderer.removeListener("dongbean:service-progress",listener);
    },
    onInterrupted: fn => {
      if(typeof fn!=="function")return;
      const listener=()=>fn();
      ipcRenderer.on("dongbean:interrupted",listener);
      return ()=>ipcRenderer.removeListener("dongbean:interrupted",listener);
    }
  });
}

contextBridge.exposeInMainWorld("playmateDesktop", {
  getWindowsSnapshot: (mode) =>
    ipcRenderer.invoke("playmate:get-windows-snapshot", { mode: mode === "full" ? "full" : "fast" }),
  showMainWindow: () => ipcRenderer.invoke("playmate:show-main-window"),
  getActiveSurface: () => ipcRenderer.invoke("playmate:get-active-surface"),
  forwardWebviewClick: (payload) => ipcRenderer.invoke("playmate:forward-webview-click", payload),
  readGuestRender: (id, kind, key) => ipcRenderer.invoke("playmate:read-guest-render", id, kind, key),
  setLearningPrivacy: on => typeof on === "boolean"
    ? ipcRenderer.invoke("playmate:learning","privacy",on) : Promise.resolve(false),
  saveAnswerEdit: input => {
    if(!input || input.confirmed!==true)return Promise.resolve(false);
    const {host,ts,prompt,chosen,rejected}=input;
    return ipcRenderer.invoke("playmate:learning","answerEdit",{host,ts,prompt,chosen,rejected,confirmed:true});
  },
  ranking: action => ["status","train","discard"].includes(action)
    ? ipcRenderer.invoke("playmate:learning","ranking",action) : Promise.resolve(null),
  rankPermit: ts => Number.isSafeInteger(ts)
    ? ipcRenderer.invoke("playmate:learning","rankPermit",ts) : Promise.resolve(false),
  offerRanking: input => {
    if(!input || !Array.isArray(input.anchors) || input.anchors.length>8 ||
      !input.anchors.every(v=>typeof v==="string" && /^[a-f0-9]{16}$/.test(v)))return Promise.resolve(false);
    const {eventId,sid,ts,host,theme,anchors,ready,label,pExpose,features}=input;
    return ipcRenderer.invoke("playmate:learning","rankSample",{eventId,sid,ts,host,theme,anchors,ready,label,pExpose,features});
  },
  knowledge: (action,payload) => ["available","query","monthly","report","confirm"].includes(action)
    ? ipcRenderer.invoke("playmate:learning","knowledge",{action,payload}) : Promise.resolve(null),
  deferLearning: () => ipcRenderer.invoke("playmate:learning","idle"),
  offerArticle: async input => {
    if (!input || !Number.isSafeInteger(input.ts) || typeof input.url !== "string" || input.url.length > 2048 ||
        !await ipcRenderer.invoke("playmate:learning","permit",input.ts)) return false;
    const {url,ts,label,theme,quality,textLen}=input;
    return ipcRenderer.invoke("playmate:learning","article",{url,ts,label,theme,quality,textLen});
  },
  resetLearning: () => ipcRenderer.invoke("playmate:learning","reset"),
  learning: (action,host) => ["status","grant","revoke","backup","restore","clear","removeHost"].includes(action)
    ? ipcRenderer.invoke("playmate:learning",action,
      action === "removeHost" && typeof host === "string" && host.length <= 253 ? host : undefined)
    : Promise.resolve(null),
  getPreloadCapacity: () => ipcRenderer.invoke("playmate:get-preload-capacity"),
  setWebviewPriority: (payload) => ipcRenderer.invoke("playmate:set-webview-priority", payload),
  quitApp: () => ipcRenderer.invoke("playmate:quit-app"),
  onAssistSnapshot: (callback) => {
    const listener = (_event, patch) => callback(patch ?? {});
    ipcRenderer.on("playmate:assist-snapshot", listener);
    return () => ipcRenderer.removeListener("playmate:assist-snapshot", listener);
  },
  onFocusHome: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("playmate:focus-home", listener);
    return () => ipcRenderer.removeListener("playmate:focus-home", listener);
  },
  onGuestShortcut: (callback) => {
    const listener = (_event, payload) => callback(payload ?? {});
    ipcRenderer.on("playmate:guest-shortcut", listener);
    return () => ipcRenderer.removeListener("playmate:guest-shortcut", listener);
  },
  onGuestHttpError: (callback) => {
    const listener = (_event, payload) => callback(payload ?? {});
    ipcRenderer.on("playmate:guest-http-error", listener);
    return () => ipcRenderer.removeListener("playmate:guest-http-error", listener);
  },
  clearAssistSnapshotMemory: () => ipcRenderer.invoke("playmate:clear-assist-memory"),
  reportEmbedBrowse: (payload) => ipcRenderer.invoke("playmate:report-embed-browse", payload),
  preconnectUrls: (urls) => ipcRenderer.invoke("playmate:preconnect-urls", { urls }),
  prewarmUrls: (urls) => ipcRenderer.invoke("playmate:prewarm-urls", { urls }),
  setWebProxy: (payload) => ipcRenderer.invoke("playmate:set-web-proxy", payload),
  burstForegroundCapture: () => ipcRenderer.invoke("playmate:burst-foreground-capture"),
  getAssistSnapshotCache: () => ipcRenderer.invoke("playmate:get-assist-snapshot-cache"),
  crawlSearch: (query, limit) =>
    ipcRenderer.invoke("playmate:crawl-search", { query, limit: limit ?? 32 }),
  crawlStart: (seeds, limits) =>
    ipcRenderer.invoke("playmate:crawl-start", { seeds, limits }),
  crawlStop: () => ipcRenderer.invoke("playmate:crawl-stop"),
  crawlStatus: () => ipcRenderer.invoke("playmate:crawl-status"),
  startForegroundCollect: () => ipcRenderer.invoke("playmate:start-foreground-collect"),
  openExternal: (url) => ipcRenderer.invoke("playmate:open-external", url),
  getServerConfig: () => ipcRenderer.invoke("playmate:get-server-config"),
  setServerConfig: (cfg) => ipcRenderer.invoke("playmate:set-server-config", cfg),
  getLocalServer: () => ipcRenderer.invoke("playmate:get-local-server"),
  setRenderSession: enabled => typeof enabled === "boolean"
    ? ipcRenderer.invoke("playmate:set-render-session", enabled) : Promise.resolve(null),
  deployServer: (payload) => ipcRenderer.invoke("playmate:deploy-server", payload),
  isDesktop: true
});
