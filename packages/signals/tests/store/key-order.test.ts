/**
 * Index keys a store adds past its raw object (setter, derive or optimistic
 * writes) enumerate in `Reflect.ownKeys` order: ascending and before the
 * named keys, as a plain object lists them.
 */
import { describe, expect, it } from "vitest";
import {
  action,
  createMemo,
  createOptimisticStore,
  createProjection,
  createRoot,
  createStore,
  flush,
  snapshot
} from "../../src/index.js";

const plainKeys = (seed: object, write: (o: any) => void) => {
  const o: any = { ...seed };
  write(o);
  return Reflect.ownKeys(o);
};

describe("store key order", () => {
  it("lists an index key added to a record before its named keys", () => {
    const write = (d: any) => {
      d[0] = "x";
    };
    const [s, set] = createStore<any>({ a: 1 });
    set(write);
    flush();
    expect(Reflect.ownKeys(s)).toEqual(plainKeys({ a: 1 }, write));
    expect(Object.keys(s)).toEqual(["0", "a"]);
    expect(JSON.stringify(s)).toBe('{"0":"x","a":1}');
  });

  it("lists an added 2^32 - 1 key as a named key, not an index", () => {
    const write = (d: any) => {
      d[4294967295] = "max";
      d[5] = "i";
    };
    const [s, set] = createStore<any>({ b: 1 });
    set(write);
    flush();
    expect(Reflect.ownKeys(s)).toEqual(plainKeys({ b: 1 }, write));
    expect(Object.keys(s)).toEqual(["5", "b", "4294967295"]);
  });

  it("keeps 2^32 - 1 as array metadata when a draft writes it", () => {
    const items = Object.assign(["row"], { "4294967295": "seed" });
    const [store, setStore] = createStore({ items });
    setStore(draft => {
      draft.items["4294967295"] = "updated";
    });
    flush();

    expect(store.items.length).toBe(1);
    expect(store.items["4294967295"]).toBe("updated");
    expect(Reflect.ownKeys(store.items)).toEqual(Reflect.ownKeys(items));
  });

  it("writes 2^32 - 1 through an optimistic array as metadata", async () => {
    const { store, set, dispose } = createRoot(dispose => {
      const [store, set] = createOptimisticStore({
        items: Object.assign(["row"], { "4294967295": "seed" })
      });
      return { store, set, dispose };
    });
    try {
      await action(function* () {
        set(draft => {
          draft.items["4294967295"] = "updated";
        });
        yield Promise.resolve();
        expect(store.items.length).toBe(1);
        expect(store.items["4294967295"]).toBe("updated");
      })();
    } finally {
      dispose();
    }
  });

  it("lists a new 2^32 - 1 key before a record's symbols", () => {
    const meta = Symbol("meta");
    const [store, setStore] = createStore<{ [meta]: number; "4294967295"?: number }>({ [meta]: 1 });
    setStore(draft => {
      draft["4294967295"] = 2;
    });
    flush();

    expect(Reflect.ownKeys(store)).toEqual(["4294967295", meta]);
  });

  it("lists new array metadata before existing symbols", () => {
    const meta = Symbol("meta");
    const items = Object.assign(["row"] as string[] & { tag?: number }, { [meta]: true });
    const [store, set] = createStore({ items });
    set(draft => {
      draft.items.tag = 2;
    });
    flush();

    expect(Reflect.ownKeys(store.items)).toEqual(["0", "length", "tag", meta]);
  });

  it("orders keys added by an optimistic view over another store", async () => {
    const meta = Symbol("meta");
    const { view, set, dispose } = createRoot(dispose => {
      const [base] = createStore<{ [meta]: number; tag?: string; 0?: boolean }>({ [meta]: 1 });
      const [view, set] = createOptimisticStore(base);
      return { view, set, dispose };
    });
    try {
      await action(function* () {
        set(draft => {
          draft.tag = "new";
          draft[0] = true;
        });
        yield Promise.resolve();
        expect(Reflect.ownKeys(view)).toEqual(["0", "tag", meta]);
      })();
    } finally {
      dispose();
    }
  });

  it("enumerates a chained array's current metadata alongside its own keys", async () => {
    const meta = Symbol("meta");
    const items = Object.assign(["row"] as string[] & { tag?: string }, { [meta]: 1 });
    const [base, setBase] = createStore({ items });
    const { view, set, dispose } = createRoot(dispose => {
      const [view, set] = createOptimisticStore(base);
      return { view, set, dispose };
    });
    try {
      expect(Reflect.ownKeys(view.items)).toEqual(["0", "length", meta]);
      setBase(draft => {
        draft.items.tag = "base";
      });
      flush();
      expect(Reflect.ownKeys(view.items)).toEqual(["0", "length", "tag", meta]);
      await action(function* () {
        set(draft => {
          draft.items.tag = "guess";
        });
        yield Promise.resolve();
        expect(Reflect.ownKeys(view.items)).toEqual(["0", "length", "tag", meta]);
        expect(view.items.tag).toBe("guess");
      })();
    } finally {
      dispose();
    }
  });

  it("enumerates a chained array's metadata without reading covered base rows", async () => {
    let reads = 0;
    const items = Object.assign(["row"], { tag: "base" });
    Object.defineProperty(items, "0", {
      configurable: true,
      enumerable: true,
      get() {
        reads++;
        return "row";
      }
    });
    const [base, setBase] = createStore({ items });
    const { view, set, dispose } = createRoot(dispose => {
      const [view, set] = createOptimisticStore(base);
      return { view, set, dispose };
    });
    try {
      setBase(draft => {
        draft.items.tag = "changed";
      });
      flush();
      await action(function* () {
        set(draft => {
          draft.items[0] = "guess";
        });
        yield Promise.resolve();
        reads = 0;
        expect(Reflect.ownKeys(view.items)).toEqual(["0", "length", "tag"]);
        expect(reads).toBe(0);
      })();
    } finally {
      dispose();
    }
  });

  it("lists added index keys in ascending order", () => {
    const write = (d: any) => {
      d.byId[3] = "c";
      d.byId[1] = "a";
    };
    const [s, set] = createStore<any>({ byId: { 10: "j", name: "n" } });
    set(write);
    flush();
    expect(Object.keys(s.byId)).toEqual(["1", "3", "10", "name"]);
    expect(Object.keys(s.byId)).toEqual(Object.keys(snapshot(s).byId));
  });

  it("orders the keys a projection's derive adds", () => {
    const meta = Symbol("meta");
    const [src, setSrc] = createStore({ on: false });
    let p!: any;
    let keys!: () => (string | symbol)[];
    createRoot(() => {
      p = createProjection(
        (d: any) => {
          if (src.on) {
            d[0] = "x";
            d.b = 2;
            d.list[3] = "c";
          }
        },
        { a: 1, [meta]: true, list: { 10: "j" } } as any
      );
      keys = createMemo(() => Reflect.ownKeys(p));
    });
    flush();
    setSrc(d => {
      d.on = true;
    });
    flush();
    expect(keys()).toEqual(["0", "a", "list", "b", meta]);
    expect(Object.keys(p.list)).toEqual(["3", "10"]);
  });

  it("orders the keys an optimistic write adds", () => {
    const meta = Symbol("meta");
    let o!: any, setO!: any;
    let keys!: () => (string | symbol)[];
    createRoot(() => {
      [o, setO] = createOptimisticStore<any>({ a: 1, [meta]: true, list: { 10: "j" } });
      keys = createMemo(() => Reflect.ownKeys(o));
    });
    flush();
    const act = action(function* () {
      setO((d: any) => {
        d[0] = "x";
        d.b = 2;
        d.list[3] = "c";
      });
      yield new Promise(() => {});
    });
    act();
    flush();
    expect(keys()).toEqual(["0", "a", "list", "b", meta]);
    expect(Object.keys(o.list)).toEqual(["3", "10"]);
  });

  it("re-runs a keys reader into the ordered keys", () => {
    const [s, set] = createStore<any>({ list: { 10: "j" } });
    let keys!: () => string;
    createRoot(() => {
      keys = createMemo(() => Object.keys(s.list).join(","));
    });
    flush();
    expect(keys()).toBe("10");
    set((d: any) => {
      d.list[3] = "c";
    });
    flush();
    expect(keys()).toBe("3,10");
  });
});
