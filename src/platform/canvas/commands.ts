import type {Dispatch, SetStateAction} from "react";
import {proposalIntent,restIntent} from "../CompanionAndLoop";
import {askDongBeanCompanion, createAndVerifySandboxedTool} from "../engineGateway";
import {
  createChipResearchEnvironment, listLayoutComponentIds, replaceSlotInLayout,
  type ComponentInstance, type EnvironmentSpec, type LiveBusSignal, type LayoutNode,
  type PositiveLoopTrial, type RhythmMode
} from "../protocol";
import type {CanvasTasks} from "./tasks";

type Options = {
  tasks:CanvasTasks;
  env:EnvironmentSpec;
  displayedEnv:EnvironmentSpec;
  focusedComponentId:string;
  preview:boolean;
  pushRevision:(snapshot:EnvironmentSpec) => void;
  switchEnvironment:(next:EnvironmentSpec) => void;
  setEnv:Dispatch<SetStateAction<EnvironmentSpec>>;
  setLiveBus:Dispatch<SetStateAction<LiveBusSignal>>;
  setProposals:(proposals:EnvironmentSpec[]) => void;
  setActiveTrial:(trial:PositiveLoopTrial) => void;
  setExclusiveMode:(mode:boolean) => void;
  setFocusedComponentId:(id:string) => void;
  sendCompanionToVisit:(id:string,duration:number) => void;
  setCompanionReply:(message:string) => void;
  showNotice:(message:string) => void;
  applyRhythmIntent:(mode:RhythmMode,message?:string) => void;
  handleGenerateProposals:(text:string) => void;
};

