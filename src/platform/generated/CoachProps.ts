import type {Design,Reply,Suggestion} from "../../lib/service/platform/contract";
import type {Operation} from "./data";

// A coach sees the module structure and categorical progress. Materials,
// results, destinations and persistence decisions stay with the task owner.
export type CoachProps={
  taskId:string;
  design:Design;
  active:boolean;
  quiet:boolean;
  busy:boolean;
  paused:boolean;
  stage:"ready"|"editing"|"blocked"|"verified"|"revised";
  mode?:Reply["mode"];
  reason?:string;
  problemField?:string;
  domain?:string;
  attempts:number;
  completed:number;
  suggestion?:Suggestion;
  act:(op:Pick<Operation,"event"|"suggestionId">)=>Promise<Reply|undefined>;
};
