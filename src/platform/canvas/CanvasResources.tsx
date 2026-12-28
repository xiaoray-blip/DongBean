import {TaskResources} from "../../space/TaskResources";
import type {ResourceKind} from "../../space/useTaskResources";
import type {ComponentKind,EnvironmentSpec} from "../protocol";

const topics:Partial<Record<ComponentKind,[ResourceKind,string]>>={
  "paper-reader":["study","阅读"],
  "code-workbench":["dev","开发"],
  "waveform-chart":["record","实验"],
  "data-table":["compare","表格"],
  "creative-canvas":["draw","画布"],
  "experiment-log":["record","实验记录"],
  "media-game":["game","休闲"],
  "dynamic-applet":["create","工具"],
  "web-isolated":["web","参考资料"]
};

export function CanvasResources({env,focused,active,quiet}:{
  env:EnvironmentSpec;focused:string;active:boolean;quiet:boolean;
}){
  const component=env.components[focused]??Object.values(env.components)[0];
  const topic=component&&topics[component.kind];
  if(!topic||!active)return null;
  const key=env.id+":"+component.id;
  return <TaskResources key={key} kind={topic[0]} label={topic[1]} board={key} quiet={quiet}/>;
}
