import {CanvasResources} from "./CanvasResources";
import {canvasCommands} from "./commands";
import {canvasImports} from "./imports";
import {useCanvasTrials} from "./useCanvasTrials";
import {createCanvasTasks, type CanvasTask} from "./tasks";
import { forwardRef, useImperativeHandle, useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readIdentity } from "../../lib/identity";
import type { Wave22 } from "../../lib/rtl22";
import {
  EmbodiedCompanion,
  PositiveLoopTrialBar,
  SovereigntyDrawer,
  type CompanionPosture
} from "../CompanionAndLoop";
import {
  DemonstrationTeachingBar,
  ProposalSwipeBanner,
  SelectionInteractionPopover
} from "../DirectInteraction";
import { DynamicLayout } from "../DynamicLayout";
import {
  emergencyStopPlatform,
  subscribeEngineInterrupt
} from "../engineGateway";
import { renderRegisteredComponent, type PlatformActionCallbacks } from "../PlatformComponents";
import {
  createChipResearchEnvironment,
  createEntertainmentEnvironment,
  createFreeCreativeEnvironment,
  createMinimalEnvironment,
  synthesizeEnvironmentProposals,
  type EnvironmentSpec,
  type ExperimentSnapshot,
  type LiveBusSignal,
  type MaterialTone,
  type PaperFormula
} from "../protocol";
import {
  firstVisible, presentIdentity, saveAppearance, type Appearance
} from "../personalSpace";
import {Mark,Sprout} from "../Valley";
import type {Route} from "../navigation";
import type {CanvasControls, PlatformSession} from "../usePlatformSession";
import {updateNodeById} from "./layout";
import {useDemonstration} from "./useDemonstration";

type Props = {
  active:boolean;
  toolOpen:boolean;
  session:PlatformSession;
  openRoute:(route:Route) => void;
};

