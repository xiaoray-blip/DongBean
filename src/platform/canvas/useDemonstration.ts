import type {CanvasTasks} from "./tasks";
import {useCallback, useState, type Dispatch, type SetStateAction} from "react";
import {replay} from "../workflow";
import type {DemonstratedStep, EnvironmentSpec, LiveBusSignal, PersonalWorkflow} from "../protocol";

interface Options {
  env: EnvironmentSpec;
  busy: boolean;
  tasks: CanvasTasks;
  showNotice: (text:string) => void;
  setLiveBus: Dispatch<SetStateAction<LiveBusSignal>>;
}

export function useDemonstration({env, busy, tasks, showNotice, setLiveBus}: Options) {
  const [demoRecording, setDemoRecording] = useState(false);
  const [demoSteps, setDemoSteps] = useState<DemonstratedStep[]>([]);
  const [savedWorkflows, setSavedWorkflows] = useState<PersonalWorkflow[]>([]);

  // 演示即教学：记录步骤、编译与一键重放
  const recordDemoStep = useCallback(
    (verb: string, targetId: string, targetTitle: string, detail: string, input?: DemonstratedStep["input"]) => {
      if (!demoRecording) return;
      setDemoSteps((prev) => {
        const last = prev.at(-1);
        if (last?.verb === verb && last.targetId === targetId && verb === "修改实验参数") {
          return [...prev.slice(0, -1), { ...last, detail, input, at: Date.now() }];
        }
        return [
          ...prev,
          { id: "step-" + Date.now(), verb, targetId, targetTitle, detail, input, at: Date.now() }
        ].slice(-12);
      });
    },
    [demoRecording]
  );

  const compileDemoWorkflow = useCallback(
    (name: string) => {
      if (demoSteps.length < 2) return;
      const wf: PersonalWorkflow = {
        id: "wf-" + Date.now(),
        name: name.trim() || "个人示范工作流",
        triggerStepVerb: demoSteps[0].verb,
        steps: [...demoSteps],
        createdAt: Date.now()
      };
      setSavedWorkflows((prev) => [wf, ...prev]);
      setDemoRecording(false);
      setDemoSteps([]);
      showNotice(`已将 ${wf.steps.length} 步实际操作整理为可检查工作流「${wf.name}」`);
    },
    [demoSteps, showNotice]
  );

  const replayWorkflow = async (wf: PersonalWorkflow) => {
    if (tasks.busy() || busy) {
      showNotice("请先结束预览或等待当前任务完成。");
      return;
    }
    await tasks.run("replay", signal => replay(wf, env, () => !signal.aborted, signal), result => {
      setLiveBus(b => ({
        ...b, wavesBySource: Object.keys(result.wavesBySource).length ? result.wavesBySource : b.wavesBySource,
        snapshots: [...result.snapshots, ...b.snapshots].slice(0, 24)
      }));
      showNotice(result.message);
    }, error => showNotice(error instanceof Error ? error.message : "工作流执行失败"));
  };

  return {
    demoRecording, setDemoRecording, demoSteps, setDemoSteps,
    savedWorkflows, recordDemoStep, compileDemoWorkflow, replayWorkflow
  };
}
