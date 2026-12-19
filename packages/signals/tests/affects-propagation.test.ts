/**
 * SPEC TESTS — affects() marks propagate through derivation (#2882 gap 2).
 *
 * A mark is a synthetic in-flight change: it rides the same status rails as
 * real async pending. Anything whose value derives from marked data reads
 * pending for the mark's lifetime — the probe does not need to physically
 * read the marked node. Constraints pinned here:
 * - a bare mark (no async in flight) still pends downstream memos;
 * - a mark registered after a verdict materialized wakes it;
 * - release at the transaction's settle clears downstream verdicts;
 * - a landing mid-mark (affects + refresh resolving) does not strip the
 *   mark early — pending holds until settle;
 * - a mark never blocks its own transaction's settlement;
 * - store record marks reach derived readers of captured row proxies;
 * - mark-only pending is value-transparent: reads through derivation never
 *   suspend, so optimistic writes under a whole-store mark stay visible
 *   to live tracked readers (#2886).
 */
import { describe, expect, it } from "vitest";
import {
  action,
  affects,
  createLoadingBoundary,
  createMemo,
  createOptimisticStore,
  createRenderEffect,
  createRoot,
  createSignal,
  createStore,
  flush,
  isPending,
  mapArray,
  refresh
} from "../src/index.js";

const tick = async () => {
  await new Promise(r => setTimeout(r, 0));
  flush();
};

