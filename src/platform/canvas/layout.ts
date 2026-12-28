import type {DockZone} from "../DynamicLayout";
import type {LayoutNode} from "../protocol";

export function updateNodeById(
  root: LayoutNode,
  targetId: string,
  updater: (prev: LayoutNode) => LayoutNode
): LayoutNode {
  if (root.id === targetId) return updater(root);
  if (root.type === "split") {
    return {
      ...root,
      first: updateNodeById(root.first, targetId, updater),
      second: updateNodeById(root.second, targetId, updater)
    };
  }
  return root;
}

export function splitTargetComponentSlot(
  root: LayoutNode,
  targetComponentId: string,
  zone: Exclude<DockZone, "center">,
  newComponentId: string
): LayoutNode {
  if ((root.type === "single" && root.componentId === targetComponentId) ||
    (root.type === "swipe" && root.itemIds.includes(targetComponentId))) {
    const newSingle: LayoutNode = {
      type: "single",
      id: "slot-" + newComponentId,
      componentId: newComponentId
    };
    const isFirst = zone === "left" || zone === "top";
    return {
      type: "split",
      id: "split-" + newComponentId,
      direction: zone === "left" || zone === "right" ? "horizontal" : "vertical",
      ratio: 0.5,
      first: isFirst ? newSingle : root,
      second: isFirst ? root : newSingle
    };
  }
  if (root.type === "split") {
    return {
      ...root,
      first: splitTargetComponentSlot(root.first, targetComponentId, zone, newComponentId),
      second: splitTargetComponentSlot(root.second, targetComponentId, zone, newComponentId)
    };
  }
  if (root.type === "free") {
    return {
      ...root,
      cards: [
        ...root.cards,
        {
          componentId: newComponentId,
          x: 72 + root.cards.length * 28,
          y: 64 + root.cards.length * 24,
          w: 440,
          h: 320,
          z: 20 + root.cards.length
        }
      ]
    };
  }
  return root;
}
