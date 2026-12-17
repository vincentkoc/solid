import { Session } from "node:inspector/promises";
import {
  action,
  affects,
  createEffect,
  createMemo,
  createOptimisticStore,
  createProjection,
  createRenderEffect,
  createRoot,
  createSignal,
  createStore,
  flush,
  getOwner,
  isPending,
  latest,
  mapArray
} from "../src/index.js";
import { flushTransaction, type Transaction } from "../src/core/scheduler.js";

function gc() {
  return new Promise(resolve =>
    setTimeout(async () => {
      flush(); // flush call stack (holds a reference)
      global.gc!();
      resolve(void 0);
    }, 0)
  );
}

async function collectGarbage() {
  // WeakRef targets survive the job that created them.
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  const inspector = new Session();
  inspector.connect();
  try {
    await inspector.post("HeapProfiler.collectGarbage");
    await inspector.post("HeapProfiler.collectGarbage");
  } finally {
    inspector.disconnect();
  }
}

it("releases a derived store after its last marked reader is disposed", async () => {
  const ref = (() => {
    const seed = { n: 1 };
    const stop = createRoot(dispose => {
      const [store] = createStore(draft => {
        draft.n = 2;
      }, seed);
      createRenderEffect(
        () => store.n,
        () => {}
      );
      affects(store, "n");
      return dispose;
    });
    flush();
    stop();
    flush();
    return new WeakRef(seed);
  })();
  await collectGarbage();
  expect(ref.deref()).toBeUndefined();
});

function watchSlot<T extends object>(store: T, key: keyof T): () => void {
  return createRoot(stop => {
    createRenderEffect(
      () => store[key],
      () => {}
    );
    return stop;
  });
}

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true]
])(
  "releases an idle plain store when its last reader leaves (settled: %s, inherited: %s)",
  async (settled, inherited) => {
    const ref = (() => {
      const seed = { n: 7 };
      const [store] = createStore(seed);
      if (inherited) affects(store);
      const stop = watchSlot(store, "n");
      if (!inherited) affects(store, "n");
      if (settled) flush();
      stop();
      return new WeakRef(seed);
    })();
    await collectGarbage();
    expect(ref.deref()).toBeUndefined();
  }
);

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true]
])("releases a replaced store object (shallow: %s, slice: %s)", async (shallow, slice) => {
  const [list, setList] = createStore<(object | number)[]>([], { shallow });
  const read = () => (slice ? list.slice()[0] : list[0]);
  const refs = (() => {
    const raw = {};
    setList(draft => {
      draft[0] = raw;
    });
    flush();
    const wrapped = read() as object;
    setList(draft => {
      draft[0] = 7;
    });
    expect(read() === wrapped).toBe(true);
    return [new WeakRef(raw), new WeakRef(wrapped)];
  })();
  flush();
  await collectGarbage();
  expect(refs.every(ref => ref.deref() === undefined)).toBe(true);
  expect(read()).toBe(7);
});

it("releases a reverted optimistic store object", async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => {
    finish = resolve;
  });
  const fixture = createRoot(dispose => {
    const [state, setState] = createOptimisticStore<{ value: number | object }>({ value: 0 });
    const edit = action(function* (value: object) {
      setState(draft => {
        draft.value = value;
      });
      yield gate;
    });
    return { state, edit, dispose };
  });
  const [done, raw, wrapped] = (() => {
    const value = {};
    const done = fixture.edit(value);
    flush();
    const shown = fixture.state.value;
    expect(typeof shown).toBe("object");
    return [done, new WeakRef(value), new WeakRef(shown as object)] as const;
  })();
  finish();
  await done;
  flush();
  expect(fixture.state.value).toBe(0);
  await collectGarbage();
  expect(raw.deref()).toBeUndefined();
  expect(wrapped.deref()).toBeUndefined();
  fixture.dispose();
});

