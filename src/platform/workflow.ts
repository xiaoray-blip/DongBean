import { validateTool22 } from "../lib/forge22";
import { runSandboxedTool, runSandboxSimulation } from "./engineGateway";
import {
  listLayoutComponentIds, RTL_VARIANTS, type DemonstratedStep, type EnvironmentSpec,
  type ExperimentSnapshot, type LiveBusSignal, type PersonalWorkflow
} from "./protocol";

// Only structured inputs are replayable. Display text is never parsed as instructions.
export function stepIssue(step: DemonstratedStep): string {
  switch (step.verb) {
    case "修改实验参数":
    case "运行实验仿真":
    case "保存结果至表格":
      return typeof step.input?.params === "string" ? "" : "缺少录制参数";
    case "运行动态个人软件":
      return step.input?.values?.length ? "" : "缺少录制输入";
    default:
      return "该操作需要手动完成";
  }
}

export function replayIssue(steps: DemonstratedStep[]): string {
  if (!steps.length) return "没有录制步骤";
  const pending = new Set<string>();
  for (const [index, step] of steps.entries()) {
    const issue = stepIssue(step);
    if (issue) return `第 ${index + 1} 步${issue}`;
    if (step.verb === "修改实验参数") pending.add(step.targetId);
    if (step.verb === "运行实验仿真" || step.verb === "保存结果至表格") pending.delete(step.targetId);
  }
  return pending.size ? "修改参数后还需要运行或保存结果" : "";
}

export async function replay(
  wf: PersonalWorkflow, env: EnvironmentSpec, active: () => boolean, signal?: AbortSignal
): Promise<{
  wavesBySource: LiveBusSignal["wavesBySource"];
  snapshots: ExperimentSnapshot[];
  message: string;
}> {
  const guard = () => {
    if (!active()) throw new DOMException("已取消工作流", "AbortError");
  };
  guard();
  const issue = replayIssue(wf.steps);
  if (issue) throw Error(issue + "，未执行工作流。");

  // Check every target before starting a worker. The editor may have changed since recording.
  const ids = new Set(listLayoutComponentIds(env.layout));
  const paramsById = new Map<string, string>();
  const jobs = wf.steps.map((step, index) => {
    const target = env.components[step.targetId];
    const label = `第 ${index + 1} 步「${step.targetTitle}」`;
    if (!ids.has(step.targetId) || !target) throw Error(label + "不在当前环境，请切回原工作区。");
    if (step.verb === "运行动态个人软件") {
      if (target.kind !== "dynamic-applet") throw Error(label + "已更换工具。");
      const tool = validateTool22(target.config.tool);
      const values = step.input!.values!;
      if (values.length !== tool.fields.length) throw Error(label + "的输入字段已变更，请重新录制。");
      return { type: "tool" as const, tool, values, label };
    }
    const { code, data = "", variantId } = target.config;
    const variant = RTL_VARIANTS.find(v => v.id === variantId);
    const isRtl = Boolean(variant) || /\.rtl$/i.test(target.title);
    const isJs = /\.js$/i.test(target.title) || target.id.startsWith("formula-code-");
    if (target.kind !== "code-workbench" || !(isRtl || isJs) ||
        typeof code !== "string" || !code.trim() || typeof data !== "string") {
      throw Error(label + "缺少可运行的代码或输入。");
    }
    if (step.verb === "修改实验参数") {
      paramsById.set(target.id, step.input!.params!);
      return null;
    }
    const params = paramsById.get(target.id) ?? step.input!.params!;
    if (params !== step.input!.params) throw Error(label + "录制参数不一致，请重新录制。");
    paramsById.delete(target.id);
    return {
      type: "simulation" as const, target, label, variant, save: step.verb === "保存结果至表格",
      input: { isRtl, code, data, params }
    };
  });

  const wavesBySource: LiveBusSignal["wavesBySource"] = {};
  const snapshots: ExperimentSnapshot[] = [];
  const runs = new Map<string, { params: string; report: string }>();
  let latest = "";
  for (const job of jobs) {
    guard();
    if (!job) continue;
    if (job.type === "tool") {
      latest = await runSandboxedTool(job.tool, job.values, signal);
      guard();
      continue;
    }
    const { target, input, save, variant } = job;
    const { code, data, params } = input;
    const prior = runs.get(target.id);
    if (save && prior && prior.params === params) {
      latest = prior.report;
    } else {
      // A recorded save can follow an automatic example run. Never reuse old screen output.
      const { ok, wave, text } = await runSandboxSimulation({...input,signal});
      guard();
      if (!ok || wave?.failures.length) throw Error(job.label + "未通过。 " + text.slice(0, 160));
      if (wave) wavesBySource[target.id] = wave;
      latest = wave
        ? (wave.checks ? `${wave.checks}/${wave.checks} 项校验通过` : `${wave.rows.length} 个周期，未设置断言`)
        : text.trim().replace(/\s+/g, " ");
      runs.set(target.id, { params, report: latest });
    }
    if (save) {
      // Frequency, area and power are reference data, available only for an unchanged example.
      const sample = variant && variant.code === code && variant.params === params && variant.data === data;
      const at = Date.now();
      snapshots.unshift({
        id: `wf-${wf.id}-${at}-${snapshots.length}`, at, runLabel: wf.name, variantTitle: target.title,
        params: `param=${params || "1"}`, passText: latest.slice(0, 160), codeExcerpt: code.slice(0, 180),
        clockMHz: sample ? variant.clockMHz : 0, powerMw: sample ? variant.powerMw : 0,
        areaUm2: sample ? variant.areaUm2 : 0
      });
    }
  }
  guard();
  const saved = snapshots.length ? ` · 已记录 ${snapshots.length} 条结果` : "";
  return { wavesBySource, snapshots, message: `${wf.name} · ${latest.slice(0, 140) || "未返回内容"}${saved}` };
}
