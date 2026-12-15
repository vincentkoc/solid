// #5024: a target whose last node is released drops its emptied node
// dictionaries, so a store the app still holds keeps no per-target residue
// after its readers are disposed.
import { test, expect } from "vitest";
import {
  createEffect,
  createOptimisticStore,
  createRoot,
  createStore,
  flush,
  markRaw
} from "../../src/index.js";
import { targetOf } from "../_thin/target.js";

test("#5024 releasing the last node of a target drops its dictionaries", () => {
  const [store] = createStore([
    { id: "a", x: 1 },
    { id: "b", x: 2 }
  ]);
  let dispose!: () => void;
  createRoot(d => {
    dispose = d;
    createEffect(
      () => store.map(r => r.x + ("id" in r ? 1 : 0)),
      () => {}
    );
  });
  flush();
  const row = targetOf(store[0]);
  expect(row.n).not.toBe(null);
  expect(row.h).not.toBe(null);
  dispose();
  flush();
  expect(row.n).toBe(null);
  expect(row.h).toBe(null);
  expect(targetOf(store).n).toBe(null);

  // a later reader makes fresh nodes and still sees writes
  const seen: number[] = [];
  createRoot(() =>
    createEffect(
      () => store[0].x,
      v => void seen.push(v)
    )
  );
  flush();
  expect(seen).toEqual([1]);
});
for (const chained of [false, true]) {
  for (const membership of [false, true]) {
    test(`last-reader cleanup leaves an untouched accessor unevaluated (chained=${chained}, membership=${membership})`, () => {
      let reads = 0;
      const [base] = createStore({
        get x(): number {
          if (this !== base) throw new Error("getter lost its receiver");
          return ++reads;
        }
      });
      const store = chained ? createOptimisticStore(base)[0] : base;
      const track = () =>
        createRoot(stop => {
          createEffect(
            () => (membership ? "x" in store : store.x),
            () => {}
          );
          return stop;
        });
      const first = track();
      const last = track();
      flush();
      expect(reads).toBe(membership ? 0 : 2);
      first();
      last();
      expect(reads).toBe(membership ? 0 : 2);
      if (membership) {
        expect(targetOf(base).n).toBe(null);
        expect(targetOf(base).h).toBe(null);
      }
      expect(store.x).toBe(membership ? 1 : 3);
    });
  }
}

test("disposing an accessor reader keeps the identity of its object result", () => {
  const child = { n: 1 };
  const [store, set] = createStore({
    child,
    get alias() {
      return child;
    }
  });
  const dispose = createRoot(stop => {
    createEffect(
      () => store.alias,
      () => {}
    );
    return stop;
  });
  flush();
  set(draft => {
    draft.child.n = 2;
  });
  flush();
  const before = store.alias;
  expect(before.n).toBe(1);
  dispose();
  expect(store.alias).toBe(before);
  expect(store.alias.n).toBe(1);
});

test("disposing the reader keeps a data override of an equally valued getter", () => {
  let answer = 8;
  const [store, setStore] = createStore({
    get x() {
      return answer;
    }
  });
  const stop = createRoot(dispose => {
    createEffect(
      () => store.x,
      () => {}
    );
    return dispose;
  });
  flush();
  setStore(draft => {
    Object.defineProperty(draft, "x", {
      value: 7,
      configurable: true,
      enumerable: true,
      writable: true
    });
  });
  flush();
  answer = 7;
  stop();
  answer = 9;
  expect(store.x).toBe(7);
});

test("a data write that differs from a proxy's get result survives disposal", () => {
  const raw = new Proxy(
    { x: 1 },
    {
      get(target, key, receiver) {
        return key === "x" ? 2 : Reflect.get(target, key, receiver);
      }
    }
  );
  const [store, setStore] = createStore(raw);
  const stop = createRoot(dispose => {
    createEffect(
      () => store.x,
      () => {}
    );
    return dispose;
  });
  setStore(draft => {
    draft.x = 1;
  });
  flush();
  expect(store.x).toBe(1);
  stop();
  expect(store.x).toBe(1);
});

test("data slot cleanup reads only the descriptor's own fields", () => {
  const [store] = createStore({ x: 1 });
  const dispose = createRoot(stop => {
    createEffect(
      () => store.x,
      () => {}
    );
    return stop;
  });
  flush();
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, "get");
  try {
    Object.defineProperty(Object.prototype, "get", {
      configurable: true,
      get() {
        throw new Error("read inherited descriptor field");
      }
    });
    dispose();
  } finally {
    Reflect.deleteProperty(Object.prototype, "get");
    if (previous) Object.defineProperty(Object.prototype, "get", previous);
  }
  expect(store.x).toBe(1);
});

test("a proxy read of a setter-only slot stays live after disposal", () => {
  let live = 1;
  const raw = new Proxy(
    { set x(_value: number) {} },
    {
      get(target, key, receiver) {
        return key === "x" ? live : Reflect.get(target, key, receiver);
      }
    }
  );
  const [store] = createStore(raw);
  const dispose = createRoot(stop => {
    createEffect(
      () => store.x,
      () => {}
    );
    return stop;
  });
  flush();
  dispose();
  live = 2;
  expect(store.x).toBe(2);
});

test("disposing a reader after deletion leaves the raw value unread", () => {
  let retired = false;
  const raw = new Proxy({ x: 1 } as { x?: number }, {
    get(target, key, receiver) {
      if (key === "x" && retired) throw new Error("get after deletion");
      return Reflect.get(target, key, receiver);
    }
  });
  const [store, setStore] = createStore(raw);
  const stop = createRoot(dispose => {
    createEffect(
      () => store.x,
      () => {}
    );
    return dispose;
  });
  flush();
  setStore(draft => {
    delete draft.x;
  });
  flush();
  retired = true;
  expect(stop).not.toThrow();
  expect("x" in store).toBe(false);
});

test("releasing a data override leaves its revoked value opaque", () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  const [store, setStore] = createStore<{ x: object | number }>({
    get x() {
      return 2;
    }
  });
  const stop = createRoot(dispose => {
    createEffect(
      () => store.x,
      () => {}
    );
    return dispose;
  });
  setStore(draft => {
    Object.defineProperty(draft, "x", {
      value: markRaw(proxy),
      writable: true,
      configurable: true,
      enumerable: true
    });
  });
  flush();
  expect(store.x).toBe(proxy);
  revoke();
  expect(stop).not.toThrow();
});

test.each([false, true])(
  "retains a write made during the last descriptor check (membership=%s)",
  membership => {
    let reenter: (() => void) | undefined;
    const raw = new Proxy<{ x?: number }>(
      { x: 1 },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === "x" && reenter) {
            const write = reenter;
            reenter = undefined;
            write();
          }
          return Reflect.getOwnPropertyDescriptor(target, key);
        }
      }
    );
    const [store, set] = createStore(raw);
    const dispose = createRoot(stop => {
      createEffect(
        () => (membership ? "x" in store : store.x),
        () => {}
      );
      return stop;
    });
    flush();
    reenter = () =>
      set(draft => {
        if (membership) delete draft.x;
        else draft.x = 2;
      });
    dispose();
    flush();
    expect(reenter).toBeUndefined();
    expect("x" in store).toBe(!membership);
    expect(store.x).toBe(membership ? undefined : 2);
  }
);
