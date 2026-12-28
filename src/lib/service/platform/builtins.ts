import {capability39} from "../../capabilities39";
import {openTaskOffset,useTools} from "../../labTools";
import {labels,runListTool} from "../listTool";
import {executeService,study} from "../execution";
import {workTopic} from "../resourceCatalog";
import {check} from "../protocol";
import {chart,columns,describe,distinctTable,frequency,group,order,parseTable,table} from "./tabular";
import type {Adapter,Capability,DataType,Port} from "./contract";

type Entry=[string,string,string,string,string,DataType|Port[],DataType,(values:string[])=>string];
const port=(label:string,type:DataType="text"):Port=>({label,type});
function local([name,op,label,description,words,inputs,output,run]:Entry):Adapter{
  const base=capability39(op);
  check(base?.kind==="action");
  const ports=Array.isArray(inputs)?inputs:undefined;
  const input=Array.isArray(inputs)?inputs[0].type:inputs;
  const capability:Capability={id:"local."+name,op,label,domain:base.domain,input,output,
    permission:"local",available:true,description,keywords:words.split(" "),...(ports?{ports}:{})};
  return {capability,run};
}
const clean={
  trim:"去空行 去空白 去除首尾空格 去掉首尾空格 删除首尾空格 清理空行 清理空白 整理空行",
  compact:"多余空格 多余空白 连续空格 统一空格",
  unique:"去重 删除重复 剔除重复 去掉重复 除去重复 合并重复 重复行 保留首次",
  sort:"排序 升序 从小到大 自然顺序",
  number:"编号 序号 加上行号"
};
function compare([left,right]:string[]){
  const checked=executeService({kind:"compare",left,right});
  check(checked.kind==="compare");
  return table([["项目","左表","右表","变化或说明","左表行号","右表行号","类别"],
    ...checked.result.rows.map(row=>[row.name,row.a,row.b,row.reason,row.linesA,row.linesB,row.status==="equal"?"相同":row.status==="different"?"不同":"待核对"])]);
}
function dateInterval([start,end]:string[]){
  const days=(Date.parse(end)-Date.parse(start))/86400000;
  check(Number.isInteger(days),"请检查起止日期。");
  return "相隔天数 "+days;
}
function totals([value]:string[]){
  const rows=value.split(/\r?\n/).filter(s=>s.trim());
  check(rows.length>0);
  return "非空行 "+rows.length+"\n字符数 "+Array.from(value).length;
}
// Keep every matching line for downstream steps. If the result exceeds the
// checked module output size, fail before emitting any partial representation.
function matchingRows(source:string,accept:(row:string)=>boolean,empty:string){
  const rows=source.split(/\r\n?|\n/),out:string[]=[];
  let size=0;
  for(const [i,line] of rows.entries()){
    if(!line.trim()||!accept(line))continue;
    const text="第 "+(i+1)+" 行 · "+line;
    size+=text.length+(out.length?1:0);
    check(size<=140_000,"匹配内容较多，请分批处理。");
    out.push(text);
  }
  check(out.length,empty);
  return out.join("\n");
}
function find([source,query]:string[]){
  const term=query.trim().toLowerCase();
  check(term&&!/[\r\n]/.test(term),"请填写一个检索词。");
  return matchingRows(source,line=>line.toLowerCase().includes(term),"原文没有可核对的匹配行，请调整检索词。");
}
function calculate([input]:string[]){
  const result=useTools("calc",input,"")[0]?.result;
  const match=result?.match(/^[-\d.+*/()\s]+ [=≈] ([-\d.e+]+)$/u);
  check(!!match&&Number.isFinite(Number(match[1])),"算式未通过核验，请检查运算符、数字和除数。");
  return result;
}
function tasks([s]:string[]){
  return matchingRows(s,line=>openTaskOffset(line)>=0,"请在原文中标注待办项或未完成事项。");
}
function links([s]:string[]){
  const result=workTopic("library",s);
  check(result.sites.length>0,"目录里暂时没有对应条目。");
  return table([["本机目录","公开资料入口"],...result.sites.map(site=>[site.title,site.url])]);
}
function quizzes([value]:string[]){
  const {cards}=study(value);
  check(cards.length>0,"资料不足以生成可核对的题目。");
  return table([["练习","答案","原文依据"],...cards.map(card=>[card.front,card.key,card.excerpt])]);
}
function csv([value]:string[]){
  const header=value.split(/\r?\n/,1)[0];
  const source=/[\t,]/.test(header)?value:value.replace(/[；;]/g,"\t");
  return table(parseTable(source));
}

