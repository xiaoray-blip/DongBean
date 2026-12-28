import {check} from "../protocol";
import type {Adapter,Capability,Design} from "./contract";
import type {Catalog} from "./schema";

const dataTypes=new Set(["text","lines","table","numbers","number","date","tasks","metrics","chart","code","none"]);
const safe=(text:unknown,limit:number)=>typeof text==="string"&&text.trim().length>0&&
  text.length<=limit&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(text);

// Keep every versioned field in canonical order. The native gateway owns
// the opaque implementation id. Only its declared public fields may leave
// the host. An undeclared property never enters a saved module or prompt.
export function publicCapability(c:Capability):Capability {
  check(c&&typeof c==="object"&&typeof c.id==="string"&&/^host\.[a-zA-Z0-9._:-]{1,92}$/.test(c.id));
  const {id,op,domain,label,description,input,output,permission,available}=c;
  check(safe(label,128)&&safe(description,1024)&&typeof available==="boolean"&&
    dataTypes.has(input)&&dataTypes.has(output)&&["sandbox","confirm","local","unavailable"].includes(permission));
  const cap:Capability={id,op,domain,label,description,input,output,permission,available};
  if(c.ports!==undefined){
    check(Array.isArray(c.ports)&&c.ports.length<=32&&(c.ports[0]?.type??"none")===input);
    cap.ports=Array.from(c.ports,p=>{
      check(p&&safe(p.label,128)&&dataTypes.has(p.type)&&p.type!=="none");
      return {label:p.label,type:p.type};
    });
  }
  if(c.keywords!==undefined){
    check(Array.isArray(c.keywords)&&c.keywords.length<=32);
    cap.keywords=Array.from(c.keywords,k=>{check(safe(k,64));return k});
  }
  return cap;
}

export class BindingChanged extends Error {
  constructor(){super("原能力已移除或变更，旧指令已失效。请重新核对模块。")}
}

// One guard belongs to one inventory read. Never retain host closures
// inside the longer lived design or hand them to an experimental adapter.
const guards=new WeakMap<Adapter,()=>void>();
export function protect(adapter:Adapter,current:()=>boolean){
  const valid=()=>{
    try{if(current()===true)return}catch{ /* metadata became unreadable */ }
    throw new BindingChanged();
  };
  guards.set(adapter,valid);
  return valid;
}

// Bind only dependencies of this design. A failed revision does not
// recover authority when a previously removed row reappears (ABA).
export class HostBinding {
  private readonly rows=new Map<string,string>();
  private revoked=false;
  constructor(design:Design,catalog:Catalog){
    for(const {op} of design.steps){
      if(!op.startsWith("host."))continue;
      const adapter=catalog.get(op);
      check(adapter?.run);
      guards.get(adapter)?.();
      this.rows.set(op,JSON.stringify(adapter.capability));
    }
  }
  revoke(){this.revoked=true}
  verify(catalog:Catalog){
    if(this.revoked)throw new BindingChanged();
    try{
      for(const [id,signature] of this.rows){
        const adapter=catalog.get(id);
        if(!adapter?.run||JSON.stringify(adapter.capability)!==signature)throw new BindingChanged();
        guards.get(adapter)?.();
      }
    }catch{
      this.revoke();
      throw new BindingChanged();
    }
  }
}