export default forwardRef<CanvasControls,Props>(function CanvasWorkspace({
  active, toolOpen, openRoute, session
}, ref) {
  const {link, remoteQuiet, appearance, setAppearance, identity:baseIdentity, alias, hidden:companionHidden} = session;
  const [env, setEnv] = useState<EnvironmentSpec>(() => createMinimalEnvironment("porcelain"));
  const [activity, setActivity] = useState<CanvasTask>();
  const [tasks] = useState(() => createCanvasTasks(setActivity));
  const [focusedComponentId, setFocusedComponentId] = useState("comp-omni-start");
  const [exclusiveMode, setExclusiveMode] = useState(false);

  const autoAdaptLook = appearance.autoAdaptLook !== false;
  const [homePerch, setHomePerch] = useState<{ right: number; bottom: number }>(() => {
    try {
      const raw = localStorage.getItem("dongbean_platform_perch_v1");
      if (raw) {
        const p = JSON.parse(raw);
        if (typeof p?.right === "number" && typeof p?.bottom === "number") return p;
      }
    } catch {
      /* ignore */
    }
    return { right: 18, bottom: 14 };
  });
  const [visitingComponentId, setVisitingComponentId] = useState<string | null>(null);
  const [userTypingBusy, setUserTypingBusy] = useState(false);
  const typingTimerRef = useRef(0);
  const visitTimerRef = useRef(0);
  // 界面生成引擎候选方案（刷动真机预览）
  const [proposals, setProposals] = useState<EnvironmentSpec[]>([]);
  const [proposalIdx, setProposalIdx] = useState(0);

  // 选择即交互 & 演示即教学
  const [selectionState, setSelectionState] = useState<{
    rect: { x: number; y: number };
    formula?: PaperFormula;
    selectedText: string;
    sourceComponentId: string;
  } | null>(null);
  // 抽屉、文件选择器与轻提示
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimerRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 实时跨组件状态同步总线
  const [liveBus, setLiveBus] = useState<LiveBusSignal>({
    wavesBySource: {},
    csvBySource: {},
    snapshots: [],
    highlightedAnchor: null
  });

  const showNotice = useCallback((msg: string) => {
    window.clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => setToast(""), 3600);
  }, []);

  const {
    demoRecording, setDemoRecording, demoSteps, setDemoSteps,
    savedWorkflows, recordDemoStep, compileDemoWorkflow, replayWorkflow
  } = useDemonstration({
    env, tasks, setLiveBus, showNotice, busy: proposals.length > 0
  });

  const displayedEnv = proposals[proposalIdx] || env;
  const previousDisplay = useRef(displayedEnv);
  useLayoutEffect(() => {
    // A pending layout or replay belongs to the snapshot it was requested on.
    if (previousDisplay.current !== displayedEnv && activity !== "ask" && tasks.busy()) tasks.cancel();
    previousDisplay.current = displayedEnv;
  }, [displayedEnv, tasks, activity]);
  function changeAppearance(patch: Partial<Appearance>) {
    const next = { ...appearance, ...patch };
    setAppearance(next);
    try { saveAppearance(next); }
    catch { showNotice("外观只在本次生效，本机存储不可用。"); }
  }

  const endVisit = useCallback(() => {
    window.clearTimeout(visitTimerRef.current);
    setVisitingComponentId(null);
    setLiveBus(b => b.highlightedAnchor ? { ...b, highlightedAnchor: null } : b);
  }, []);

  const invalidateActions = useCallback(() => {
    tasks.cancel();
    setToast("");
    endVisit();
  }, [tasks, endVisit]);

  const closePreview = useCallback(() => {
    setUserTypingBusy(false);
    setProposals([]);
  }, []);

  const install = useCallback((cloned:EnvironmentSpec) => {
    setUserTypingBusy(false);
    setLiveBus(b => ({ ...b, highlightedAnchor: null, csvBySource: {}, wavesBySource: {} }));
    setProposals([]);
    setSelectionState(null);
    setExclusiveMode(
      cloned.layout.type === "single" && Boolean(cloned.layout.exclusive)
    );
    setEnv(cloned);
    setFocusedComponentId(firstVisible(cloned.layout));
  }, []);

  const {
    activeTrial, setActiveTrial, adoptActiveTrial, rollbackActiveTrial, tryProposal,
    adoptedRules, savedEnvs, forgetRule, removeSpace,
    rhythm, companionQuiet, companionReply, setCompanionReply, applyRhythmIntent,
    versionHistory, switchEnvironment, pushRevision, undo
  } = useCanvasTrials({env, install, keep:setEnv, invalidateActions, endVisit, showNotice, closePreview});

  const identity = useMemo(() => presentIdentity(baseIdentity,
    autoAdaptLook, companionQuiet, displayedEnv),
    [baseIdentity, autoAdaptLook, companionQuiet, displayedEnv]);

  const stopUi = useCallback(() => {
    invalidateActions();
    setProposals([]);
    setDrawerOpen(false);
    setDemoRecording(false);
    setSelectionState(null);
    setCompanionReply("");
  }, [invalidateActions, setCompanionReply, setDemoRecording]);

  // Visiting the island or a portal keeps this component mounted. Release
  // pending work on that transition as well as when the document is hidden.
  const pageOpen = useRef(true);
  useLayoutEffect(() => {
    const update = () => {
      const visible = active && !toolOpen && pageOpen.current && !document.hidden;
      if (!visible && tasks.busy()) setCompanionReply("");
      tasks.setVisible(visible);
    };
    const hide = () => { pageOpen.current = false; update(); };
    const show = () => { pageOpen.current = true; update(); };
    update();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [active, toolOpen, tasks, setCompanionReply]);

  const stopNow = useCallback(() => {
    stopUi();
    const current = tasks.checkpoint();
    void emergencyStopPlatform().then(message => { if (current()) showNotice(message); });
  }, [stopUi, tasks, showNotice]);

  // 订阅主进程紧急中断信号
  useEffect(() => {
    return subscribeEngineInterrupt(() => {
      stopUi();
      showNotice("已停止当前前端任务，并向本机引擎发送紧急停止请求。");
    });
  }, [showNotice, stopUi]);

  // Avoid late timer callbacks after leaving the renderer.
  useLayoutEffect(() => () => {
    tasks.setVisible(false);
    for (const timer of [toastTimerRef, typingTimerRef, visitTimerRef]) window.clearTimeout(timer.current);
  }, [tasks]);

  useImperativeHandle(ref, () => ({
    busy: tasks.busy,
    stop: stopNow
  }), [tasks, stopNow]);

  function navigate(next:Route){
    if(tasks.busy()){
      showNotice("请等待本次操作完成，或按 Ctrl + Shift + X 停止。");return;
    }
    setSelectionState(null);setDrawerOpen(false);setToast("");endVisit();
    openRoute(next);
  }

  // 监听用户忙碌输入节奏：用户高频打字时，咚豆在桌角安静捧书伴读，不打扰视线
  useEffect(() => {
    const onInputActivity = (e: KeyboardEvent) => {
      if(toolOpen)return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if ((tag === "TEXTAREA" || tag === "INPUT") && !e.ctrlKey && !e.metaKey &&
          !(e.target as HTMLElement).closest(".pf-companion-panel")) {
        setUserTypingBusy(true);
        window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = window.setTimeout(() => setUserTypingBusy(false), 3800);
      }
    };
    window.addEventListener("keydown", onInputActivity);
    return () => window.removeEventListener("keydown", onInputActivity);
  }, [toolOpen]);

  const sendCompanionToVisit = useCallback((componentId: string, durationMs = 9000) => {
    window.clearTimeout(visitTimerRef.current);
    setToast("");
    setUserTypingBusy(false);
    setVisitingComponentId(componentId);
    visitTimerRef.current = window.setTimeout(endVisit, durationMs);
  }, [endVisit]);

  useEffect(() => {
    if (!liveBus.highlightedAnchor) return;
    document.querySelector(".pf-paper-sec.is-pointed")?.scrollIntoView({block:"nearest"});
  }, [liveBus.highlightedAnchor]);

  useEffect(() => {
    if (toolOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.code === "KeyK") {
        e.preventDefault();
        setDrawerOpen((o) => !o);
        return;
      }
      if (e.key === "Escape") {
        if (selectionState) setSelectionState(null);
        else if (drawerOpen) setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, selectionState, toolOpen]);

  // 快速导航：当下动作永远第一优先（即使在休息时段，用户主动打开工作台也立即无阻响应，且不篡改长期规则）
  const handleQuickNavigate = useCallback(
    (target: "home" | "chip" | "free" | "entertainment") => {
      if (target === "home") {
        switchEnvironment(createMinimalEnvironment(env.tone === "obsidian" ? "obsidian" : "porcelain"));
        return;
      }
      if (target === "chip") {
        switchEnvironment(createChipResearchEnvironment("paper"));
        return;
      }
      if (target === "free") {
        switchEnvironment(createFreeCreativeEnvironment(env.tone));
        return;
      }
      if (target === "entertainment") {
        switchEnvironment(createEntertainmentEnvironment("obsidian"));
        return;
      }
    },
    [env.tone, switchEnvironment]
  );

  // 触发界面生成引擎多方案刷选
  const handleGenerateProposals = useCallback(
    (wishText: string) => {
      invalidateActions();
      setSelectionState(null);
      setExclusiveMode(false);
      const list = synthesizeEnvironmentProposals(wishText, env.tone === "obsidian" ? "obsidian" : "paper");
      setProposals(list);
      setProposalIdx(0);
      setCompanionReply("准备了 4 套布局，可以左右切换，也可以替换其中一块。");
    },
    [env.tone, invalidateActions]
  );

  const isPreview = proposals.length > 0;
  function emitCsv(targetId:string, title:string, csv:string) {
    setLiveBus(b => ({...b, csvBySource:{...b.csvBySource, [targetId]:{title,csv}}}));
  }
  const {handleNativeFilesImport, handleDropOnSlot, spawnFormula} = canvasImports({
    tasks, env, preview:isPreview, focusedComponentId, showNotice, pushRevision,
    setEnv, setFocusedComponentId, emitCsv
  });
  const {handleCreateAndMountApplet, handleCompanionIntent} = canvasCommands({
    tasks, env, displayedEnv, focusedComponentId, preview:isPreview, pushRevision, switchEnvironment,
    setEnv, setLiveBus, setProposals, setActiveTrial, setExclusiveMode, setFocusedComponentId,
    sendCompanionToVisit, setCompanionReply, showNotice, applyRhythmIntent, handleGenerateProposals
  });

  const posture: CompanionPosture = visitingComponentId ? "collaborating"
    : remoteQuiet || companionQuiet || rhythm === "rest" ? "resting" : userTypingBusy ? "reading-quietly" : "idle";
  function editDisplayed(update: (item: EnvironmentSpec) => EnvironmentSpec) {
    if (isPreview) setProposals(list => list.map((p,i) => i === proposalIdx ? update(p) : p));
    else setEnv(update);
  }

  const isMinimalStart =
    displayedEnv.layout.type === "single" &&
    displayedEnv.components[displayedEnv.layout.componentId]?.kind === "omni-start";

  const callbacks: PlatformActionCallbacks = {
    canvasSignal:tasks.canvasSignal,
    openDesk:to=>navigate({to}),
    link,
    liveBus,
    onIntent: text => void handleCompanionIntent(text),
    onClearWave: () => setLiveBus(b => ({ ...b, wavesBySource: {} })),
    onEmitWave: (sourceId: string, wave: Wave22) => {
      setLiveBus((b) => ({ ...b, wavesBySource: { [sourceId]: wave } }));
    },
    onEmitCsv: emitCsv,
    onAppendSnapshot: (snap: ExperimentSnapshot) => {
      setLiveBus((b) => ({ ...b, snapshots: [snap, ...b.snapshots].slice(0, 24) }));
    },
    onRecordDemoStep: recordDemoStep,
    onSelectFormulaOrText: setSelectionState,
    onQuickNavigate: handleQuickNavigate,
    onTriggerGenerateProposals: handleGenerateProposals,
    onOpenNativeFilePicker: () => fileInputRef.current?.click(),
    onNotice: showNotice,
    companionQuiet:companionQuiet||remoteQuiet,
    isExclusive: exclusiveMode,
    onToggleExclusive: () => setExclusiveMode((x) => !x),
    onUpdateComponentConfig: (componentId, patch) => {
      editDisplayed((prev) => {
        const target = prev.components[componentId];
        if (!target) return prev;
        return {
          ...prev,
          components: {
            ...prev.components,
            [componentId]: { ...target, config: { ...target.config, ...patch } }
          }
        };
      });
    }
  };

  // Keep controller state across trips to the island, but release the canvas view.
  if (!active) return null;
  return (
    <div
      style={toolOpen?{display:"none"}:undefined}
      className={`pf-platform-root tone-${displayedEnv.tone}` + (exclusiveMode ? " is-exclusive" : "")}
      data-link={link}
      data-posture={companionHidden ? "hidden" : posture}
      data-corner={!companionHidden && homePerch.right <= 30 && homePerch.bottom <= 35}
      data-env-id={displayedEnv.id}
      data-trial={activeTrial?.kind || "none"}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) {
          e.preventDefault();
          void handleNativeFilesImport(files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept=".pdf,.docx,.xlsx,.csv,.tsv,.md,.txt,.js,.ts,.py,.v,.sv,.rtl,.png,.jpg,.jpeg,.svg"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length) void handleNativeFilesImport(files);
          e.target.value = "";
        }}
      />

      {isMinimalStart ? (
        <header className="db-home-bar">
          <div className="db-brand-bar">
            <button type="button" className="pf-whisper-corner" onClick={()=>setDrawerOpen(true)} title="环境设置 · Ctrl+K" aria-label="咚豆 · 环境设置">
              <Sprout/><b>咚豆</b>
              <span><Mark name="tune" n={16}/>环境</span><kbd>Ctrl K</kbd>
            </button>
            <div className="db-wall-slot"/>
          </div>
          <div>
            <button className="db-status" data-state={link} title="模型管理与引擎状态" onClick={()=>navigate({to:link==="ready"?"models":"all"})}>
             {link==="ready"?"本机引擎已连接":link==="checking"?"正在连接":link==="limited"?"引擎待更新":"本地预览"}
            </button>
            <button className="db-work" data-tools="" onClick={()=>navigate({to:"all"})}><Mark name="grid" n={17}/>工作台</button>
          </div>
        </header>
      ) : (
        !exclusiveMode && (
          <header className="pf-horizon-bar">
            <div className="pf-row-gap">
              <button type="button" className="pf-horizon-btn" title="返回起点" aria-label="返回起点" onClick={()=>{pushRevision(env);handleQuickNavigate("home")}}><Mark name="home" n={17}/></button>
              <button type="button" data-tools="" className="pf-horizon-btn" onClick={()=>navigate({to:"all"})}><Mark name="grid" n={16}/>工作台</button>
              <button
                type="button"
                className="pf-horizon-brand"
                onClick={() => setDrawerOpen(true)}
                title="切换环境，查看版本和权限（Ctrl K）"
              >
                <Mark name="tune" n={16}/>
                <strong>{displayedEnv.name}</strong>
              </button>
              <span className="pf-rev-tag">r{displayedEnv.revision}</span>
              {displayedEnv.muscleMemoryLocked && (
                <span className="pf-lock-badge" title="已经顺手的界面保持稳定，不乱挪按钮与布局">
                  稳态锁定
                </span>
              )}
            </div>

            <div className="pf-row-gap">
              <button
                type="button"
                className="pf-horizon-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                + 拖入或打开文件
              </button>
              <button
                type="button"
                className="pf-horizon-btn"
                onClick={() =>
                  editDisplayed((prev) => ({ ...prev, muscleMemoryLocked: !prev.muscleMemoryLocked }))
                }
              >
                {displayedEnv.muscleMemoryLocked ? "解锁调整" : "锁定布局"}
              </button>
              {versionHistory.length > 0 && (
                <button
                  type="button"
                  className="pf-horizon-btn"
                  onClick={undo}
                >
                  ↶ 退回上一版
                </button>
              )}
              <button
                type="button"
                className="pf-horizon-btn"
                onClick={() => setDrawerOpen(true)}
              >
                环境设置
              </button>
            </div>
          </header>
        )
      )}

      {/* 界面生成引擎：多方案实时刷动预览栏 */}
      <ProposalSwipeBanner
        proposals={proposals}
        activeIndex={proposalIdx}
        synthesizing={activity==="create"}
        onSelectIndex={i => {
          invalidateActions();
          setSelectionState(null);
          setProposalIdx(i);
        }}
        onCustomizeSlotWithTool={(wish) => void handleCreateAndMountApplet(wish)}
        onAdoptProposalForTrial={() => {
          const chosen = proposals[proposalIdx];
          if (!chosen) return;
          tryProposal(chosen);
        }}
        onCancelProposals={() => {
          invalidateActions();
          setSelectionState(null);
          setProposals([]);
          setExclusiveMode(env.layout.type === "single" && Boolean(env.layout.exclusive));
        }}
      />

      {/* 以人为主体的正循环：非模态先验证微签（沉默不算同意，没改善即退回） */}
      {activeTrial && proposals.length === 0 && (
        <PositiveLoopTrialBar
          trial={activeTrial}
          onSelectScope={(scopeKey) =>
            setActiveTrial((t) => (t ? { ...t, selectedScopeKey: scopeKey } : null))
          }
          onAdopt={adoptActiveTrial}
          onRollback={rollbackActiveTrial}
          onDismissWithoutConsent={() => {
            setActiveTrial(null);
            showNotice("仅在本次会话临时使用；未获明确同意不会设为长期习惯。");
          }}
        />
      )}

      {/* 演示即教学工作流状态条 */}
      <DemonstrationTeachingBar
        recording={demoRecording}
        steps={demoSteps}
        savedWorkflows={savedWorkflows}
        onToggleRecording={() => setDemoRecording((r) => !r)}
        onCompileWorkflow={compileDemoWorkflow}
        onClearSteps={() => setDemoSteps([])}
        onReplayWorkflow={replayWorkflow}
      />

      {!isMinimalStart&&!isPreview&&<CanvasResources env={displayedEnv} focused={focusedComponentId}
        quiet={remoteQuiet} active={!toolOpen&&!drawerOpen&&!demoRecording}/>}
      {/* 主动态布局运行舞台 */}
      <main className="pf-stage-main">
        <DynamicLayout
          key={displayedEnv.id}
          node={displayedEnv.layout}
          components={displayedEnv.components}
          locked={displayedEnv.muscleMemoryLocked}
          focusedComponentId={focusedComponentId}
          onFocusComponent={setFocusedComponentId}
          onUpdateNode={(nodeId, updater) => {
            if (proposals.length > 0) {
              setProposals((list) =>
                list.map((p, i) =>
                  i === proposalIdx ? { ...p, layout: updateNodeById(p.layout, nodeId, updater) } : p
                )
              );
            } else {
              setEnv((prev) => ({
                ...prev,
                layout: updateNodeById(prev.layout, nodeId, updater)
              }));
            }
          }}
          onSwipeActiveChange={(_swipeId, _nextIdx, activeCompId) => {
            setFocusedComponentId(activeCompId);
            recordDemoStep("刷动切换代码方案", activeCompId, "代码对比流", `切换至 ${activeCompId}`);
          }}
          onDropOnSlot={handleDropOnSlot}
          renderComponent={(instance) => renderRegisteredComponent(instance, callbacks)}
        />
      </main>

      {/* 选择即交互：按需浮现的公式/段落直接操作层 */}
      {selectionState && (
        <SelectionInteractionPopover
          key={selectionState.formula?.id || selectionState.selectedText}
          selection={selectionState}
          onClose={() => setSelectionState(null)}
          onSpawnCodeFromFormula={(title, jsCode) => spawnFormula(selectionState.sourceComponentId, title, jsCode)}
          onAskCompanion={(q, ctx) => {
            void handleCompanionIntent(`${q} (${ctx.slice(0, 80)})`);
          }}
        />
      )}

      {/* 方案 B：可栖息在环境里的具身咚豆角色 */}
      <EmbodiedCompanion currentEnv={displayedEnv}
        alias={alias}
        identity={identity}
        posture={posture}
        rhythm={rhythm}
        companionQuiet={companionQuiet||remoteQuiet}
        companionHidden={companionHidden}
        busy={activity==="ask" || activity==="create"}
        lastReply={companionReply}
        autoAdaptLook={autoAdaptLook}
        visitingComponentId={visitingComponentId}
        homePerch={homePerch}
        onMoveHomePerch={(pos) => {
          setHomePerch(pos);
          try {
            localStorage.setItem("dongbean_platform_perch_v1", JSON.stringify(pos));
          } catch {
            /* ignore */
          }
        }}
        onReturnToCorner={endVisit}
        onToggleAutoAdaptLook={() => changeAppearance({ autoAdaptLook: !autoAdaptLook })}
        onSendIntent={(txt) => void handleCompanionIntent(txt)}
        onUpdateIdentity={patch => changeAppearance({
          autoAdaptLook: false, identity: readIdentity({ ...identity, ...patch })
        })}
        onUpdateAlias={n => changeAppearance({ alias: n || "咚豆" })}
        onToggleHidden={() => {
          endVisit();
          changeAppearance({ hidden: !companionHidden });
        }}
        onSetRhythm={(mode) => applyRhythmIntent(mode)}
        onToggleDemoRecording={() => {
          setDemoRecording((r) => !r);
          if (!demoRecording) showNotice("示范学习已开启：请直接操作界面，咚豆会将步骤整理为可检查工作流");
        }}
        demoRecording={demoRecording}
      />

      {/* 个人空间与四大底线主权抽屉 */}
      <SovereigntyDrawer
        onModels={()=>navigate({to:"models"})}
        open={drawerOpen}
        currentEnv={displayedEnv}
        onRemoveEnv={removeSpace}
        savedEnvs={savedEnvs}
        versionHistory={versionHistory}
        adoptedRules={adoptedRules}
        onClose={() => setDrawerOpen(false)}
        onSwitchEnv={switchEnvironment}
        onChangeTone={(tone: MaterialTone) => editDisplayed((prev) => ({ ...prev, tone }))}
        onToggleMuscleLock={() =>
          editDisplayed((prev) => ({ ...prev, muscleMemoryLocked: !prev.muscleMemoryLocked }))
        }
        onRestoreVersion={(snap) => {
          switchEnvironment(snap);
          setActiveTrial(null);
          showNotice(`已恢复到版本 r${snap.revision}`);
        }}
        onForgetRule={forgetRule}
        onForgetAllRules={() => forgetRule()}
        onEmergencyStop={stopNow}
      />

      {toast && (
        <div className="pf-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
});
