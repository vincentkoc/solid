// @ts-nocheck
/**
 * The frames range morph, as the wire tier (wire-tier.ts) bundles it: the
 * eager client's records land through it only once content lands over
 * content. Untyped like the eager client (frame-client.ts) it was split from.
 * @internal
 */
import {
  afterRange,
  claimedAttr,
  FRAME_ID_ATTR,
  preservesOpen,
  slotEnd,
  slotStartId,
  CLAIMED_ELEMENTS,
  SLOT_END,
  SLOT_START
} from "./frame-client.js";

// --- Morph -----------------------------------------------------------------
//
// A zero-allocation, two-cursor server-owned DOM patch path: text/attribute
// updates, child insertion/removal, and preservation of two protected marker
// kinds — fragment placeholder ranges and slot ranges. It walks the
// live children and the freshly parsed source in lockstep instead of building
// intermediate token/result arrays, so the common "server churn around client
// anchors" case stays competitive with hand-written morphers.
//
// Slot ranges are opaque protected units: their interior is never
// diffed, and a range already in the right position is never touched — which
// is what preserves focus/selection/media inside it. Placeholder templates
// morph as ordinary elements (their fallback lives in .content, which child
// reconciliation never descends into).
//
// It runs only when content lands over content — a frame's new root
// (refetch, navigation, a live response) and a live hole — so it rides this
// chunk, not the eager client: the frame's flush holds a root over content
// until the tier is resident, and a version bump or rebind over shown
// content starts the load at the header. Adoption and first materialize
// never morph.

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;

/**
 * Morph a frame's content toward a new root: `ranges` is the frame-wide
 * displaced-range index (the eager client's `#applyRoot` builds it), and
 * subtrees the reconcile inserted whole are grafted afterwards.
 * @internal
 */
export function morph(parent, fragment, claim, ranges) {
  const grafts = [];
  reconcileChildren(parent, fragment, null, null, claim, ranges, grafts);
  if (ranges.size) graft(grafts, ranges);
}

/** Land each displaced range a morph pass left in `ranges` where its
 *  occurrence now is under `roots` (see `flushGrafts`). @internal */
export function graft(roots, ranges) {
  for (const root of roots) flushGrafts(root, ranges);
}

/** Whether `node` is any slot marker (start or end). */
function isSlotMarker(node) {
  if (node.nodeType !== COMMENT_NODE) return false;
  const data = node.data;
  return SLOT_START.test(data) || SLOT_END.test(data);
}

// Identity-first at the element level (DR-5's last rung): server markup can
// carry entity identity as `_key` (the `_hk` family — framework-owned marks,
// compiled from `$key` in server JSX), and a keyed element matches ONLY the
// element with the same key — never positionally. With mismatched keys
// incompatible, the reconcile's existing relocation lookahead moves the
// keyed node into place, so live element state the morph deliberately
// preserves (value/checked properties, `open`, focus) follows the ENTITY
// across reorders instead of latching to the position. Sibling-scoped by
// design: an author key is only unique among siblings (the same id can
// appear under two parents in one frame), so wider matching would
// misattribute horizontally — matching client `For` semantics, where a
// cross-parent move is a teardown. Unkeyed elements (both null) keep
// positional matching untouched.
function compatible(a, b) {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType === ELEMENT_NODE)
    return (
      a.nodeName === b.nodeName &&
      callElementMethod(a, "getAttribute", "_key") === callElementMethod(b, "getAttribute", "_key")
    );
  return a.nodeType === TEXT_NODE || a.nodeType === COMMENT_NODE;
}

function elementPrototype() {
  return (
    document.defaultView?.Element.prototype ??
    Object.getPrototypeOf(document.createElementNS(null, "e"))
  );
}

function isFormElement(node) {
  if (Reflect.get(Object.getPrototypeOf(document), "nodeType", node) !== ELEMENT_NODE) return false;
  const elementProto = elementPrototype();
  return (
    Reflect.get(elementProto, "localName", node) === "form" &&
    Reflect.get(elementProto, "namespaceURI", node) === "http://www.w3.org/1999/xhtml"
  );
}

