import { $$SLOT } from "../constants.js";

export function claimSlot(
  node: Node & { [$$SLOT]?: Node },
  marker: Node | null | undefined,
  parent: Node
): void {
  if (marker || node[$$SLOT]) node[$$SLOT] = marker || parent;
}
