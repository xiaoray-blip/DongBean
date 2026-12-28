const pure=new Set([
  "split","upper","lower","distinct","lengths","csv","describe","chart","frequency",
  "column","group","groupCount","order","orderDesc","join","count",
  "trim","compact","unique","sort","number"
].map(name=>"local."+name));
export const previewable=(id:string)=>pure.has(id);
