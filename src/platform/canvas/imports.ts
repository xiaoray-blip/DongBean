import {parseDroppedNativeFile} from "../engineGateway";
import {firstVisible} from "../personalSpace";
import {listLayoutComponentIds, type ComponentInstance, type EnvironmentSpec, type TypedDragPayload} from "../protocol";
import type {DockZone} from "../DynamicLayout";
import {splitTargetComponentSlot} from "./layout";
import type {CanvasTasks} from "./tasks";

type Options = {
  tasks:CanvasTasks;
  env:EnvironmentSpec;
  preview:boolean;
  focusedComponentId:string;
  showNotice:(message:string) => void;
  pushRevision:(env:EnvironmentSpec) => void;
  setEnv:(env:EnvironmentSpec) => void;
  setFocusedComponentId:(id:string) => void;
  emitCsv:(id:string,title:string,csv:string) => void;
};

// File, formula and table drops share the same layout/history transaction.
// A CSV dropped on a chart only updates the chart's data source.
export function canvasImports({
  tasks, env, preview, focusedComponentId, showNotice,
  pushRevision, setEnv, setFocusedComponentId, emitCsv
}:Options) {
  function insert(component:ComponentInstance, target:string, zone:Exclude<DockZone,"center">) {
    const first = env.layout.type === "single" && env.components[env.layout.componentId]?.kind === "omni-start";
    const layout = first
      ? {type:"single" as const, id:"single-" + component.id, componentId:component.id}
      : splitTargetComponentSlot(env.layout,target,zone,component.id);
    pushRevision(env);
    setEnv({
      ...env, revision:env.revision + 1, name:first ? component.title : env.name,
      layout, muscleMemoryLocked:false, updatedAt:Date.now(),
      components:{...env.components,[component.id]:component}
    });
    setFocusedComponentId(component.id);
  }

  async function handleNativeFilesImport(files:File[], target?:string, zone:DockZone = "right") {
    const file = files[0];
    if (!file) return;
    if (preview) return showNotice("请先体验或退出预览，再导入文件。");
    const chart = target && zone === "center" && env.components[target]?.kind === "waveform-chart" &&
      /\.csv$/i.test(file.name);
    if (env.muscleMemoryLocked && !chart) return showNotice("请先解锁布局，再加入新文件。");
    await tasks.run("import", signal => parseDroppedNativeFile(file,signal), parsed => {
      if (chart && target) {
        emitCsv(target,file.name,parsed.content);
        showNotice("已将 CSV 文件「" + file.name + "」直接应用到图表");
        return;
      }
      const newId = "file-" + Date.now();
      const newComp: ComponentInstance = {
        id: newId,
        kind: parsed.targetKind,
        title: parsed.title,
        subtitle: "本机导入内容",
        config:
          parsed.targetKind === "data-table"
            ? { csvText: parsed.content }
            : parsed.targetKind === "code-workbench"
              ? { code: parsed.content, params: "1", data: "" }
              : parsed.targetKind === "creative-canvas"
                ? { tab: "paint", imageDataUrl: parsed.content }
                : { customText: parsed.content }
      };

      const focus = listLayoutComponentIds(env.layout).includes(focusedComponentId) ? focusedComponentId : firstVisible(env.layout);
      insert(newComp,target || focus,zone === "center" ? "right" : zone);
      showNotice("已直接载入「" + parsed.title + "」");
    }, error => showNotice(error instanceof Error ? error.message : "读取文件失败"));
  }

  function handleDropOnSlot(target:string, zone:DockZone, payload:TypedDragPayload | null, files:File[]) {
    if (files.length) return void handleNativeFilesImport(files,target,zone);
    if (!payload || zone === "center" || env.muscleMemoryLocked || payload.kind !== "csv-dataset") return;
    if (preview) return showNotice("请先体验或退出预览，再加入表格。");
    tasks.cancel();
    insert({
      id:"table-" + Date.now(), kind:"data-table", title:payload.title,
      config:{csvText:String(payload.data.csv || "")}
    },target,zone);
  }

  function spawnFormula(sourceId:string,title:string,code:string) {
    if (preview) return showNotice("请先选择体验当前方案，再加入程序。");
    tasks.cancel();
    insert({
      id:"formula-code-" + Date.now(), kind:"code-workbench", title,
      subtitle:"由资料中选定的公式生成", config:{code,params:"1",data:"1"}
    },sourceId,"right");
    showNotice("已在资料旁生成可运行程序「" + title + "」");
  }

  return {handleNativeFilesImport, handleDropOnSlot, spawnFormula};
}