// All entries bind to real capability domains. Only these functions, not
// arbitrary operation names from the discovery index, are callable here.
export function builtins():Adapter[]{
  const entries:Entry[]=[
    ["split","flow","按行拆开","保留非空行，按换行分隔。","按行拆开 按行拆分 拆成多行 分成多行","text","lines",
      ([v])=>v.split(/\r?\n/).filter(s=>s.trim()).join("\n")],
    ["upper","flow","转成大写","按统一规则转换字母。","转大写 大写字母 转为大写 改成大写 换成大写 换为大写 变成大写 转换为大写 全部大写","lines","lines",([v])=>v.toUpperCase()],
    ["lower","flow","转成小写","按统一规则转换字母。","转小写 小写字母 转为小写 改成小写 换成小写 换为小写 变成小写 转换为小写 全部小写","lines","lines",([v])=>v.toLowerCase()],
    ["distinct","table","表格整行去重","保留标题和原始顺序。","删除重复数据行","table","table",([v])=>distinctTable(v)],
    ["lengths","calculate","逐段统计字符数","按原始顺序给出逐段字符数。","每段字数 逐段字数 每行字数 每行长度","text","table",
      ([v])=>table([["段落","字符数"],...v.split(/\r?\n/).filter(s=>s.trim()).map((s,i)=>[String(i+1),String(Array.from(s).length)])])],
    ["record","table","记录多列数据","按当前字段收集每一条记录，生成带标题的表格。","逐条登记 录入记录 多字段 表单 台账","text","table",values=>table([values])],
    ["csv","flow","规范表格","解析带标题的 CSV 或制表符数据。","统一分隔符 转表格 整理表格 规范表格 清理表格 导入表格 转成表格 csv","text","table",csv],
    ["describe","calculate","汇总数值","逐列核对完整数值，给出总数、均值和极差。","统计 分析数据 汇总 总计 平均 最大值 最小值 总和 合计 求和 均值 极差 概览","numbers","metrics",([v])=>describe(v)],
    ["chart","flow","绘制趋势","保留原始顺序，使用全部完整数值列。","趋势 柱状图 折线图 图表 画图 绘图 可视化 走势图 作图 绘成图 画成图 看图","numbers","chart",([v])=>chart(v)],
    ["frequency","table","按类计数","统计各行或表格第一列每个不同值的出现次数。","频数 次数 频率 分类计数 分布 词频 分组计数","lines","table",([v])=>frequency(v)],
    ["column","table","提取指定列","输入表头名称，保留这一列的原始顺序。","提取列 指定列 筛出列 取出一列",[port("数据表","table"),port("列名")],"lines",([v,k])=>columns(v,k)],
    ["group","table","分组求和","对指定类别和数值列计算各组总量。","分组求和 分类汇总 分组汇总 分组统计 分组计算 按类别汇总",
      [port("原始数据","table"),port("分组列名"),port("数值列名")],"table",([v,k,n])=>group(v,k,n)],
    ["groupCount","table","分组计数","统计指定类别的记录条数。","按列计数 按组计数",
      [port("原始数据","table"),port("分组列名")],"table",([v,k])=>frequency(columns(v,k))],
    ["order","table","按列升序","保留表头并按指定列稳定排序。","按列排序",
      [port("数据表","table"),port("排序列名")],"table",([v,k])=>order(v,k,false)],
    ["orderDesc","table","按列降序","保留表头并按指定列稳定排序。","按列倒序",
      [port("数据表","table"),port("排序列名")],"table",([v,k])=>order(v,k,true)],
    ["join","flow","拼接材料","按步骤依赖的顺序合并材料，保留换行。","合并材料 合并文本 拼接 合并成报告 合成一份 汇编 整合到一起",
      [port("第一份材料"),port("第二份材料")],"text",values=>values.join("\n")],
    ["tasks","flow","提取待办","从原始行中识别待办和未完成的行动项。","待办 行动项 待做 清单任务 未完成事项 任务清单 todo","text","tasks",tasks],
    ["outline","study","提取要点","按原文分段，提取可回查的段落要点。","摘要 提炼 总结 要点 概括 提纲 大纲 重点 归纳","text","lines",([v])=>study(v).outline.join("\n")],
    ["cards","study","制作练习","根据原文生成可校验的填空题、答案和依据。","出题 练习题 填空 复习卡 练习卡 小测 自测 考题","text","table",quizzes],
    ["compare","table","核对两份数据","按项目对齐并核对原始行、数值和单位。","表格对照 对比两表 两张表 比较两表 比对表格 差异 双表",
      [port("左表","table"),port("右表","table")],"table",compare],
    ["find","search","检索指定材料","按完整检索词查找所有匹配行，忽略大小写，保留原文和行号。","原文检索 关键词筛选 筛选关键词 找出关键词 查找原文 搜索材料 定位原文",
      [port("原始材料"),port("检索词")],"lines",find],
    ["count","calculate","统计文字","核对非空行和字符数。","字数 总行数 计行 字符数 文字统计 多少条 多少项 总条数","text","metrics",totals],
    ["math","calculate","四则运算","使用已有计算器核验数值表达式。","四则 算式 数值表达式 计算器","text","text",calculate],
    ["interval","calculate","计算日期间隔","核对两个日期之间相差的自然日。","相隔天数 日期差 日期间隔 相差几天 间隔天数 倒计时",
      [port("开始日期","date"),port("结束日期","date")],"metrics",dateInterval],
    ["links","search","发现相关资源","在已有公开种子目录中匹配参考资料，不联网。","参考资料 公开资料 入门教程 相关资料 相关资源 资源推荐 找教程 参考来源",
      [port("资料主题")],"table",links]
  ];
  for(const key of Object.keys(clean) as (keyof typeof clean)[]){
    entries.push([key,"flow",labels[key],"本机逐行处理，使用独立样例核验。",clean[key],"lines","lines",
      ([text])=>runListTool(text,[key]).result.output]);
  }
  return entries.map(local);
}
