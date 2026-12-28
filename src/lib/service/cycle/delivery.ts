import type { Adapter, Design, Request, Step } from "../platform/contract";
import type { Complete } from "../platform/execute";
import { pureImplementation } from "../platform/registry";
import { display, type Catalog } from "../platform/schema";
import { viewProblem } from "../platform/views";

export function trustedStep(step: Step, adapter?: Adapter) {
  return !!adapter && adapter.capability.id === step.op && !!pureImplementation(adapter);
}

// D13/D17. Before a staged delivery or after local failure, check the whole
// plan again, including later steps that have not run. A host call anywhere
// in a module makes the run ineligible for staged delivery.
export function independentViews(
  design: Design, request: Request, catalog: Catalog, failed: Step | Step[],
  checks: Complete["checks"], outputs: Complete["outputs"]
): Complete | undefined {
  if (request.allowPartial !== true || request.event !== "run" || request.version !== design.version ||
      request.private || request.quiet || !checks.length ||
      !design.steps.every(step => trustedStep(step, catalog.get(step.op)))) return;

  // A step may have succeeded but produced an invalid requested view.
  // After the last step, both ancestors and descendants of ALL bad views
  // are known. Never publish a sibling view of a failed source.
  const failures = Array.isArray(failed) ? failed : [failed];
  if (!failures.length) return;
  const downstream = new Set(failures.map(step => step.id));
  for (const step of design.steps) {
    if (step.from.some(key => downstream.has(key))) downstream.add(step.id);
  }
  const excluded = new Set([...downstream, ...failures.flatMap(step => step.from)]);
  for (let i = checks.length - 1; i >= 0; i--) {
    const step = design.steps[i];
    if (excluded.has(step.id)) for (const key of step.from) excluded.add(key);
  }
  const visible = checks.filter(({ id, verified }, index) => {
    if (!verified || excluded.has(id) || !Object.hasOwn(outputs, id)) return false;
    const views = design.views.filter(view => view.from === id);
    const type = display(catalog.get(design.steps[index].op)!.capability.output);
    return views.length > 0 && !viewProblem({ ...design, views }, outputs) && views.every(view =>
      view.type === "text" || view.type === "list" || view.type === type);
  });
  if (!visible.length) return;
  return {
    verified: true,
    checks: visible,
    outputs: Object.fromEntries(visible.map(({ id }) => [id, outputs[id]]))
  };
}
