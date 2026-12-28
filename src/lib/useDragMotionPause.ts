import { useEffect } from "react";

export const UI_DRAGGING_CLASS = "ui-dragging";
export const UI_SCROLLING_CLASS = "ui-scrolling";

export function isUiDragging(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains(UI_DRAGGING_CLASS)
  );
}

export function isUiScrolling(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains(UI_SCROLLING_CLASS)
  );
}

/** 拖动或滚动时（仅用于暂停装饰动画，勿用于跳过重逻辑） */
export function isUiMotionPaused(): boolean {
  return isUiDragging() || isUiScrolling();
}

/** 在指定区域按下鼠标时暂停动画（窗口拖动、标题栏拖拽） */
export function useDragMotionPause(dragSelector: string) {
  useEffect(() => {
    const onDown = (e: Event) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest(dragSelector)) {
        document.documentElement.classList.add(UI_DRAGGING_CLASS);
      }
    };
    const clear = () => document.documentElement.classList.remove(UI_DRAGGING_CLASS);
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      onDown(e);
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("mouseup", clear, true);
    window.addEventListener("pointerup", clear, true);
    window.addEventListener("pointercancel", clear, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("mouseup", clear, true);
      window.removeEventListener("pointerup", clear, true);
      window.removeEventListener("pointercancel", clear, true);
      window.removeEventListener("blur", clear);
      clear();
    };
  }, [dragSelector]);
}

/**
 * 主界面滚动时短暂暂停宠物动画。桌面小窗无宠物动画，不挂载监听。
 */
export function useScrollMotionPause(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    if (typeof document === "undefined") return;
    if (document.documentElement.classList.contains("widget-surface")) return;

    let timer: number | undefined;
    let scrollActive = false;

    const endScroll = () => {
      scrollActive = false;
      document.documentElement.classList.remove(UI_SCROLLING_CLASS);
      timer = undefined;
    };

    const onScroll = (e: Event) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.closest(".scroll-region-y")) return;

      if (!scrollActive) {
        scrollActive = true;
        document.documentElement.classList.add(UI_SCROLLING_CLASS);
      }
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(endScroll, 200);
    };

    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      if (timer !== undefined) window.clearTimeout(timer);
      endScroll();
    };
  }, [enabled]);
}
