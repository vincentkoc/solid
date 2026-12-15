/** @vitest-environment jsdom */
// materializeContainerTrace: the client half of the container tier at the
// slot border. A server projection crosses as its TRACE — an async iterable
// whose first yield is a full state snapshot and whose later yields are
// PatchOp batches — and materializes into a live local projection: reads
// are not-ready until the snapshot lands, then a read-only store the
// batches keep updating, latched when the trace ends.
import { Session } from "node:inspector/promises";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createStream } from "seroval";
import { createOwner } from "@solidjs/signals";
import { createRoot, createRenderEffect, flush, Loading } from "../src/index.js";
import { enableHydration, sharedConfig } from "../src/index.js";
import { materializeContainerTrace } from "../src/client/container-trace.js";

/**
 * A hand-cranked RAW seroval stream (the wire shape since the stream-mint
 * protocol): buffered emissions replay SYNCHRONOUSLY at subscribe, live
 * emissions flush to subscribers as they land.
 */
function makeStream() {
  const buffer: { mode: "next" | "return" | "throw"; value: any }[] = [];
  const listeners: any[] = [];
  const emit = (mode: "next" | "return" | "throw", value?: any) => {
    buffer.push({ mode, value });
    for (const l of listeners) l[mode]?.(value);
  };
  const stream = {
    __SEROVAL_STREAM__: true as const,
    on(listener: any) {
      listeners.push(listener);
      for (const e of buffer) listener[e.mode]?.(e.value);
    },
    next: (v: any) => emit("next", v),
    return: (v?: any) => emit("return", v),
    throw: (v: any) => emit("throw", v)
  };
  return stream;
}

/** A hand-cranked trace: push yields, then end. */
function makeTrace() {
  const queue: { resolve: (r: IteratorResult<any>) => void }[] = [];
  const buffered: IteratorResult<any>[] = [];
  const iterable = {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<any>>(resolve => {
          const b = buffered.shift();
          if (b) return resolve(b);
          queue.push({ resolve });
        })
    })
  };
  const push = (value: any, done = false) => {
    const r = done ? { done: true as const, value: undefined } : { done: false as const, value };
    const w = queue.shift();
    w ? w.resolve(r) : buffered.push(r);
  };
  return { iterable, push };
}

const tick = () => new Promise(r => setTimeout(r, 0));

async function collectGarbage() {
  await setImmediate();
  const inspector = new Session();
  inspector.connect();
  try {
    await inspector.post("HeapProfiler.collectGarbage");
    await inspector.post("HeapProfiler.collectGarbage");
  } finally {
    inspector.disconnect();
  }
}

