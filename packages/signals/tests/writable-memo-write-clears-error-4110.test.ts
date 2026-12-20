/**
 * A writable memo that throws keeps throwing for every later reader. Clearing
 * STATUS_ERROR only happens on a recompute or an async settle, and a direct
 * write deliberately does neither, so the written value commits underneath a
 * node that still reports an error and the memo cannot be recovered.
 *
 * @see https://github.com/solidjs/solid/issues/4110
 */
import { afterEach, expect, it } from "vitest";
import {
  action,
  createEffect,
  createMemo,
  createErrorBoundary,
  createRenderEffect,
  createRoot,
  createSignal,
  flush,
  getOwner,
  isPending,
  latest,
  onSettled,
  resetErrorHalt,
  runWithOwner,
  until,
  untrack
} from "../src/index.js";

afterEach(() => resetErrorHalt());

const tick = async () => {
  await new Promise(r => setTimeout(r, 0));
  flush();
};
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => (resolve = r));
  return { promise, resolve };
};
const message = (e: any) => String(e?.cause?.message ?? e?.message ?? e);
const read = (f: () => unknown) => {
  try {
    return f();
  } catch (e) {
    return "throws:" + message(e);
  }
};

function thrown(get: () => unknown) {
  try {
    get();
  } catch (error) {
    return error;
  }
  throw new Error("expected the getter to throw");
}

it("a write clears an error the derivation left behind", () => {
  const seen: unknown[] = [];
  const { value, setValue } = createRoot(() => {
    const [failing] = createSignal(true);
    const [value, setValue] = createSignal(() => {
      if (failing()) throw new Error("boom");
      return 1;
    });
    createEffect(() => value(), {
      effect: v => void seen.push({ ok: v }),
      error: e => void seen.push({ err: (e as Error).message })
    });
    return { value, setValue };
  });

  flush();
  expect(seen).toEqual([{ err: "boom" }]);

  setValue(2);
  flush();
  expect(seen).toEqual([{ err: "boom" }, { ok: 2 }]);
  expect(value()).toBe(2);
});

it("a write of the last good value still recovers the memo", () => {
  const { value, setValue, setFailing } = createRoot(() => {
    const [failing, setFailing] = createSignal(false);
    const [value, setValue] = createSignal(() => {
      if (failing()) throw new Error("boom");
      return 1;
    });
    return { value, setValue, setFailing };
  });

  expect(value()).toBe(1);

  setFailing(true);
  flush();
  expect(() => value()).toThrow("boom");

  // equal to the last good value, so the equality gate must not drop it
  setValue(1);
  flush();
  expect(value()).toBe(1);
});

// The error stays the display until the write commits (D-41): a read between
// the write and its flush still throws instead of tearing to the old value.
it("a read before the write's flush still throws the error", async () => {
  const cause = new Error("boom");
  let saved: ReturnType<typeof getOwner> = null;
  const { value, setValue, setFailing, dispose } = createRoot(dispose => {
    onSettled(() => {
      saved = getOwner();
    });
    const [failing, setFailing] = createSignal(false);
    const [value, setValue] = createSignal(() => {
      if (failing()) throw cause;
      return 1;
    });
    createEffect(value, { effect: () => {}, error: () => {} });
    return { value, setValue, setFailing, dispose };
  });
  try {
    flush();
    expect(saved).not.toBeNull();
    setFailing(true);
    flush();
    const answer = thrown(() => latest(value));
    expect(answer).toHaveProperty("cause", cause);
    setValue(2);
    expect(thrown(value)).toBe(answer);
    expect(thrown(() => latest(value))).toBe(answer);
    expect(thrown(() => runWithOwner(saved, () => latest(value)))).toBe(answer);
    const rejection = expect(until(() => untrack(() => latest(value)))).rejects.toBe(cause);
    flush();
    await rejection;
    expect(value()).toBe(2);
    expect(latest(value)).toBe(2);
  } finally {
    dispose();
    flush();
  }
});

