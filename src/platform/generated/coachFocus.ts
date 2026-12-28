import type {GuidePoint} from "./coachPlan";

export function receptive(owner:HTMLElement|null){
  if(!owner||!owner.getClientRects().length||document.hidden||owner.closest("[hidden],[inert]"))return false;
  const field=document.activeElement;
  if(field?.matches("input,textarea,select")||(field instanceof HTMLElement&&field.isContentEditable)||
    document.getSelection()?.isCollapsed===false)return false;
  const dialog=owner.closest("dialog");
  return !Array.from(document.querySelectorAll("dialog[open]")).some(d=>d!==dialog&&!d.contains(owner))&&
    !document.querySelector("[data-service-recording=true]");
}

// Only explicit clicks invoke this. Look up controls inside the owning tab.
// Suggestions cannot interpolate an arbitrary query, click a control or read its value.
export function locate(owner:HTMLElement|null,point:Pick<GuidePoint,"target"|"key">){
  const root=owner?.closest("[data-module-session]");
  if(!root||root.closest("[hidden],[inert]")||document.hidden)return false;
  const find=(selector:string)=>root.querySelector<HTMLElement>(selector);
  let control:HTMLElement|null|undefined;
  switch(point.target){
    case "field":
      control=Array.from(root.querySelectorAll<HTMLElement>("[data-module-field]"))
        .find(f=>f.dataset.moduleField===point.key);
      break;
    case "row":control=find("[data-module-add-row]");break;
    case "run":control=find("[data-module-run]");break;
    case "save":control=find("[data-module-keep]");break;
    case "edit":control=find("[data-module-edit]");break;
    case "revise":control=find("[data-module-revision]");break;
    case "step":{
      const step=Array.from(root.querySelectorAll<HTMLDetailsElement>("details[data-module-step]"))
        .find(s=>s.dataset.moduleStep===point.key);
      const parent=step?.parentElement?.closest("details");
      if(parent)parent.open=true;
      if(step)step.open=true;
      control=step?.querySelector("summary");
      break;
    }
    case "result":
      control=root.querySelectorAll<HTMLElement>("[data-module-result]")[Number(point.key)];
      if(control)control.tabIndex=-1;
      break;
  }
  if(!control||control.matches(":disabled")||!control.getClientRects().length)return false;
  control.focus({preventScroll:true});
  control.scrollIntoView({block:"center",inline:"nearest"});
  return true;
}
