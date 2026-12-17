import { getNextChildId, peekNextChildId } from "../src/core/index.js";
import {
  createEffect,
  createMemo,
  createOwner,
  createRenderEffect,
  createRoot,
  createSignal,
  flush,
  getOwner,
  isDisposed,
  onCleanup,
  refresh,
  runWithOwner,
  type Accessor,
  type Owner,
  type Signal,
  type SourceAccessor
} from "../src/index.js";

afterEach(() => flush());

it("should dispose of inner computations", () => {
  let $x: Signal<number>;
  let $y: Accessor<number>;

  const memo = vi.fn(() => $x[0]() + 10);

  createRoot(dispose => {
    $x = createSignal(10);
    $y = createMemo(memo);
    dispose();
  });

  // expect($y!).toThrow();
  expect(memo).toHaveBeenCalledTimes(1);

  flush();

  $x![1](50);
  flush();

  // expect($y!).toThrow();
  expect(memo).toHaveBeenCalledTimes(1);
});

it("disposes a deeply nested owner tree in child-first order", () => {
  const [source, setSource] = createSignal(0);
  const seen: number[] = [];
  const cleaned: number[] = [];
  const { dispose, root } = createRoot(dispose => ({ dispose, root: getOwner()! }));
  let leaf = root;
  const depth = 32768;
  for (let i = 0; i < depth; i++) {
    leaf = runWithOwner(leaf, () => {
      onCleanup(() => cleaned.push(i));
      return createOwner();
    });
  }
  runWithOwner(leaf, () => createEffect(source, value => void seen.push(value)));
  flush();

  dispose();
  dispose();
  setSource(1);
  flush();
  expect(cleaned).toEqual(Array.from({ length: depth }, (_, i) => depth - 1 - i));
  expect(isDisposed(leaf)).toBe(true);
  expect(seen).toEqual([0]);
});

it("should not resurrect a dependency-free computation queued before disposal (#2983)", () => {
  // Owner disposal must pull queued children out of the scheduler heap even
  // when they have no reactive dependencies. A dependency-free memo queued
  // by refresh() and left in the heap would be recomputed by the next flush,
  // and recompute() rewriting _flags would clear REACTIVE_DISPOSED —
  // resurrecting the node (post-unmount runs, leaked cleanups).
  let runs = 0;
  let cleanups = 0;
  let read!: SourceAccessor<number>;
  let dispose!: () => void;

  createRoot(d => {
    dispose = d;
    read = createMemo(() => {
      runs++;
      onCleanup(() => cleanups++);
      return runs;
    });
  });

  refresh(read); // queue the dependency-free memo
  dispose(); // dispose before the queued flush
  flush();

  expect(runs).toBe(1);
  expect(cleanups).toBe(1);
});

it.each([false, true])(
  "keeps a retired memo disposed after a last-subscriber write (flush=%s)",
  flushInside => {
    const [second, setSecond] = createSignal(0);
    const events: string[] = [];
    let released = false;
    let owner!: Owner;
    const [first] = createSignal(true, {
      unobserved() {
        if (released) return;
        released = true;
        setSecond(1);
        if (flushInside) flush();
      }
    });
    const dispose = createRoot(stop => {
      createMemo(() => {
        owner ??= getOwner()!;
        if (!released) first();
        const value = second();
        events.push("run" + value);
        onCleanup(() => events.push("cleanup" + value));
      });
      return stop;
    });

    dispose();
    const atReturn = flushInside ? ["run0", "run1", "cleanup0", "cleanup1"] : ["run0", "cleanup0"];
    expect(events).toEqual(atReturn);
    expect(isDisposed(owner)).toBe(true);
    flush();
    setSecond(2);
    flush();
    expect(events).toEqual(atReturn);
    expect(isDisposed(owner)).toBe(true);
  }
);

it("finishes disposing a memo that rereads a source from its unobserved hook", () => {
  const [second, setSecond] = createSignal(0);
  let calls = 0;
  const [first] = createSignal(0, {
    unobserved() {
      if (++calls > 8) return;
      setSecond(value => value + 1);
      flush();
    }
  });
  const seen: number[] = [];
  const dispose = createRoot(stop => {
    createMemo(() => {
      first();
      seen.push(second());
    });
    return stop;
  });
  dispose();
  expect(calls).toBe(1);
  expect(seen).toEqual([0, 1]);
  setSecond(2);
  flush();
  expect(seen).toEqual([0, 1]);
});