it("a pending probe stops at the displayed error until recovery flushes (D-23, D-41)", async () => {
  const gate = deferred();
  const [failing, fail] = createSignal(false);
  const [other, writeOther] = createSignal(0);
  const cause = new Error("displayed error");
  const { value, write, dispose } = createRoot(dispose => {
    const [value, write] = createSignal(() => {
      if (failing()) throw cause;
      return 1;
    });
    createEffect(value, { effect: () => {}, error: () => {} });
    return { value, write, dispose };
  });
  const probe = () =>
    isPending(() => {
      value();
      other();
    });

  flush();
  fail(true);
  flush();
  const done = action(function* () {
    writeOther(1);
    yield gate.promise;
  })();
  try {
    flush();
    expect(isPending(other)).toBe(true);
    expect(probe()).toBe(false);
    write(2);
    expect(probe()).toBe(false);
    flush();
    expect(probe()).toBe(true);
  } finally {
    gate.resolve();
    try {
      await done;
    } finally {
      dispose();
      flush();
    }
  }
});

it("a write held by an action shows the error until the action commits", async () => {
  const gate = deferred();
  const log: unknown[] = [];
  const [failing, setFailing] = createSignal(false);
  let value!: () => number, setValue!: (v: number) => void;
  const dispose = createRoot(d => {
    [value, setValue] = createSignal(() => {
      if (failing()) throw new Error("boom");
      return 1;
    }) as any;
    createEffect(value, {
      effect: v => void log.push({ ok: v }),
      error: e => void log.push({ err: message(e) })
    });
    return d;
  });
  const act = action(function* () {
    setValue(3);
    yield gate.promise;
  });
  flush();
  setFailing(true);
  flush();
  act();
  flush();
  log.push({ mid: read(() => untrack(value)) });
  gate.resolve();
  await tick();
  await tick();
  expect(log).toEqual([{ ok: 1 }, { err: "boom" }, { mid: "throws:boom" }, { ok: 3 }]);
  expect(value()).toBe(3);
  dispose();
  flush();
});

it("an error boundary recovers when the action's write commits", async () => {
  const gate = deferred();
  const log: unknown[] = [];
  const [failing, setFailing] = createSignal(false);
  let value!: () => number, setValue!: (v: number) => void;
  const dispose = createRoot(d => {
    [value, setValue] = createSignal(() => {
      if (failing()) throw new Error("boom");
      return 1;
    }) as any;
    const b = createErrorBoundary(
      () => value(),
      e => "fallback:" + message(e())
    );
    createRenderEffect(b, v => void log.push(v));
    return d;
  });
  const act = action(function* () {
    setValue(3);
    yield gate.promise;
  });
  flush();
  setFailing(true);
  flush();
  act();
  flush();
  log.push("--mid");
  gate.resolve();
  await tick();
  await tick();
  expect(log).toEqual([1, "fallback:boom", "--mid", 3]);
  dispose();
  flush();
});

// A write replaces an error a pass staged under the action's hold: the effect
// receives the written value, not the error arm with the value as the "error".
it("a write after a staged error in the same action lands as a value", async () => {
  const gate = deferred();
  const seen: unknown[] = [];
  const [step, setStep] = createSignal(0);
  let value!: () => number, setValue!: (v: number) => void;
  const dispose = createRoot(d => {
    [value, setValue] = createSignal(() => {
      if (step() === 1) throw new Error("boom");
      return step();
    }) as any;
    createEffect(value, {
      effect: v => void seen.push({ ok: v }),
      error: e => void seen.push({ err: message(e) })
    });
    return d;
  });
  const act = action(function* () {
    setStep(1);
    yield gate.promise;
    setValue(5);
  });
  flush();
  act();
  flush();
  gate.resolve();
  await tick();
  await tick();
  expect(seen).toEqual([{ ok: 0 }, { ok: 5 }]);
  expect(value()).toBe(5);
  dispose();
  flush();
});

