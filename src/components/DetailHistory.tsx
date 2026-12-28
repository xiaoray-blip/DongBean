import type {DetailRow} from "../lib/serviceDetails";

const kinds={study:"阅读",compare:"表格",create:"清单",workflow:"工作流"};
const origins={default:"默认方案",preference:"之前的偏好",user:"本次指定",candidate:"候选方案"};
const sources={tool:"工具主导",hybrid:"工具与模型协同",model:"模型自主",manual:"手动操作"};
const activity={none:"未计时",brief:"少于 15 秒",engaged:"15 至 59 秒",sustained:"至少 1 分钟"};
const levels={none:"尚无结论",weak:"仍在观察",likely:"可能偏好",stable:"稳定偏好",explicit:"明确保留"};
const labels:Record<string,string>={
  width:"阅读宽度",hints:"提示与笔记栏",order:"排序",view:"筛选",
  trim:"去首尾空格",compact:"合并空白",unique:"去重",sort:"排序",number:"加序号",
  layout:"布局",sequence:"步骤顺序",interrupt:"打断安排",standard:"标准",wide:"较宽",narrow:"较窄",
  shown:"展开",hidden:"收起",original:"原表顺序",name:"项目名称",difference:"变化优先",
  changes:"仅显示变化与待核对项",all:"显示全部",on:"开启",off:"关闭",
  result:"任务结果",pending:"待核验",failed:"未通过",
  requested:"原安排",tooOften:"打断过多",unsuitable:"布局不合适",helpful:"有帮助",incomplete:"步骤不完整"
};
const label=(id:string)=>Object.hasOwn(labels,id)?labels[id]:"未分类";
type Props={rows:DetailRow[];enabled:boolean;forget:(key:string)=>void};
export function DetailHistory({rows,enabled,forget}:Props){
  return <details data-detail-history="">
    <summary>根据哪些变化调整 · {rows.length} 项</summary>
    <small>{enabled?"明确指定的安排优先。前台时长只说明发生过操作。":"已停止使用这些记录。可逐条忘记。"}</small>
    {!rows.length&&<p>暂无记录。可在自己的阅读材料或两份表格中调整视图，或修改清单步骤并核对结果。示例不会记入。</p>}
    <div className="r36items">{rows.map(({key,kind,origin,source,dimension,from,value,observed:o,inference:i})=>
      <section key={key} data-detail-row={dimension}>
        <strong>{kinds[kind]} · {label(dimension)}</strong>
        <p data-detail-comparison="">{origins[origin]} · {label(from)} → {label(value)}</p>
        <small>任务分工 · {sources[source]}</small>
        {"restored" in o&&o.restored===true&&<small>已撤销后一次调整，恢复了这项选择。</small>}
        <p data-detail-observation="">实际观察 · 调整 {o.changes} 次，保留 {o.keeps} 次，
          撤销 {o.undos} 次，完成 {o.completed} 次，失败 {o.failures} 次。有 {o.days} 天完成了任务，其中 {o.reuseDays} 天复用。前台操作 {activity[o.active]}。</p>
        <div className="r36line">
          <span data-detail-inference={i.level}>判断 · {levels[i.level]}{i.value&&" · "+label(i.value)}</span>
          <button type="button" data-detail-forget={dimension} aria-label={"忘记"+kinds[kind]+"的"+label(dimension)} onClick={()=>forget(key)}>忘记这项</button>
        </div>
      </section>)}</div>
  </details>;
}
