import { useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from "react";
import type {
  ComponentInstance,
  FreeCardPosition,
  LayoutNode,
  SplitLayoutNode,
  SwipeLayoutNode,
  TypedDragPayload
} from "./protocol";

export type DockZone = "left" | "right" | "top" | "bottom" | "center";

type DynamicLayoutProps = {
  node: LayoutNode;
  components: Record<string, ComponentInstance>;
  locked: boolean;
  focusedComponentId: string;
  onFocusComponent: (id: string) => void;
  onUpdateNode: (nodeId: string, updater: (prev: LayoutNode) => LayoutNode) => void;
  onSwipeActiveChange: (swipeNodeId: string, nextIndex: number, activeComponentId: string) => void;
  onDropOnSlot: (
    targetComponentId: string,
    zone: DockZone,
    payload: TypedDragPayload | null,
    nativeFiles: File[]
  ) => void;
  renderComponent: (instance: ComponentInstance, context: { isPinned?: boolean; inFreeCanvas?: boolean }) => ReactNode;
};

export function readDragPayload(e: DragEvent): TypedDragPayload | null {
  try {
    const raw = e.dataTransfer.getData("application/x-dongbean-payload");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TypedDragPayload;
    return parsed && typeof parsed.kind === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function writeDragPayload(e: DragEvent, payload: TypedDragPayload) {
  e.dataTransfer.effectAllowed = "copyMove";
  e.dataTransfer.setData("application/x-dongbean-payload", JSON.stringify(payload));
  e.dataTransfer.setData("text/plain", payload.title);
}

function computeDockZone(e: DragEvent<HTMLDivElement>, allowEdgeSplit: boolean): DockZone {
  if (!allowEdgeSplit) return "center";
  const rect = e.currentTarget.getBoundingClientRect();
  const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
  const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
  const margin = 0.15;
  if (rx < margin) return "left";
  if (rx > 1 - margin) return "right";
  if (ry < margin) return "top";
  if (ry > 1 - margin) return "bottom";
  return "center";
}

function SlotFrame({
  instance,
  isPinned,
  inFreeCanvas,
  focused,
  locked,
  onFocus,
  onDropOnSlot,
  children
}: {
  instance: ComponentInstance;
  isPinned?: boolean;
  inFreeCanvas?: boolean;
  focused: boolean;
  locked: boolean;
  onFocus: () => void;
  onDropOnSlot: DynamicLayoutProps["onDropOnSlot"];
  children: ReactNode;
}) {
  const [hoverZone, setHoverZone] = useState<DockZone | null>(null);

  return (
    <div
      className={
        "pf-slot" +
        (focused ? " is-focused" : "") +
        (isPinned ? " is-pinned" : "") +
        (hoverZone ? ` drop-${hoverZone}` : "")
      }
      data-component-id={instance.id}
      data-component-kind={instance.kind}
      onPointerDown={onFocus}
      onDragOver={(e) => {
        e.preventDefault();
        const allowSplit = !locked && !inFreeCanvas && instance.kind !== "omni-start";
        setHoverZone(computeDockZone(e, allowSplit));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHoverZone(null);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const zone = computeDockZone(e, !locked && !inFreeCanvas && instance.kind !== "omni-start");
        setHoverZone(null);
        const payload = readDragPayload(e);
        const files = Array.from(e.dataTransfer.files || []);
        onDropOnSlot(instance.id, zone, payload, files);
      }}
    >
      {children}
      {hoverZone && hoverZone !== "center" && (
        <div className={`pf-dock-preview pf-dock-${hoverZone}`} aria-hidden="true">
          <span>在此处分屏组合</span>
        </div>
      )}
    </div>
  );
}

function SplitContainer({
  node,
  props
}: {
  node: SplitLayoutNode;
  props: DynamicLayoutProps;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const isHoriz = node.direction === "horizontal";

  function startResize(e: PointerEvent<HTMLDivElement>) {
    if (props.locked) return;
    e.preventDefault();
    e.stopPropagation();
    const el = containerRef.current;
    if (!el) return;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setDragging(true);

    const onMove = (ev: globalThis.PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const raw = isHoriz
        ? (ev.clientX - rect.left) / Math.max(1, rect.width)
        : (ev.clientY - rect.top) / Math.max(1, rect.height);
      const clamped = Math.max(0.18, Math.min(0.82, Number(raw.toFixed(3))));
      props.onUpdateNode(node.id, (prev) =>
        prev.type === "split" ? { ...prev, ratio: clamped } : prev
      );
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  const firstPct = `${(node.ratio * 100).toFixed(1)}%`;
  const secondPct = `${((1 - node.ratio) * 100).toFixed(1)}%`;

  return (
    <div
      ref={containerRef}
      className={`pf-split pf-split-${node.direction}` + (dragging ? " is-resizing" : "")}
      style={
        isHoriz
          ? { gridTemplateColumns: `${firstPct} 5px calc(${secondPct} - 5px)` }
          : { gridTemplateRows: `${firstPct} 5px calc(${secondPct} - 5px)` }
      }
    >
      <div className="pf-split-pane">
        {node.first.type === "single" && (
          <button
            type="button"
            className={"pf-pin-toggle" + (node.pinnedFirst ? " active" : "")}
            title={node.pinnedFirst ? "已固定此侧内容（方便另一侧独立刷动）" : "固定此侧内容作为参照"}
            onClick={() =>
              props.onUpdateNode(node.id, (prev) =>
                prev.type === "split" ? { ...prev, pinnedFirst: !prev.pinnedFirst } : prev
              )
            }
          >
            {node.pinnedFirst ? "已固定参照" : "固定"}
          </button>
        )}
        <DynamicLayout {...props} node={node.first} />
      </div>

      <div
        role="separator"
        aria-orientation={isHoriz ? "vertical" : "horizontal"}
        title={props.locked ? "界面已开启稳态锁定（保护肌肉记忆）" : "拖动调整分屏比例"}
        className={"pf-splitter" + (props.locked ? " is-locked" : "")}
        onPointerDown={startResize}
      />

      <div className="pf-split-pane">
        <DynamicLayout {...props} node={node.second} />
      </div>
    </div>
  );
}

function SwipeContainer({
  node,
  props
}: {
  node: SwipeLayoutNode;
  props: DynamicLayoutProps;
}) {
  const total = node.itemIds.length;
  const idx = Math.max(0, Math.min(total - 1, node.activeIndex));
  const activeId = node.itemIds[idx];
  const activeInstance = props.components[activeId];
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const wheelAt = useRef(0);
  function go(delta: number) {
    if (total <= 1) return;
    const next = (idx + delta + total) % total;
    const nextCompId = node.itemIds[next];
    props.onUpdateNode(node.id, (prev) =>
      prev.type === "swipe" ? { ...prev, activeIndex: next } : prev
    );
    props.onSwipeActiveChange(node.id, next, nextCompId);
  }

  if (!activeInstance) {
    return <div className="pf-empty-slot">未找到可刷动的组件项</div>;
  }

  return (
    <div
      className="pf-swipe-deck"
      onKeyDown={(e) => {
        if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowDown")) {
          e.preventDefault();
          go(1);
        } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowUp")) {
          e.preventDefault();
          go(-1);
        }
      }}
    >
      <div
        className="pf-swipe-bar"
        title="可左右拖动此栏、滚轮滑动或点击箭头刷动切换不同方案"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > 16 || Math.abs(e.deltaX) > 16) {
            if (Date.now() - wheelAt.current < 260) return;
            wheelAt.current = Date.now();
            go((e.deltaY || e.deltaX) > 0 ? 1 : -1);
          }
        }}
        onPointerDown={(e) => {
          if ((e.target as Element).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStartRef.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          const s = dragStartRef.current;
          dragStartRef.current = null;
          if (!s) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (Math.abs(dx) > 36) go(dx < 0 ? 1 : -1);
          else if (Math.abs(dy) > 36) go(dy < 0 ? 1 : -1);
        }}
      >
        <button
          type="button"
          className="pf-swipe-arrow"
          aria-label="上一个方案"
          onClick={() => go(-1)}
        >
          ‹
        </button>

        <div className="pf-swipe-meta">
          <span className="pf-swipe-title">{activeInstance.title}</span>
          <span className="pf-swipe-dots" role="tablist" aria-label={node.label || "刷动切换"}>
            {node.itemIds.map((itemId, i) => (
              <button
                key={itemId}
                type="button"
                role="tab"
                aria-selected={i === idx}
                aria-label={`切换到第 ${i + 1} 项`}
                className={"pf-dot" + (i === idx ? " active" : "")}
                onClick={() => {
                  if (i !== idx) {
                    props.onUpdateNode(node.id, (prev) =>
                      prev.type === "swipe" ? { ...prev, activeIndex: i } : prev
                    );
                    props.onSwipeActiveChange(node.id, i, itemId);
                  }
                }}
              />
            ))}
          </span>
          {activeInstance.subtitle && (
            <span className="pf-swipe-badge">{activeInstance.subtitle}</span>
          )}
        </div>

        <button
          type="button"
          className="pf-swipe-arrow"
          aria-label="下一个方案"
          onClick={() => go(1)}
        >
          ›
        </button>
      </div>

      <div className="pf-swipe-body">
        <SlotFrame
          key={activeId}
          instance={activeInstance}
          focused={props.focusedComponentId === activeInstance.id}
          locked={props.locked}
          onFocus={() => props.onFocusComponent(activeInstance.id)}
          onDropOnSlot={props.onDropOnSlot}
        >
          {props.renderComponent(activeInstance, {})}
        </SlotFrame>
      </div>
    </div>
  );
}

function FreeCanvasContainer({
  cards,
  nodeId,
  props
}: {
  cards: FreeCardPosition[];
  nodeId: string;
  props: DynamicLayoutProps;
}) {
  const maxZRef = useRef(Math.max(10, ...cards.map((c) => c.z)));

  function bringToFront(componentId: string) {
    props.onFocusComponent(componentId);
    const nextZ = ++maxZRef.current;
    props.onUpdateNode(nodeId, (prev) =>
      prev.type === "free"
        ? {
            ...prev,
            cards: prev.cards.map((c) => (c.componentId === componentId ? { ...c, z: nextZ } : c))
          }
        : prev
    );
  }

  function startCardDrag(e: PointerEvent<HTMLDivElement>, card: FreeCardPosition, resize: boolean) {
    if (props.locked) return;
    if ((e.target as HTMLElement).closest("button,input,select,textarea")) return;
    e.preventDefault();
    e.stopPropagation();
    bringToFront(card.componentId);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...card };

    const onMove = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      props.onUpdateNode(nodeId, (prev) =>
        prev.type === "free"
          ? {
              ...prev,
              cards: prev.cards.map((c) =>
                c.componentId !== card.componentId
                  ? c
                  : resize
                    ? { ...c, w: Math.max(280, orig.w + dx), h: Math.max(200, orig.h + dy) }
                    : { ...c, x: Math.max(8, orig.x + dx), y: Math.max(8, orig.y + dy) }
              )
            }
          : prev
      );
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  return (
    <div
      className="pf-free-canvas"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files || []);
        const payload = readDragPayload(e);
        if (files.length || payload) {
          e.preventDefault();
          e.stopPropagation();
          props.onDropOnSlot(cards[0]?.componentId || "", "right", payload, files);
        }
      }}
    >
      {cards.map((card) => {
        const instance = props.components[card.componentId];
        if (!instance) return null;
        return (
          <div
            key={card.componentId}
            className={
              "pf-free-card" + (props.focusedComponentId === card.componentId ? " is-focused" : "")
            }
            style={{
              left: card.x,
              top: card.y,
              width: card.w,
              height: card.h,
              zIndex: card.z
            }}
            onPointerDown={() => bringToFront(card.componentId)}
          >
            <div
              className="pf-free-card-grip"
              onPointerDown={(e) => startCardDrag(e, card, false)}
            >
              <span>{instance.title}</span>
              <small>{props.locked ? "已锁定" : "拖动自由排布"}</small>
            </div>
            <div className="pf-free-card-content">
              <SlotFrame
                instance={instance}
                inFreeCanvas
                focused={props.focusedComponentId === instance.id}
                locked={props.locked}
                onFocus={() => props.onFocusComponent(instance.id)}
                onDropOnSlot={props.onDropOnSlot}
              >
                {props.renderComponent(instance, { inFreeCanvas: true })}
              </SlotFrame>
            </div>
            {!props.locked && (
              <div
                className="pf-free-resize-handle"
                title="拖动调整卡片大小"
                onPointerDown={(e) => startCardDrag(e, card, true)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function DynamicLayout(props: DynamicLayoutProps) {
  const { node } = props;

  if (node.type === "single") {
    const instance = props.components[node.componentId];
    if (!instance) return <div className="pf-empty-slot">组件未注册：{node.componentId}</div>;
    return (
      <SlotFrame
        key={instance.id}
        instance={instance}
        focused={props.focusedComponentId === instance.id}
        locked={props.locked}
        onFocus={() => props.onFocusComponent(instance.id)}
        onDropOnSlot={props.onDropOnSlot}
      >
        {props.renderComponent(instance, {})}
      </SlotFrame>
    );
  }

  if (node.type === "split") {
    return <SplitContainer node={node} props={props} />;
  }

  if (node.type === "swipe") {
    return <SwipeContainer node={node} props={props} />;
  }

  return <FreeCanvasContainer cards={node.cards} nodeId={node.id} props={props} />;
}
