"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { bindTrustedSurface } = require("./localServer.cjs");

const backupLimit = 16 * 1024 * 1024;
const filters = [{name:"DongBean",extensions:["dbean"]}];

// The renderer never supplies a file path or gets a decryption primitive.
function localFile(file) {
  return typeof file === "string" && path.isAbsolute(file) && !/^[\\/]{2}/.test(file) &&
    path.extname(file).toLowerCase() === ".dbean" && !file.slice(2).includes(":") && !file.includes("\0");
}

function readBackup(file) {
  if (!localFile(file) || !fs.lstatSync(file).isFile()) throw Error();
  const fd = fs.openSync(file,"r");
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0 || stat.size > backupLimit) throw Error();
    const bytes = Buffer.alloc(stat.size);
    if (fs.readSync(fd,bytes,0,bytes.length,0) !== stat.size) throw Error();
    return bytes;
  } finally { fs.closeSync(fd); }
}

// Host-only policy. Never derive these values from a guest page or an IPC
// argument. A late prefetch/capture cannot cross a change, even after resume.
function createBackgroundBoundary(onChange) {
  let quiet=false, stopped=false, privateMode=false, session=new AbortController(), revision=0;
  function change(nextQuiet,nextStopped,nextPrivate) {
    if (quiet===nextQuiet && stopped===nextStopped && privateMode===nextPrivate) return;
    revision++;
    quiet=nextQuiet;
    stopped=nextStopped;
    privateMode=nextPrivate;
    const blocked=quiet||stopped||privateMode;
    if(blocked) session.abort();
    else if(session.signal.aborted) session=new AbortController();
    onChange({quiet,stopped,privateMode,blocked});
  }
  return {
    onBoundary(state) {
      if(typeof state?.quiet!=="boolean" || typeof state.stopped!=="boolean") return;
      change(state.quiet,state.stopped,privateMode);
    },
    emergency(){change(quiet,true,privateMode)},
    privacy(value){change(quiet,stopped,value!==false)},
    get revision(){return revision},
    get stopped(){return stopped},
    get blocked(){return session.signal.aborted},
    get signal(){return session.signal}
  };
}