function sameControlList(control, named) {
  if (
    !control ||
    "nodeType" in control ||
    Object.getPrototypeOf(control) !== Object.getPrototypeOf(named)
  )
    return false;
  const proto =
    document.defaultView?.NodeList.prototype ??
    Object.getPrototypeOf(document.createDocumentFragment().childNodes);
  const length = Reflect.get(proto, "length", control);
  if (length !== Reflect.get(proto, "length", named)) return false;
  for (let i = 0; i < length; i++)
    if (proto.item.call(control, i) !== proto.item.call(named, i)) return false;
  return true;
}

function namedFormPrototype(node, name) {
  const descriptor = Object.getOwnPropertyDescriptor(node, name);
  if (
    descriptor &&
    Object.prototype.hasOwnProperty.call(descriptor, "value") &&
    descriptor.value &&
    isFormElement(node)
  ) {
    const named = descriptor.value;
    const proto =
      document.defaultView?.HTMLFormElement.prototype ??
      Object.getPrototypeOf(document.createElementNS("http://www.w3.org/1999/xhtml", "form"));
    const controls = Reflect.get(proto, "elements", node);
    const control = Object.getPrototypeOf(controls).namedItem.call(controls, name);
    if (control === named || sameControlList(control, named)) return proto;
  }
  return null;
}

function unchangedNamedForm(a, b) {
  if (!namedFormPrototype(a, "nodeType") && !namedFormPrototype(b, "nodeType")) return false;
  if (
    Object.getOwnPropertyDescriptor(a, "nextSibling") ||
    Object.getOwnPropertyDescriptor(b, "nextSibling")
  )
    return false;
  const proto = elementPrototype();
  const equal = Object.getPrototypeOf(proto).isEqualNode;
  if (!equal.call(a, b)) return false;
  const left = document.createTreeWalker(a, 1 /* SHOW_ELEMENT */);
  const right = document.createTreeWalker(b, 1);
  do {
    const el = left.currentNode,
      other = right.currentNode;
    if (Reflect.get(proto, "localName", el) === "template") return false;
    const names = proto.getAttributeNames.call(el);
    const otherNames = proto.getAttributeNames.call(other);
    const attrs = Reflect.get(proto, "attributes", el);
    const otherAttrs = Reflect.get(proto, "attributes", other);
    for (let i = 0; i < names.length; i++) {
      if (names[i] !== otherNames[i] || !equal.call(attrs[i], otherAttrs[i])) return false;
    }
    right.nextNode();
  } while (left.nextNode());
  return true;
}

function firstChildOf(node) {
  const proto = namedFormPrototype(node, "firstChild");
  return proto ? Reflect.get(proto, "firstChild", node) : node.firstChild;
}

function callNodeMethod(node, name, args) {
  const method = node[name];
  return Reflect.apply(
    typeof method !== "function" && namedFormPrototype(node, name)
      ? Reflect.get(Object.getPrototypeOf(node), name, node)
      : method,
    node,
    args
  );
}

function callElementMethod(el, name, arg) {
  if (el.nodeName !== "FORM") return el[name](arg);
  return Reflect.apply(formMethod(el, name), el, [arg]);
}

function formMethod(el, name) {
  const method = el[name];
  return typeof method === "function" ? method : Reflect.get(Object.getPrototypeOf(el), name, el);
}

function attributesOf(el) {
  // Form controls can shadow the element getter.
  return Reflect.get(Object.getPrototypeOf(el), "attributes", el);
}

