import {interruptible} from "../../lib/service/cycle/limits";

export type CanvasTask = "import" | "create" | "ask" | "replay";

// Only one task can commit changes to the active canvas at a time. Some
// bridges have no abort API, so gate their results, errors and completion too.
export function createCanvasTasks(report:(kind:CanvasTask | undefined) => void) {
  let current:AbortController | undefined;
  let generation = 0;
  let visible = true;
  let page = new AbortController();

  function cancel() {
    generation++;
    const previous = current;
    current = undefined;
    if (previous) {
      previous.abort();
      report(undefined);
    }
  }

  function setVisible(next:boolean) {
    if (visible === next) return;
    visible = next;
    if (visible) page = new AbortController();
    else { page.abort(); cancel(); }
  }

  async function run<T>(
    kind:CanvasTask,
    produce:(signal:AbortSignal) => Promise<T>,
    apply:(result:T) => void,
    fail:(error:unknown) => void
  ) {
    if (!visible) return;
    cancel();
    const owner = new AbortController();
    current = owner;
    report(kind);
    try {
      const value = await interruptible(owner.signal, () => produce(owner.signal));
      if (current === owner) apply(value);
    } catch (error) {
      if (current === owner) fail(error);
    } finally {
      if (current === owner) {
        current = undefined;
        report(undefined);
      }
    }
  }

  function checkpoint() {
    const ticket = generation;
    return () => ticket === generation;
  }

  return {run, cancel, checkpoint, setVisible, visible:() => visible, canvasSignal:() => page.signal, busy:() => !!current};
}

export type CanvasTasks = ReturnType<typeof createCanvasTasks>;
