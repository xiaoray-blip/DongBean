import {useState,type ReactNode} from "react";
import {panels,type Cell} from "../lib/living";
import {workTopic} from "./workTopics";
import {TaskResources} from "./TaskResources";
import type {RenderStation} from "./WorkSources";

type Props={
  render:RenderStation;
  cell:Cell;
  board:string;
  active:boolean;
  safeMode:boolean;
  children:(usingResource:boolean)=>ReactNode;
};

export function WorkSources({cell,board,active,safeMode,children,render}:Props){
  const [paused,pause]=useState(false);
  const station=board+":"+cell.id;
  return <div className="db-task-split db-task-cell">
    {active&&!safeMode&&<TaskResources key={station} kind={cell.kind} compact
      label={panels[cell.kind][0]} topic={workTopic(cell.kind,cell.title).query} board={station}
      render={render} suspended={pause}/>}
    <div className="d36-body" data-canvas-scroll="">{children(paused)}</div>
  </div>;
}