it("wakes a lazy memo reobserved while releasing its inputs", () => {
  const seen: number[] = [];
  const [second, setSecond] = createSignal(0);
  let closeNew: (() => void) | undefined;
  let read!: () => number;
  const [first] = createSignal(0, {
    unobserved() {
      if (closeNew) return;
      closeNew = runWithOwner(null, () =>
        createRoot(stop => {
          createRenderEffect(read, value => void seen.push(value));
          return stop;
        })
      );
      setSecond(1);
    }
  });
  const closeSource = createRoot(stop => {
    read = createMemo(
      () => {
        first();
        return second();
      },
      { lazy: true }
    );
    return stop;
  });
  const closeOld = createRoot(stop => {
    createRenderEffect(read, () => {});
    return stop;
  });
  flush();
  closeOld();
  flush();
  setSecond(2);
  flush();
  expect(seen).toEqual([0, 1, 2]);
  closeSource();
  setSecond(3);
  flush();
  expect(seen).toEqual([0, 1, 2]);
  closeNew!();
});

it("keeps a queued dormant memo disposed after its producer dies", () => {
  const [second, setSecond] = createSignal(0);
  const [first] = createSignal(0, { unobserved: () => void setSecond(1) });
  let owner!: Owner;
  let read!: () => number;
  const seen: number[] = [];
  const closeSource = createRoot(stop => {
    read = createMemo(
      () => {
        first();
        owner ??= getOwner()!;
        const value = second();
        seen.push(value);
        return value;
      },
      { lazy: true }
    );
    return stop;
  });
  const closeReader = createRoot(stop => {
    createRenderEffect(read, () => {});
    return stop;
  });
  flush();
  closeReader();
  closeSource();
  flush();
  expect(seen).toEqual([0]);
  expect(isDisposed(owner)).toBe(true);
});

it("should return result", () => {
  const result = createRoot(dispose => {
    dispose();
    return 10;
  });

  expect(result).toBe(10);
});

it("should call init with dispose as its only argument", () => {
  let args: unknown[] | undefined;
  createRoot(function (this: unknown, ...rest: unknown[]) {
    args = [this, ...rest];
  });
  expect(args).toEqual([undefined, expect.any(Function)]);
  (args![1] as () => void)();
});

it("should create new tracking scope", () => {
  const [$x, setX] = createSignal(0);
  const effect = vi.fn();

  const stopEffect = createRoot(dispose => {
    createEffect(
      () => {
        $x();
        createRoot(() => void createEffect($x, effect));
      },
      () => {}
    );

    return dispose;
  });
  flush();

  expect(effect).toHaveBeenCalledWith(0, undefined);
  expect(effect).toHaveBeenCalledTimes(1);

  stopEffect();

  setX(10);
  flush();
  expect(effect).not.toHaveBeenCalledWith(10);
  expect(effect).toHaveBeenCalledTimes(1);
});

it("should not be reactive", () => {
  let $x: Signal<number>;

  const root = vi.fn();

  createRoot(() => {
    $x = createSignal(0);
    $x[0]();
    root();
  });

  expect(root).toHaveBeenCalledTimes(1);

  $x![1](1);
  flush();
  expect(root).toHaveBeenCalledTimes(1);
});

it("should hold parent tracking", () => {
  createRoot(() => {
    const parent = getOwner();
    createRoot(() => {
      expect(getOwner()!._parent).toBe(parent);
    });
  });
});

it("should not observe", () => {
  const [$x] = createSignal(0);
  createRoot(() => {
    $x();
    const owner = getOwner() as Owner;
    expect((owner as any)._subs).toBeUndefined();
    expect((owner as any)._deps).toBeUndefined();
  });
});

it("should not throw if dispose called during active disposal process", () => {
  createRoot(dispose => {
    onCleanup(() => dispose());
    dispose();
  });
});

it("should not generate ids if no id is provided", () => {
  let o: Owner | null;
  let m: Owner | null;

  createRoot(() => {
    o = getOwner();
    const c = createMemo(() => {
      m = getOwner();
    });
    c();
  });

  expect(o!.id).toEqual(undefined);
  expect(m!.id).toEqual(undefined);
});

it("should generate ids if id is provided", () => {
  let o: Owner | null;
  let m: Owner | null;
  let m2: Owner | null;
  let c: string;
  let c2: string;
  let c3: string;
  let r: Owner | null;

  createRoot(
    () => {
      o = getOwner();
      const memo = createMemo(() => {
        m = getOwner()!;
        c = getNextChildId(m);
        return createMemo(() => {
          m2 = getOwner()!;
          c2 = getNextChildId(m2);
          c3 = getNextChildId(m2);
        });
      });
      createRenderEffect(
        () => {
          r = getOwner();
          memo()();
        },
        () => {}
      );
    },
    { id: "" }
  );

  expect(o!.id).toEqual("");
  expect(m!.id).toEqual("0");
  expect(c!).toEqual("00");
  expect(m2!.id).toEqual("01");
  expect(r!.id).toEqual("1");
  expect(c2!).toEqual("010");
  expect(c3!).toEqual("011");
});