export function canvasCommands({
  tasks, env, displayedEnv, focusedComponentId, preview, pushRevision, switchEnvironment,
  setEnv, setLiveBus, setProposals, setActiveTrial, setExclusiveMode, setFocusedComponentId,
  sendCompanionToVisit, setCompanionReply, showNotice, applyRhythmIntent, handleGenerateProposals
}: Options) {
  function handleCreateAndMountApplet(wishText:string) {
    return tasks.run("create", async signal => {
      const newCompId = "applet-" + crypto.randomUUID();
      const layout = displayedEnv.layout;
      const updatedLayout =
        layout.type === "single" && displayedEnv.components[layout.componentId]?.kind === "omni-start"
          ? ({ type: "single", id: "single-" + newCompId, componentId: newCompId } as LayoutNode)
          : replaceSlotInLayout(structuredClone(layout), "bottom-right", newCompId);
      // A retired swipe index or an empty target can leave the layout
      // unchanged. A passing sandbox alone cannot establish a mounted tool.
      if (!listLayoutComponentIds(updatedLayout).includes(newCompId)) {
        throw Error("当前布局没有可替换的位置，请重新选择后再试。");
      }
      const created = await createAndVerifySandboxedTool(wishText, signal);
      return {created, newCompId, updatedLayout};
    }, ({created, newCompId, updatedLayout}) => {
      const baseEnv = displayedEnv;
      const previousSnapshot = structuredClone(env);
      const newComp: ComponentInstance = {
        id: newCompId,
        kind: "dynamic-applet",
        title: created.tool.name,
        subtitle: "QuickJS 隔离运行",
        config: { tool: created.tool }
      };

      const updatedComponents = { ...structuredClone(baseEnv.components), [newCompId]: newComp };

      const nextEnv: EnvironmentSpec = {
        ...structuredClone(baseEnv),
        revision: baseEnv.revision + 1,
        components: updatedComponents,
        layout: updatedLayout,
        updatedAt: Date.now()
      };

      pushRevision(previousSnapshot);
      setProposals([]);
      setEnv(nextEnv);
      setFocusedComponentId(newCompId);
      setExclusiveMode(false);
      setCompanionReply("工具通过了 " + created.passedCases + " 项自检。试着改一下输入值，看看结果是否合用。");
      sendCompanionToVisit(newCompId, 10000);
      setActiveTrial({
        id: "trial-applet-" + Date.now(),
        kind: "component",
        title: `新组件「${created.tool.name}」已在隔离环境验证并挂载`,
        question: "亲手试跑一下：和原来相比，你的体验真的更顺手了吗？",
        scopeOptions: [
          { key: "current-env", label: `保存进「${nextEnv.name}」作为个人软件` },
          { key: "personal-library", label: "仅存入我的个人软件库" }
        ],
        selectedScopeKey: "current-env",
        previousEnvSnapshot: previousSnapshot,
        targetSlotComponentId: newCompId,
        createdAt: Date.now()
      });
    }, error => {
      const message = error instanceof Error ? error.message : "工具验证失败，未替换当前组件。";
      showNotice(message);
      setCompanionReply(message);
    });
  }

  async function handleCompanionIntent(text:string) {
    if (!tasks.visible()) return;
    // 1. 休息与安静边界意图
    if (restIntent.test(text)) {
      applyRhythmIntent("rest", "安静休息，保留当前工作区");
      return;
    }

    // 2. 跨软件切换繁琐 -> 界面生成引擎生成多套方案
    if (proposalIntent.test(text)) {
      handleGenerateProposals(text);
      return;
    }

    // 3. 创造或替换动态软件组件
    if (/右下角.*换成|(?:做|加)一?个.*(?:工具|组件|计算器)|创造.*软件|直接运行实验的组件/i.test(text)) {
      setCompanionReply("正在隔离沙箱中为你组合并验证这个新组件…");
      await handleCreateAndMountApplet(text);
      return;
    }

    // 4. 指向论文相关段落
    if (/指.*公式|哪一段|定位.*延迟|指向.*(?:论文|资料)/i.test(text)) {
      tasks.cancel();
      if (!listLayoutComponentIds(env.layout).includes("comp-paper-main") || preview) {
        pushRevision(env);
        switchEnvironment(createChipResearchEnvironment("paper"));
      } else {
        setEnv(prev => {
          const paper = prev.components["comp-paper-main"];
          return { ...prev, components: { ...prev.components, [paper.id]: {
            ...paper, config: { ...paper.config, paperId: "paper-demo-a" }
          } } };
        });
      }
      setLiveBus((b) => ({
        ...b,
        highlightedAnchor: {
          componentId: "comp-paper-main",
          sectionId: "sec-duration",
          note: "这里按照片数量和整理速度估算处理时间，再加上准备时间。"
        }
      }));
      sendCompanionToVisit("comp-paper-main", 10000);
      setCompanionReply("已标出示例资料第 1 节的用时公式。");
      return;
    }

    // 5. 授权空间重排（如：“帮我把这个图放到论文旁边”）
    if (/图.*放到.*(?:论文|资料)旁边|波形.*放到.*旁边|移到.*旁边/i.test(text)) {
      tasks.cancel();
      const base = env.components["comp-paper-main"] && env.components["comp-sim-waveform"]
        ? structuredClone(env)
        : createChipResearchEnvironment(env.tone);
      const prev = structuredClone(env);
      pushRevision(prev);

      const rearranged: EnvironmentSpec = {
        ...base,
        revision: base.revision + 1,
        muscleMemoryLocked: false,
        layout: {
          type: "split",
          id: "split-beside-" + Date.now(),
          direction: "horizontal",
          ratio: 0.48,
          pinnedFirst: true,
          first: { type: "single", id: "slot-p-left", componentId: "comp-paper-main" },
          second: { type: "single", id: "slot-w-beside", componentId: "comp-sim-waveform" }
        },
        updatedAt: Date.now()
      };
      setEnv(rearranged);
      setProposals([]);
      setExclusiveMode(false);
      sendCompanionToVisit("comp-sim-waveform", 10000);
      setCompanionReply("已将图表放到资料旁边，随时可以退回上一版。");
      setActiveTrial({
        id: "trial-relayout-" + Date.now(),
        kind: "layout",
        title: "已将图表移到资料旁边",
        question: "这样对照看图体验更好了吗？没改善可一键退回原布局。",
        scopeOptions: [{ key: "lock-layout", label: "保留并锁定这套并排布局" }],
        selectedScopeKey: "lock-layout",
        previousEnvSnapshot: prev,
        createdAt: Date.now()
      });
      return;
    }

    const active = env.components[focusedComponentId];
    const excerpt = active ? active.title + " (" + active.kind + ")" : env.name;
    await tasks.run("ask", signal => askDongBeanCompanion(text, excerpt, signal), answer => {
      setCompanionReply(answer.reply);
      showNotice(answer.reply);
    }, () => setCompanionReply("本次问答未完成。"));
  }

  return {handleCreateAndMountApplet, handleCompanionIntent};
}
