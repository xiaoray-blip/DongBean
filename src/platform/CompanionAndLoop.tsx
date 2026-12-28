import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Mark, type MarkName } from "./Valley";
import { Companion3D } from "./Companion3D";
import {
  colors,
  eyes,
  personalities,
  type Identity
} from "../lib/identity";
import type {
  AdoptedPersonalRule,
  EnvironmentSpec,
  MaterialTone,
  PositiveLoopTrial,
  RhythmMode
} from "./protocol";

export type CompanionPosture = "idle" | "reading-quietly" | "resting" | "collaborating";

/* ==================== 1. 以人为主体的正循环：非模态验证微签 ==================== */
export function PositiveLoopTrialBar({
  trial,
  onSelectScope,
  onAdopt,
  onRollback,
  onDismissWithoutConsent
}: {
  trial: PositiveLoopTrial;
  onSelectScope: (scopeKey: string) => void;
  onAdopt: () => void;
  onRollback: () => void;
  onDismissWithoutConsent: () => void;
}) {
  return (
    <div className="pf-trial-bar" role="region" aria-label="试用反馈">
      <div className="pf-trial-info">
        <span className="pf-trial-pill">试用中</span>
        <strong>{trial.title}</strong>
        <span className="pf-trial-q">{trial.question}</span>
      </div>

      <div className="pf-trial-actions">
        <label className="pf-scope-select">
          保存到
          <select
            value={trial.selectedScopeKey}
            onChange={(e) => onSelectScope(e.target.value)}
            aria-label="确定保存范围"
          >
            {trial.scopeOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="pf-btn-primary" onClick={onAdopt}>
          认可并在该范围保留
        </button>
        <button type="button" className="pf-btn-rollback" onClick={onRollback}>
          恢复原样
        </button>
        <button
          type="button"
          className="pf-text-btn"
          title="仅在本次会话中使用，不会保存这次偏好"
          onClick={onDismissWithoutConsent}
        >
          仅本次使用
        </button>
      </div>
    </div>
  );
}

/* ==================== 2. 方案 B：可栖息在环境里的具身角色 (EmbodiedCompanion) ==================== */
type Perch = { right: number; bottom: number };
type AvatarSize = { width: number; height: number };
const sizeOptions = [
  { id: "small", label: "小", width: 112, height: 140 },
  { id: "medium", label: "中", width: 144, height: 180 },
  { id: "large", label: "大", width: 208, height: 260 }
] as const;
// 沿用已有个性化档案的字段和值，以豆精灵的造型呈现。
const shellColors = { jade: "奶油白", rose: "蜜桃粉", mist: "云雾紫", gold: "杏仁黄" } satisfies Record<Identity["hair"], string>;
const sprouts = { cascade: "双叶", bob: "小芽", twin: "四叶草", silk: "弯叶" } satisfies Record<Identity["hairstyle"], string>;
const outfits = { cape: "斜挎包", classic: "领结", hood: "连帽衫", scarf: "围巾" } satisfies Record<Identity["coat"], string>;
const ornaments = { star: "星星", leaf: "嫩叶", bloom: "小花", none: "无" } satisfies Record<Identity["pin"], string>;
const sizeKey = "dongbean_platform_companion_size_v1";
const gutter = 10;

export const restIntent = /只想放松|别催我|安静|别打扰|休息/i;
export const proposalIntent = /切.*软件.*麻烦|切换.*麻烦|打开这么多软件|重新设计.*环境|生成.*(?:工作区|环境|方案)|搭建.*实验台/i;

function loadSize() {
  try {
    const saved = localStorage.getItem(sizeKey);
    return sizeOptions.find(option => option.id === saved) ?? sizeOptions[1];
  } catch {
    return sizeOptions[1];
  }
}

function fitAvatar(size: AvatarSize): AvatarSize {
  const scale = Math.min(1, (innerWidth - 2 * gutter) / size.width, (innerHeight - 2 * gutter) / size.height);
  return { width: Math.max(1, Math.floor(size.width * scale)), height: Math.max(1, Math.floor(size.height * scale)) };
}

function fitPerch(pos: Perch, avatarSize: AvatarSize) {
  return {
    right: Math.max(gutter, Math.min(innerWidth - avatarSize.width - gutter, pos.right)),
    bottom: Math.max(gutter, Math.min(innerHeight - avatarSize.height - gutter, pos.bottom))
  };
}

// 面板独立于角色定位。小窗口优先上下展开，保证关闭、隐藏和输入始终可达。
function fitPopover(pos: Perch, width: number, preferLeft: boolean, avatarSize: AvatarSize) {
  const { right, bottom } = pos;
  const left = innerWidth - right - avatarSize.width;
  const top = innerHeight - bottom - avatarSize.height;
  const room = width + 2 * gutter;
  if (left >= room || right >= room) {
    const onLeft = left >= room && (preferLeft || right < room);
    return {
      width,
      right: onLeft ? avatarSize.width + gutter : -width - gutter,
      bottom: Math.min(0, innerHeight - gutter - Math.min(390, innerHeight - 2 * gutter) - bottom),
      maxHeight: Math.min(innerHeight - 2 * gutter, Math.max(390, top + avatarSize.height - gutter))
    };
  }
  if (Math.max(top, bottom) < 252 + 2 * gutter) {
    return { width, right: (innerWidth - width) / 2 - right, bottom: gutter - bottom, maxHeight: innerHeight - 2 * gutter };
  }
  return {
    width,
    right: Math.min(0, left + avatarSize.width - width - gutter),
    ...(top > bottom ? { bottom: avatarSize.height + gutter } : { top: avatarSize.height + gutter }),
    maxHeight: Math.max(top, bottom) - 2 * gutter
  };
}

export function EmbodiedCompanion({
  alias,
  currentEnv,
  identity,
  posture,
  rhythm,
  companionQuiet,
  companionHidden,
  busy,
  lastReply,
  autoAdaptLook,
  visitingComponentId,
  homePerch,
  onMoveHomePerch,
  onReturnToCorner,
  onToggleAutoAdaptLook,
  onSendIntent,
  onUpdateIdentity,
  onUpdateAlias,
  onToggleHidden,
  onSetRhythm,
  onToggleDemoRecording,
  demoRecording
}: {
  alias: string;
  currentEnv?: EnvironmentSpec;
  identity: Identity;
  posture: CompanionPosture;
  rhythm: RhythmMode;
  companionQuiet: boolean;
  companionHidden: boolean;
  busy: boolean;
  lastReply: string;
  autoAdaptLook: boolean;
  visitingComponentId: string | null;
  homePerch: { right: number; bottom: number };
  onMoveHomePerch: (next: { right: number; bottom: number }) => void;
  onReturnToCorner: () => void;
  onToggleAutoAdaptLook: () => void;
  onSendIntent: (text: string) => void;
  onUpdateIdentity: (patch: Partial<Identity>) => void;
  onUpdateAlias: (next: string) => void;
  onToggleHidden: () => void;
  onSetRhythm: (mode: RhythmMode) => void;
  onToggleDemoRecording: () => void;
  demoRecording: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [more, setMore] = useState(false);
  const composer = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [visitCoords, setVisitCoords] = useState<(Perch & { faceRight: boolean }) | null>(null);
  const [dragging, setDragging] = useState(false);
  const [size, setSize] = useState(loadSize);
  const [avatarSize, setAvatarSize] = useState(() => fitAvatar(size));
  const stage = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Perch } | null>(null);
  const dragMovedRef = useRef(false);

  useLayoutEffect(() => {
    const onResize = () => setAvatarSize(fitAvatar(size));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [size]);

  useLayoutEffect(() => {
    if (!open) {
      setCustomizing(false);
      setMore(false);
    } else if (!customizing && window.matchMedia("(pointer: fine)").matches) {
      composer.current?.focus({ preventScroll: true });
    }
  }, [open, customizing]);
  useEffect(() => {
    if (!open) return;
    const onOutside = (e: globalThis.PointerEvent) => {
      if (!stage.current?.contains(e.target as Node)) setOpen(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) {
        setOpen(false);
        figure.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (visitingComponentId || companionHidden) {
      setOpen(false);
      setCustomizing(false);
    }
  }, [visitingComponentId, companionHidden]);

  // 优先站在组件外侧，避免挡住刚生成的工具。分屏调整、滚动时同步定位。
  useLayoutEffect(() => {
    if (!visitingComponentId || companionHidden) {
      setVisitCoords(null);
      return;
    }
    const el = document.querySelector<HTMLElement>(
      `[data-component-id="${CSS.escape(visitingComponentId)}"]`
    );
    if (!el) {
      setVisitCoords(null);
      return;
    }
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        setVisitCoords(null);
        return;
      }
      const faceRight = rect.left >= avatarSize.width + 2 * gutter;
      const nextRight = faceRight
        ? innerWidth - rect.left + gutter
        : innerWidth - rect.right >= avatarSize.width + 2 * gutter
          ? innerWidth - rect.right - avatarSize.width - gutter
          : innerWidth - rect.right + gutter;
      const next = fitPerch({
        right: Math.round(nextRight),
        bottom: Math.round(innerHeight - rect.top - (rect.height + avatarSize.height) / 2)
      }, avatarSize);
      setVisitCoords({ ...next, faceRight });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [visitingComponentId, companionHidden, avatarSize]);

  if (companionHidden) {
    return (
      <button
        type="button"
        className="pf-bean-hidden-dot"
        title={`重新显示${alias}，隐藏期间原有功能仍可使用`}
        onClick={onToggleHidden}
      >
        ● 唤出{alias}
      </button>
    );
  }

  const activePos = fitPerch(visitCoords || homePerch, avatarSize);
  const onLeft = activePos.right + avatarSize.width / 2 > innerWidth / 2;
  const faceRight = visitCoords?.faceRight ?? onLeft;
  const popup = (width: number) =>
    fitPopover(activePos, Math.min(width, innerWidth - 2 * gutter), visitCoords?.faceRight ?? !onLeft, avatarSize);
  const isReading = posture === "reading-quietly" && !open && !visitCoords;
  const isResting = (posture === "resting" || companionQuiet) && !open && !visitCoords;
  const isVisiting = Boolean(visitCoords);
  const mode = isResting ? "rest" : isReading ? "read" : isVisiting ? "point"
    : dragging ? "drag" : open ? "greet" : busy ? "think" : "idle";

  const postureCaption = isVisiting
    ? "在这里帮你"
    : isResting
      ? "安静小憩中"
      : isReading
        ? "正在看书"
        : demoRecording
          ? "示范进行中"
          : "在桌角陪你";

  const greeting = demoRecording ? "你来操作，我会记下步骤。结束后可以逐步检查。"
    : companionQuiet ? "我在这里。有事随时叫我。"
    : currentEnv?.components["comp-paper-main"] ? "想试算公式，还是对照两份资料？"
    : currentEnv?.id === "env-free-creative" ? "想做个什么小工具？"
    : currentEnv?.id === "env-entertainment" ? "今天想怎么放松？"
    : "想一起做点什么？";
  const modeLabel = { work: "工作", study: "学习", rest: "休息", auto: "自动" }[rhythm];
  function sendExample(text: string) {
    setOpen(false);
    onSendIntent(text);
  }

  function handlePerchDragStart(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    dragMovedRef.current = false;
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = {
      id: e.pointerId, x: e.clientX, y: e.clientY,
      start: { right: innerWidth - rect.right, bottom: innerHeight - rect.bottom }
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePerchMove(e: PointerEvent<HTMLButtonElement>) {
    const action = drag.current;
    if (!action || action.id !== e.pointerId) return;
    const dx = e.clientX - action.x;
    const dy = e.clientY - action.y;
    if (!dragMovedRef.current) {
      if (Math.hypot(dx, dy) <= 5) return;
      dragMovedRef.current = true;
      setDragging(true);
      setOpen(false);
      if (isVisiting) onReturnToCorner();
    }
    onMoveHomePerch(fitPerch({ right: action.start.right - dx, bottom: action.start.bottom - dy }, avatarSize));
  }

  function handlePerchRelease(e: PointerEvent<HTMLButtonElement>) {
    if (e.pointerId !== drag.current?.id) return;
    drag.current = null;
    setDragging(false);
  }

  return (
    <div
      ref={stage}
      className={
        "pf-embodied-stage" +
        (open ? " is-open" : "") +
        (isVisiting ? " is-visiting" : "") +
        (faceRight ? " faces-right" : "") +
        (dragging ? " is-dragging" : "") +
        ` posture-${posture}`
      }
      style={{ ...activePos, ...avatarSize }}
      data-motion={identity.motion}
      data-mode={mode}
      data-size={size.id}
    >
      {/* 协作走向组件时的轻巧随行气泡（不打开大面板也能看到咚豆指出的重点） */}
      {!open && isVisiting && lastReply && (
        <div className="pf-visit-speech" style={popup(230)} role="status">
          <p>{lastReply}</p>
          <div className="pf-row-between">
            <button type="button" className="pf-text-btn" onClick={() => setOpen(true)}>
              继续聊
            </button>
            <button type="button" className="pf-text-btn" onClick={onReturnToCorner}>
              回到原位
            </button>
          </div>
        </div>
      )}

      {/* 展开的协同与定制面板 */}
      {open && (
        <section className="pf-companion-panel" style={popup(404)} aria-label={`和${alias}聊天`} data-view={customizing ? "look" : "chat"}>
          <header className="pf-comp-head">
            <div className="pf-row-gap">
              <span className="pf-comp-indicator" aria-hidden="true" />
              <strong title={alias}>{alias}</strong>
            </div>
            <div className="pf-row-gap">
              <button
                type="button"
                className="pf-text-btn"
                aria-pressed={customizing}
                onClick={() => setCustomizing((c) => !c)}
              >
                <Mark name={customizing ? "back" : "art"} n={15} />{customizing ? "返回协同" : "外观与性格"}
              </button>
              <button
                type="button"
                className="pf-text-btn"
                title="只隐藏形象。点击角落的唤出按钮即可恢复。"
                onClick={() => {
                  setOpen(false);
                  setCustomizing(false);
                  if (isVisiting) onReturnToCorner();
                  onToggleHidden();
                }}
              >
                隐藏形象
              </button>
              <button type="button" className="pf-text-btn pf-comp-close" title="收起 (Esc)" onClick={() => { setOpen(false); figure.current?.focus(); }}>
                <Mark name="close" n={16} /><span>收起</span>
              </button>
            </div>
          </header>

          {customizing ? (
            <div className="pf-comp-custom">
              <div className="pf-row-between">
                <label className="pf-check-row">
                  <input
                    type="checkbox"
                    checked={autoAdaptLook}
                    onChange={onToggleAutoAdaptLook}
                  />
                  <span>切换环境时自动换装</span>
                </label>
              </div>
              <div className="pf-size-control">
                <span>形象大小</span>
                <div className="pf-seg-switch" role="group" aria-label="形象大小">
                  {sizeOptions.map(option => (
                    <button
                      type="button"
                      key={option.id}
                      className={option.id === size.id ? "active" : ""}
                      aria-pressed={option.id === size.id}
                      title={`${option.width} × ${option.height}`}
                      onClick={() => {
                        setSize(option);
                        try { localStorage.setItem(sizeKey, option.id); }
                        catch { /* 本地存储不可用时，仍允许本轮切换大小。 */ }
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pf-custom-grid">
                <label>
                  称呼
                  <input
                    value={alias}
                    maxLength={18}
                    onChange={(e) => onUpdateAlias(e.target.value)}
                  />
                </label>
                <label>
                  性格
                  <select
                    value={identity.personality}
                    onChange={(e) => onUpdateIdentity({ personality: e.target.value as Identity["personality"] })}
                  >
                    {Object.entries(personalities).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v[0]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  穿搭
                  <select
                    value={identity.coat}
                    onChange={(e) => onUpdateIdentity({ coat: e.target.value as Identity["coat"] })}
                  >
                    {Object.entries(outfits).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  配饰颜色
                  <select
                    value={identity.color}
                    onChange={(e) => onUpdateIdentity({ color: e.target.value as Identity["color"] })}
                  >
                    {Object.entries(colors).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v[0]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  顶芽
                  <select
                    value={identity.hairstyle}
                    onChange={(e) => onUpdateIdentity({ hairstyle: e.target.value as Identity["hairstyle"] })}
                  >
                    {Object.entries(sprouts).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  豆壳颜色
                  <select
                    value={identity.hair}
                    onChange={(e) => onUpdateIdentity({ hair: e.target.value as Identity["hair"] })}
                  >
                    {Object.entries(shellColors).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  眼睛
                  <select
                    value={identity.eyes}
                    onChange={(e) => onUpdateIdentity({ eyes: e.target.value as Identity["eyes"] })}
                  >
                    {Object.entries(eyes).map(([k, v]) => (
                      <option key={k} value={k}>{v[0]}</option>
                    ))}
                  </select>
                </label>
                <label>
                  装饰
                  <select
                    value={identity.pin}
                    onChange={(e) => onUpdateIdentity({ pin: e.target.value as Identity["pin"] })}
                  >
                    {Object.entries(ornaments).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
              </div>
              <small className="pf-muted-tag">
                拖动{alias}可以换位置。手动更改外观会关闭自动换装。
              </small>
            </div>
          ) : (
            <>
              <p className="pf-comp-reply" aria-live="polite">
                {busy ? "我在想，稍等一下…" : lastReply || greeting}
              </p>
              <form
                className="pf-comp-input-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = input.trim();
                  if (!text || busy) return;
                  if (restIntent.test(text) || proposalIntent.test(text)) setOpen(false);
                  onSendIntent(text);
                  setInput("");
                }}
              >
                <input
                  ref={composer}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="问个问题，或说说你想做的事"
                  aria-label={`和${alias}聊天`}
                />
                <button type="submit" disabled={busy || !input.trim()}>
                  发送<Mark name="send" n={15} />
                </button>
              </form>
              <div className="pf-comp-quick-examples" aria-label="快捷请求">
                <button type="button" onClick={() => sendExample("我只想放松，今晚别催我。")}>
                  <Mark name="leaf" n={15} />我只想放松
                </button>
                <button type="button" onClick={() => sendExample("打开这么多软件来回切换太麻烦了。")}>
                  <Mark name="grid" n={15} />切软件太麻烦
                </button>
              </div>
              <div className="pf-comp-tools">
                <button type="button" className="pf-text-btn" aria-expanded={more}
                  onClick={() => setMore(!more)}>
                  <Mark name="tune" n={15} />{more ? "收起选项" : "更多操作"}
                  {!more && <small>{modeLabel}</small>}<Mark name="right" n={14} />
                </button>
                <div className="pf-rhythm-pills">
                  <button type="button" className={demoRecording ? "active" : ""}
                    aria-pressed={demoRecording}
                    title="在当前工作区示范操作，结束后可检查并保存步骤"
                    onClick={() => { onToggleDemoRecording(); if (!demoRecording) setOpen(false); }}>
                    <Mark name="workflow" n={15} />{demoRecording ? "结束示范" : "示范教学"}
                  </button>
                </div>
              </div>
              <div className="pf-comp-more" hidden={!more}>
                <div className="pf-rhythm-pills" role="group" aria-label="陪伴方式">
                  <span>陪伴方式</span>
                  {([["work", "工作"], ["study", "学习"], ["rest", "休息"]] as const).map(([key, label]) => (
                    <button key={key} type="button" aria-pressed={rhythm === key}
                      className={rhythm === key ? "active" : ""}
                      onClick={() => { onSetRhythm(key); if (key === "rest") setOpen(false); }}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="pf-comp-quick-examples" role="group" aria-label="资料对照示例">
                  <span>资料对照示例</span>
                  <button type="button" onClick={() => sendExample("帮我指一下资料里用时公式在哪一段")}>
                    指出用时公式
                  </button>
                  <button type="button" onClick={() => sendExample("帮我把图表移到资料旁边")}>
                    把图表移到资料旁边
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* 面板和拖动由宿主管理，动作和表情交给 3D 角色。 */}
      <button
        type="button"
        ref={figure}
        className="pf-habitat-figure"
        aria-expanded={open}
        onPointerDown={handlePerchDragStart}
        onPointerMove={handlePerchMove}
        onPointerUp={handlePerchRelease}
        onPointerCancel={handlePerchRelease}
        onLostPointerCapture={handlePerchRelease}
        onClick={(event) => {
          if (event.detail && dragMovedRef.current) return;
          setOpen((o) => !o);
        }}
        aria-label={open ? `收起${alias}面板` : `与${alias}互动（可按住拖动位置）`}
        title={`${alias} · ${postureCaption}（点击互动，按住可拖动到任意角落）`}
      >
        <span className="pf-figure-illust" aria-hidden="true">
          <Companion3D identity={identity} mode={mode} faceRight={faceRight} />
        </span>
        <span className="pf-habitat-label">
          <b>{alias}</b>
          <small>{postureCaption}</small>
        </span>
      </button>
    </div>
  );
}

const environments: Record<string, [MarkName, string]> = {
  "env-minimal-start": ["home", "搜索、打开文件，或从头开始"],
  "env-example-workspace": ["paper", "对照资料，试算公式，查看进阶代码"],
  "env-free-creative": ["art", "自由摆放画布、参考图和工具"],
  "env-entertainment": ["game", "全屏观看或玩游戏"]
};
const tones = { porcelain: "白瓷", paper: "纸张", obsidian: "暗色" } satisfies Record<MaterialTone,string>;

export function SovereigntyDrawer({
  open,
  onModels,
  currentEnv,
  savedEnvs,
  versionHistory,
  adoptedRules,
  onClose,
  onSwitchEnv,
  onRemoveEnv,
  onChangeTone,
  onToggleMuscleLock,
  onRestoreVersion,
  onForgetRule,
  onForgetAllRules,
  onEmergencyStop
}: {
  open: boolean;
  onModels: () => void;
  currentEnv: EnvironmentSpec;
  savedEnvs: EnvironmentSpec[];
  versionHistory: EnvironmentSpec[];
  adoptedRules: AdoptedPersonalRule[];
  onClose: () => void;
  onSwitchEnv: (env: EnvironmentSpec) => void;
  onRemoveEnv?: (id: string) => void;
  onChangeTone: (tone: MaterialTone) => void;
  onToggleMuscleLock: () => void;
  onRestoreVersion: (snapshot: EnvironmentSpec) => void;
  onForgetRule: (ruleId: string) => void;
  onForgetAllRules: () => void;
  onEmergencyStop: () => void;
}) {
  const drawer = useRef<HTMLElement>(null);
  const [search, setSearch] = useState("");
  useLayoutEffect(() => {
    if (!open) {
      setSearch("");
      return;
    }
    const prior = document.activeElement;
    drawer.current?.focus({ preventScroll: true });
    return () => {
      if (prior instanceof HTMLElement && prior.isConnected) prior.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  const term = search.trim().toLowerCase();
  const matching = savedEnvs.filter(env =>
    [env.name, env.description, environments[env.id]?.[1]].join(" ").toLowerCase().includes(term)
  );

  return (
    <div className="pf-drawer-backdrop" onClick={onClose}>
      <aside
        ref={drawer}
        className="pf-sovereignty-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="我的环境"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={e => {
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key !== "Tab") return;
          const focusable = [...e.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled,summary")]
            .filter(el => el.getClientRects().length);
          const first = focusable[0], last = focusable.at(-1);
          if (!first || !last) return;
          if (e.shiftKey && (e.target === first || e.target === e.currentTarget)) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && e.target === last) {
            e.preventDefault();
            first.focus();
          }
        }}
      >
        <header className="pf-row-between">
          <div>
            <strong>我的环境</strong>
            <small className="pf-block-sub" title={currentEnv.name}>正在使用 · {currentEnv.name}</small>
          </div>
          <button type="button" className="pf-text-btn" onClick={onClose} title="关闭 (Esc)">
            关闭<Mark name="close" n={15}/>
          </button>
        </header>
        <div className="pf-drawer-scroll">
          <section className="pf-drawer-sec">
            <div className="pf-row-between">
              <div><h4>模型管理</h4><small className="pf-block-sub">全局模型与各引擎的独立设置</small></div>
              <button type="button" className="pf-text-btn pf-layout-toggle" onClick={onModels}>管理模型 <Mark name="cpu" n={15}/></button>
            </div>
          </section>
          <section className="pf-drawer-sec">
            <div className="pf-row-between">
              <h4>切换环境</h4>
              <button type="button" className="pf-text-btn pf-layout-toggle"
                aria-pressed={currentEnv.muscleMemoryLocked} onClick={onToggleMuscleLock}
                title={currentEnv.muscleMemoryLocked ? "当前布局已锁定，解锁后可拖动调整" : "锁定当前布局，防止误拖动"}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                  <rect x="5" y="10" width="14" height="11" rx="3"/>
                  <path d={currentEnv.muscleMemoryLocked ? "M8 10V7a4 4 0 0 1 8 0v3" : "M8 10V7a4 4 0 0 1 8 0"}/>
                </svg>
                {currentEnv.muscleMemoryLocked ? "解锁布局" : "锁定布局"}
              </button>
            </div>
            {(savedEnvs.length > 7 || search) && (
              <input type="search" className="pf-env-search" aria-label="查找环境" placeholder="查找环境"
                value={search} onChange={e => setSearch(e.target.value)} />
            )}
            <div className="pf-env-list">
              {matching.map(env => {
                const [icon, description] = environments[env.id] ?? ["grid",env.description];
                const saved = /^(saved|library|proposal)-/.test(env.id);
                return (
                  <div className="pf-saved-env-row" key={env.id}>
                    <button type="button" title={env.description}
                      className={"pf-env-item" + (env.id === currentEnv.id ? " active" : "")}
                      aria-current={env.id === currentEnv.id ? "true" : undefined}
                      onClick={() => { onSwitchEnv(env); onClose(); }}>
                      <i data-icon={icon}><Mark name={icon} n={19}/></i>
                      <span><b>{env.name}</b><small>{description}</small></span>
                    </button>
                    {onRemoveEnv && saved && (
                      <button type="button" className="pf-text-btn pf-remove-env"
                        aria-label={`删除保存的环境“${env.name}”`}
                        title="移除保存的副本和关联偏好，当前内容不变"
                        onClick={() => {
                          if (window.confirm(`删除“${env.name}”的保存副本和关联偏好？当前打开的内容将保留。`)) onRemoveEnv(env.id);
                        }}>删除</button>
                    )}
                  </div>
                );
              })}
              {!matching.length && <small className="pf-muted-tag">没有找到匹配的环境，试试其他关键词。</small>}
            </div>
          </section>
          <details className="pf-drawer-options">
            <summary><Mark name="art" n={18}/>界面颜色<small>{tones[currentEnv.tone]}</small><Mark name="right" n={16}/></summary>
            <div className="pf-drawer-sec">
              <div className="pf-seg-switch" role="group" aria-label="界面颜色">
                {(Object.keys(tones) as MaterialTone[]).map(tone => (
                  <button key={tone} type="button" className={currentEnv.tone === tone ? "active" : ""}
                    data-tone={tone} aria-pressed={currentEnv.tone === tone}
                    onClick={() => onChangeTone(tone)}>{tones[tone]}</button>
                ))}
              </div>
            </div>
          </details>

          <details className="pf-drawer-options">
            <summary><Mark name="refresh" n={18}/>恢复之前的版本<small>{versionHistory.length}</small><Mark name="right" n={16}/></summary>
            <div className="pf-ver-list">
              {!versionHistory.length && <small className="pf-muted-tag">本次还没有可以恢复的版本。</small>}
              {versionHistory.map((snap, i) => (
                <div key={snap.updatedAt + "-" + i} className="pf-row-between pf-ver-row">
                  <span>{snap.name} · 第 {snap.revision} 版</span>
                  <button type="button" onClick={() => { onRestoreVersion(snap); onClose(); }}>恢复此版</button>
                </div>
              ))}
            </div>
          </details>

          <details className="pf-drawer-options">
            <summary><Mark name="tune" n={18}/>已保存的习惯<small>{adoptedRules.length}</small><Mark name="right" n={16}/></summary>
            <div className="pf-ver-list">
              <small className="pf-muted-tag">
                {adoptedRules.length ? "忘记习惯后，保存的环境仍然保留。" : "你在试用后选择保留的习惯会显示在这里。"}
              </small>
              {adoptedRules.map(r => (
                <div key={r.id} className="pf-row-between pf-ver-row">
                  <span><b>{r.title}</b><small className="pf-block-sub">{r.scopeLabel}</small></span>
                  <button type="button" onClick={() => onForgetRule(r.id)}>忘记</button>
                </div>
              ))}
              {adoptedRules.length > 0 && (
                <button type="button" className="pf-text-btn pf-clear-rules" onClick={() => {
                  if (window.confirm("忘记全部已保存的习惯？你保存的环境不会被删除。")) onForgetAllRules();
                }}>全部忘记</button>
              )}
            </div>
          </details>
        </div>
        <footer className="pf-drawer-footer">
          <button type="button" className="pf-btn-danger" onClick={onEmergencyStop}>
            停止任务并撤销本次授权<kbd>Ctrl + Shift + X</kbd>
          </button>
        </footer>
      </aside>
    </div>
  );
}