it("should reset child ids when computations rerun", () => {
  const [$x, setX] = createSignal(0);
  const ids: string[][] = [];

  createRoot(
    () => {
      createMemo(() => {
        $x();
        const owner = getOwner()!;
        const run: string[] = [];
        run.push(
          createMemo(() => {
            return getOwner()!.id!;
          })()
        );
        run.push(
          createMemo(() => {
            return getOwner()!.id!;
          })()
        );
        ids.push(run);
      });
    },
    { id: "" }
  );

  expect(ids).toHaveLength(1);
  expect(ids[0]).toEqual(["00", "01"]);

  setX(1);
  flush();

  expect(ids).toHaveLength(2);
  expect(ids[1]).toEqual(["00", "01"]);
});

describe("transparent owners", () => {
  it("should not consume a _childCount slot from parent", () => {
    let siblingId: string | undefined;

    createRoot(
      () => {
        createRoot(() => {}, { transparent: true });
        const memo = createMemo(() => getOwner()!.id);
        siblingId = memo();
      },
      { id: "" }
    );

    expect(siblingId).toEqual("0");
  });

  it("should delegate child IDs to the nearest non-transparent ancestor", () => {
    let childA: string | undefined;
    let childB: string | undefined;

    createRoot(
      () => {
        createRoot(
          () => {
            childA = createMemo(() => getOwner()!.id)();
            childB = createMemo(() => getOwner()!.id)();
          },
          { transparent: true }
        );
      },
      { id: "" }
    );

    expect(childA).toEqual("0");
    expect(childB).toEqual("1");
  });

  it("should handle nested transparent owners delegating to non-transparent ancestor", () => {
    let childId: string | undefined;

    createRoot(
      () => {
        createRoot(
          () => {
            createRoot(
              () => {
                childId = createMemo(() => getOwner()!.id)();
              },
              { transparent: true }
            );
          },
          { transparent: true }
        );
      },
      { id: "" }
    );

    expect(childId).toEqual("0");
  });

  it("should not consume _childCount with transparent computed", () => {
    let siblingId: string | undefined;

    createRoot(
      () => {
        const transparentMemo = createMemo(() => {}, { transparent: true });
        transparentMemo();
        siblingId = createMemo(() => getOwner()!.id)();
      },
      { id: "" }
    );

    expect(siblingId).toEqual("0");
  });

  it("should delegate child IDs through transparent computed", () => {
    let childA: string | undefined;
    let childB: string | undefined;

    createRoot(
      () => {
        const transparentMemo = createMemo(
          () => {
            childA = createMemo(() => getOwner()!.id)();
            childB = createMemo(() => getOwner()!.id)();
          },
          { transparent: true }
        );
        transparentMemo();
      },
      { id: "" }
    );

    expect(childA).toEqual("0");
    expect(childB).toEqual("1");
  });

  it("should produce identical IDs with and without a transparent wrapper (observedComponent scenario)", () => {
    const idsWithout: string[] = [];
    const idsWith: string[] = [];

    createRoot(
      () => {
        idsWithout.push(createMemo(() => getOwner()!.id!)());
        idsWithout.push(createMemo(() => getOwner()!.id!)());
      },
      { id: "" }
    );

    createRoot(
      () => {
        createRoot(
          () => {
            idsWith.push(createMemo(() => getOwner()!.id!)());
            idsWith.push(createMemo(() => getOwner()!.id!)());
          },
          { transparent: true }
        );
      },
      { id: "" }
    );

    expect(idsWith).toEqual(idsWithout);
  });

  it("should inherit parent id on the transparent owner itself", () => {
    let transparentOwner: Owner | null = null;
    let parentOwner: Owner | null = null;

    createRoot(
      () => {
        parentOwner = getOwner();
        createRoot(
          () => {
            transparentOwner = getOwner();
          },
          { transparent: true }
        );
      },
      { id: "" }
    );

    expect(parentOwner!.id).toEqual("");
    expect(transparentOwner!.id).toEqual("");
  });
});

