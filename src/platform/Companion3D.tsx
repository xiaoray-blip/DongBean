import { memo, useEffect, useRef } from "react";
import type { Identity } from "../lib/identity";
import { model, type Mode } from "./beanModel";
import { createRaster } from "./beanRaster";

type Props = { identity: Identity; mode: Mode; faceRight: boolean };

// The avatar shares no outside service or input history. Only the current
// viewport cursor position is used to direct its gaze, while the window is visible.
export const Companion3D = memo(function Companion3D(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const current = useRef(props);
  const wake = useRef<() => void>(() => {});
  useEffect(() => {
    current.current = props;
    wake.current();
  }, [props]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const paint = createRaster(canvas);
    let visible=true;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let x = 0, y = 0, targetX = 0, targetY = 0;
    let stamp = performance.now(), movementStart = -1000;
    let frame = 0, timer = 0, lastMode: Mode | null = null;
    let side = current.current.faceRight ? 1 : -1;
    function pointer(event: PointerEvent) {
      if (current.current.identity.motion === "off" || reduced.matches) return;
      const rect = canvas.getBoundingClientRect();
      targetX = Math.tanh((event.clientX - rect.x - rect.width / 2) / 350);
      targetY = Math.tanh((event.clientY - rect.y - rect.height * .37) / 420);
    }
    function leave() { targetX=targetY=0; }
    function schedule(ms: number) {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (!document.hidden&&visible) {
        timer = window.setTimeout(() => { frame = requestAnimationFrame(draw); },ms);
      }
    }
    function draw() {
      const now = performance.now();
      const { mode, faceRight, identity } = current.current;
      const animated = identity.motion !== "off" && !reduced.matches;
      if (mode !== lastMode) {
        if (lastMode && (mode === "point" || lastMode === "point")) movementStart=now;
        lastMode=mode;
      }
      side=faceRight ? 1 : -1;
      const tempo = { precise: .76, warm: 1, bright: 1.22, curious: 1.08 }[identity.personality];
      const t = animated ? now / 1000 * tempo * (identity.motion==="playful" ? 1.25 : 1) : 0;
      const step = animated ? Math.min(1, (now - movementStart) / 540) : 1;
      const stride = Math.sin(4*Math.PI*step)*Math.sin(Math.PI*step);
      const tracking = animated && (mode==="idle" || mode==="greet");
      const ease = 1-Math.exp(-Math.max(0,now-stamp)/170);
      const goalX = tracking && (targetX || targetY) ? targetX : side*.31;
      const goalY = tracking ? targetY : 0;
      x += (goalX - x) * (animated ? ease : 1);
      y += (goalY - y) * (animated ? ease : 1);
      stamp=now;
      const blink = Math.max(0, 1-Math.abs((t%4.6)-3.6)/.112);
      paint(model(identity,{ mode,t,side,gazeX:x,gazeY:y,stride,blink }));
      if (animated) {
        const active = step<1 || Math.abs(goalX-x)>.02 || Math.abs(goalY-y)>.02 ||
            mode==="greet" || mode==="drag" || Math.abs((t%4.6)-3.6) < .26;
        schedule(active ? 30 : mode==="rest" ? 240 : 112);
      }
    }
    const refresh = () => schedule(0);
    wake.current=refresh;
    window.addEventListener("pointermove",pointer,{passive:true});
    document.documentElement.addEventListener("pointerleave",leave);
    document.addEventListener("visibilitychange",refresh);
    reduced.addEventListener("change",refresh);
    draw();
    const observer=new IntersectionObserver(entries=>{
      visible=entries[0]?.isIntersecting??true;
      if(visible)refresh();else {clearTimeout(timer);cancelAnimationFrame(frame)}
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointermove",pointer);
      document.documentElement.removeEventListener("pointerleave",leave);
      document.removeEventListener("visibilitychange",refresh);
      reduced.removeEventListener("change",refresh);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <canvas width={320} height={400} className="pf-bean-3d" data-mode={props.mode} ref={canvasRef} aria-hidden="true" />;
}, (a,b) => a.mode===b.mode && a.faceRight===b.faceRight &&
  (a.identity===b.identity || JSON.stringify(a.identity)===JSON.stringify(b.identity)));