export function morphAttributes(oldEl, newEl, claim) {
  let reclaim = false;
  let changed = false;
  const keepOpen = preservesOpen(oldEl);
  const oldAttrs = attributesOf(oldEl);
  const source = newEl.attributes;
  const parsed = !Array.isArray(source);
  const newAttrs = parsed ? attributesOf(newEl) : source;
  for (let i = oldAttrs.length - 1; i >= 0; i--) {
    const { name, namespaceURI, localName } = oldAttrs[i];
    if (keepOpen && name === "open") continue;
    if (
      parsed
        ? newAttrs.getNamedItemNS(namespaceURI, localName)?.name !== name
        : namespaceURI || !newEl.hasAttribute(name)
    ) {
      oldAttrs.removeNamedItemNS(namespaceURI, localName);
      changed = true;
      reclaim ||= claimedAttr(name);
    }
  }
  for (let i = 0; i < newAttrs.length; i++) {
    const { name, value, namespaceURI, localName } = newAttrs[i];
    if (keepOpen && name === "open") continue;
    const previous = namespaceURI
      ? oldEl.getAttributeNS(namespaceURI, localName)
      : callElementMethod(oldEl, "getAttribute", name);
    if (previous !== value) {
      if (namespaceURI) oldEl.setAttributeNS(namespaceURI, name, value);
      else if (oldEl.nodeName === "FORM")
        Reflect.apply(formMethod(oldEl, "setAttribute"), oldEl, [name, value]);
      else oldEl.setAttribute(name, value);
      changed = true;
      reclaim ||= claimedAttr(name);
    }
  }
  // The morph is the only write path for server-owned elements, and it makes
  // attributes match server output exactly — including STRIPPING state a
  // claim consumer applied (aria-current, data-active). So a claimable
  // element re-claims on ANY attribute change, letting the consumer
  // reassert; `href`/`action` transitions re-claim even when the element no
  // longer matches the selector (removal must fire, mirroring compiled
  // setAttribute). Direct claims, not subtree sweeps.
  if (claim && (reclaim || (changed && callNodeMethod(oldEl, "matches", [CLAIMED_ELEMENTS]))))
    claim(oldEl, true);
}

function walkFrameElements(node, proto, visit, peer) {
  if (proto.hasAttribute.call(node, "data-preserve")) return;
  visit(node, peer);
  if (!proto.hasAttribute.call(node, FRAME_ID_ATTR)) walkFrameChildren(node, proto, visit, peer);
}

function walkFrameChildren(node, proto, visit, peer, start = null, end = null) {
  const children = Reflect.get(proto, "childNodes", node);
  const peers = peer && Reflect.get(proto, "childNodes", peer);
  const from = start ? Array.prototype.indexOf.call(children, start) + 1 : 0;
  const until = end ? Array.prototype.indexOf.call(children, end) : children.length;
  if (start && from === 0) return;
  let slot = null;
  for (let i = from; i < until; i++) {
    const child = children[i];
    const type = Reflect.get(proto, "nodeType", child);
    if (type === COMMENT_NODE) {
      const data = Reflect.get(proto, "nodeValue", child);
      if (slot !== null) {
        if (data === slot) slot = null;
      } else {
        const match = SLOT_START.exec(data);
        if (match) slot = slotEnd(match[1]);
      }
    } else if (slot === null && type === ELEMENT_NODE) {
      walkFrameElements(child, proto, visit, peers?.[i]);
    }
  }
}

function prefixMismatch(el, attr, proto) {
  if (!attr.namespaceURI) return null;
  const current = proto.getAttributeNodeNS.call(el, attr.namespaceURI, attr.localName);
  return current && Reflect.get(Object.getPrototypeOf(attr), "name", current) !== attr.name
    ? current
    : null;
}

// DOM equality omits attribute prefixes. Keep equal subtrees in place, including live form state.
function collectAttributePrefixes(root, source, proto, pending) {
  walkFrameElements(
    source,
    proto,
    (incoming, live) => {
      const attrs = Reflect.get(proto, "attributes", incoming);
      let wanted;
      for (let i = 0; i < attrs.length; i++) {
        if (prefixMismatch(live, attrs[i], proto)) (wanted ??= []).push(attrs[i]);
      }
      if (wanted) (pending.repairs ??= new Map()).set(live, wanted);
    },
    root
  );
}

function repairAttributePrefixes(repairs, parent, start, end, claim) {
  if (!repairs) return;
  const proto = elementPrototype();
  const owned = new Set();
  function refresh() {
    owned.clear();
    walkFrameChildren(
      parent,
      proto,
      node => {
        if (repairs.has(node)) owned.add(node);
      },
      null,
      start,
      end
    );
  }
  refresh();
  for (const [live, wanted] of repairs) {
    repairs.delete(live);
    if (!owned.has(live)) continue;
    const renames = new Map();
    let reclaim = false;
    for (const attr of wanted) {
      const current = prefixMismatch(live, attr, proto);
      if (!current || Reflect.get(Object.getPrototypeOf(attr), "value", current) !== attr.value)
        continue;
      renames.set(current, attr);
      reclaim ||=
        claimedAttr(attr.name) ||
        claimedAttr(Reflect.get(Object.getPrototypeOf(attr), "name", current));
    }
    if (!renames.size) continue;
    const attrs = Reflect.get(proto, "attributes", live);
    for (let i = attrs.length - 1; i >= 0; i--)
      if (renames.has(attrs[i])) proto.removeAttributeNode.call(live, attrs[i]);
    for (const attr of renames.values())
      proto.setAttributeNS.call(live, attr.namespaceURI, attr.name, attr.value);
    if (claim && (reclaim || callNodeMethod(live, "matches", [CLAIMED_ELEMENTS]))) {
      claim(live, true);
      if (repairs.size) refresh();
    }
  }
}