it("holds a staged failure without comparing it to the last good value (D-41)", async () => {
  type Row = { id?: number };
  const initial: Row = {};
  const cause = new Error("held failure");
  let comparisons = 0;
  const [failing, fail] = createSignal(false);
  const { value, dispose } = createRoot(dispose => {
    const [value] = createSignal<Row>(
      () => {
        if (failing()) throw cause;
        return initial;
      },
      {
        equals(a, b) {
          comparisons++;
          return a.id === b.id;
        }
      }
    );
    return { value, dispose };
  });
  const gate = deferred();
  flush();
  const before = comparisons;
  const done = action(function* () {
    fail(true);
    yield gate.promise;
  })();
  try {
    flush();
    expect(value()).toBe(initial);
    const status = thrown(() => latest(value));
    expect((status as { cause: unknown }).cause).toBe(cause);
    expect(comparisons).toBe(before);
    gate.resolve();
    await done;
    flush();
    expect(thrown(value)).toBe(status);
  } finally {
    gate.resolve();
    try {
      await done;
    } finally {
      dispose();
      flush();
    }
  }
});

it("accepts a manual proposal over a held failure with custom equality (D-8, D-41)", async () => {
  type Row = { id?: number };
  const initial: Row = { id: 1 };
  const proposal: Row = {};
  const cause = new Error("held derivation");
  const compared: Row[] = [];
  const [failing, fail] = createSignal(false);
  const { value, write, dispose } = createRoot(dispose => {
    const [value, write] = createSignal<Row>(
      previous => {
        if (!failing()) return initial;
        if (previous === proposal) return proposal;
        throw cause;
      },
      {
        equals(previous, next) {
          compared.push(previous, next);
          return previous.id === next.id;
        }
      }
    );
    return { value, write, dispose };
  });
  const gate = deferred();
  flush();
  const done = action(function* () {
    fail(true);
    yield gate.promise;
  })();
  try {
    flush();
    const status = thrown(() => latest(value));
    expect((status as { cause: unknown }).cause).toBe(cause);
    compared.length = 0;
    expect(write(proposal)).toBe(proposal);
    expect(compared).toHaveLength(2);
    expect(compared[0]).toBe(initial);
    expect(compared[1]).toBe(proposal);
    flush();
    expect(latest(value)).toBe(proposal);
    expect(value()).toBe(initial);
    gate.resolve();
    await done;
    flush();
    expect(value()).toBe(proposal);
  } finally {
    gate.resolve();
    try {
      await done;
    } finally {
      dispose();
      flush();
    }
  }
});

it("keeps the outer writable proposal when its updater replaces a held error (D-8, D-41)", async () => {
  type Row = { id?: number };
  const initial: Row = { id: 1 };
  const inner: Row = { id: 2 };
  const outer: Row = {};
  const cause = new Error("held derivation");
  const gate = deferred();
  const compared: Row[] = [];
  const [failing, fail] = createSignal(false);
  const { value, write, dispose } = createRoot(dispose => {
    const [value, write] = createSignal<Row>(
      () => {
        if (failing()) throw cause;
        return initial;
      },
      {
        equals(a, b) {
          compared.push(a, b);
          return a.id === b.id;
        }
      }
    );
    return { value, write, dispose };
  });
  flush();
  const done = action(function* () {
    fail(true);
    yield gate.promise;
    compared.length = 0;
    expect(
      write(() => {
        write(inner);
        return outer;
      })
    ).toBe(outer);
    expect(compared).toHaveLength(4);
    expect(compared[0]).toBe(initial);
    expect(compared[1]).toBe(inner);
    expect(compared[2]).toBe(initial);
    expect(compared[3]).toBe(outer);
  })();
  try {
    flush();
    expect((thrown(() => latest(value)) as { cause: unknown }).cause).toBe(cause);
    gate.resolve();
    await done;
    flush();
    expect(value()).toBe(outer);
  } finally {
    gate.resolve();
    try {
      await done;
    } finally {
      dispose();
      flush();
    }
  }
});
