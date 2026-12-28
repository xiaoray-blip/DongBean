import {useLayoutEffect, useRef, useState} from "react";
import type {DeskProps, DraftField, Drafts} from "./contracts";

type Action = () => void;
type Confirm = (description: string, action: Action) => void;

// One ledger per source. Save callbacks carry the ledger they started with,
// so a delayed download cannot mark a different document as saved.
function makeDrafts(confirm: Confirm) {
  let note: string | undefined;
  let clip: Blob | undefined;
  const changes = new Map<DraftField, symbol>();
  const edits: Drafts = {
    edit(field, dirty = true) {
      if (dirty) changes.set(field, Symbol());
      else changes.delete(field);
    },
    savedVersion() {
      const version = new Map(changes);
      return () => {
        for (const [field, stamp] of version) {
          if (changes.get(field) === stamp) changes.delete(field);
        }
      };
    },
    replace(fields, change) {
      const pending = fields.filter(field => changes.has(field));
      if (!pending.length) return change();
      confirm(pending.join("、"), () => {
        for (const field of pending) changes.delete(field);
        change();
      });
    },
    editNote(value) { note = value; },
    recordClip(value) { clip = value; },
    savedNote(value) { if (note === value) note = undefined; },
    savedClip(value) { if (clip === value) clip = undefined; },
    replaceClip(change) {
      if (!clip) return change();
      confirm("录制的片段", () => {
        clip = undefined;
        change();
      });
    }
  };

  function leave(action: Action) {
    const unsaved = [...changes.keys(), note !== undefined && "笔记或批注", clip && "录制的片段"].filter(Boolean);
    if (unsaved.length) confirm(unsaved.join("、"), action);
    else action();
  }
  return {edits, leave};
}

export function useDraftGuard({exitRef, onClose}: Pick<DeskProps, "exitRef" | "onClose">) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<Action>();
  const [loss, describe] = useState("");
  const [recording, setRecording] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [drafts, setDrafts] = useState(() => makeDrafts(confirm));

  function confirm(description: string, action: Action) {
    if (!dialog.current || dialog.current.open) return;
    describe(description + "还没有保存。继续会放弃这些改动。");
    pending.current = action;
    dialog.current.showModal();
  }
  function resolve(discard: boolean) {
    const action = pending.current;
    pending.current = undefined;
    dialog.current?.close();
    if (discard) action?.();
  }
  function leave(action: Action) {
    if (recording) return setBlocked(true);
    drafts.leave(action);
  }
  function replaceSource(change: Action) {
    leave(() => {
      setDrafts(makeDrafts(confirm));
      change();
    });
  }

  // The enclosing resource browser must use the same guard as the back button.
  useLayoutEffect(() => {
    if (!exitRef) return;
    exitRef.current = () => leave(onClose);
    return () => { exitRef.current = undefined; };
  });
  const prompt = <dialog className="sd-checkpoint" ref={dialog} data-guard-draft=""
      aria-label="离开前检查未保存的改动" onCancel={() => { pending.current = undefined; }}>
    <h2>要放弃改动吗？</h2>
    <p>{loss}</p>
    <div className="sd-actions">
      <button type="button" data-stay="" className="sd-primary" onClick={() => resolve(false)}>继续编辑</button>
      <button type="button" data-discard="" onClick={() => resolve(true)}>放弃改动</button>
    </div>
  </dialog>;
  useLayoutEffect(() => { if (!recording) setBlocked(false); }, [recording]);
  return {
    drafts: drafts.edits, prompt, leave, replaceSource, recording, setRecording,
    warning: blocked && recording ? "正在录制，请先完成或取消录制。" : ""
  };
}
