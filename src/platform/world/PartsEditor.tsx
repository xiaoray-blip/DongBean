import {useState} from "react";
import {shapes,type BoardSpec} from "../../lib/service/adaptive/geometry";
import {limit,type Composition,type Operation,type Shape} from "./recipe";

const names:Record<Shape,string>={box:"方块",cylinder:"圆柱",sphere:"球体",cone:"圆锥"};
type Config=NonNullable<BoardSpec["recipe"]>;
export function Assembly({generate}:{generate:(spec:BoardSpec)=>void}){
  const [style,arrange]=useState<Config["style"]>("stack");
  const [sequence,place]=useState<Shape[]>(["cylinder","sphere"]);
  return <details className="wd-group" data-world-compose="">
    <summary>自由组合 · {sequence.length} / 8</summary>
    <p>依次添加形体，点选已选项可移除。</p>
    <div>{shapes.map(shape=><button key={shape} data-world-shape={shape} disabled={sequence.length>=8}
      onClick={()=>place([...sequence,shape])}>＋ {names[shape]}</button>)}</div>
    <div>{sequence.map((shape,i)=><button key={i} aria-label={"移除第"+(i+1)+"个"+names[shape]}
      onClick={()=>place(sequence.filter((_,index)=>index!==i))}>{i+1}. {names[shape]} ×</button>)}</div>
    <div>
      <select data-world-style="" aria-label="组合方式" value={style} onChange={e=>arrange(e.target.value as Config["style"])}>
        <option value="stack">向上堆叠</option><option value="row">横向排列</option><option value="ring">围成一圈</option>
      </select>
      <button data-world-custom="" disabled={sequence.length<2} onClick={()=>
        generate({preset:"custom",recipe:{style,shapes:sequence}})}>生成组合</button>
    </div>
  </details>;
}

export function PartsEditor({scene,apply}:{scene:Composition;apply:(step:Operation)=>void}){
  const [choice,select]=useState(0);
  const index=Math.min(scene.parts.length-1,choice);
  const [shape,pick]=useState<Shape>("sphere");
  const [color,paint]=useState("#ec9a50");
  const [height,raise]=useState(1),[width,resize]=useState(1),[offset,move]=useState(0);
  const [count,repeat]=useState(3),[gap,space]=useState(.5),[rise,grade]=useState(.3);
  const [ring,wrap]=useState(false);
  const total=scene.parts.length*count;
  return <>
    <details className="wd-group" data-world-edit="">
      <summary>部件与变换</summary>
      <div>
        <select aria-label="选择部件" value={index} onChange={e=>select(+e.currentTarget.value)}>
          {scene.parts.map((p,i)=><option key={i} value={i}>{i+1}. {names[p.shape]}</option>)}
        </select>
        <input aria-label="部件颜色" type="color" value={color} onChange={e=>paint(e.currentTarget.value)}/>
        <button onClick={()=>apply({op:"paint",index,color})}>上色</button>
      </div>
      <p>在所选部件上搭建</p>
      <div>
        <select aria-label="新部件形状" value={shape} onChange={e=>pick(e.target.value as Shape)}>
          {shapes.map(s=><option key={s} value={s}>{names[s]}</option>)}
        </select>
        <button data-world-add="" disabled={scene.parts.length>=limit}
          onClick={()=>apply({op:"attach",shape,index,color,width,height,offset})}>添加部件</button>
      </div>
      <label>宽度 {width}<input type="range" min=".1" max="6" step=".1" value={width} onChange={e=>resize(+e.target.value)}/></label>
      <label>高度 {height}<input type="range" min=".1" max="6" step=".1" value={height} onChange={e=>raise(+e.target.value)}/></label>
      <label>侧移 {offset}<input type="range" min="-1" max="1" step=".05" value={offset} onChange={e=>move(+e.target.value)}/></label>
      <div>
        <button data-world-turn="" onClick={()=>apply({op:"turn"})}>整体转 90°</button>
        <button onClick={()=>apply({op:"mirror"})}>左右镜像</button>
      </div>
    </details>
    <details className="wd-group" data-world-pattern="">
      <summary>阵列与高度渐变</summary>
      <p>用当前全部部件生成一组，自动计算避让距离。</p>
      <div>
        <button aria-pressed={!ring} onClick={()=>wrap(false)}>直线</button>
        <button aria-pressed={ring} onClick={()=>wrap(true)}>环形</button>
      </div>
      <label>重复 {count} 次<input data-world-count="" type="range" min="2" max="8" value={count} onChange={e=>repeat(+e.target.value)}/></label>
      <label>间隔 {gap}<input type="range" min=".1" max="3" step=".1" value={gap} onChange={e=>space(+e.target.value)}/></label>
      <label>末组高度 {Math.round((1+rise)*100)}%<input type="range" min="-.6" max=".8" step=".05" value={rise} onChange={e=>grade(+e.target.value)}/></label>
      <div><button data-world-repeat="" disabled={total>limit}
        onClick={()=>apply({op:"repeat",count,gap,rise,layout:ring?"ring":"row"})}>预览阵列</button>
        <small>{total} / {limit} 个部件{total>limit?"，请减少重复次数":""}</small>
      </div>
    </details>
  </>;
}