describe("materializeContainerTrace", () => {
  test("suspends until the snapshot, then live through patch batches", async () => {
    const { iterable, push } = makeTrace();
    const store: any = materializeContainerTrace({ $tr: iterable, $ta: 0 });

    const reads: any[] = [];
    createRoot(() => {
      createRenderEffect(
        () => store.name,
        (v: any) => void reads.push(v)
      );
    });
    flush();
    // Uninitialized async read: the tracked read suspends (the effect holds
    // like a boundary would) — the exact contract server reads had.
    expect(reads).toEqual([]);

    push({ name: "Ada", role: "admin" }); // snapshot
    await tick();
    flush();
    expect(reads).toEqual(["Ada"]);
    expect(store.role).toBe("admin");

    push([[["name"], "Grace"]]); // patch batch: set name
    await tick();
    flush();
    expect(reads).toEqual(["Ada", "Grace"]);

    push(undefined, true); // trace ends; store latches
    await tick();
    flush();
    expect(store.name).toBe("Grace");
  });

  test("array-rooted traces seed an array", async () => {
    const { iterable, push } = makeTrace();
    const store: any = materializeContainerTrace({ $tr: iterable, $ta: 1 });
    push(["a", "b"]);
    await tick();
    flush();
    expect(Array.isArray(store) ? store.length : -1).toBe(2);
    expect(store[1]).toBe("b");
    push([[[2], "c", 1]]); // insert at index 2
    await tick();
    flush();
    expect(store[2]).toBe("c");
    push(undefined, true);
  });

  test("replays array property deletion without shifting the remaining rows", async () => {
    const { createDeepProxy } = await import("../src/server/signals.js");
    const patches: import("../src/server/signals.js").PatchOp[] = [];
    const rows = Object.assign(["a", "b", "c", "d"], { label: "items" });
    const draft = createDeepProxy({ rows }, patches);
    const stream = makeStream();
    stream.next({ rows: Object.assign([...rows], { label: rows.label }) });
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 });

    expect(store.rows.label).toBe("items");
    delete draft.rows[1];
    Reflect.deleteProperty(draft.rows, "label");
    stream.next(patches.splice(0));
    flush();
    expect(store.rows.length).toBe(4);
    expect(Object.keys(store.rows)).toEqual(["0", "2", "3"]);
    expect(store.rows[2]).toBe("c");

    draft.rows.splice(0, 1);
    stream.next(patches.splice(0));
    flush();
    expect(store.rows.length).toBe(3);
    expect(Object.keys(store.rows)).toEqual(["1", "2"]);
    expect(store.rows[1]).toBe("c");
    stream.return();
  });

  test("a rejected array length deletion from a 2.0.5 producer leaves the batch live", () => {
    const stream = makeStream();
    stream.next({ rows: ["kept"], record: { length: 1 }, ok: 0 });
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 });
    stream.next([[["rows", "length"]], [["record", "length"]], [["ok"], 1]]);
    flush();
    expect(store.ok).toBe(1);
    expect(store.rows).toEqual(["kept"]);
    expect(Object.hasOwn(store.record, "length")).toBe(false);
    stream.return();
  });

  test("snapshot replaces the seed wholesale (no stale keys)", async () => {
    const { iterable, push } = makeTrace();
    const store: any = materializeContainerTrace({ $tr: iterable, $ta: 0 });
    push({ only: "this" });
    await tick();
    flush();
    expect(Object.keys(store)).toEqual(["only"]);
    push(undefined, true);
  });

  // The raw-stream wire shape (setContainerTraceStreamMint): the whole point
  // is SYNCHRONOUS readiness — a snapshot the document already delivered
  // must be readable during hydration's synchronous claim walk, with no
  // microtask between materialization and the first read (the chat
  // welcome/status meter's phantom-fallback miss).
  test("stream-shaped trace: a buffered snapshot reads synchronously", () => {
    const stream = makeStream();
    stream.next({ name: "Ada", role: "admin" }); // buffered before revival
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 } as any);
    // No tick, no flush: the buffered replay primed the projection.
    expect(store.name).toBe("Ada");
    expect(store.role).toBe("admin");
  });

  test("stream-shaped trace: live batches keep updating, end latches", async () => {
    const stream = makeStream();
    stream.next({ name: "Ada" });
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 } as any);

    const reads: any[] = [];
    createRoot(() => {
      createRenderEffect(
        () => store.name,
        (v: any) => void reads.push(v)
      );
    });
    flush();
    expect(reads).toEqual(["Ada"]);

    stream.next([[["name"], "Grace"]]); // live patch batch
    flush();
    expect(reads).toEqual(["Ada", "Grace"]);

    stream.return(undefined); // trace ends; store latches
    flush();
    expect(store.name).toBe("Grace");
  });

  test("a live materialized store releases each applied stream batch", async () => {
    const { store, refs } = (() => {
      const stream = createStream();
      const snapshot = { count: 0 };
      stream.next(snapshot);
      const store = materializeContainerTrace({ $tr: stream } as any) as { count: number };
      const refs: WeakRef<object>[] = [new WeakRef(snapshot)];
      for (let i = 1; i <= 4; i++) {
        const batch = [[["count"], i]];
        refs.push(new WeakRef(batch));
        stream.next(batch);
        flush();
      }
      return { store, refs };
    })();

    await collectGarbage();
    expect(store.count).toBe(4);
    expect(refs.map(ref => ref.deref())).toEqual(Array(5).fill(undefined));
  });

  test("stream-shaped trace: nothing buffered suspends until the snapshot lands", async () => {
    const stream = makeStream();
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 } as any);

    const reads: any[] = [];
    createRoot(() => {
      createRenderEffect(
        () => store.name,
        (v: any) => void reads.push(v)
      );
    });
    flush();
    expect(reads).toEqual([]); // pending: no snapshot yet

    stream.next({ name: "Ada" });
    flush();
    expect(reads).toEqual(["Ada"]);
    stream.return(undefined);
  });

  test("an iterable trace reads the snapshot result value once", async () => {
    const value = vi.fn().mockReturnValueOnce([7]).mockReturnValue([8]);
    const next = vi
      .fn()
      .mockResolvedValue({ done: true })
      .mockResolvedValueOnce({
        done: false,
        get value() {
          return value();
        }
      });
    const iterable = { [Symbol.asyncIterator]: () => ({ next }) };
    const store: any = materializeContainerTrace({ $tr: iterable, $ta: 1 });
    await tick();
    flush();
    expect(store[0]).toBe(7);
    expect(value).toHaveBeenCalledTimes(1);
  });

  test.each(["stream", "iterable"])(
    "%s preserves holes in the first array snapshot",
    async kind => {
      const snapshot = new Array<number | undefined>(3);
      snapshot[1] = undefined;
      const stream = makeStream();
      const { iterable, push } = makeTrace();
      const source = kind === "stream" ? stream : iterable;
      if (kind === "stream") stream.next(snapshot);
      else push(snapshot);
      const store: any = materializeContainerTrace({ $tr: source, $ta: 1 } as any);
      if (kind === "iterable") await tick();
      flush();
      expect(store.length).toBe(3);
      expect(Object.keys(store)).toEqual(["1"]);
      expect(store[1]).toBeUndefined();
      if (kind === "stream") stream.return();
      else push(undefined, true);
    }
  );

  test("stream-shaped trace: array-rooted snapshot seeds an array synchronously", () => {
    const stream = makeStream();
    stream.next(["a", "b"]);
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 1 } as any);
    expect(Array.isArray(store) ? store.length : -1).toBe(2);
    expect(store[1]).toBe("b");
  });

  // Since seroval 1.6.8 the codec face (`fromCrossJSON`) decodes the trace
  // as seroval's own stream class, which carries no `__SEROVAL_STREAM__`
  // tag: an `.on()` subscription and no async iterator.
  test("untagged stream: a buffered snapshot reads synchronously, live batches update", () => {
    const { __SEROVAL_STREAM__, ...stream } = makeStream();
    stream.next({ name: "Ada", role: "admin" });
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 } as any);
    expect(store.name).toBe("Ada");
    expect(store.role).toBe("admin");

    stream.next([[["name"], "Grace"]]);
    flush();
    expect(store.name).toBe("Grace");
    stream.return(undefined);
    flush();
    expect(store.name).toBe("Grace");
  });
});