it("releases an unobserved pending computation disposed while idle", async () => {
  flush();
  const refs = (() => {
    const payload = { retained: true };
    let refs!: WeakRef<object>[];
    const dispose = createRoot(dispose => {
      refs = [new WeakRef(payload), new WeakRef(getOwner()!), new WeakRef({ control: true })];
      createMemo(async () => {
        await new Promise(() => {});
        return payload;
      });
      return dispose;
    });
    dispose();
    return refs;
  })();
  await collectGarbage();
  expect(refs.map(ref => ref.deref())).toEqual([undefined, undefined, undefined]);
});

it("releases an unobserved reader queued by an idle cross-root rejection", async () => {
  const source = createRoot(dispose => {
    let reject!: (reason: unknown) => void;
    const read = createMemo(() => new Promise<string>((_, fail) => (reject = fail)), {
      loadingValue: "ready"
    });
    return { read, reject, dispose };
  });
  try {
    const refs = await (async () => {
      const payload = { retained: true };
      let refs!: WeakRef<object>[];
      const dispose = createRoot(dispose => {
        refs = [new WeakRef(payload), new WeakRef(getOwner()!), new WeakRef({ control: true })];
        createMemo(() => {
          source.read();
          return payload;
        });
        return dispose;
      });
      flush();
      source.reject(new Error("idle rejection"));
      await Promise.resolve();
      dispose();
      return refs;
    })();
    await collectGarbage();
    expect(refs.map(ref => ref.deref())).toEqual([undefined, undefined, undefined]);
  } finally {
    source.dispose();
  }
});

it("releases the transaction a latest() read of an unheld refetch opened once it lands", async () => {
  // F-6, D-23 (#4453): `pendingVerdict` marks the flush's transaction a
  // `latest` read of an unheld flight opened. It holds nothing of the
  // flight and lands at that flush's seam — after which nothing may keep it.
  const asks: ((v: number) => void)[] = [];
  const [s, setS] = createSignal(1);
  let armed = false,
    opened: Transaction | null = null;
  const dispose = createRoot(dispose => {
    const m = createMemo(() => {
      s();
      return new Promise<number>(resolve => asks.push(resolve));
    });
    createRenderEffect(
      () => {
        const v = `${latest(m)} ${isPending(m)}`;
        if (armed) opened ??= flushTransaction;
        return v;
      },
      () => {}
    );
    return dispose;
  });
  flush();
  await new Promise<void>(r => setTimeout(r, 0));
  asks.shift()!(1);
  await new Promise<void>(r => setTimeout(r, 0));
  flush();
  armed = true;
  setS(2);
  flush();
  expect(opened).not.toBeNull();
  const ref = new WeakRef(opened!);
  opened = null;
  asks.shift()!(2);
  await new Promise<void>(r => setTimeout(r, 0));
  flush();
  dispose();
  await collectGarbage();
  expect(ref.deref()).toBeUndefined();
});