describe("affects — propagation through derivation", () => {
  it.each([0, 1])(
    "keeps a remounted store reader pending until both marks settle, first %i (F-9, D-23)",
    async first => {
      let reads = 0;
      const [store] = createStore(
        new Proxy(
          { n: 7 },
          {
            get(target, key, receiver) {
              if (key === "n") reads++;
              return Reflect.get(target, key, receiver);
            }
          }
        )
      );
      const seen: boolean[] = [];
      const reader = () =>
        createRoot(stop => {
          createRenderEffect(
            () => [store.n, isPending(() => store.n)] as const,
            ([, pending]) => {
              seen.push(pending);
            }
          );
          return stop;
        });
      const settle: Array<() => void> = [];
      const mark = action(function* () {
        affects(store, "n");
        yield new Promise<void>(resolve => {
          settle.push(resolve);
        });
      });
      const stop = reader();
      flush();
      const done = [mark(), mark()];
      flush();
      expect(seen.at(-1)).toBe(true);
      const before = reads;
      stop();
      expect(reads).toBe(before);
      const [, write] = createSignal(0);
      write(1);
      flush();
      seen.length = 0;
      const stopAgain = reader();
      flush();
      expect(seen).toEqual([true]);
      settle[first]();
      await tick();
      expect(seen).not.toContain(false);
      settle[1 - first]();
      await Promise.all(done);
      flush();
      expect(seen.filter(value => !value)).toEqual([false]);
      stopAgain();
    }
  );

  it("a bare mark on a signal pends downstream memos until settle", async () => {
    const [count] = createSignal(1);
    let derived!: () => number;
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      derived = createMemo(() => count() * 2);
      createRenderEffect(derived, () => {});
    });
    flush();
    expect(derived()).toBe(2);

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(count);
      yield new Promise<void>(r => (resolveIt = r));
    });
    const done = act();
    flush();
    expect(isPending(() => derived())).toBe(true); // the mark reaches the derivation
    expect(isPending(derived as any)).toBe(true); // accessor-form probe too

    resolveIt();
    await done;
    flush();
    expect(isPending(() => derived())).toBe(false);
    expect(derived()).toBe(2); // value intact through the window
    dispose();
  });

  it("a late mark wakes an already-materialized derived verdict, release flips it back", async () => {
    const [count] = createSignal(1);
    const log: boolean[] = [];
    let derived!: () => number;
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      derived = createMemo(() => count() * 2);
      const pending = createMemo(() => isPending(() => derived()));
      createRenderEffect(pending, v => {
        log.push(v);
      });
    });
    flush();
    expect(log).toEqual([false]);

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(count);
      yield new Promise<void>(r => (resolveIt = r));
    });
    const done = act();
    flush();
    expect(log.at(-1)).toBe(true); // woken through the rails

    resolveIt();
    await done;
    flush();
    expect(log.at(-1)).toBe(false);
    dispose();
  });

  it("declared reload: pending holds through a mid-mark landing until settle", async () => {
    const [id] = createSignal(1);
    let resolveFetch!: (v: number) => void;
    let source!: () => number;
    let derived!: () => number;
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      source = createMemo(() => {
        id();
        return new Promise<number>(r => (resolveFetch = r));
      }) as unknown as () => number;
      derived = createMemo(() => source() * 2);
      createRenderEffect(derived, () => {});
    });
    flush();
    resolveFetch(10);
    await tick();
    expect(derived()).toBe(20);

    let resolveAct!: () => void;
    const act = action(function* () {
      affects(source as any);
      refresh(source as any);
      yield new Promise<void>(r => (resolveAct = r));
    });
    const done = act();
    flush();
    expect(isPending(() => source())).toBe(true);
    expect(isPending(() => derived())).toBe(true); // downstream sees the declared reload

    resolveFetch(10); // quiet confirm lands mid-mark…
    await tick();
    expect(isPending(() => derived())).toBe(true); // …but the mark holds until settle

    resolveAct();
    await done;
    await tick();
    expect(isPending(() => derived())).toBe(false);
    expect(isPending(() => source())).toBe(false);
    dispose();
  });

  it("a mark never blocks its own transaction's settlement", async () => {
    const [count] = createSignal(1);
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      const derived = createMemo(() => count() * 2);
      // A render effect observing the marked graph is the deadlock shape:
      // it must not register the mark as a transition blocker.
      createRenderEffect(derived, () => {});
    });
    flush();

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(count);
      yield new Promise<void>(r => (resolveIt = r));
    });
    const done = act();
    flush();
    resolveIt();
    // If the mark blocked settlement this await would hang.
    await done;
    flush();
    expect(isPending(count)).toBe(false);
    dispose();
  });

  it.each(["plain", "memo"] as const)(
    "a mark on an unrelated store leaves a root proxy's symbol reads alone (%s)",
    mode => {
      let armed = false;
      let symbolReads = 0;
      const [root] = createStore(
        new Proxy(
          { value: 7 },
          {
            get(target, key, receiver) {
              if (armed && typeof key === "symbol") {
                symbolReads++;
                throw new Error("unexpected root symbol read");
              }
              return Reflect.get(target, key, receiver);
            }
          }
        )
      );
      const [other] = createStore({ value: 7 });
      const read = () => root.value;
      affects(other);
      armed = true;
      try {
        createRoot(dispose => {
          try {
            const value = mode === "memo" ? createMemo(read) : read;
            expect(isPending(() => other.value)).toBe(true);
            expect(isPending(value)).toBe(false);
            expect(value()).toBe(7);
            expect(symbolReads).toBe(0);
          } finally {
            dispose();
          }
        });
      } finally {
        armed = false;
        flush();
      }
      expect(isPending(() => other.value)).toBe(false);
    }
  );

  it("a linked root can witness a mark on its forwarding source", () => {
    const [source] = createStore({ value: 7 });
    let probing = false;
    const reads: PropertyKey[] = [];
    const forwarded = new Proxy(source, {
      get(target, key, receiver) {
        if (probing) reads.push(key);
        return key === "value" ? 11 : Reflect.get(target, key, receiver);
      }
    });
    const [root] = createStore(() => forwarded, { value: 0 });
    flush();
    affects(source);
    try {
      expect(source.value).toBe(7);
      expect(root.value).toBe(11);
      probing = true;
      expect(isPending(() => root.value)).toBe(true);
      expect(reads).toEqual([expect.any(Symbol), expect.any(Symbol), "value"]);
      expect(reads[0]).toBe(reads[1]);
    } finally {
      probing = false;
      flush();
    }
    expect(isPending(() => root.value)).toBe(false);
  });

  it.each([0, 1])(
    "a reader born under two store declarations stays pending until both settle, first %i (F-9, D-23)",
    async first => {
      const row = { value: 1 };
      const [store] = createStore({ left: { row }, right: { row }, other: { value: 1 } });
      const captured = store.left.row;
      const releases: Array<() => void> = [];
      const start = action(function* (target: typeof store.left) {
        affects(target);
        yield new Promise<void>(resolve => releases.push(resolve));
      });
      const actions = [start(store.left)];
      flush();
      actions.push(start(store.right));
      flush();
      const [read, dispose] = createRoot(stop => [createMemo(() => captured.value), stop] as const);
      const sample = () => [
        isPending(read),
        isPending(() => captured.value),
        isPending(() => store.other.value),
        read()
      ];
      try {
        expect(sample()).toEqual([true, true, false, 1]);
        releases[first]();
        await actions[first];
        flush();
        expect(sample()).toEqual([true, true, false, 1]);
        releases[1 - first]();
        await actions[1 - first];
        flush();
        expect(sample()).toEqual([false, false, false, 1]);
      } finally {
        for (const release of releases) release();
        await Promise.all(actions);
        flush();
        dispose();
      }
    }
  );

  it("a rejected declaration does not grant another mark to a new reader", async () => {
    const row = { value: 1 };
    const cause = new Error("rejected declaration");
    let armed = false;
    const blocked = new Proxy(
      {},
      {
        ownKeys(target) {
          if (armed) throw cause;
          return Reflect.ownKeys(target);
        }
      }
    );
    const [store] = createStore({ left: { row }, right: { row, blocked } });
    const captured = store.left.row;
    let settle!: () => void;
    const done = action(function* () {
      affects(store.left);
      yield new Promise<void>(resolve => {
        settle = resolve;
      });
    })();
    flush();
    try {
      armed = true;
      let thrown: unknown;
      try {
        affects(store.right);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBe(cause);
      armed = false;
      const [read, dispose] = createRoot(stop => [createMemo(() => captured.value), stop] as const);
      try {
        expect(isPending(read)).toBe(true);
        settle();
        await done;
        flush();
        expect(read()).toBe(1);
        expect(isPending(read)).toBe(false);
      } finally {
        dispose();
      }
    } finally {
      armed = false;
      settle();
      await done;
      affects(store.right);
      flush();
    }
  });

  it("an unrelated later mark adds no forwarding reads when a memo is created", () => {
    const [source] = createStore({ value: 7 });
    const [other] = createStore({ value: 7 });
    let probing = false;
    const reads: PropertyKey[] = [];
    const forwarded = new Proxy(source, {
      get(target, key, receiver) {
        if (probing) reads.push(key);
        return key === "value" ? 11 : Reflect.get(target, key, receiver);
      }
    });
    const [root] = createStore(() => forwarded, { value: 0 });
    flush();
    affects(source);
    affects(other);
    try {
      createRoot(dispose => {
        try {
          probing = true;
          const read = createMemo(() => root.value);
          expect(read()).toBe(11);
          probing = false;
          expect(reads).toEqual([
            expect.any(Symbol),
            expect.any(Symbol),
            expect.any(Symbol),
            "value"
          ]);
          expect(reads[0]).toBe(reads[1]);
          expect(reads[1]).toBe(reads[2]);
          expect(isPending(read)).toBe(true);
        } finally {
          probing = false;
          dispose();
        }
      });
    } finally {
      flush();
    }
  });

  it("store record mark pends a derived memo reading a captured row proxy", async () => {
    type Row = { name: string };
    let state!: { rows: Row[] };
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      [state] = createOptimisticStore<{ rows: Row[] }>(
        s => {
          s.rows = [{ name: "a" }, { name: "b" }];
        },
        { rows: [] }
      );
    });
    flush();

    const row = state.rows[0]; // captured, like a <For> row
    let derived!: () => string;
    createRoot(() => {
      derived = createMemo(() => row.name.toUpperCase());
      createRenderEffect(derived, () => {});
    });
    flush();
    expect(derived()).toBe("A");

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(state);
      yield new Promise<void>(r => (resolveIt = r));
    });
    const done = act();
    flush();
    expect(isPending(() => derived())).toBe(true); // record mark → leaf → derivation

    resolveIt();
    await done;
    flush();
    expect(isPending(() => derived())).toBe(false);
    dispose();
  });

  it("a mark does not flip an initialized Loading boundary to its fallback", async () => {
    const [count] = createSignal(1);
    let result: any;
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      const derived = createMemo(() => count() * 2);
      const boundary = createLoadingBoundary(
        () => derived(),
        () => "loading"
      );
      createRenderEffect(
        () => (result = boundary()),
        () => {}
      );
    });
    flush();
    expect(result).toBe(2);

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(count);
      yield new Promise<void>(r => (resolveIt = r));
    });
    const done = act();
    flush();
    // The value never went away — marks are pending, not loading.
    expect(result).toBe(2);
    expect(isPending(() => count())).toBe(true);

    resolveIt();
    await done;
    flush();
    expect(result).toBe(2);
    expect(isPending(() => count())).toBe(false);
    dispose();
  });

  it("keyed mark pends derived readers of that slot only", async () => {
    type Msg = { text: string; status: string };
    const [state] = createStore<{ msg: Msg }>({ msg: { text: "hi", status: "sent" } });
    let statusView!: () => string;
    let textView!: () => string;
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      statusView = createMemo(() => `[${state.msg.status}]`);
      textView = createMemo(() => `[${state.msg.text}]`);
      createRenderEffect(statusView, () => {});
      createRenderEffect(textView, () => {});
    });
    flush();

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(state.msg, "status");
      yield new Promise<void>(r => (resolveIt = r));
    });
    const done = act();
    flush();
    expect(isPending(() => statusView())).toBe(true); // derived from the marked slot
    expect(isPending(() => textView())).toBe(false); // sibling derivation stays crisp

    resolveIt();
    await done;
    flush();
    expect(isPending(() => statusView())).toBe(false);
    dispose();
  });

  it("a mark declared before the action's first optimistic write still lights tracked badges (#2887)", async () => {
    // affects(store) as an action's FIRST statement writes the isPending
    // companion while its owner node is still lane-less; the optimistic write
    // that follows must not absorb the companion's lane into the store's
    // async-carrying lane, or the badge effect defers to settle.
    type User = { name: string };
    let serverUsers: User[] = [{ name: "a" }];
    const getUsers = async () => serverUsers.map(u => ({ ...u }));
    const [users, setUsers] = createOptimisticStore<User[]>(() => getUsers(), []);
    const log: boolean[] = [];
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      // <For each={users}> stand-in: keeps live subscribers on the array.
      const rows = mapArray(
        () => users,
        u => u.name
      );
      createRenderEffect(
        () => rows(),
        () => {}
      );
      const badge = createMemo(() => isPending(() => users.length));
      createRenderEffect(badge, v => {
        log.push(v);
      });
    });
    flush();
    await Promise.resolve();
    flush();
    expect(users.length).toBe(1); // initial load settled
    log.length = 0;

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(users); // declared first — before any write
      setUsers(u => {
        u.push({ name: "b" });
      });
      yield new Promise<void>(r => (resolveIt = r));
      serverUsers = [{ name: "a" }, { name: "b" }];
      refresh(users as any);
    });
    const done = act();
    flush();
    expect(log).toContain(true); // the badge lit DURING the action
    expect(isPending(() => users.length)).toBe(true);

    resolveIt();
    await done;
    await new Promise(r => setTimeout(r, 0));
    flush();
    await new Promise(r => setTimeout(r, 0));
    flush();
    expect(isPending(() => users.length)).toBe(false);
    expect(log.at(-1)).toBe(false);
    dispose();
  });

  it("optimistic writes stay visible to tracked readers under a whole-store mark (#2886)", async () => {
    // Mark-only pending must be value-transparent on the READ path: a live
    // mapArray subscriber whose recompute reads mark-pended store nodes used
    // to suspend (NotReadyError from the sentinel's STATUS_PENDING), so the
    // optimistic insert never rendered for the whole action.
    type User = { name: string };
    let serverUsers: User[] = [{ name: "a" }];
    const getUsers = async () => serverUsers.map(u => ({ ...u }));
    const [users, setUsers] = createOptimisticStore<User[]>(() => getUsers(), []);

    const rendered: string[][] = [];
    let dispose!: () => void;
    createRoot(d => {
      dispose = d;
      const rows = mapArray(
        () => users,
        u => u.name
      );
      createRenderEffect(rows, v => {
        rendered.push([...v]);
      });
    });
    flush();
    await Promise.resolve();
    flush();
    expect(rendered.at(-1)).toEqual(["a"]); // initial load settled

    let resolveIt!: () => void;
    const act = action(function* () {
      affects(users); // declared: this data is changing
      setUsers(u => {
        u.push({ name: "Ryan" });
      });
      yield new Promise<void>(r => (resolveIt = r));
      serverUsers = [{ name: "a" }, { name: "Ryan" }];
      refresh(users as any);
    });
    const done = act();
    flush();
    // The optimistic insert renders DURING the action, and the mark reports.
    expect(rendered.at(-1)).toEqual(["a", "Ryan"]);
    expect(isPending(() => users.length)).toBe(true);

    resolveIt();
    await done;
    await new Promise(r => setTimeout(r, 0));
    flush();
    await new Promise(r => setTimeout(r, 0));
    flush();
    expect(rendered.at(-1)).toEqual(["a", "Ryan"]);
    expect(isPending(() => users.length)).toBe(false);
    dispose();
  });
});

