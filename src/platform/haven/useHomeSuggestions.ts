import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {homeMemory, tasteChoices} from "../../lib/service/cycle/memory";
import type {ServiceKind} from "../../lib/serviceIntent";
import {readWorldNeeds, worldNeeds, type WorldTask, type WorldSnapshot} from "../../lib/worldNeeds";
import {wallChoice} from "../Backdrop";
import {invokeBackendEngine} from "../engineGateway";
import {agentHome, agentDismiss, type WorldOffer} from "../serviceAgent";

export type Taste = Partial<Record<"role" | "intent" | "time", string>>;
type Memory = {
  enabled: boolean;
  resume?: ServiceKind;
  preferredService?: ServiceKind;
  taste: Taste;
  items: Array<{
    service: ServiceKind; method?: string; confidence: number;
    positive: number; negative: number; kept: boolean;
  }>;
};
const blank: Memory = {enabled: false, items: [], taste: {}};
const defaults: Record<string, ServiceKind> = {
  learn: "study", work: "compare", create: "create", relax: "media", discover: "create",
  student: "study", professional: "compare", creator: "create", explorer: "media"
};

function useServiceMemory(suspended: boolean) {
  const [memory, set] = useState<Memory>(blank);
  const revision = useRef(0);
  const forget = useCallback(() => {
    revision.current++;
    set(blank);
  }, []);
  const sync = useCallback(async (args: Record<string, unknown> = {action: "suggestions"}) => {
    if (!feedbackHost()) {
      forget();
      return false;
    }
    const key = ++revision.current;
    const response = await invokeBackendEngine<{ok: boolean; feedback?: unknown}>("feedbackCenter", args);
    if (key !== revision.current) return false;
    const next = response?.ok === true && feedbackHost() ? homeMemory(response.feedback) : blank;
    set(next);
    return next.enabled;
  }, [forget]);

  useEffect(() => {
    if (suspended) return forget();
    const refresh = () => { if (!document.hidden) void sync(); };
    refresh();
    const invalidate=()=>{forget();refresh()};
    window.addEventListener("dongbean:detail-permission",invalidate);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(refresh, 60000);
    return () => {
      revision.current++;
      window.removeEventListener("dongbean:detail-permission",invalidate);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      clearInterval(timer);
    };
  }, [suspended, sync, forget]);
  return {memory, sync, forget};
}

type Options = {
  active: boolean;
  editing: boolean;
  quiet: boolean;
  obscured: boolean;
  suspended: boolean;
  inSession: boolean;
  manual?: WorldTask[];
};

export function useHomeSuggestions({active, editing, quiet, obscured, suspended, inSession, manual}: Options) {
  const {memory, sync, forget} = useServiceMemory(suspended || quiet || obscured);
  const [temporary, choose] = useState<Taste>({});
  const [selected, visit] = useState<WorldTask[]>([]);
  const [later, defer] = useState<WorldTask[]>([]);
  const [snapshot, read] = useState<WorldSnapshot>({});
  const [offer, setOffer] = useState<WorldOffer>();
  const [version, refresh] = useState(0);
  const temporaryTask = defaults[temporary.intent || temporary.role || ""];
  const picks = useMemo(() => temporaryTask
    ? [temporaryTask, ...selected.filter(x => x !== temporaryTask)] : selected, [selected, temporaryTask]);

  // Request one projection per visit or preference change. Older desktop
  // engines can provide a read-only snapshot without consuming an interview.
  useEffect(() => {
    if (quiet || obscured || !feedbackHost()) {
      read({});
      setOffer(undefined);
      return;
    }
    if (inSession) return setOffer(undefined);
    if (!active || editing) return;

    let live = true;
    const revisit = () => refresh(n => n + 1);
    window.addEventListener("db-wall-updated", revisit);
    void agentHome(wallChoice(), {manual, selected: picks}).then(async next => {
      if (!live || !feedbackHost()) return;
      if (next) {
        setOffer(next);
        read({});
        return;
      }
      const data = await readWorldNeeds(invokeBackendEngine);
      if (live && feedbackHost()) {
        setOffer(undefined);
        read(data);
      }
    });
    return () => {
      live = false;
      window.removeEventListener("db-wall-updated", revisit);
    };
  }, [active, editing, quiet, obscured, version, picks, manual, memory, inSession]);

  const host = feedbackHost();
  const fallback = worldNeeds({snapshot: host ? snapshot : {}, memory: host ? memory : blank, selected: picks, manual, quiet});
  const view = quiet || !host || !offer ? fallback : offer;
  const tools = manual ?? [...new Set([...picks, ...view.tools])].filter(k => !later.includes(k) || picks.includes(k));
  const candidate = temporaryTask || view.priority;
  const suggest = !quiet && offer?.scope !== "quiet" && !snapshot.quiet;
  const priority = suggest && candidate && tools.includes(candidate) && !later.includes(candidate) ? candidate : undefined;

  function experience(kind: ServiceKind, event: string, id: string, method?: string) {
    if (!feedbackHost() || quiet || obscured) return;
    void sync({action: "experience", service: kind, event, session: id, ...(method ? {method} : {})});
  }
  function postpone(kind: WorldTask, dismiss = false) {
    defer(list => [...new Set([...list, kind])]);
    if (dismiss && !quiet) void agentDismiss(kind).then(() => sync());
  }
  function forgetService(kind: ServiceKind) {
    visit(list => list.filter(k => k !== kind));
    defer(list => list.filter(k => k !== kind));
    experience(kind, "forget", crypto.randomUUID());
  }
  async function applyTaste(next: Taste) {
    const clear = !Object.keys(next).length;
    const choices = tasteChoices(next);
    if (!clear && !Object.keys(choices).length) return false;
    if (!memory.enabled) {
      choose(choices);
      return true;
    }
    const saved = await sync(clear ? {action: "taste", clear: true} : {action: "taste", ...choices});
    if (saved) choose({});
    return saved;
  }
  const clearSession = useCallback(() => {
    forget();
    choose({});
    visit([]);
    read({});
    setOffer(undefined);
    defer([]);
  }, [forget]);

  return {
    memory: host ? memory : blank, taste: host && memory.enabled ? memory.taste : temporary,
    tools, priority, board: suggest ? view.board : undefined,
    reason: temporaryTask ? "刚刚选的" : view.reason || "推荐",
    invitation: suggest && host ? offer?.invitation : undefined,
    ruleSource: host ? offer?.ruleSource : undefined,
    later, experience, postpone, forgetService, applyTaste, clearSession,
    recordVisit: (kind: WorldTask) => visit(current => [kind, ...current.filter(v => v !== kind)]),
    resetOffer: () => setOffer(undefined)
  };
}
