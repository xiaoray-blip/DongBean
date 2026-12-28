import {useCallback,useEffect,useRef,useState} from "react";
import type {AdoptedPersonalRule,EnvironmentSpec,PositiveLoopTrial,RhythmMode} from "../protocol";
import {firstVisible, loadRules, loadSpaces, persistChoice, spaceForTrial} from "../personalSpace";

type Options = {
  env: EnvironmentSpec;
  install: (next:EnvironmentSpec) => void;
  keep: (saved:EnvironmentSpec) => void;
  showNotice: (message:string) => void;
  invalidateActions: () => void;
  endVisit: () => void;
  closePreview: () => void;
};

function isEveningRestWindow(now = new Date()): boolean {
  const h = now.getHours();
  return h >= 20 || h < 6;
}

// The trial owns prior rhythm, layout history and explicit consent. Saving a
// choice must succeed before any rule or saved environment becomes active.
export function useCanvasTrials({env,install,keep,showNotice,invalidateActions,endVisit,closePreview}:Options) {
  const [adoptedRules, setAdoptedRules] = useState<AdoptedPersonalRule[]>(loadRules);

  // 仅沿用本人明确验证并认可过的规则（沉默绝不自动入库）
  const initialEveningQuiet = adoptedRules.some(
    (r) =>
      r.kind === "rest-quiet" &&
      r.scopeKey === "evening-rest" && isEveningRestWindow()
  );

  const [savedEnvs, setSavedEnvs] = useState<EnvironmentSpec[]>(loadSpaces);
  const manualRhythm = useRef(false);
  const [versionHistory, setVersionHistory] = useState<EnvironmentSpec[]>([]);
  // 正循环状态：先验证、本人认可才保留、没改善即退回
  const [activeTrial, setActiveTrial] = useState<PositiveLoopTrial | null>(null);
  const [rhythm, setRhythm] = useState<RhythmMode>(initialEveningQuiet ? "rest" : "auto");
  const [companionQuiet, setCompanionQuiet] = useState<boolean>(initialEveningQuiet);
  const [companionReply, setCompanionReply] = useState(
    initialEveningQuiet
      ? "已按你上次认可的休息时段保持安静，暂停主动建议。想聊或换做别的事时随时叫我。"
      : ""
  );

  const pushRevision = useCallback((snapshot: EnvironmentSpec) => {
    setVersionHistory((prev) => [structuredClone(snapshot), ...prev].slice(0, 16));
  }, []);

  // 仅在认可的时段内安静。本人临时选择的节奏优先。
  useEffect(() => {
    if (!adoptedRules.some(r => r.kind === "rest-quiet" && r.scopeKey === "evening-rest")) return;
    function tick() {
      if (manualRhythm.current) return;
      const quiet = isEveningRestWindow();
      if (quiet) endVisit();
      setRhythm(quiet ? "rest" : "auto");
      setCompanionQuiet(quiet);
    }
    const timer = window.setInterval(tick, 30000);
    return () => window.clearInterval(timer);
  }, [adoptedRules, endVisit]);

  const switchEnvironment = useCallback(
    (nextEnv: EnvironmentSpec) => {
      invalidateActions();
      if (activeTrial?.kind === "rhythm") {
        setCompanionQuiet(activeTrial.previousCompanionQuiet ?? false);
        setRhythm(activeTrial.previousRhythm ?? "auto");
      }
      const cloned = structuredClone(nextEnv);
      setActiveTrial(null);
      setCompanionReply("");
      install(cloned);
    },
    [invalidateActions, activeTrial, install]
  );

  // 设置用户目标、节奏与边界（工作 / 学习 / 休息双翼协同）
  const applyRhythmIntent = useCallback(
    (nextRhythm: RhythmMode, userPhrase?: string) => {
      const prevSnapshot = structuredClone(env);
      const prevRhythm = activeTrial?.previousRhythm ?? rhythm;
      const prevQuiet = activeTrial?.previousCompanionQuiet ?? companionQuiet;
      invalidateActions();
      manualRhythm.current = true;
      closePreview();
      if (activeTrial?.kind === "rhythm") setActiveTrial(null);

      setRhythm(nextRhythm);
      if (nextRhythm === "rest") {
        setCompanionQuiet(true);
        setCompanionReply(
          "我会安静陪着你，手头的内容都留着。想聊或一起玩，随时叫我。"
        );
        if (adoptedRules.some(r => r.kind === "rest-quiet" &&
            (r.scopeKey === "always-rest" || (r.scopeKey === "evening-rest" && isEveningRestWindow())))) return;
        setActiveTrial({
          id: "trial-rest-" + Date.now(),
          kind: "rhythm",
          title: userPhrase || "已按你的意愿暂停主动建议，保留手头内容",
          question: "和原来相比，你能更安心地放松、想停就停了吗？",
          scopeOptions: [
            { key: "evening-rest", label: "只在晚间休息时段 (20:00–次日6:00) 沿用" },
            { key: "always-rest", label: "每次切换到休息状态时沿用" }
          ],
          selectedScopeKey: "evening-rest",
          previousEnvSnapshot: prevSnapshot,
          previousRhythm: prevRhythm,
          previousCompanionQuiet: prevQuiet,
          createdAt: Date.now()
        });
      } else {
        setCompanionQuiet(false);
        const preferred = adoptedRules.find(r => r.scopeKey === "work-default");
        const workspace = savedEnvs.find(item => item.id === preferred?.envId);
        if (nextRhythm === "work" && workspace && env.id === "env-minimal-start" &&
            env.components[firstVisible(env.layout)]?.kind === "omni-start") {
          switchEnvironment(workspace);
          setRhythm("work");
          setCompanionQuiet(false);
        }
        setCompanionReply(
          nextRhythm === "work"
            ? "已进入工作协同节奏，随时可拖动文件组合或让我生成所需工具。"
            : "已进入学习共读节奏，选中资料中的公式或段落即可一起推导。"
        );
      }
    },
    [companionQuiet, env, rhythm, activeTrial, invalidateActions, adoptedRules, savedEnvs, switchEnvironment, closePreview]
  );

  function commitChoices(nextRules: AdoptedPersonalRule[], spaces?: EnvironmentSpec[]) {
    try { persistChoice(nextRules, spaces); }
    catch {
      showNotice("未能写入本机存储。请检查存储空间后再试。");
      return false;
    }
    setAdoptedRules(nextRules);
    if (spaces) setSavedEnvs(spaces);
    return true;
  }

  function removeSpace(id: string) {
    if (commitChoices(adoptedRules.filter(r => r.kind === "rest-quiet" || r.envId !== id),
      savedEnvs.filter(item => item.id !== id))) {
      showNotice("已移除保存的副本，当前打开的内容保持不变。");
    }
  }

  function forgetRule(id?: string) {
    const next = id ? adoptedRules.filter(r => r.id !== id) : [];
    if (!commitChoices(next)) return;
    if ((!id || adoptedRules.find(r => r.id === id)?.kind === "rest-quiet") &&
        !next.some(r => r.kind === "rest-quiet" && r.scopeKey === "evening-rest") && !manualRhythm.current) {
      setCompanionQuiet(false);
      setRhythm("auto");
      setCompanionReply("");
    }
    showNotice(id ? "已忘记这条规则，保存的工作区可单独移除。" : "已忘记全部习惯，已保存的工作区仍保留。");
  }

  function adoptActiveTrial() {
    if (!activeTrial) return;
    const scope = activeTrial.scopeOptions.find(o => o.key === activeTrial.selectedScopeKey);
    if (!scope) return;
    let saved: EnvironmentSpec | undefined;
    if (activeTrial.kind !== "rhythm") {
      try { saved = spaceForTrial(env, activeTrial); }
      catch {
        showNotice("组件已移出当前布局，无法保存。");
        return;
      }
    }
    const rule: AdoptedPersonalRule = {
      id: "rule-" + Date.now(), title: activeTrial.title, scopeKey: scope.key, scopeLabel: scope.label,
      kind: saved ? "environment-default" : "rest-quiet",
      envId: saved?.id, rhythm, companionQuiet, adoptedAt: Date.now()
    };
    const remaining = adoptedRules.filter(r => {
      if (r.kind === "rest-quiet") return !!saved || r.scopeKey !== scope.key;
      if (scope.key === "work-default" && r.scopeKey === scope.key) return false;
      return !saved || saved.id !== r.envId || r.scopeKey !== scope.key;
    });
    if (!commitChoices([rule, ...remaining], saved ? [saved, ...savedEnvs.filter(e => e.id !== saved.id)] : undefined)) return;
    invalidateActions();
    if (saved) {
      if (scope.key === "personal-library") {
        switchEnvironment(activeTrial.previousEnvSnapshot);
        setVersionHistory(history => history.slice(1));
      } else {
        keep(saved);
      }
    } else if (scope.key === "evening-rest" && isEveningRestWindow()) {
      manualRhythm.current = false;
    }
    setActiveTrial(null);
    showNotice("已保留 · " + scope.label);
  }

  function rollbackActiveTrial() {
    if (!activeTrial) return;
    if (activeTrial.kind === "rhythm") {
      invalidateActions();
      setRhythm(activeTrial.previousRhythm ?? "auto");
      setCompanionQuiet(activeTrial.previousCompanionQuiet ?? false);
      setCompanionReply("");
      endVisit();
      setActiveTrial(null);
    } else {
      switchEnvironment(activeTrial.previousEnvSnapshot);
      setVersionHistory(history => history.slice(1));
    }
    showNotice("已恢复试用前的设置。");
  }

  function tryProposal(chosen:EnvironmentSpec) {
    const prev = structuredClone(env);
    pushRevision(prev);
    switchEnvironment(chosen);
    setActiveTrial({
      id: "trial-env-" + Date.now(),
      kind: "environment",
      title: `正在体验「${chosen.name}」`,
      question: "和原来相比，是否减少了来回切软件的麻烦？",
      scopeOptions: [
        { key: "save-personal-env", label: "保存为我的个人环境并锁定布局" },
        { key: "work-default", label: "在工作时段沿用此环境" }
      ],
      selectedScopeKey: "save-personal-env",
      previousEnvSnapshot: prev,
      createdAt: Date.now()
    });
  }

  function undo() {
    const [last,...rest] = versionHistory;
    if (!last) return;
    switchEnvironment(last);
    setVersionHistory(rest);
    showNotice("已撤销并恢复到上一版本");
  }

  return {
    activeTrial, setActiveTrial, adoptActiveTrial, rollbackActiveTrial, tryProposal,
    adoptedRules, savedEnvs, forgetRule, removeSpace,
    rhythm, companionQuiet, companionReply, setCompanionReply, applyRhythmIntent,
    versionHistory, switchEnvironment, pushRevision, undo
  };
}