describe("marked slot retirement", () => {
  const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  const watch = (read: () => number, deliver: (n: number) => void = () => {}) =>
    createRoot(stop => {
      createRenderEffect(read, deliver);
      return stop;
    });

  it("delivers a settled slot’s first throwing probe at the next real flush", async () => {
    const sentinel = Error("backing");
    let armed = false,
      reads = 0;
    const events: number[] = [];
    const [store] = createStore(
      new Proxy(
        { n: 7 },
        {
          get(raw, key, receiver) {
            if (armed && key === "n") {
              reads++;
              if (reads === 1) throw sentinel;
            }
            return Reflect.get(raw, key, receiver);
          }
        }
      )
    );
    const stop = watch(() => store.n);
    const [peer, set] = createSignal(0);
    const stopPeer = watch(peer, n => {
      events.push(n);
    });
    affects(store, "n");
    flush();
    await turn();
    armed = true;
    stop();
    await turn();
    expect(reads).toBe(0);
    set(1);
    let caught: unknown;
    try {
      flush();
    } catch (error) {
      caught = error;
    }
    armed = false;
    set(2);
    flush();
    stopPeer();
    expect(caught).toBe(sentinel);
    expect(events).toEqual([0, 2]);
    expect(reads).toBe(1);
    expect(store.n).toBe(7);
  });

  it("visits an older reentrant retry before a newly disposed slot", async () => {
    const log: PropertyKey[] = [];
    let armed = false,
      remount = true;
    const [store, write] = createStore(
      new Proxy(
        { a: 0, b: 0 },
        {
          get(raw, key, receiver) {
            if (armed && (key === "a" || key === "b")) {
              log.push(key);
              if (key === "a" && remount) {
                remount = false;
                watch(() => store.a)();
              }
            }
            return Reflect.get(raw, key, receiver);
          }
        }
      )
    );
    const stopA = watch(() => store.a),
      stopB = watch(() => store.b);
    write(draft => {
      draft.a = 2;
      draft.b = 2;
    });
    affects(store, "a");
    affects(store, "b");
    flush();
    await turn();
    const [, set] = createSignal(0);
    stopA();
    armed = true;
    set(1);
    flush();
    expect(log.splice(0)).toEqual(["a"]);
    stopB();
    set(2);
    flush();
    expect(log).toEqual(["a", "b"]);
  });
});
