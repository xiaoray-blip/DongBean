import {useEffect, useRef, useState} from "react";
import {mediaSignature, restoreDesk, type DeskSnapshot} from "../../lib/deskContinuity";
import {errorMessage, modes, type DeskProps, type FillTable} from "./contracts";
import {accepts} from "./files";

type Start = Pick<DeskProps, "mode" | "files" | "resume">;
type Replace = (change: () => void) => void;

// Checkpoint restoration owns no file handles. A video is relinked only after
// the selected file matches its saved signature, before mounting a player.
export function useDeskSource({mode, files, resume}: Start, replace: Replace) {
  const [source, setSource] = useState({items: files, id: 0});
  const [snapshot, restore] = useState<DeskSnapshot>();
  const [loading, wait] = useState(!!resume);
  const [issue, problem] = useState("");
  const [invalid, warn] = useState("");
  const operation = useRef(0);
  const area = useRef<HTMLDivElement>(null);
  const fillTable: FillTable = useRef<FillTable["current"]>();
  const needFile = snapshot?.mode === "media" && !snapshot.sample && !source.items.length;

  useEffect(() => {
    const attempt = ++operation.current;
    if (resume && !files.length) {
      void restoreDesk(mode).then(saved => {
        if (operation.current === attempt) restore(saved);
      }).catch(error => {
        if (operation.current === attempt) problem(errorMessage(error));
      }).finally(() => {
        if (operation.current === attempt) wait(false);
      });
    } else wait(false);
    return () => { operation.current++; };
  }, []);

  function abandonRestore() {
    operation.current++;
    restore(undefined);
    problem("");
    warn("");
  }
  async function open(items: File[]) {
    if (!items.length || loading) return;
    const attempt = ++operation.current;
    if (!accepts(mode, items)) return warn(modes[mode].invalid);
    if (mode === "compare" && items.length === 1 && fillTable.current?.(items[0])) {
      warn("");
      return;
    }
    if (needFile) {
      try {
        const signature = await mediaSignature(items[0]);
        if (operation.current !== attempt) return;
        if (signature !== snapshot.signature) return warn("请选择上次使用的原片，或先放弃恢复。");
      } catch {
        if (operation.current === attempt) warn("无法核对原片，请重新选择。");
        return;
      }
    }
    replace(() => {
      if (!needFile) abandonRestore();
      setSource(old => ({items, id: old.id + 1}));
      warn("");
      area.current?.scrollTo(0, 0);
    });
  }
  return {area, source, open, fillTable, snapshot, needFile, loading, issue, invalid, abandonRestore};
}
