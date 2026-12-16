/**
 * Rule test (INTERNALS-STORE-STATE.md RUL-12 / recon-snap R37 gap) — a shared
 * object reachable through two paths of the same store is ONE logical node:
 * a write through path A must be visible through path B on reads, snapshot,
 * and subscriptions. Under CoW this is the multi-parent (DAG) privatization
 * case: path-copying walks one ancestor chain, so correctness requires
 * per-object registration resolution during traversal, not blind raw-pointer
 * following.
 */
import { describe, expect, it } from "vitest";
import { createEffect, createRoot, createStore, flush, snapshot } from "../../src/index.js";

describe("shared child reachable via two parents", () => {
  it("write through path A is visible through path B: reads, snapshot, subscription", () => {
    const shared = { count: 1 };
    const [s, setS] = createStore({ a: { child: shared }, b: { child: shared } });
    const seen: number[] = [];
    createRoot(() => {
      createEffect(
        () => s.b.child.count,
        v => {
          seen.push(v);
        }
      );
    });
    flush();
    expect(seen).toEqual([1]);

    // Same logical node through both paths.
    expect(s.a.child).toBe(s.b.child);

    setS(d => {
      d.a.child.count = 2;
    });
    flush();

    // Path-B read, subscription, and snapshot all see the path-A write.
    expect(s.b.child.count).toBe(2);
    expect(seen).toEqual([1, 2]);
    expect(snapshot(s.b).child.count).toBe(2);
    expect(snapshot(s).b.child.count).toBe(2);

    // Snapshot coherence: the shared child is one object in the copy too.
    const snap = snapshot(s);
    expect(snap.a.child).toBe(snap.b.child);

    // Source object was never mutated.
    expect(shared.count).toBe(1);
  });

  it("cycle through two paths stays coherent after a write (reads)", () => {
    const node: any = { name: "n", self: null };
    node.self = node;
    const [s, setS] = createStore({ root: node });
    expect(s.root.self).toBe(s.root);

    setS(d => {
      d.root.name = "renamed";
    });
    flush();

    expect(s.root.self.name).toBe("renamed");
    const snap = snapshot(s.root);
    expect(snap.name).toBe("renamed");
    expect(snap.self.name).toBe("renamed");
    expect(node.name).toBe("n");
  });

  // FINDING-3 (docs/rules-mining/FINDINGS.md): failed on the legacy store — the
  // copy routine registered copies AFTER descending, breaking cycle identity
  // for written cyclic objects. FIXED by the rewrite's snapshot walk (owned
  // copies register before descent); flipped to plain `it` 2026-08-18.
  it("snapshot preserves cycle identity on a written cyclic object", () => {
    const node: any = { name: "n", self: null };
    node.self = node;
    const [s, setS] = createStore({ root: node });

    setS(d => {
      d.root.name = "renamed";
    });
    flush();

    const snap = snapshot(s.root);
    expect(snap.self).toBe(snap);
  });
});

it.each([
  { first: true, hidden: false },
  { first: false, hidden: false },
  { first: true, hidden: true },
  { first: false, hidden: true }
])(
  "a child edit keeps a snapshot's direct self-reference ($first, $hidden)",
  ({ first, hidden }) => {
    type Row = { self: Row; child: { value: number } };
    const raw = {} as Row;
    const assignSelf = () =>
      Object.defineProperty(raw, "self", {
        value: raw,
        enumerable: !hidden,
        writable: true,
        configurable: true
      });
    if (first) assignSelf();
    raw.child = { value: 0 };
    if (!first) assignSelf();
    const [store, set] = createStore(raw);
    expect(snapshot(store)).toBe(raw);
    set(d => {
      d.child.value = 1;
    });
    flush();
    const result = snapshot(store);
    expect(result.self).toBe(result);
    expect(result.self.child.value).toBe(1);
    expect(raw.self).toBe(raw);
    expect(raw.child.value).toBe(0);
  }
);

it.each([false, true])(
  "keeps a materialized two-record cycle after an edit (edit root=%s)",
  root => {
    type Node = { value: number; next: Node };
    const first = { value: 0 } as Node;
    const second = { value: 1, next: first };
    first.next = second;
    const [store, set] = createStore(first);
    expect(store.next.next).toBe(store);
    const initial = snapshot(store);
    set(d => {
      (root ? d : d.next).value = 9;
    });
    flush();
    const copy = snapshot(store);
    expect(copy.next.next).toBe(copy);
    expect(copy.value).toBe(root ? 9 : 0);
    expect(copy.next.value).toBe(root ? 1 : 9);
    expect(initial).toBe(first);
    expect(initial.next).toBe(second);
    expect([first.value, second.value]).toEqual([0, 1]);
  }
);

it.each([false, true])(
  "closes a cycle reached before a separate child edit (hidden=%s)",
  hidden => {
    type Row = { next: { back: Row }; leaf: { value: number } };
    const raw = {} as Row;
    raw.next = {} as Row["next"];
    Object.defineProperty(raw.next, "back", {
      value: raw,
      enumerable: !hidden,
      writable: !hidden,
      configurable: true
    });
    raw.leaf = { value: 1 };
    const [store, set] = createStore(raw);
    expect(store.next.back).toBe(store);
    expect(snapshot(store)).toBe(raw);
    set(d => {
      d.leaf.value = 2;
    });
    flush();
    const copy = snapshot(store);
    expect(copy.next.back).toBe(copy);
    expect(copy.next.back.leaf.value).toBe(2);
    expect(Object.getOwnPropertyDescriptor(copy.next, "back")?.enumerable).toBe(!hidden);
    expect(raw.next.back).toBe(raw);
    expect(raw.leaf.value).toBe(1);
  }
);