describe("peekNextChildId", () => {
  it("should return the next child id without incrementing the counter", () => {
    createRoot(
      () => {
        const owner = getOwner()!;
        const first = peekNextChildId(owner);
        const second = peekNextChildId(owner);
        const actual = getNextChildId(owner);
        expect(first).toEqual("0");
        expect(second).toEqual("0");
        expect(actual).toEqual("0");
      },
      { id: "" }
    );
  });

  it("should reflect counter changes from getNextChildId", () => {
    createRoot(
      () => {
        const owner = getOwner()!;
        expect(peekNextChildId(owner)).toEqual("0");
        getNextChildId(owner);
        expect(peekNextChildId(owner)).toEqual("1");
        getNextChildId(owner);
        expect(peekNextChildId(owner)).toEqual("2");
      },
      { id: "" }
    );
  });

  it("should delegate through transparent owners", () => {
    createRoot(
      () => {
        const parent = getOwner()!;
        createRoot(
          () => {
            const transparentOwner = getOwner()!;
            expect(peekNextChildId(transparentOwner)).toEqual("0");
            getNextChildId(parent);
            expect(peekNextChildId(transparentOwner)).toEqual("1");
          },
          { transparent: true }
        );
      },
      { id: "" }
    );
  });

  it("should throw for owner without id", () => {
    createRoot(() => {
      const owner = getOwner()!;
      expect(() => peekNextChildId(owner)).toThrow("Cannot get child id from owner without an id");
    });
  });
});

it("releases each stale input once when its hook disposes the recovered effect", () => {
  const events: string[] = [];
  const [step, setStep] = createSignal(0);
  const stop = createRoot(dispose => {
    const [a] = createSignal(1, {
      unobserved: () => {
        events.push("a");
        dispose();
        events.push("disposed");
      }
    });
    const [b] = createSignal(2, {
      unobserved: () => {
        events.push("b");
      }
    });
    createEffect(
      () => {
        if (step() === 1) throw Error("retry");
        return step() === 2 ? 7 : a() + b();
      },
      {
        effect: n => {
          events.push("deliver " + n);
        },
        error: () => {
          events.push("error");
        }
      }
    );
    return dispose;
  });
  flush();
  setStep(1);
  flush();
  setStep(2);
  flush();
  stop();
  expect(events).toEqual(["deliver 3", "error", "deliver 7", "a", "b", "disposed"]);
});

it("replaces a deeply nested memo subtree when its source changes", () => {
  const [enabled, setEnabled] = createSignal(true);
  const cleaned: string[] = [];
  const depth = 131072;
  const stop = createRoot(dispose => {
    const active = createMemo(() => {
      if (!enabled()) return false;
      createRoot(() => onCleanup(() => cleaned.push("older sibling")));
      let owner = getOwner()!;
      for (let i = 0; i < depth; i++) owner = runWithOwner(owner, createOwner);
      runWithOwner(owner, () => onCleanup(() => cleaned.push("leaf")));
      return true;
    });
    createRenderEffect(active, () => {});
    onCleanup(() => cleaned.push("outer root"));
    return dispose;
  });
  flush();
  expect(cleaned).toEqual([]);
  setEnabled(false);
  flush();
  expect(cleaned).toEqual(["leaf", "older sibling"]);
  stop();
  expect(cleaned).toEqual(["leaf", "older sibling", "outer root"]);
});

it("replaces a memo subtree with an inherited read-only array index", () => {
  const [enabled, setEnabled] = createSignal(true);
  const events: (boolean | string)[] = [];
  const stop = createRoot(dispose => {
    const active = createMemo(() => {
      if (!enabled()) return false;
      let owner = getOwner()!;
      for (let i = 0; i < 300; i++) owner = runWithOwner(owner, createOwner);
      runWithOwner(owner, () => onCleanup(() => events.push("leaf")));
      return true;
    });
    createRenderEffect(active, value => void events.push(value));
    return dispose;
  });
  flush();
  const length = Array.prototype.length;
  const original = Object.getOwnPropertyDescriptor(Array.prototype, "257");
  try {
    Object.defineProperty(Array.prototype, "257", { value: 0, configurable: true });
    setEnabled(false);
    flush();
  } finally {
    if (original) Object.defineProperty(Array.prototype, "257", original);
    else Reflect.deleteProperty(Array.prototype, "257");
    Array.prototype.length = length;
    stop();
  }
  expect(events).toEqual([true, "leaf", false]);
});

it("replaces a memo child created through a forwarding owner", () => {
  const [enabled, setEnabled] = createSignal(true);
  const events: (boolean | string)[] = [];
  const stop = createRoot(dispose => {
    const active = createMemo(() => {
      if (enabled()) {
        const owner = new Proxy(getOwner()!, {});
        runWithOwner(owner, () => createRoot(() => onCleanup(() => events.push("cleanup"))));
        return true;
      }
      return false;
    });
    createRenderEffect(active, value => void events.push(value));
    return dispose;
  });
  try {
    flush();
    setEnabled(false);
    flush();
    expect(events).toEqual([true, "cleanup", false]);
  } finally {
    stop();
  }
});
