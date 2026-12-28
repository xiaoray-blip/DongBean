import {tr} from "../../en/tr";
import type {ModuleControl} from "./intent";

export type ControlChoice={
  kind:ModuleControl; owner:string; control:HTMLButtonElement; label:string; note:string;
  version:string; offer?:string;
};
const inactive=()=>tr("请先回到正在使用的模块，再核对这个操作。","Return to the active module to review this action.");

// Reuse the original control. Ending a session may only open the existing
// confirmation, never click the destructive button or discard a draft.
export function moduleChoice(anchor:HTMLElement|null,kind:ModuleControl):ControlChoice|string{
  if(kind==="clarify")return tr("要暂停帮助、撤销修改，还是结束当前模块？请明确选择，当前内容已保留。",
    "Pause help, undo an edit or end this module? Choose the action you want. The current work is unchanged.");
  const owner=anchor?.dataset.moduleOwner;
  const studio=anchor?.closest<HTMLDialogElement>("dialog[data-module-studio][open]");
  const active=studio?.querySelector<HTMLElement>("[data-module-session]:not([hidden])");
  if(!owner||!studio||!anchor?.isConnected||anchor.closest("[hidden]")||active?.dataset.moduleSession!==owner)return inactive();
  const version=active.querySelector<HTMLElement>("[data-generated-module]")?.dataset.moduleVersion??"0";
  if(kind==="end"&&studio.querySelector("[data-module-discard]"))
    return tr("已打开结束确认。请收起对话，核对后再决定是否结束。","An end confirmation is open. Close this chat to review it.");
  const control=kind==="end"?studio.querySelector<HTMLButtonElement>("button[data-module-close]"):
    active.querySelector<HTMLButtonElement>(kind==="pause"?"button[data-module-pause]":"button[data-module-dismiss]");
  if(!control){
    if(kind==="pause"&&active.querySelector("[data-module-resume]"))
      return tr("当前帮助已暂停。","Help is already paused.");
    if(kind==="dismiss")return tr("当前没有可收起的建议。","There is no suggestion to dismiss.");
    return inactive();
  }
  if(control.matches(":disabled")||control.closest("[hidden]"))return inactive();
  if(kind!=="end"&&control.dataset.helpVersion!==version)return inactive();
  const label=kind==="end"?tr("查看结束确认","Review ending this module"):control.textContent?.trim();
  if(!label)return inactive();
  const note=kind==="end"?tr("结束会清除本次输入和结果。请先核对，确认后才会结束。","Ending clears this session’s inputs and results. Review before confirming."):
    kind==="pause"?tr("请核对要暂停的帮助范围。模块仍可手动运行。","Check the scope of help to pause. The module can still run manually."):
      tr("只收起当前建议，保留模块和结果。","Dismiss only the current suggestion and keep the module and results.");
  return {kind,owner,control,label,note,version,offer:control.dataset.helpOffer};
}

export function applyModuleChoice(anchor:HTMLElement|null,choice:ControlChoice):boolean{
  const current=moduleChoice(anchor,choice.kind);
  if(typeof current==="string"||current.owner!==choice.owner||current.control!==choice.control||
    current.version!==choice.version||current.offer!==choice.offer||current.label!==choice.label)return false;
  current.control.click();
  return true;
}