it("keeps a hidden symbol absent from a copy when its back-edge resolves", () => {
  const hidden = Symbol();
  const edited = Symbol();
  type Parent = { child: { [hidden]: Parent; [edited]: { count: number } } };
  const raw = { child: {} } as Parent;
  Object.defineProperty(raw.child, hidden, { value: raw });
  raw.child[edited] = { count: 0 };
  const [store, set] = createStore(raw);
  expect(store.child[hidden]).toBe(store);
  set(d => {
    d.child[edited].count = 1;
  });
  flush();
  const copy = snapshot(store);
  expect(copy.child[edited].count).toBe(1);
  expect(Object.hasOwn(copy.child, hidden)).toBe(false);
  expect(raw.child[hidden]).toBe(raw);
});

it("preserves an unread accessor on a record copied only to close a cycle", () => {
  type Parent = { edge: { parent: Parent; readonly other: number }; leaf: { value: number } };
  const raw = {} as Parent;
  const getter = () => {
    throw Error("unread accessor evaluated");
  };
  raw.edge = Object.defineProperty({ parent: raw }, "other", { get: getter }) as Parent["edge"];
  raw.leaf = { value: 0 };
  const [store, set] = createStore(raw);
  expect(store.edge.parent).toBe(store);
  set(d => {
    d.leaf.value = 1;
  });
  flush();
  const copy = snapshot(store);
  expect(copy.edge.parent).toBe(copy);
  expect(Object.getOwnPropertyDescriptor(copy.edge, "other")?.get).toBe(getter);
});

it("leaves unknown descendants of an unread sibling alone", () => {
  const trap = () => {
    throw Error("unread proxy inspected");
  };
  const box = new Proxy(
    {},
    { get: trap, ownKeys: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap }
  );
  const bridge = { box };
  const [store, set] = createStore({ value: 1, bridge });
  set(d => {
    d.value = 2;
  });
  flush();
  expect(snapshot(store).bridge).toBe(bridge);
});

it("reads a materialized back-reference once when closing a snapshot cycle", () => {
  type Root = { edge: { parent: Root }; leaf: { value: number } };
  const raw = {} as Root;
  let reads = 0;
  let armed = false;
  raw.edge = new Proxy(
    { parent: raw },
    {
      get(target, key, receiver) {
        if (armed && key === "parent" && ++reads > 1) throw Error("repeated back-reference read");
        return Reflect.get(target, key, receiver);
      }
    }
  );
  raw.leaf = { value: 0 };
  const [store, set] = createStore(raw);
  expect(store.edge.parent).toBe(store);
  set(draft => {
    draft.leaf.value = 1;
  });
  flush();
  armed = true;
  const captured = snapshot(store);
  expect(captured.edge.parent).toBe(captured);
  expect(reads).toBe(1);
});

it("preserves a boxed descriptor's opaque data value", () => {
  let armed = false;
  const payload = new Proxy(
    {},
    {
      get(target, key, receiver) {
        if (armed && typeof key === "symbol") throw Error("opaque value inspected");
        return Reflect.get(target, key, receiver);
      }
    }
  );
  const [store, set] = createStore<{ hidden?: object }>({});
  set(draft => {
    Object.defineProperty(draft, "hidden", {
      value: payload,
      enumerable: false,
      writable: true,
      configurable: true
    });
  });
  flush();
  armed = true;
  const desc = Object.getOwnPropertyDescriptor(snapshot(store), "hidden");
  expect(desc?.value).toBe(payload);
  expect(desc?.enumerable).toBe(false);
});

it("copies a hidden materialized back-reference from its descriptor", () => {
  type Root = { edge: { parent: Root }; leaf: { value: number } };
  const raw = {} as Root;
  let armed = false;
  const target = Object.defineProperty({}, "parent", {
    value: raw,
    configurable: true
  }) as Root["edge"];
  raw.edge = new Proxy(target, {
    get(object, key, receiver) {
      if (armed && key === "parent") throw Error("back-reference value read");
      return Reflect.get(object, key, receiver);
    }
  });
  raw.leaf = { value: 0 };
  const [store, set] = createStore(raw);
  expect(store.edge.parent).toBe(store);
  set(draft => {
    draft.leaf.value = 1;
  });
  flush();
  armed = true;
  const copy = snapshot(store);
  expect(Object.getOwnPropertyDescriptor(copy.edge, "parent")?.value).toBe(copy);
});

it("keeps a wide untouched plain record when an array index is inherited read-only", () => {
  const raw = Object.fromEntries(Array.from({ length: 260 }, (_, i) => [`key${i}`, i]));
  const [store] = createStore(raw);
  const length = Array.prototype.length;
  const original = Object.getOwnPropertyDescriptor(Array.prototype, "257");
  let copy;
  try {
    Object.defineProperty(Array.prototype, "257", { value: 0, configurable: true });
    copy = snapshot(store);
  } finally {
    if (original) Object.defineProperty(Array.prototype, "257", original);
    else Reflect.deleteProperty(Array.prototype, "257");
    Array.prototype.length = length;
  }
  expect(copy).toBe(raw);
});
