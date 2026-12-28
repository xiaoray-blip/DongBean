import type { Identity } from "../lib/identity";
import {Companion3D} from "../platform/Companion3D";
type Props={identity:Identity;busy:boolean;happy?:boolean;speaking?:boolean;beat?:number};
export function LiveCompanion({identity,busy,happy,speaking}:Props){
  if(identity.frame==="hidden")return null;
  return <span className="cm-live" aria-hidden><Companion3D identity={identity} mode={busy?"think":happy||speaking?"greet":"idle"} faceRight/></span>;
}
