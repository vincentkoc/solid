import { describe, expect, test } from "vitest";
import {
  createStore,
  reconcile,
  snapshot,
  $TRACK,
  createMemo,
  createRoot,
  createEffect,
  createRenderEffect,
  flush
} from "../../src/index.js";

describe("setState with reconcile", () => {
  test("Reconcile a simple object", () => {
    const [state, setState] = createStore<{ data: number; missing?: string }>({
      data: 2,
      missing: "soon"
    });
    expect(state.data).toBe(2);
    expect(state.missing).toBe("soon");
    setState(reconcile({ data: 5 }, "id"));
    flush();
    expect(state.data).toBe(5);
    expect(state.missing).toBeUndefined();
  });

  test.each([
    [0, -0],
    [-0, 0]
  ])("reconciling signed zero updates record fields and array slots", (before, after) => {
    const [record, setRecord] = createStore({ n: before });
    const [slots, setSlots] = createStore([before]);
    const { reciprocal, stop } = createRoot(stop => ({
      reciprocal: createMemo(() => [1 / record.n, 1 / slots[0]]),
      stop
    }));
    try {
      flush();
      expect(reciprocal()).toEqual([1 / before, 1 / before]);
      setRecord(reconcile({ n: after }, null));
      setSlots(reconcile([after], null));
      expect([record.n, slots[0]]).toEqual([before, before]);
      flush();
      expect([record.n, slots[0]]).toEqual([after, after]);
      expect(reciprocal()).toEqual([1 / after, 1 / after]);
    } finally {
      stop();
    }
  });

  test("Reconcile array with nulls", () => {
    const [state, setState] = createStore<Array<string | null>>([null, "a"]);
    expect(state[0]).toBe(null);
    expect(state[1]).toBe("a");
    setState(reconcile(["b", null], "id"));
    flush();
    expect(state[0]).toBe("b");
    expect(state[1]).toBe(null);
  });

  test("Reconcile a simple object on a nested path", () => {
    const [state, setState] = createStore<{
      data: { user: { firstName: string; middleName: string; lastName?: string } };
    }>({
      data: { user: { firstName: "John", middleName: "", lastName: "Snow" } }
    });
    expect(state.data.user.firstName).toBe("John");
    expect(state.data.user.lastName).toBe("Snow");
    setState(s => {
      reconcile({ firstName: "Jake", middleName: "R" }, "id")(s.data.user);
    });
    flush();
    expect(state.data.user.firstName).toBe("Jake");
    expect(state.data.user.middleName).toBe("R");
    expect(state.data.user.lastName).toBeUndefined();
  });

  test("reconcile callback returns undefined and mutates the draft (#5379)", () => {
    const [state, setState] = createStore({ item: { name: "before" } });
    let result: unknown;
    setState(draft => {
      result = reconcile({ name: "after" }, null)(draft.item);
    });
    flush();
    expect(result).toBeUndefined();
    expect(state.item.name).toBe("after");
  });

  test("Reconcile reorder a keyed array", () => {
    const JOHN = { id: 1, firstName: "John", lastName: "Snow" },
      NED = { id: 2, firstName: "Ned", lastName: "Stark" },
      BRANDON = { id: 3, firstName: "Brandon", lastName: "Start" },
      ARYA = { id: 4, firstName: "Arya", lastName: "Start" };
    const [state, setState] = createStore({ users: [JOHN, NED, BRANDON] });
    expect(Object.is(snapshot(state.users[0]), JOHN)).toBe(true);
    expect(Object.is(snapshot(state.users[1]), NED)).toBe(true);
    expect(Object.is(snapshot(state.users[2]), BRANDON)).toBe(true);
    setState(s => {
      reconcile([NED, JOHN, BRANDON], "id")(s.users);
    });
    flush();
    expect(Object.is(snapshot(state.users[0]), NED)).toBe(true);
    expect(Object.is(snapshot(state.users[1]), JOHN)).toBe(true);
    expect(Object.is(snapshot(state.users[2]), BRANDON)).toBe(true);
    setState(s => {
      reconcile([NED, BRANDON, JOHN], "id")(s.users);
    });
    flush();
    expect(Object.is(snapshot(state.users[0]), NED)).toBe(true);
    expect(Object.is(snapshot(state.users[1]), BRANDON)).toBe(true);
    expect(Object.is(snapshot(state.users[2]), JOHN)).toBe(true);
    setState(s => {
      reconcile([NED, BRANDON, JOHN, ARYA], "id")(s.users);
    });
    flush();
    expect(Object.is(snapshot(state.users[0]), NED)).toBe(true);
    expect(Object.is(snapshot(state.users[1]), BRANDON)).toBe(true);
    expect(Object.is(snapshot(state.users[2]), JOHN)).toBe(true);
    expect(Object.is(snapshot(state.users[3]), ARYA)).toBe(true);
    setState(s => {
      reconcile([BRANDON, JOHN, ARYA], "id")(s.users);
    });
    flush();
    expect(Object.is(snapshot(state.users[0]), BRANDON)).toBe(true);
    expect(Object.is(snapshot(state.users[1]), JOHN)).toBe(true);
    expect(Object.is(snapshot(state.users[2]), ARYA)).toBe(true);
  });

  test("Reconcile overwrite in non-keyed merge mode", () => {
    const JOHN = { id: 1, firstName: "John", lastName: "Snow" },
      NED = { id: 2, firstName: "Ned", lastName: "Stark" },
      BRANDON = { id: 3, firstName: "Brandon", lastName: "Start" };
    const [state, setState] = createStore({
      users: [{ ...JOHN }, { ...NED }, { ...BRANDON }]
    });
    expect(state.users[0].id).toBe(1);
    expect(state.users[0].firstName).toBe("John");
    expect(state.users[1].id).toBe(2);
    expect(state.users[1].firstName).toBe("Ned");
    expect(state.users[2].id).toBe(3);
    expect(state.users[2].firstName).toBe("Brandon");
    setState(s => {
      reconcile([{ ...NED }, { ...JOHN }, { ...BRANDON }], "")(s.users);
    });
    flush();
    expect(state.users[0].id).toBe(2);
    expect(state.users[0].firstName).toBe("Ned");
    expect(state.users[1].id).toBe(1);
    expect(state.users[1].firstName).toBe("John");
    expect(state.users[2].id).toBe(3);
    expect(state.users[2].firstName).toBe("Brandon");
  });

  test("Reconcile top level key mismatch", () => {
    const JOHN = { id: 1, firstName: "John", lastName: "Snow" },
      NED = { id: 2, firstName: "Ned", lastName: "Stark" };

    const [user, setUser] = createStore(JOHN);
    expect(user.id).toBe(1);
    expect(user.firstName).toBe("John");
    expect(() => setUser(reconcile(NED, "id"))).toThrow();
    // expect(user.id).toBe(2);
    // expect(user.firstName).toBe("Ned");
  });

  test("Reconcile nested top level key mismatch", () => {
    const JOHN = { id: 1, firstName: "John", lastName: "Snow" },
      NED = { id: 2, firstName: "Ned", lastName: "Stark" };

    const [user, setUser] = createStore({ user: JOHN });
    expect(user.user.id).toBe(1);
    expect(user.user.firstName).toBe("John");
    expect(() =>
      setUser(s => {
        reconcile(NED, "id")(s.user);
      })
    ).toThrow();
    // expect(user.user.id).toBe(2);
    // expect(user.user.firstName).toBe("Ned");
  });

  test("Reconcile top level key missing", () => {
    const [store, setStore] = createStore<{ id?: number; value?: string }>({
      id: 0,
      value: "value"
    });
    expect(() => setStore(reconcile({}, "id"))).toThrow();
    // expect(store.id).toBe(undefined);
    // expect(store.value).toBe(undefined);
  });

  test("Reconcile overwrite an object with an array", () => {
    const [store, setStore] = createStore<{ value: {} | [] }>({
      value: { a: { b: 1 } }
    });

    setStore(reconcile({ value: { c: [1, 2, 3] } }, "id"));
    flush();
    expect(store.value).toEqual({ c: [1, 2, 3] });
  });

  test("Reconcile overwrite an array with an object", () => {
    const [store, setStore] = createStore<{ value: {} | [] }>({
      value: [1, 2, 3]
    });
    setStore(reconcile({ value: { name: "John" } }, "id"));
    flush();
    expect(Array.isArray(store.value)).toBeFalsy();
    expect(store.value).toEqual({ name: "John" });
    setStore(reconcile({ value: [1, 2, 3] }, "id"));
    flush();
    expect(store.value).toEqual([1, 2, 3]);
    setStore(reconcile({ value: { q: "aa" } }, "id"));
    flush();
    expect(store.value).toEqual({ q: "aa" });
  });
  test("Reconcile keyed trailing removal notifies $TRACK subscribers", () => {
    let effectRunCount = 0;
    const [state, setState] = createStore({ arr: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    createRoot(() => {
      createRenderEffect(
        () => {
          effectRunCount++;
          // accessing $TRACK subscribes to ownKeys notifications on arr
          (state.arr as any)[$TRACK];
          return undefined;
        },
        () => undefined
      );
    });
    // flush to run the effect initially
    flush();
    const runsBefore = effectRunCount;
    setState(s => {
      reconcile([{ id: 1 }, { id: 2 }], "id")(s.arr);
    });
    // flush to propagate invalidation and re-run the effect
    flush();
    expect(effectRunCount).toBeGreaterThan(runsBefore);
  });

  test("Reconcile overwrite tracked array with object updates the signal node", () => {
    const [store, setStore] = createStore<{ value: any }>({ value: [1, 2] });
    let derived: any;

    // Establish a tracking subscription on store.value so a signal node is created for it
    createRoot(() => {
      derived = createMemo(() => store.value);
    });
    expect(Array.isArray(derived())).toBe(true);

    setStore(reconcile({ value: { a: 1 } }, "id"));
    flush();

    expect(Array.isArray(derived())).toBe(false);
    expect((derived() as any).a).toBe(1);
  });

  test("Keyed reconcile preserves null entries between keyed objects (#2772)", () => {
    const [state, setState] = createStore<Array<{ id: number; value?: string } | null>>([
      { id: 1 },
      null,
      { id: 2 }
    ]);
    setState(reconcile([{ id: 1 }, null, { id: 2, value: "updated" }], "id"));
    flush();
    expect(snapshot(state)).toEqual([{ id: 1 }, null, { id: 2, value: "updated" }]);
  });

  test("Keyed reconcile replaces a keyed object with a primitive (#2772)", () => {
    const [state, setState] = createStore<Array<{ id: number; value: string } | number>>([
      { id: 1, value: "object" }
    ]);
    setState(reconcile([5], "id"));
    flush();
    expect(snapshot(state)).toEqual([5]);
  });

  test("Reconcile keyed array shrink notifies tracked index reads and clears stale values", () => {
    const [state, setState] = createStore<{ id: number }[]>([{ id: 1 }, { id: 2 }, { id: 3 }]);
    let last: { id: number } | undefined;
    createRoot(() => {
      createEffect(
        () => state[2],
        v => {
          last = v;
        }
      );
    });
    flush();
    expect(last).toEqual({ id: 3 });

    setState(reconcile([{ id: 1 }], "id"));
    flush();

    expect(state.length).toBe(1);
    expect(last).toBe(undefined);
    // untracked reads must agree with length, not the stale node cache
    expect(state[2]).toBe(undefined);
  });

  test("Reconcile non-keyed array shrink notifies tracked index reads", () => {
    const [state, setState] = createStore<string[]>(["a", "b", "c"]);
    let last: string | undefined;
    createRoot(() => {
      createEffect(
        () => state[1],
        v => {
          last = v;
        }
      );
    });
    flush();
    expect(last).toBe("b");

    setState(reconcile(["a"], "id"));
    flush();

    expect(state.length).toBe(1);
    expect(last).toBe(undefined);
    expect(state[1]).toBe(undefined);
  });

  test("Reconcile to empty array clears tracked index reads", () => {
    const [state, setState] = createStore<{ id: number }[]>([{ id: 1 }, { id: 2 }]);
    let last: { id: number } | undefined;
    createRoot(() => {
      createEffect(
        () => state[0],
        v => {
          last = v;
        }
      );
    });
    flush();
    expect(last).toEqual({ id: 1 });

    const empty: { id: number }[] = [];
    setState(reconcile(empty, "id"));
    flush();

    expect(state.length).toBe(0);
    expect(last).toBe(undefined);
    expect(state[0]).toBe(undefined);
  });

  test("Reconcile array resize updates tracked `in` checks in both directions", () => {
    const [state, setState] = createStore<{ id: number }[]>([{ id: 1 }, { id: 2 }, { id: 3 }]);
    let has2: boolean | undefined;
    let has5: boolean | undefined;
    createRoot(() => {
      createEffect(
        () => 2 in state,
        v => {
          has2 = v;
        }
      );
      createEffect(
        () => 5 in state,
        v => {
          has5 = v;
        }
      );
    });
    flush();
    expect(has2).toBe(true);
    expect(has5).toBe(false);

    setState(reconcile([{ id: 1 }], "id"));
    flush();
    expect(has2).toBe(false);
    expect(2 in state).toBe(false);

    setState(reconcile([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }], "id"));
    flush();
    expect(has2).toBe(true);
    expect(has5).toBe(true);
    expect(5 in state).toBe(true);
  });

  test("Reconcile array growth notifies tracked reads of previously missing indices", () => {
    const [state, setState] = createStore<{ id: number }[]>([{ id: 1 }]);
    let last: { id: number } | undefined;
    createRoot(() => {
      createEffect(
        () => state[2],
        v => {
          last = v;
        }
      );
    });
    flush();
    expect(last).toBe(undefined);

    setState(reconcile([{ id: 1 }, { id: 2 }, { id: 3 }], "id"));
    flush();

    expect(last).toEqual({ id: 3 });
  });

  test("Reconcile array shrink preserves tracked named array props that remain present", () => {
    // numeric-coercible names ("1e3" -> 1000, "1.5") are properties, not indices;
    // node sync is membership-based so they must survive a resize that keeps them
    type RowsWithProps = { id: number }[] & { "1e3"?: string; "1.5"?: string };
    const prev: RowsWithProps = Object.assign([{ id: 1 }, { id: 2 }, { id: 3 }], {
      "1e3": "kept",
      "1.5": "decimal"
    });
    const [state, setState] = createStore(prev);
    let exponential: string | undefined;
    let decimal: string | undefined;
    createRoot(() => {
      createEffect(
        () => state["1e3"],
        v => {
          exponential = v;
        }
      );
      createEffect(
        () => state["1.5"],
        v => {
          decimal = v;
        }
      );
    });
    flush();
    expect(exponential).toBe("kept");
    expect(decimal).toBe("decimal");

    const next: RowsWithProps = Object.assign([{ id: 1 }], {
      "1e3": "kept",
      "1.5": "decimal"
    });
    setState(reconcile(next, "id"));
    flush();

    expect(state["1e3"]).toBe("kept");
    expect(state["1.5"]).toBe("decimal");
    expect(exponential).toBe("kept");
    expect(decimal).toBe("decimal");
    expect(state.length).toBe(1);
  });

  test("Reconcile array shrink clears tracked indices on the override path", () => {
    // a prior setter write installs STORE_OVERRIDE, routing reconcile through
    // applyStateSlow — shrink must clear removed indices there too
    const [state, setState] = createStore<{ id: number }[]>([{ id: 1 }, { id: 2 }, { id: 3 }]);
    setState(s => {
      s[3] = { id: 4 };
    });
    flush();
    let last: { id: number } | undefined;
    createRoot(() => {
      createEffect(
        () => state[3],
        v => {
          last = v;
        }
      );
    });
    flush();
    expect(last).toEqual({ id: 4 });

    setState(reconcile([{ id: 1 }], "id"));
    flush();

    expect(state.length).toBe(1);
    expect(last).toBe(undefined);
    expect(state[3]).toBe(undefined);
  });
  test("Reconcile swaps a property whose value is another store's proxy", () => {
    type Row = { id: number; name: string };
    const [rowA] = createStore<Row>({ id: 1, name: "a" });
    const [rowB] = createStore<Row>({ id: 2, name: "b" });

    // rows rendered somewhere -> live tracked nodes
    let effA: Row | undefined;
    let effB: Row | undefined;
    createRoot(() => {
      createEffect(
        () => ({ id: rowA.id, name: rowA.name }),
        v => {
          effA = v;
        }
      );
      createEffect(
        () => ({ id: rowB.id, name: rowB.name }),
        v => {
          effB = v;
        }
      );
    });
    flush();
    expect(effA).toEqual({ id: 1, name: "a" });
    expect(effB).toEqual({ id: 2, name: "b" });

    const [state, setState] = createStore<{ selected: Row }>({ selected: rowA });
    let selectedName: string | undefined;
    createRoot(() => {
      createEffect(
        () => state.selected.name,
        v => {
          selectedName = v;
        }
      );
    });
    flush();
    expect(selectedName).toBe("a");

    setState(reconcile({ selected: rowB }, "id"));
    flush();

    expect(state.selected.id).toBe(2);
    expect(state.selected.name).toBe("b");
    expect(selectedName).toBe("b");
  });

  test("Reconcile reorders an array whose items are store proxies", () => {
    type Row = { id: number; name: string };
    const [rowA] = createStore<Row>({ id: 1, name: "a" });
    const [rowB] = createStore<Row>({ id: 2, name: "b" });
    let names: string | undefined;
    createRoot(() => {
      // rows rendered somewhere -> live tracked nodes
      createEffect(
        () => rowA.name + rowB.name,
        () => {}
      );
    });
    flush();

    const [list, setList] = createStore<Row[]>([rowA, rowB]);
    createRoot(() => {
      createEffect(
        () => list.map(r => r?.name).join(","),
        v => {
          names = v;
        }
      );
    });
    flush();
    expect(names).toBe("a,b");

    setList(reconcile([rowB, rowA], "id"));
    flush();

    expect(names).toBe("b,a");
    expect(list[0].id).toBe(2);
    expect(list[1].id).toBe(1);
    expect(snapshot(list)).toEqual([
      { id: 2, name: "b" },
      { id: 1, name: "a" }
    ]);
  });

  test("Reconcile swaps keyless store-proxy property values", () => {
    type Row = { name: string };
    const [rowA] = createStore<Row>({ name: "a" });
    const [rowB] = createStore<Row>({ name: "b" });
    createRoot(() => {
      createEffect(
        () => rowA.name + rowB.name,
        () => {}
      );
    });
    flush();

    const [state, setState] = createStore<{ selected: Row }>({ selected: rowA });
    let selectedName: string | undefined;
    createRoot(() => {
      createEffect(
        () => state.selected.name,
        v => {
          selectedName = v;
        }
      );
    });
    flush();
    expect(selectedName).toBe("a");

    setState(reconcile({ selected: rowB }, "id"));
    flush();

    expect(state.selected.name).toBe("b");
    expect(selectedName).toBe("b");
  });
});

describe("reconcile with symbol-keyed properties", () => {
  const META = Symbol("meta");

  test("notifies an effect tracking a symbol-keyed property", () => {
    const [state, setState] = createStore<Record<PropertyKey, any>>({ id: 1, [META]: "old" });
    let seen: any;
    createRoot(() => {
      createEffect(
        () => state[META],
        v => {
          seen = v;
        }
      );
    });
    flush();
    expect(seen).toBe("old");

    setState(reconcile({ id: 1, [META]: "new" }, "id"));
    flush();
    expect(state[META]).toBe("new"); // value reachable, not shadowed by a stale node
    expect(seen).toBe("new"); // subscriber notified
  });

  test("string control updates through the identical path", () => {
    const [state, setState] = createStore<Record<PropertyKey, any>>({ id: 1, meta: "old" });
    let seen: any;
    createRoot(() => {
      createEffect(
        () => state.meta,
        v => {
          seen = v;
        }
      );
    });
    flush();

    setState(reconcile({ id: 1, meta: "new" }, "id"));
    flush();
    expect(state.meta).toBe("new");
    expect(seen).toBe("new");
  });

  test("string and symbol keys on the same store both update", () => {
    const [state, setState] = createStore<Record<PropertyKey, any>>({
      id: 1,
      label: "old",
      [META]: "old"
    });
    let sawLabel: any, sawMeta: any;
    createRoot(() => {
      createEffect(
        () => state.label,
        v => {
          sawLabel = v;
        }
      );
      createEffect(
        () => state[META],
        v => {
          sawMeta = v;
        }
      );
    });
    flush();

    setState(reconcile({ id: 1, label: "new", [META]: "new" }, "id"));
    flush();
    expect(sawLabel).toBe("new");
    expect(sawMeta).toBe("new");
  });

  test("a symbol key removed by reconcile notifies as undefined", () => {
    const [state, setState] = createStore<Record<PropertyKey, any>>({ id: 1, [META]: "old" });
    let seen: any = "unset";
    createRoot(() => {
      createEffect(
        () => state[META],
        v => {
          seen = v;
        }
      );
    });
    flush();

    setState(reconcile({ id: 1 }, "id"));
    flush();
    expect(state[META]).toBeUndefined();
    expect(seen).toBeUndefined();
  });

  test("a symbol `in` check updates when reconcile adds the key", () => {
    const [state, setState] = createStore<Record<PropertyKey, any>>({ id: 1 });
    let has: boolean | undefined;
    createRoot(() => {
      createEffect(
        () => META in state,
        v => {
          has = v;
        }
      );
    });
    flush();
    expect(has).toBe(false);

    setState(reconcile({ id: 1, [META]: "added" }, "id"));
    flush();
    expect(has).toBe(true);
  });

  test("nested symbol-keyed value reconciles", () => {
    const [state, setState] = createStore<Record<PropertyKey, any>>({
      id: 1,
      inner: { [META]: "old" }
    });
    let seen: any;
    createRoot(() => {
      createEffect(
        () => state.inner[META],
        v => {
          seen = v;
        }
      );
    });
    flush();

    setState(reconcile({ id: 1, inner: { [META]: "new" } }, "id"));
    flush();
    expect(state.inner[META]).toBe("new");
    expect(seen).toBe("new");
  });
});

describe("reconcile without a key (positional merge)", () => {
  test("merges arrays positionally, preserving slot proxy identity", () => {
    const [state, setState] = createStore({
      rows: [
        { id: 1, count: 10, queries: [{ elapsed: 1 }] },
        { id: 2, count: 20, queries: [{ elapsed: 2 }] }
      ]
    });
    const row0 = state.rows[0];
    const row1 = state.rows[1];
    // fresh object graph with different ids — positional merge keeps slot
    // identity anyway (the classic fixed-shape dashboard pattern)
    setState(s => {
      reconcile(
        [
          { id: 7, count: 11, queries: [{ elapsed: 3 }] },
          { id: 8, count: 21, queries: [{ elapsed: 4 }] }
        ],
        null
      )(s.rows);
    });
    flush();
    expect(state.rows[0]).toBe(row0);
    expect(state.rows[1]).toBe(row1);
    expect(state.rows[0].id).toBe(7);
    expect(state.rows[0].count).toBe(11);
    expect(state.rows[0].queries[0].elapsed).toBe(3);
    expect(state.rows[1].count).toBe(21);
  });

  test("only changed leaves notify", () => {
    const [state, setState] = createStore({ rows: [{ a: 1, b: 2 }] });
    let aRuns = 0;
    let bRuns = 0;
    createRoot(() => {
      createEffect(
        () => state.rows[0].a,
        () => {
          aRuns++;
        }
      );
      createEffect(
        () => state.rows[0].b,
        () => {
          bRuns++;
        }
      );
    });
    flush();
    aRuns = 0;
    bRuns = 0;
    setState(reconcile({ rows: [{ a: 5, b: 2 }] }, null));
    flush();
    expect(state.rows[0].a).toBe(5);
    expect(aRuns).toBe(1);
    expect(bRuns).toBe(0);
  });

  test("handles growth and shrink positionally", () => {
    const [state, setState] = createStore<{ items: { v: number }[] }>({
      items: [{ v: 1 }, { v: 2 }]
    });
    setState(reconcile({ items: [{ v: 1 }, { v: 2 }, { v: 3 }] }, null));
    flush();
    expect(state.items.length).toBe(3);
    expect(state.items[2].v).toBe(3);
    setState(reconcile({ items: [{ v: 9 }] }, null));
    flush();
    expect(state.items.length).toBe(1);
    expect(state.items[0].v).toBe(9);
  });

  describe("array/object shape changes at an array slot", () => {
    // Two keyless wrappables "match" for the array diff (both report no key),
    // so an array and an object used to be merged into each other, leaving the
    // slot's proxy permanently the wrong kind.
    test("object -> array at an unkeyed position", () => {
      const [state, setState] = createStore<any>({ list: [{ x: 1 }] });
      createRoot(() => {
        createEffect(
          () => state.list[0].x,
          () => {}
        );
      });
      flush();
      setState(reconcile({ list: [[10, 20]] }, "id"));
      flush();
      expect(Array.isArray(state.list[0])).toBe(true);
      expect(snapshot(state.list[0])).toEqual([10, 20]);
    });

    test("array -> object at an unkeyed position", () => {
      const [state, setState] = createStore<any>({ list: [[10, 20]] });
      createRoot(() => {
        createEffect(
          () => state.list[0][0],
          () => {}
        );
      });
      flush();
      setState(reconcile({ list: [{ x: 1 }] }, "id"));
      flush();
      expect(Array.isArray(state.list[0])).toBe(false);
      expect(snapshot(state.list[0])).toEqual({ x: 1 });
    });

    test("keyless slot trailing a keyed array", () => {
      const [state, setState] = createStore<any>({ list: [{ id: "a" }, { x: 1 }] });
      createRoot(() => {
        createEffect(
          () => state.list[1].x,
          () => {}
        );
      });
      flush();
      setState(reconcile({ list: [{ id: "a" }, [10, 20]] }, "id"));
      flush();
      expect(Array.isArray(state.list[1])).toBe(true);
      expect(snapshot(state.list[1])).toEqual([10, 20]);
    });

    test("positional (key: null) merge keeps the incoming kind", () => {
      const [state, setState] = createStore<any>({ list: [{ x: 1 }, [1]] });
      createRoot(() => {
        createEffect(
          () => [state.list[0].x, state.list[1][0]],
          () => {}
        );
      });
      flush();
      setState(reconcile({ list: [[7], { y: 2 }] }, null));
      flush();
      expect(Array.isArray(state.list[0])).toBe(true);
      expect(Array.isArray(state.list[1])).toBe(false);
      expect(snapshot(state.list)).toEqual([[7], { y: 2 }]);
    });
  });

  test("does not enforce root identity", () => {
    const [state, setState] = createStore({ id: 1, v: 2 });
    // keyed (including the "id" default) this throws "different identity"; key: null must merge
    setState(reconcile({ id: 9, v: 3 }, null));
    flush();
    expect(state.id).toBe(9);
    expect(state.v).toBe(3);
  });

  test("replaces a TRACKED function-valued object leaf without invoking it", () => {
    // The replace path only runs against a leaf that already has a signal
    // node — i.e. something already read it, same as a component's JSX
    // reading a store'd callback prop before a later reconcile swaps it out.
    const before = () => "before";
    const calls: string[] = [];
    const after = () => calls.push("after");
    const [state, setState] = createStore<{ fn: () => unknown }>({ fn: before });
    let seen: (() => unknown) | undefined;
    createRoot(() => {
      createEffect(
        () => state.fn,
        v => {
          seen = v;
        }
      );
    });
    flush();
    expect(seen).toBe(before);

    setState(reconcile({ fn: after }, null));
    flush();
    // A naive replace calls setSignal(node, after), and setSignal treats a
    // function argument as an updater — invoking `after` and committing its
    // return value instead of storing `after` itself.
    expect(seen).toBe(after);
    expect(state.fn).toBe(after);
    expect(calls).toEqual([]);
    state.fn();
    expect(calls).toEqual(["after"]);
  });

  test("replaces a TRACKED function-valued array item without invoking it", () => {
    const calls: string[] = [];
    const before = [() => calls.push("a"), () => calls.push("b")];
    const after = [() => calls.push("c"), () => calls.push("d")];
    const [state, setState] = createStore<Array<() => unknown>>(before);
    let seen: (() => unknown) | undefined;
    createRoot(() => {
      createEffect(
        () => state[0],
        v => {
          seen = v;
        }
      );
    });
    flush();
    expect(seen).toBe(before[0]);

    setState(reconcile(after, null));
    flush();
    expect(seen).toBe(after[0]);
    expect(state[0]).toBe(after[0]);
    expect(state[1]).toBe(after[1]);
    expect(calls).toEqual([]);
  });
});
// type tests

// reconcile
() => {
  const [state, setState] = createStore<{ data: number; missing: string; partial?: { v: number } }>(
    {
      data: 2,
      missing: "soon"
    }
  );
  // @ts-expect-error should not be able to reconcile partial type
  setState(reconcile({ data: 5 }));
};

describe("adoption after a draft write in the same batch (#3296)", () => {
  // A draft write notifies its node at setter exit; an adoption in the same
  // batch discards the draft and diffs incoming against the COMMITTED
  // backing. A key the draft changed and the adoption restores must not
  // deliver the cancelled draft value to subscribers.
  function setup() {
    const [store, setStore] = createStore({ count: 0, tag: "a" as string | undefined });
    let count!: () => number;
    let hasTag!: () => boolean;
    const seen: number[] = [];
    createRoot(() => {
      count = createMemo(() => store.count);
      hasTag = createMemo(() => "tag" in store);
      createEffect(
        () => store.count,
        v => {
          seen.push(v);
        }
      );
    });
    flush();
    expect(count()).toBe(0);
    seen.length = 0;
    return { store, setStore, count, hasTag, seen };
  }

  test("reconcile back to the committed value cancels the draft write", () => {
    const { store, setStore, count, seen } = setup();
    setStore(s => {
      s.count = 1;
    });
    setStore(reconcile({ count: 0, tag: "a" }));
    flush();
    expect(store.count).toBe(0);
    expect(count()).toBe(0);
    expect(seen.every(v => v === 0)).toBe(true);
    flush();
    expect(count()).toBe(0);
  });

  test("a returned replacement back to the committed value cancels the draft write", () => {
    const { store, setStore, count, seen } = setup();
    setStore(s => {
      s.count = 1;
    });
    setStore(() => ({ count: 0, tag: "a" }));
    flush();
    expect(store.count).toBe(0);
    expect(count()).toBe(0);
    expect(seen.every(v => v === 0)).toBe(true);
  });

  test("an adoption that changes the key still wins over the draft", () => {
    const { store, setStore, count } = setup();
    setStore(s => {
      s.count = 1;
    });
    setStore(reconcile({ count: 5, tag: "a" }));
    flush();
    expect(store.count).toBe(5);
    expect(count()).toBe(5);
  });

  test("a draft delete cancelled by an adoption restores membership", () => {
    const { store, setStore, hasTag } = setup();
    expect(hasTag()).toBe(true);
    setStore(s => {
      delete s.tag;
    });
    setStore(reconcile({ count: 0, tag: "a" }));
    flush();
    expect("tag" in store).toBe(true);
    expect(hasTag()).toBe(true);
  });

  test("a returned replacement that is the SAME raw as committed still cancels the draft", () => {
    const raw = { count: 0, tag: "a" as string | undefined };
    const [store, setStore] = createStore(raw);
    let count!: () => number;
    createRoot(() => {
      count = createMemo(() => store.count);
    });
    flush();
    setStore(s => {
      s.count = 1;
    });
    setStore(() => raw); // adoption back to the identical committed object
    flush();
    expect(store.count).toBe(0);
    expect(count()).toBe(0);
  });

  test("a draft write after a deferred adoption composes: adoption keys and draft keys both land", () => {
    const { store, setStore, count } = setup();
    let tag!: () => string | undefined;
    createRoot(() => {
      tag = createMemo(() => store.tag);
    });
    flush();
    setStore(() => ({ count: 7, tag: "b" })); // deferred adoption (fold at flush)
    setStore(s => {
      s.count = 9; // draft on top of the adopted backing, same batch
    });
    flush();
    expect(store.count).toBe(9);
    expect(store.tag).toBe("b");
    expect(count()).toBe(9);
    expect(tag()).toBe("b");
  });

  test("the direct-draft control: writing back in a draft already agrees", () => {
    const { store, setStore, count } = setup();
    setStore(s => {
      s.count = 1;
    });
    setStore(s => {
      s.count = 0;
    });
    flush();
    expect(store.count).toBe(0);
    expect(count()).toBe(0);
  });
});

test.each([false, true])(
  "truncates rows added while the replacement is read (shallow=%s)",
  shallow => {
    const [rows, set] = createStore([0], { shallow });
    const incoming = [1];
    Object.defineProperty(incoming, 0, {
      enumerable: true,
      get() {
        set(draft => {
          draft[1] = 2;
        });
        return 1;
      }
    });

    set(reconcile(incoming, null));
    flush();
    expect(rows.length).toBe(1);
    expect(1 in rows).toBe(false);
    expect(Object.getOwnPropertyDescriptor(rows, 1)).toBeUndefined();
    set(draft => {
      draft.length = 2;
    });
    flush();
    expect(Object.keys(rows)).toEqual(["0"]);
    expect(rows[1]).toBeUndefined();
  }
);

test.each([false, true])(
  "discards a row read while the incoming array shrinks (shallow=%s)",
  shallow => {
    const [rows, set] = createStore([1], { shallow });
    const incoming = [1, 2];
    Object.defineProperty(incoming, 1, {
      configurable: true,
      get() {
        set(draft => {
          draft.length = 0;
        });
        incoming.length = 1;
        return 7;
      }
    });
    set(reconcile(incoming, null));
    flush();
    expect(rows.length).toBe(1);
    expect(1 in rows).toBe(false);
    set(draft => {
      draft.length = 2;
    });
    flush();
    expect(rows[1]).toBeUndefined();
  }
);

test.each([false, true])(
  "uses the replacement length after reading removed rows (shallow=%s)",
  shallow => {
    const incoming = [7];
    let trimming = false;
    const seed = [0, 1];
    Object.defineProperty(seed, 1, {
      get() {
        if (trimming) incoming.length = 3;
        return 1;
      }
    });
    const [rows, set] = createStore(seed, { shallow });
    trimming = true;
    set(reconcile(incoming, null));
    flush();

    expect(rows.length).toBe(3);
    expect(rows[0]).toBe(7);
    expect(1 in rows).toBe(false);
    expect(2 in rows).toBe(false);
  }
);

test("reads the incoming shallow row before requesting target length", () => {
  let armed = false;
  const target = new Proxy([] as number[], {
    get(array, key, receiver) {
      if (key === "length" && armed) throw new Error("early length read");
      return Reflect.get(array, key, receiver);
    }
  });
  const [rows, set] = createStore(target, { shallow: true });
  const incoming = [9];
  Object.defineProperty(incoming, 0, {
    get() {
      armed = false;
      return 9;
    }
  });
  armed = true;
  set(reconcile(incoming, null));
  flush();
  expect(rows.length).toBe(1);
  expect(rows[0]).toBe(9);
});

test.each(["array", "record"] as const)("reads each shallow %s replacement value once", shape => {
  const initial = shape === "array" ? [0] : { 0: 0 };
  const incoming = shape === "array" ? [0] : { 0: 0 };
  const [store, setStore] = createStore(initial, { shallow: true });
  let reads = 0;
  Object.defineProperty(incoming, 0, {
    enumerable: true,
    get() {
      if (++reads > 1) throw new Error("read the replacement twice");
      return 1;
    }
  });

  setStore(reconcile(incoming, null));
  flush();
  expect(store[0]).toBe(1);
  expect(reads).toBe(1);
});

test.each([false, true])("checks slot presence before reading a getter (shallow=%s)", shallow => {
  const [rows, setRows] = createStore<(number | undefined)[]>([1, 2, 3], { shallow });
  const next = new Array<number | undefined>(3);
  Object.setPrototypeOf(next, Object.create(Array.prototype, { 1: { value: undefined } }));
  let reads = 0;
  Object.defineProperty(next, 0, {
    configurable: true,
    get() {
      reads++;
      delete next[0];
      return undefined;
    }
  });
  setRows(reconcile(next, null));
  flush();
  expect(reads).toBe(1);
  expect(Object.keys(rows)).toEqual(["0", "1"]);
  expect(rows[0]).toBeUndefined();
  expect(rows[1]).toBeUndefined();
});

test("a wrapped row can be replaced by null", () => {
  const [rows, setRows] = createStore<({ id: number } | null)[]>([{ id: 1 }]);
  expect(rows[0]?.id).toBe(1);
  setRows(reconcile([null], "id"));
  flush();
  expect(rows[0]).toBeNull();
});

test.each([false, true])(
  "reconciling sparse arrays preserves missing and undefined slots (shallow=%s)",
  shallow => {
    function arrays() {
      const out: (number | undefined)[][] = [];
      for (let length = 0; length <= 3; length++) {
        for (let mask = 0; mask < 3 ** length; mask++) {
          const array = new Array<number | undefined>(length);
          for (let i = 0; i < length; i++) {
            const kind = Math.floor(mask / 3 ** i) % 3;
            if (kind) array[i] = kind === 1 ? undefined : i + 1;
          }
          out.push(array);
        }
      }
      return out;
    }
    const cases = arrays();
    for (const before of cases)
      for (const after of cases) {
        const [state, set] = createStore(before.slice(), { shallow });
        set(reconcile(after, null));
        flush();
        expect(state.length).toBe(after.length);
        expect(
          Object.keys(state),
          `from ${before.length} [${Object.keys(before)}] to ${after.length} [${Object.keys(after)}]`
        ).toEqual(Object.keys(after));
        for (let i = 0; i < after.length; i++) expect(state[i]).toBe(after[i]);
      }
  }
);

test.each([0, 1])("restores array notifications when reading replacement row %i throws", index => {
  const [rows, set] = createStore([0, 0]);
  const error = new Error("replacement failed");
  const next = [2, 3];
  Object.defineProperty(next, index, {
    get() {
      throw error;
    }
  });
  const deliveries: PropertyKey[][] = [];
  const dispose = createRoot(dispose => {
    createRenderEffect(
      () => Reflect.ownKeys(rows),
      keys => {
        deliveries.push(keys);
      }
    );
    return dispose;
  });
  try {
    flush();
    let reason: unknown;
    try {
      set(reconcile(next, null));
    } catch (failure) {
      reason = failure;
    }
    expect(reason).toBe(error);
    flush();
    expect(deliveries).toHaveLength(1 + index);
    set(draft => {
      draft.push(4);
    });
    flush();
    expect(deliveries.at(-1)).toEqual(["0", "1", "2", "length"]);
  } finally {
    dispose();
  }
});

test.each([false, true])(
  "a nested truncation drops rows already reconciled (shallow=%s)",
  shallow => {
    for (const slot of [[7], [undefined], []]) {
      for (const fail of [false, true]) {
        const [rows, set] = createStore<(number | undefined)[]>([0, 1], { shallow });
        const incoming = [0, 1, slot[0], 8];
        if (slot.length === 0) delete incoming[2];
        const error = new Error("stop");
        let before: unknown[] = [];
        let during: unknown[] = [];
        Object.defineProperty(incoming, 3, {
          get() {
            set(draft => {
              before = [2 in draft, Object.hasOwn(draft, 2), draft[2]];
              draft.length = 1;
              during = [draft.length, 2 in draft, Object.hasOwn(draft, 2), draft[2]];
            });
            if (fail) throw error;
            return 8;
          }
        });

        const returned = Symbol("returned");
        let caught: unknown = returned;
        try {
          set(reconcile(incoming, null));
        } catch (cause) {
          caught = cause;
        }
        expect(caught).toBe(fail ? error : returned);
        expect(before).toEqual([slot.length === 1, slot.length === 1, slot[0]]);
        expect(during).toEqual([1, false, false, undefined]);
        flush();
        expect(rows.length).toBe(fail ? 1 : 4);
        expect(rows[3]).toBe(fail ? undefined : 8);
        expect(2 in rows).toBe(false);
        expect(Object.hasOwn(rows, 2)).toBe(false);
        expect(rows[2]).toBeUndefined();
        expect(Reflect.ownKeys(rows)).toEqual(fail ? ["0", "length"] : ["0", "3", "length"]);
        set(draft => {
          draft.length = 4;
        });
        flush();
        expect(2 in rows).toBe(false);
      }
    }
  }
);

test.each([false, true])("a truncation coerces the backing length once (shallow=%s)", shallow => {
  let armed = false;
  let conversions = 0;
  const extent = {
    valueOf() {
      if (++conversions !== 1) throw new Error("extra length conversion");
      return 2;
    }
  };
  const backing = new Proxy([10, 20], {
    get(target, key, receiver) {
      return armed && key === "length" ? extent : Reflect.get(target, key, receiver);
    }
  });
  const [rows, set] = createStore(backing, { shallow });
  try {
    armed = true;
    set(draft => {
      draft.length = 1;
    });
  } finally {
    armed = false;
  }
  flush();
  expect(conversions).toBe(1);
  expect([...rows]).toEqual([10]);
});
