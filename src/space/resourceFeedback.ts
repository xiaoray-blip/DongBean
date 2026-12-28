import type { Plan, Resource } from "./useTaskResources";

export type ResourceFeedback = {
  ok: boolean;
  recorded: boolean;
  session?: string;
  scope?: Plan["scope"];
  items?: Resource[];
};

// A reply reorders one issued batch. It cannot introduce another candidate
// or revive feedback from an earlier permission scope.
export function matchesBatch(plan: Plan, reply: ResourceFeedback) {
  if (!reply.ok || plan.session !== reply.session || plan.scope !== reply.scope ||
      !Array.isArray(reply.items) || plan.items.length !== reply.items.length) return false;
  const issued = new Set(plan.items.map(item => item.id));
  return reply.items.every(item => issued.delete(item.id));
}

// Session-only feedback is always deliberate. Don't even create a timer until
// the host confirms the encrypted resource preference is enabled.
export function observeUse(scope: Plan["scope"] | undefined, report: () => void) {
  return scope === "local" ? window.setTimeout(report, 15_200) : undefined;
}
