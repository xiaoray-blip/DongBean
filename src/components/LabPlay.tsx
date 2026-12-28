import { useEffect, useMemo, useRef, useState } from "react";
import "./LabPlay.css";
import {analysePosition} from "../lib/labPlay";

type Player = 1 | 2;
const width = 7;
const height = 6;
const other = (side: Player): Player => side === 1 ? 2 : 1;
function restore(value:string):{moves:number[];first:Player;position:ReturnType<typeof analysePosition>} {
  try{
    const data=JSON.parse(value);
    return {moves:data.moves,first:data.first,position:analysePosition(data.moves,data.first)};
  }catch{return {moves:[],first:1,position:analysePosition([],1)}}
}
export function LabPlay({onContext,value,edit,active}:{
  onContext:(text:string)=>void;value:string;edit:(s:string)=>void;active:boolean;
}) {
  const {moves,first,position}=useMemo(()=>restore(value),[value]);
  const setMoves=(update:number[]|((prev:number[])=>number[]))=>edit(JSON.stringify({moves:typeof update==="function"?update(moves):update,first}));
  const next=useRef(setMoves);
  next.current=setMoves;
  const [hint, setHint] = useState(false);
  const { board, side, won, end, status, choice, advice, last } = position;
  const callback = useRef(onContext);
  useEffect(() => { callback.current = onContext; }, [onContext]);
  useEffect(() => { callback.current(position.context); }, [position]);
  useEffect(() => {
    if (!active || side !== 2 || end) return;
    const timer = window.setTimeout(() => next.current(prev => [...prev, choice]), 420);
    return () => window.clearTimeout(timer);
  }, [active, position, side, end, choice]);

  const opening = first === 2 ? 1 : 0;
  const myTurn = !end && side === 1;
  const undo = () => {
    setHint(false);
    // Return to just before the most recent human move, even during AI delay.
    setMoves(prev => prev.slice(0, opening + Math.floor((prev.length - opening - 1) / 2) * 2));
  };
  return <section className="lp-game" aria-label="四子连珠">
    <header className="lp-heading">
      <strong>四子连珠</strong>
      <span>对手 · 本地博弈算法</span>
    </header>
    <div className="lp-line">
      <span className="lp-legend"><i />你<i />对手</span>
      <span role="status">{status}</span>
    </div>
    <div className="lp-board" aria-label="点击一列落子，横竖斜四连获胜">
      {Array.from({ length: width }, (_, col) => {
        const suggested = hint && choice === col && myTurn;
        return <button key={col} type="button" className={"lp-col" + (suggested ? " lp-tip" : "")}
          aria-label={`第 ${col + 1} 列${board[col] ? "已满" : "落子"}`}
          disabled={!myTurn || !!board[col]} onClick={() => {
            setHint(false);
            setMoves(prev => [...prev, col]);
          }}>
          <span>{suggested ? "↓" : col + 1}</span>
          {Array.from({ length: height }, (_, r) => {
            const i = r * width + col;
            return <i key={r} className={"lp-cell lp-v" + board[i]
              + (won?.includes(i) ? " lp-win" : last === i ? " lp-last" : "")} />;
          })}
        </button>;
      })}
    </div>
    <p className="lp-note" aria-live="polite">
      {end ? "可以请咚豆复盘这局棋。" : hint && myTurn ? advice : "点击一列落子，横、竖或斜向四子相连即获胜。"}
    </p>
    <div className="lp-controls">
      <button type="button" disabled={moves.length <= opening} onClick={undo}>撤回</button>
      <button type="button" disabled={!myTurn} aria-pressed={hint} onClick={() => setHint(!hint)}>
        {hint ? "收起" : "提示"}
      </button>
      <button type="button" onClick={() => { edit(JSON.stringify({moves:[],first:other(first)})); setHint(false); }}>
        换先手
      </button>
      <button type="button" onClick={() => { setMoves([]); setHint(false); }}>新一局</button>
    </div>
  </section>;
}