if (global.gc) {
  it("should gc computed if there are no observers", async () => {
    const [$x] = createSignal(0),
      ref = new WeakRef(createMemo(() => $x()));

    await gc();
    expect(ref.deref()).toBeUndefined();
  });

  it("should _not_ gc computed if there are observers", async () => {
    let [$x] = createSignal(0),
      pointer;

    const ref = new WeakRef((pointer = createMemo(() => $x())));

    ref.deref()!();

    await gc();
    expect(ref.deref()).toBeDefined();

    pointer = undefined;
    await gc();
    expect(ref.deref()).toBeUndefined();
  });

  it("should gc root if disposed", async () => {
    let [$x] = createSignal(0),
      ref!: WeakRef<any>,
      pointer;

    const dispose = createRoot(dispose => {
      ref = new WeakRef(
        (pointer = createMemo(() => {
          $x();
        }))
      );

      return dispose;
    });

    await gc();
    expect(ref.deref()).toBeDefined();

    dispose();
    await gc();
    expect(ref.deref()).toBeDefined();

    pointer = undefined;
    await gc();
    expect(ref.deref()).toBeUndefined();
  });

  // #4095: the dispose function must not share createRoot's scope, which
  // holds `init` — keeping it would keep everything `init` closes over.
  it("a kept dispose function does not retain the root's init", async () => {
    let ref!: WeakRef<object>;
    const dispose = (() => {
      const payload = {};
      ref = new WeakRef(payload);
      return createRoot(dispose => {
        void payload;
        return dispose;
      });
    })();

    await gc();
    expect(ref.deref()).toBeUndefined();
    dispose();
  });

  it("should gc effect lazily", async () => {
    let [$x, setX] = createSignal(0),
      ref!: WeakRef<any>;

    const dispose = createRoot(dispose => {
      createEffect(
        () => {
          ref = new WeakRef(getOwner()!);
          return $x();
        },
        () => {}
      );

      return dispose;
    });

    await gc();
    expect(ref.deref()).toBeDefined();

    dispose();
    setX(1);

    await gc();
    expect(ref.deref()).toBeUndefined();
  });

  // #3351: a live keyed projection must not retain deleted rows through its
  // leaf nodes. Deleting a key drops the readers, the readers drop the
  // nodes, and the nodes leave the projection's firewall child chain — so
  // the row objects (and the nested objects nodes last served) are collectable
  // while the projection itself stays alive.
  it("keyed projection releases deleted rows while it stays live", async () => {
    type Row = { id: string; pos: { x: number } };
    const N = 200;
    const [rows, setRows] = createSignal<Row[]>([]);
    const refs: WeakRef<object>[] = [];
    const { record, dispose } = createRoot(dispose => {
      const record = createProjection<Record<string, Row>>(
        draft => {
          const seen = new Set<string>();
          for (const r of rows()) {
            seen.add(r.id);
            if (draft[r.id] !== r) draft[r.id] = r;
          }
          for (const k of Object.keys(draft)) if (!seen.has(k)) delete draft[k];
        },
        {},
        { key: null }
      );
      const ids = createMemo(() => Object.keys(record));
      createMemo(
        mapArray(ids, id => {
          createRenderEffect(
            () => record[id]?.pos.x,
            () => {}
          );
          return id;
        })
      )();
      return { record, dispose };
    });
    flush();
    setRows(
      Array.from({ length: N }, (_, i) => {
        const r: Row = { id: "n" + i, pos: { x: i } };
        refs.push(new WeakRef(r), new WeakRef(r.pos));
        return r;
      })
    );
    flush();
    await gc();
    expect(refs.filter(r => r.deref() === undefined)).toHaveLength(0);

    setRows([]);
    flush();
    await gc();
    expect(Object.keys(record)).toEqual([]);
    expect(refs.filter(r => r.deref() !== undefined)).toHaveLength(0);
    dispose();
  });

  // #3503: a projection leaf read only through latest()/isPending() joins the
  // projection's `_companionChildren` set. The unobserved sweep drops the leaf
  // from the store cache and the firewall child chain, but the set kept it —
  // and with it the leaf's last value — for the projection's lifetime.
  for (const mode of ["latest", "isPending"] as const) {
    it(`releases an obsolete leaf value after a ${mode}() reader is disposed (#3503)`, async () => {
      const fixture = createRoot(dispose => {
        const [state, setState] = createStore<{ value?: object }>(
          () => {},
          {},
          {
            shallow: true
          }
        );
        return { state, setState, dispose };
      });
      const ref = (() => {
        const value = { old: true };
        fixture.setState(draft => {
          draft.value = value;
        });
        flush();
        return new WeakRef(value);
      })();

      const disposeReader = createRoot(dispose => {
        const read = () => Boolean(fixture.state.value);
        createEffect(
          () => (mode === "latest" ? latest(read) : isPending(read)),
          () => {}
        );
        return dispose;
      });
      flush();
      disposeReader();
      flush();
      fixture.setState(draft => {
        delete draft.value;
      });
      flush();

      await gc();
      await gc();
      expect("value" in fixture.state).toBe(false);
      expect(ref.deref()).toBeUndefined();
      fixture.dispose();
    });
  }
} else {
  it("", () => {});
}