/** Morph `oldNode` in place to match `newNode` (assumed `compatible`). */
function morphNode(oldNode, newNode, claim, ranges, grafts, pending) {
  if (oldNode.nodeType === ELEMENT_NODE) {
    // Escape hatch (the claim contract's analogue): an element the author
    // marks `data-preserve` keeps its live attributes AND subtree untouched
    // by the morph — for server DOM that a third-party widget has taken over
    // (a rich editor, a chart) or any state the deny-list above can't name.
    // The element stays matched in position; only its interior is frozen.
    if (callElementMethod(oldNode, "hasAttribute", "data-preserve")) return;
    // Skipping a subtree while ranges are indexed would leave its slots unmatched.
    if (!ranges?.size && callElementMethod(oldNode, "isEqualNode", newNode)) {
      const proto = elementPrototype();
      if (
        (Reflect.get(proto, "namespaceURI", newNode) !== "http://www.w3.org/1999/xhtml" ||
          proto.querySelector.call(newNode, "svg, math")) &&
        proto.isEqualNode.call(oldNode, newNode)
      )
        collectAttributePrefixes(oldNode, newNode, proto, pending);
      return;
    }
    morphAttributes(oldNode, newNode, claim);
    reconcileFrameChildren(oldNode, newNode, null, null, claim, ranges, grafts, pending);
  } else if (oldNode.data !== newNode.data) {
    oldNode.data = newNode.data;
  }
}

/** Find a `slot:<id>:start` comment among siblings in `[from, bound)`. */
function findRangeStart(from, id, bound) {
  const target = `slot:${id}:start`;
  let n = from;
  while (n && n !== bound) {
    if (n.nodeType === COMMENT_NODE && n.data === target) return n;
    n = n.nextSibling;
  }
  return null;
}

/** Move the range `[start .. slot:<id>:end]` to before `ref` within `parent`. */
function moveRangeBefore(parent, start, id, ref) {
  const end = slotEnd(id);
  let n = start;
  while (n) {
    const next = n.nextSibling;
    const isEnd = n.nodeType === COMMENT_NODE && n.data === end;
    callNodeMethod(parent, "insertBefore", [n, ref]);
    if (isEnd) break;
    n = next;
  }
}

/** Place a live range — a stashed fragment or an attached start marker —
 *  before `ref` within `parent`. */
function placeRange(parent, range, id, ref) {
  if (range.nodeType === 11 /* DOCUMENT_FRAGMENT_NODE: stashed range */) {
    callNodeMethod(parent, "insertBefore", [range, ref]);
  } else {
    moveRangeBefore(parent, range, id, ref);
  }
}

/**
 * Move an incoming slot range from the source into `parent` before
 * `ref`, returning the source cursor just past the range's end marker.
 */
function adoptRange(parent, start, id, ref, claim) {
  const end = slotEnd(id);
  let n = start;
  let after = null;
  while (n) {
    const next = n.nextSibling;
    const isEnd = n.nodeType === COMMENT_NODE && n.data === end;
    callNodeMethod(parent, "insertBefore", [n, ref]);
    // Fresh server-sent placeholder content: claim indiscriminately (the
    // slot mount that later fills the range claims its own output through
    // compiled creation).
    if (claim) claim(n);
    if (isEnd) {
      after = next;
      break;
    }
    n = next;
  }
  return after;
}

