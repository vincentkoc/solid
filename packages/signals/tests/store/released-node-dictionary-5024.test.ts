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
    test(`last reader releases an untouched accessor (chained=${chained}, membership=${membership})`, () => {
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
      expect(targetOf(base).n).toBe(null);
      expect(targetOf(base).h).toBe(null);
      expect(store.x).toBe(membership ? 1 : 3);
    });
  }
}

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

function withInheritedDescriptorValue<T>(run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(Object.prototype, "value");
  if (original) Object.setPrototypeOf(original, null);
  try {
    Object.defineProperty(Object.prototype, "value", { value: 5, configurable: true });
    return run();
  } finally {
    if (original) Object.defineProperty(Object.prototype, "value", original);
    else Reflect.deleteProperty(Object.prototype, "value");
  }
}

test("an inherited descriptor value does not turn an accessor into a data slot", () => {
  let reads = 0;
  const [store] = createStore({
    get x(): number {
      if (this !== store) throw new Error("raw getter");
      return ++reads;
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
  withInheritedDescriptorValue(stop);
  expect(reads).toBe(1);
  expect(targetOf(store).n).toBe(null);
});

test("staging deletion keeps an accessor when descriptors inherit a value", () => {
  const [store, setStore] = createStore<{ x?: number }>({
    get x() {
      return 7;
    }
  });
  const before = withInheritedDescriptorValue(() => {
    setStore(draft => {
      delete draft.x;
    });
    return store.x;
  });
  flush();
  expect(before).toBe(7);
  expect("x" in store).toBe(false);
});

test("a length descriptor without a value keeps the store length", () => {
  const [store, setStore] = createStore([1, 2, 3]);
  const descriptor = Object.assign(Object.create(null), { enumerable: false });
  withInheritedDescriptorValue(() => {
    setStore(draft => {
      Object.defineProperty(draft, "length", descriptor);
    });
  });
  flush();
  expect(store.length).toBe(3);
  expect(store[2]).toBe(3);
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
