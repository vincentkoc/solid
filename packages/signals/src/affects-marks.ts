// The mark core: a declared not-final state on a node that reads pending
// (`isPending` → true) on the node and everything derived from it, without
// holding anything or entangling a reader. Two declarers share it:
// `affects()` (affects.ts — a mark scoped to a transaction, with a store
// half) and `createDeferred` (deferred.ts — a mark whose lifetime is the
// node's own flight). Split out so the second does not ship the first.
//
// Representation: a count on the marked node (`_x._marks`). Coverage of the
// derivations is pull-derived at probe time — `isPending`'s read walks the
// probed node's dependencies for a marked one (verdict.ts → `_marked`) — so
// nothing is stored downstream and a mid-window recompute strands nothing.
// The push half is the verdict readers' re-derivation when a node's marks
// start and end (`repoll`): the only notification a mark makes.

import {
  CONFIG_AUTHORITATIVE,
  CONFIG_SLOT_NODE,
  CONFIG_VERDICT,
  REACTIVE_RECOMPUTING_DEPS,
  STATUS_ERROR
} from "./core/constants.js";
import { ext } from "./core/core.js";
import { enqueueSub } from "./core/heap.js";
import { GlobalQueue } from "./core/scheduler.js";
import type { Computed, Link, Signal } from "./core/types.js";
import type { StoreFamily } from "./store/target.js";

export type Marked = Signal<any> | Computed<any>;

/** Live marks, every declarer — the gate on the probe's walk. */
let active = 0;

function* familySlots(family: StoreFamily): Generator<Marked> {
  for (const target of family.live) {
    for (const nodes of [target.n, target.h])
      if (nodes)
        for (const key of Reflect.ownKeys(nodes)) {
          const slot = nodes[key];
          if (slot) yield slot;
        }
    if (target.k) yield target.k;
    if (target.dk) yield target.dk;
  }
}

/** The verdict readers downstream of `node` — through derivations, stopping
 * at effects — re-derive: the mark's one notification (a probe's answer
 * changed with no value notifying anyone). Truth readers (`until`, the
 * `refresh` waiter) too, which a lagging flight parked (deferred.ts) — but
 * not through a derived store, whose leaves change only once its derive
 * re-runs: they re-derive at that write. An `affects()` mark parks no truth
 * reader: it repolls verdict readers only — a truth reader re-run at its
 * release re-read a node whose reload had just rejected, a retry that left
 * it pending for good (#5329). */
export function repoll(
  node: Marked,
  seen = new Set<Computed<any>>(),
  readers = CONFIG_VERDICT | CONFIG_AUTHORITATIVE
): void {
  const pending: ({ link: Link; readers: number } | { slots: Generator<Marked> })[] = [];
  let link = node._subs;
  for (;;) {
    if (link === null) {
      const rest = pending.pop();
      if (!rest) return;
      if ("slots" in rest) {
        const slot = rest.slots.next();
        if (!slot.done) {
          pending.push(rest);
          link = slot.value._subs;
          readers = CONFIG_VERDICT;
        }
      } else {
        link = rest.link;
        readers = rest.readers;
      }
      continue;
    }
    const sub = link._sub;
    link = link._nextSub;
    if (seen.has(sub)) continue;
    seen.add(sub);
    if (sub._config & readers) enqueueSub(sub);
    const children = (sub as any)._type ? null : sub._subs;
    const family: StoreFamily | undefined = (sub as any)._fam;
    if (children || family) {
      if (link) pending.push({ link, readers });
      if (family) pending.push({ slots: familySlots(family) });
      link = children;
    }
  }
}

/** A node is covered by a live mark iff it carries one, or derives — through
 * its current dependencies — from one that does. A store slot derives from
 * its family's derive (a derived store's leaves are not the derive's
 * dependents, store/projection.ts), so coverage hops there. A real error
 * outranks an inherited mark (D-23): coverage does not flow through an
 * errored node (a direct mark on one still reads pending). Mid-recompute,
 * only the validated prefix of the dependency list is this pass's. */
export function findSource(
  node: Marked,
  matches: (node: Marked) => boolean,
  stopFlags = 0
): Marked | undefined {
  const seen = new Set<Marked>();
  const siblings: { link: Link; tail: Link | undefined }[] = [];
  for (;;) {
    if (matches(node)) return node;
    const c = node as Computed<any>;
    let link: Link | null = null;
    let tail: Link | null | undefined;
    if (!(c._statusFlags & stopFlags) && !seen.has(node)) {
      seen.add(node);
      if (c._config & CONFIG_SLOT_NODE) {
        const derive: Marked | undefined = (c as any)._host?._fam?.node;
        if (derive) {
          node = derive;
          continue;
        }
      } else {
        tail = c._flags & REACTIVE_RECOMPUTING_DEPS ? c._depsTail : undefined;
        if (tail !== null) link = c._deps ?? null;
      }
    }
    if (link === null) {
      const next = siblings.pop();
      if (!next) return;
      ({ link, tail } = next);
    }
    if (link !== tail && link._nextDep !== null)
      siblings.push({ link: link._nextDep, tail: tail ?? undefined });
    node = link._dep;
  }
}

const hasMark = (node: Marked) => node._x !== null && node._x._marks !== 0;

/** One mark on `node`. The declarer repolls once its bookkeeping is done. */
export function mark(node: Marked): void {
  ext(node)._marks++;
  active++;
}

/** Drops one mark from `node`: true when it was the last — the node's
 * verdict readers have re-derived. */
export function unmark(node: Marked, readers?: number): boolean {
  active--;
  if (--node._x!._marks !== 0) return false;
  repoll(node, undefined, readers);
  return true;
}

GlobalQueue._marked = el => active !== 0 && findSource(el, hasMark, STATUS_ERROR) !== undefined;
GlobalQueue._mark = mark;