/**
 * Reconcile the children of `parent` toward the children of `source`, reusing
 * existing DOM in place. `source` is a freshly parsed, disposable node whose
 * children are moved into `parent` only when they are genuinely new.
 *
 * When `boundStart`/`boundEnd` are given, only the nodes in `(boundStart,
 * boundEnd)` are reconciled and new nodes are inserted before `boundEnd` —
 * this is how a range-boundary frame reconciles between its markers without
 * touching the client content around them.
 *
 * `ranges` (threaded through the whole recursion from the frame's root apply)
 * indexes the frame content's slot ranges by occurrence id as they stood
 * BEFORE this morph. Occurrence ids are unique within a frame's content, so
 * a range the new content places under a different parent (keyed list churn)
 * is still THAT occurrence — the index is what lets the morph relocate it,
 * live interior intact, where sibling-scoped matching sees only a new id.
 */
export function reconcileChildren(
  parent,
  source,
  boundStart: any = null,
  boundEnd: any = null,
  claim: any = null,
  ranges: any = null,
  grafts: any = null
) {
  const pending = {};
  reconcileFrameChildren(parent, source, boundStart, boundEnd, claim, ranges, grafts, pending);
  // Prefix-only claims may move a matched node while a structural cursor still points to it.
  repairAttributePrefixes(pending.repairs, parent, boundStart, boundEnd, claim);
}

function reconcileFrameChildren(
  parent,
  source,
  boundStart,
  boundEnd,
  claim,
  ranges,
  grafts,
  pending
) {
  let oldChild = boundStart ? boundStart.nextSibling : firstChildOf(parent);
  let newChild = firstChildOf(source);

  while (newChild) {
    const nextNew = newChild.nextSibling;
    const pid = slotStartId(newChild);
    // Treat reaching the upper bound as "no more old nodes".
    const old = oldChild === boundEnd ? null : oldChild;

    if (pid !== null) {
      if (old && slotStartId(old) === pid) {
        // Same slot already here: preserve its live interior untouched
        // (this is what keeps focus/selection/media alive) and skip both
        // ranges.
        oldChild = afterRange(old, pid);
        newChild = afterRange(newChild, pid);
      } else {
        // Prefer the frame-wide index (relocations from ANY parent — a
        // removal loop may have stashed the range as a fragment); fall back
        // to the sibling scan when reconciling without one.
        const displaced = ranges && ranges.get(pid);
        const existing = displaced || findRangeStart(old, pid, boundEnd);
        if (existing) {
          if (ranges) ranges.delete(pid);
          // Relocate the existing client-owned range into position.
          placeRange(parent, existing, pid, old ?? boundEnd);
          newChild = afterRange(newChild, pid);
        } else {
          // New slot: adopt the server-sent placeholder range as-is.
          newChild = adoptRange(parent, newChild, pid, old ?? boundEnd, claim);
        }
      }
      continue;
    }

    if (!old) {
      callNodeMethod(parent, "insertBefore", [newChild, boundEnd]);
      if (claim) claim(newChild);
      if (grafts) grafts.push(newChild);
      newChild = nextNew;
      continue;
    }
    if (isSlotMarker(old)) {
      // Old slot anchor: flow new server content in front of it without
      // disturbing the client-owned range.
      callNodeMethod(parent, "insertBefore", [newChild, old]);
      if (claim) claim(newChild);
      if (grafts) grafts.push(newChild);
      newChild = nextNew;
      continue;
    }
    if (compatible(old, newChild)) {
      morphNode(old, newChild, claim, ranges, grafts, pending);
      oldChild = old.nextSibling;
      newChild = nextNew;
      continue;
    }
    if (!ranges?.size && unchangedNamedForm(old, newChild)) {
      oldChild = old.nextSibling;
      newChild = nextNew;
      continue;
    }
    // A stale text node (a text hole that went empty) holds no client state:
    // drop it so what follows lines up again, instead of relocating the
    // next element in front of it.
    if (old.nodeType === TEXT_NODE && newChild.nodeType !== TEXT_NODE) {
      oldChild = old.nextSibling;
      old.remove();
      continue;
    }
    // Incompatible here — but a compatible element may sit further along:
    // content churn between versions (a placeholder where revealed content
    // was) shifts positions, and recreating a later match would destroy the
    // client-owned interiors it carries. Relocate it instead (skipping over
    // slot-range interiors, which belong to the client).
    if (newChild.nodeType === 1) {
      let ahead = old.nextSibling;
      while (ahead && ahead !== boundEnd && !compatible(ahead, newChild)) {
        const aheadPid = slotStartId(ahead);
        ahead = aheadPid !== null ? afterRange(ahead, aheadPid) : ahead.nextSibling;
      }
      if (ahead && ahead !== boundEnd) {
        callNodeMethod(parent, "insertBefore", [ahead, old]);
        morphNode(ahead, newChild, claim, ranges, grafts, pending);
        newChild = nextNew;
        continue;
      }
    }
    // No match anywhere: place the new node and leave the old one for later
    // matching or removal.
    callNodeMethod(parent, "insertBefore", [newChild, old]);
    if (claim) claim(newChild);
    if (grafts) grafts.push(newChild);
    newChild = nextNew;
  }

  while (oldChild && oldChild !== boundEnd) {
    const next = oldChild.nextSibling;
    // A leftover range still in the index hasn't been matched YET — its new
    // position may live in a sibling this level hasn't reached, or deeper in
    // a subtree still to morph. Removing it node-by-node would sever the
    // siblings a later relocation walks, so stash the whole range (order
    // intact) into the index instead. A range nobody ends up claiming just
    // stays detached — exactly what removal meant.
    const pid = ranges ? slotStartId(oldChild) : null;
    if (pid !== null && ranges.get(pid) === oldChild) {
      const frag = document.createDocumentFragment();
      const after = stashRange(frag, oldChild, pid);
      ranges.set(pid, frag);
      oldChild = after;
      continue;
    }
    callNodeMethod(parent, "removeChild", [oldChild]);
    oldChild = next;
  }
}

