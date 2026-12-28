import type {Design} from "./contract";

// The renderer and the delivery check must interpret the same cells.
export function grid(text:string):string[][]{
  const sep=text.split(/\r?\n/,1)[0].includes("\t")?"\t":",";
  const rows:string[][]=[];
  let value="",row:string[]=[],quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"'){
      if(quoted&&text[i+1]==='"'){value+='"';i++}
      else if(quoted||!value)quoted=!quoted;
      else value+=ch;
    }else if(!quoted&&(ch===sep||ch==="\n")){
      row.push(value.replace(/\r$/,""));value="";
      if(ch==="\n"){rows.push(row);row=[]}
    }else value+=ch;
  }
  if(value||row.length)rows.push([...row,value.replace(/\r$/,"")]);
  return rows;
}

// Report unmet presentation requirements separately from operator failure.
// A tabular fallback on screen cannot fulfil an explicit request for a chart.
export function viewProblem(design:Design,outputs:Record<string,string>){
  for(const view of design.views){
    const text=outputs[view.from];
    if(view.type==="chart"||view.type==="table"){
      const [header,...body]=grid(text);
      if(!header?.length||!body.length||body.some(row=>row.length!==header.length))
        return view.type==="chart"?"图表需要带标题和数值列的数据。":"表格需要标题及列数一致的数据行。";
      if(view.type==="chart"&&(header.length<2||body.some(row=>
          row.slice(1).some(value=>!value.trim()||!Number.isFinite(Number(value))))))
        return "图表需要完整的数值列。请调整结果类型或先绘制趋势。";
    }
    if(view.type==="metrics"&&!text.split("\n").every(row=>{
      const end=row.lastIndexOf(" ");
      return end>0&&!!row.slice(end+1).trim()&&Number.isFinite(Number(row.slice(end+1)));
    }))return "指标需要逐行给出名称和数值。请调整结果类型。";
  }
}