// The materializer's root is DETACHED (frames-rulings 3.6, S1's "id
// determinism" fix): materialization runs at a fill's arg-read, under
// whatever owner is reading — during hydration an id-carrying one — and a
// root created there would inherit the next child id, shifting every key
// the reader mints after it. The store belongs to no reader's id space.
describe("materializeContainerTrace — id neutrality", () => {
  test("materializing under an id-carrying owner consumes no child id", () => {
    const stream = makeStream();
    stream.next({ name: "Ada" });
    const ids: (string | undefined)[] = [];
    createRoot(
      () => {
        ids.push(createOwner().id);
        materializeContainerTrace({ $tr: stream, $ta: 0 } as any);
        ids.push(createOwner().id);
      },
      { id: "p" }
    );
    const control: (string | undefined)[] = [];
    createRoot(
      () => {
        control.push(createOwner().id);
        control.push(createOwner().id);
      },
      { id: "p" }
    );
    expect(ids).toEqual(control);
  });
});

// The park (frames-rulings 3.6 (iii), "the consumer parks"): materialized for
// a CLAIM (`claiming`, the frames client's adopt-time mount), a replayed
// backlog beyond the snapshot applies after hydration ends — the first reads
// see the snapshot, what the server's markup was rendered from — so a claim
// pass over that markup reads the state it shows, and the backlog lands
// after the claim as the update it is. Keyed on the claim since the traces
// tier (plan step C3): a fresh mount — nothing on screen to agree with —
// reads the fold of its whole backlog at once and pays no beat.
describe("materializeContainerTrace — the parked backlog", () => {
  afterEach(() => {
    sharedConfig.hydrating = false;
    Object.assign(sharedConfig, { has: undefined, load: undefined, gather: undefined });
    delete (globalThis as any)._$HY;
  });

  const ahead = () => {
    const stream = makeStream();
    stream.next({ name: "Ada", edits: 0 });
    stream.next([[["edits"], 1]]);
    stream.next([
      [["name"], "Ada (edited)"],
      [["edits"], 2]
    ]);
    return stream;
  };

  test("materialized for a claim during hydration: the snapshot serves; the backlog lands at hydration end, as one update", () => {
    enableHydration();
    (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: {} };
    sharedConfig.hydrating = true;
    const store: any = materializeContainerTrace({ $tr: ahead(), $ta: 0 } as any, true);
    const reads: string[] = [];
    createRoot(() => {
      createRenderEffect(
        () => `${store.name}/${store.edits}`,
        (v: string) => void reads.push(v)
      );
    });
    flush();
    expect(reads).toEqual(["Ada/0"]);
    expect(sharedConfig.isHydrationInProgress!()).toBe(true);
    // The root pass ends with nothing pending: hydration is done, the park
    // releases, the compute drains the whole backlog in one pass.
    sharedConfig.hydrating = false;
    flush();
    expect(reads).toEqual(["Ada/0", "Ada (edited)/2"]);
  });

  test("hydration ending in a pending boundary's cleanup releases the park", () => {
    enableHydration();
    const never = new Promise(() => {});
    (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: { t0: never } };
    sharedConfig.hydrating = true;
    (sharedConfig as any).has = (id: string) => id === "t0";
    (sharedConfig as any).load = () => never;
    (sharedConfig as any).gather = () => {};
    const store: any = materializeContainerTrace({ $tr: ahead(), $ta: 0 } as any, true);
    const reads: string[] = [];
    createRoot(() => {
      createRenderEffect(
        () => `${store.name}/${store.edits}`,
        (v: string) => void reads.push(v)
      );
    });
    let dispose!: () => void;
    createRoot(
      d => {
        dispose = d;
        Loading({
          fallback: "loading",
          get children() {
            return "content";
          }
        });
      },
      { id: "t" }
    );
    sharedConfig.hydrating = false;
    flush();
    expect(sharedConfig.isHydrationInProgress!()).toBe(true);
    dispose();
    flush();
    expect(reads).toEqual(["Ada/0", "Ada (edited)/2"]);
  });

  test("a claim with no hydration in progress (a frame's late claim): the snapshot serves; the backlog lands on the next microtask", async () => {
    const store: any = materializeContainerTrace({ $tr: ahead(), $ta: 0 } as any, true);
    expect(store.name).toBe("Ada");
    expect(store.edits).toBe(0);
    await Promise.resolve();
    flush();
    expect(store.name).toBe("Ada (edited)");
    expect(store.edits).toBe(2);
  });

  test("a fresh mount parks nothing: the first read is the fold of the whole backlog", () => {
    const store: any = materializeContainerTrace({ $tr: ahead(), $ta: 0 } as any);
    expect(store.name).toBe("Ada (edited)");
    expect(store.edits).toBe(2);
  });

  test("a fresh mount during hydration parks nothing either (the park is the claim's, not the pass's)", () => {
    enableHydration();
    (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: {} };
    sharedConfig.hydrating = true;
    const store: any = materializeContainerTrace({ $tr: ahead(), $ta: 0 } as any);
    expect(store.name).toBe("Ada (edited)");
    expect(store.edits).toBe(2);
  });

  test("a snapshot alone is not a backlog: live emissions apply as they land", () => {
    const stream = makeStream();
    stream.next({ name: "Ada" });
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 } as any);
    expect(store.name).toBe("Ada");
    stream.next([[["name"], "Grace"]]);
    flush();
    expect(store.name).toBe("Grace");
  });

  test("a claim retains only the batches still waiting for hydration", async () => {
    enableHydration();
    (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: {} };
    sharedConfig.hydrating = true;
    const { store, snapshotRef, batchRef } = (() => {
      const stream = createStream();
      const snapshot = { count: 0 };
      const batch = [[["count"], 1]];
      stream.next(snapshot);
      stream.next(batch);
      const store = materializeContainerTrace({ $tr: stream } as any, true) as { count: number };
      return { store, snapshotRef: new WeakRef(snapshot), batchRef: new WeakRef(batch) };
    })();

    expect(store.count).toBe(0);
    await collectGarbage();
    expect(snapshotRef.deref()).toBeUndefined();
    expect(batchRef.deref()).toBeDefined();
    sharedConfig.hydrating = false;
    flush();
    expect(store.count).toBe(1);
    await collectGarbage();
    expect(batchRef.deref()).toBeUndefined();
    expect(store.count).toBe(1);
  });

  test("a failure in the backlog applies in order, after the parked patches", async () => {
    const stream = ahead();
    stream.throw(new Error("boom"));
    const store: any = materializeContainerTrace({ $tr: stream, $ta: 0 } as any, true);
    // Parked: the snapshot reads, the failure has not surfaced.
    expect(store.name).toBe("Ada");
    await Promise.resolve();
    flush();
    expect(() => store.name).toThrow("boom");
  });
});