/**
 * Identity-first grafting (DR-5): a wholesale-inserted source subtree (a
 * new parent with no old counterpart) carries the source's own bare marker
 * pairs for the slot occurrences it contains — but occurrence identity,
 * not position, owns client ranges, so the reconcile records every such
 * subtree root at insertion, and this walk swaps each bare pair whose
 * occurrence still has a live range in the index (attached under a
 * departed old parent, or stashed as a fragment by the removal loop) for
 * that range — interior, and the client state mounted in it, intact.
 * Recording-at-insert is what makes "a live range was detached because its
 * parent didn't match" an unreachable state: every place a live range
 * could be owed is on the list by construction, no full-frame repair scan
 * to miss a case. The swap runs AFTER the reconcile — the range may still
 * be attached at (or after) a sibling cursor mid-walk, and moving it out
 * from under the cursor would corrupt the walk; by flush time every cursor
 * is dead and the removal loop has stashed whatever it reached. Same
 * traversal rules as the index (descend server-owned elements, never range
 * interiors or nested frames — those are child-owned). Index entries no
 * graft site claims just stay detached — exactly what removal meant.
 */
function flushGrafts(node, ranges) {
  const type = node.nodeType;
  if (type !== ELEMENT_NODE) {
    if (type === null || typeof type !== "object") return;
    if (!isFormElement(node)) return;
  }
  let has = node.hasAttribute;
  if (typeof has !== "function") {
    const proto = Object.getPrototypeOf(node);
    if (Reflect.get(proto, "localName", node) === "form")
      has = Reflect.get(proto, "hasAttribute", node);
  }
  if (Reflect.apply(has, node, [FRAME_ID_ATTR])) return;
  let n = node.firstChild;
  while (n) {
    const id = slotStartId(n);
    if (id !== null) {
      const next = afterRange(n, id);
      const displaced = ranges.get(id);
      if (displaced) {
        ranges.delete(id);
        placeRange(node, displaced, id, n);
        // Detach the fresh (bare) marker pair the source shipped.
        stashRange(document.createDocumentFragment(), n, id);
      }
      n = next;
      continue;
    }
    flushGrafts(n, ranges);
    n = n.nextSibling;
  }
}

/**
 * Detach the range `[start .. slot:<id>:end]` into `frag` preserving sibling
 * order; returns the node that followed the range's end marker.
 */
function stashRange(frag, start, id) {
  const end = slotEnd(id);
  let n = start;
  while (n) {
    const next = n.nextSibling;
    const isEnd = n.nodeType === COMMENT_NODE && n.data === end;
    frag.appendChild(n);
    if (isEnd) return next;
    n = next;
  }
  return null;
}
