import {siteUrl} from "../lib/workflows";
export type WebChoice={title:string;url:string;detail:string;from?:"索引"|"联网"|"收藏"|"常用"};
declare global{interface Window{dongBeanWork?:{
 onHelp:(fn:()=>void)=>()=>void;
 onLink:(fn:(url:string)=>void)=>()=>void;
 attach:(key:string,bounds:number[])=>Promise<boolean>;layout:(key:string,bounds:number[])=>Promise<number[]|null>;detach:(key:string)=>Promise<boolean>;
 revoke:()=>Promise<unknown>;
 leave:(key:string)=>Promise<boolean>;
}}}

export function cleanPage(raw:string){
 const value=siteUrl(raw);
 if(!value||!value.startsWith("https://"))return "";
 const u=new URL(value);
 if(u.port||!u.hostname.includes(".")||!/[a-z]/.test(u.hostname.split(".").at(-1)!)||
   /\.(?:local|internal|lan|onion|localdomain|corp|home|private|invalid|localhost|intranet)\.?$/.test(u.hostname))return "";
 if(/\.(?:exe|msi|bat|apk|dmg|js|vbs|scr|zip|rar|7z|gz)$/i.test(u.pathname))return "";
 return u.href;
}
