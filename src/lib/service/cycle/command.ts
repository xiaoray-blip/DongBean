import {check} from "../protocol";
import type {ServiceEvent} from "./ingress";

// CMD is a private, single-use closure. Bind the verifier AND effect when
// issuing the command. No caller can swap either at dispatch. The descriptor
// is a receipt header, not a bearer token. Task material and authority live
// only in the captured operation. Recheck after asynchronous work as well.
type Identity=Pick<ServiceEvent,"family"|"scope"|"revision"|"epoch">;
export function bindTurn<A extends unknown[],T>(identity:Identity,verify:(...args:A)=>void,work:(...args:A)=>Promise<T>){
  const {family,scope,revision,epoch}=identity;
  const descriptor=Object.freeze({family,scope,revision,epoch});
  let claimed=false;
  async function invoke(...args:A){
    check(!claimed,"本次指令已使用。");
    claimed=true;
    verify(...args);
    const result=await work(...args);
    verify(...args);
    return result;
  }
  return Object.freeze({descriptor,invoke});
}