function bindLearning({win, entry, controller, dialog, english=false, jobs, knowledge, ranking, feedback, boundary=()=>({})}) {
  const tr = (zh,en) => english ? en : zh;
  let version = 0;
  let paused = true;
  let open = false;
  function pause() {
    version++;
    paused = true;
    controller.setPrivate(true);
  }
  const { trusted } = bindTrustedSurface(win,entry,pause);
  const confirm = async restore => {
    const result = await dialog.showMessageBox(win,{
      type:"question", defaultId:0, cancelId:0, noLink:true,
      buttons:[tr("取消","Cancel"),restore ? tr("恢复","Restore") : tr("同意并开启","Allow and enable")],
      message:restore ? tr("将加密备份恢复到空的学习资料库？","Restore this encrypted backup to the empty library?") :
        tr("允许咚豆在此电脑保存公开文章和阅读反馈，用于本地检索和改进排序？",
          "Allow DongBean to store public articles and reading feedback on this computer for local search and ranking?"),
      detail:restore ? tr("可能重新引入曾删除的资料。授权状态不会从备份恢复。","Previously deleted items may return. Consent is never restored.") :
        tr("只使用开启后的新记录。可在数据与模型中撤销或清除。私密模式下暂停。",
          "Only new records are eligible. Withdraw or erase data in Data & models. Paused in private mode.")
    });
    return result.response === 1;
  };

  return async (event,action,arg) => {
    if (!trusted(event)) return null;
    const state=boundary();
    const valid=()=>state.epoch===boundary().epoch && !boundary().stopped;
    try {
      // These commands take priority even if a native dialog is pending.
      if (action === "privacy") {
        if (typeof arg !== "boolean") return null;
        if (arg) pause();
        else { controller.setPrivate(false); paused = false; jobs?.maintain(); }
        return true;
      }
      if (action === "reset") {
        version++;
        controller.clear();
        return true;
      }
      if (paused) return null;
      if (state.stopped && !["status","revoke","removeHost","clear"].includes(action)) return null;
      if (["permit","rankPermit","article","rankSample","idle"].includes(action)) {
        if (state.blocked) return false;
        const at=typeof arg==="number"?arg:arg?.ts;
        if (at!==undefined && at<=state.after) return false;
      }
      if (action === "knowledge") {
        if (!knowledge || typeof arg?.action !== "string") return null;
        const current = version;
        const reply = await knowledge(arg.action,arg.payload);
        return valid() && !paused && current === version && trusted(event) ? reply : null;
      }
      if (action === "answerEdit") {
        if (!feedback || open) return false;
        open = true;
        const ticket = version;
        const active = () => valid() && ticket === version && !paused && trusted(event);
        try {
          return await feedback(arg,async ({host,prompt,chosen,rejected})=>{
            if (!active()) return false;
            const result=await dialog.showMessageBox(win,{
              type:"question", defaultId:0, cancelId:0, noLink:true,
              buttons:[tr("取消","Cancel"),tr("保存这条修改","Save this edit")],
              message:tr("允许将这组问答加密保存在本机，供以后手动训练使用？",
                "Save this question and both answers encrypted on this device for future manual training?"),
              detail:host+"\n\n"+tr("提问","Question")+"\n"+prompt+"\n\n"+
                tr("原回答","Original answer")+"\n"+rejected+"\n\n"+tr("我的修改","My edit")+"\n"+chosen
            });
            return result.response===1 && active();
          });
        } finally { open=false; }
      }
      if (action === "rankPermit") return Boolean(ranking && controller.capture(arg));
      if (action === "rankSample") return ranking?.offer(arg) ?? false;
      if (action === "ranking") {
        if (!ranking || !["status","train","discard"].includes(arg)) return null;
        const current = version;
        const reply = await ranking.run(arg);
        return valid() && !paused && current === version && trusted(event) ? reply : null;
      }
      if (action === "idle") { jobs?.defer(); ranking?.defer(); return true; }
      if (action === "permit") return Boolean(jobs && controller.capture(arg));
      if (action === "article") return jobs?.offer(arg) ?? false;
      if (action === "status") return controller.status();
      if (action === "revoke" || action === "removeHost" || action === "clear") {
        version++;
        if (action === "removeHost") { controller.removeHost(arg); jobs?.maintain(); }
        else controller[action]();
        return controller.status();
      }
      if (open || !["grant","backup","restore"].includes(action)) return null;
      open = true;
      const ticket = ++version;
      const current = () => valid() && version === ticket && !paused && trusted(event);
      try {
        if (action === "grant") {
          if (!controller.status().available || !await confirm(false) || !current()) return null;
          controller.grant();
          jobs?.maintain();
        } else if (action === "backup") {
          const result = await dialog.showSaveDialog(win,{
            title:tr("另存为新的加密备份","Save a new encrypted backup"),
            defaultPath:"DongBean-" + Date.now() + ".dbean", filters
          });
          if (result.canceled || !current()) return null;
          if (!localFile(result.filePath)) throw Error();
          fs.writeFileSync(result.filePath,controller.backup(),{mode:0o600,flag:"wx",flush:true});
        } else {
          if (!controller.status().active) return null;
          const result = await dialog.showOpenDialog(win,{filters,properties:["openFile"]});
          if (result.canceled || !current() || result.filePaths.length !== 1) return null;
          if (!await confirm(true) || !current()) return null;
          controller.restore(readBackup(result.filePaths[0]));
          jobs?.maintain();
        }
        return controller.status();
      } finally { open = false; }
    } catch {
      // Native paths and vault diagnostics must not cross IPC.
      throw new Error("Learning operation failed");
    }
  };
}

function createLearningService({directory, safeStorage, enabled, dialog, english, lib, denyHosts}) {
  const { createVault } = require("./learningVault.cjs");
  const { createLearningController } = require("./learningController.cjs");
  const vault = createVault({directory:path.join(directory,"vault"),safeStorage});
  const controller = createLearningController({directory,vault,enabled});
  const feedback = enabled && lib ? require("./answerFeedback.cjs").createAnswerFeedback({
    lib,controller,denyHosts
  }) : null;
  const ranking = enabled && lib ? require("./ranking.cjs").createRankingService({lib,controller}) : null;
  const knowledge = enabled && lib ? require("./knowledge.cjs").createKnowledgeService({lib,controller}) : null;
  const jobs = enabled && lib ? require("./corpusJobs.cjs").createCorpusJobs({lib,controller,denyHosts}) : null;
  let state={blocked:false,stopped:false,epoch:0,after:0};
  return {
    boundary({blocked,stopped,privateMode}) {
      const hard=stopped||privateMode;
      const was=state;
      state={blocked,stopped:hard,epoch:was.epoch+Number(hard&&!was.stopped),
        after:was.blocked&&!blocked?Date.now():was.after};
      ranking?.boundary(blocked,hard);
      jobs?.boundary(blocked,hard);
      if(hard&&!was.stopped) controller.interrupt();
    },
    bind(win,entry) {
      return bindLearning({win,entry,controller,dialog,english,jobs,knowledge,ranking,feedback,boundary:()=>state});
    },
    network(required) { jobs?.network(required); },
    pause() { controller.setPrivate(true); }
  };
}

module.exports = { bindLearning, createLearningService, createBackgroundBoundary };
