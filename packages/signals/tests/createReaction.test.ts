import {
  createMemo,
  createReaction,
  createRoot,
  createSignal,
  createStore,
  flush,
  onCleanup,
  resetErrorHalt
} from "../src/index.js";

describe("createReaction", () => {
  test("Create and trigger a Reaction", () => {
    let count = 0;
    const [sign, setSign] = createSignal("thoughts");
    const track = createRoot(() =>
      createReaction(() => {
        count++;
      })
    );
    flush();
    expect(count).toBe(0);
    track(sign);
    expect(count).toBe(0);
    flush();
    expect(count).toBe(0);
    setSign("mind");
    flush();
    expect(count).toBe(1);
    setSign("body");
    flush();
    expect(count).toBe(1);
    track(sign);
    setSign("everything");
    flush();
    expect(count).toBe(2);
  });

  test("a hook disposing its reaction's parent waits for the whole arm", () => {
    const events: string[] = [];
    let stopParent = () => {};
    const [source] = createSignal(0, {
      unobserved() {
        stopParent();
        events.push("returned");
      }
    });
    const track = createRoot(stop => {
      stopParent = stop;
      onCleanup(() => events.push("parent"));
      return createReaction(() => {});
    });
    track(() => {
      onCleanup(() => events.push("arm"));
      createRoot(() => onCleanup(() => events.push("child")));
      source();
    });
    track(() => {});
    expect(events).toEqual(["child", "arm", "parent", "returned"]);
  });

  test("a flush in a last-reader hook consumes the preceding arm's failure", () => {
    const first = new Error("cleanup");
    const second = new Error("cleanup");
    const inner: unknown[] = [];
    const outer: unknown[] = [];
    const [a] = createSignal(0, {
      unobserved() {
        throw first;
      }
    });
    const [b] = createSignal(0, {
      unobserved() {
        try {
          flush();
        } catch (error) {
          inner.push(error);
        }
        throw second;
      }
    });
    const [trackA, trackB, stop] = createRoot(
      stop => [createReaction(() => {}), createReaction(() => {}), stop] as const
    );
    try {
      trackA(a);
      trackB(b);
      trackA(() => {});
      trackB(() => {});
      try {
        flush();
      } catch (error) {
        outer.push(error);
      }
      expect(flush).not.toThrow();
    } finally {
      stop();
    }
    expect(inner).toHaveLength(1);
    expect(inner[0]).toBe(first);
    expect(outer).toHaveLength(1);
    expect(outer[0]).toBe(second);
  });

  test("a failed rearm can still deliver through a remaining subscription", () => {
    const error = new Error("descriptor");
    let fail = false;
    const [store] = createStore(
      new Proxy(
        { x: 0 },
        {
          getOwnPropertyDescriptor(target, key) {
            if (fail && key === "x") throw error;
            return Reflect.getOwnPropertyDescriptor(target, key);
          }
        }
      )
    );
    const [b, setB] = createSignal(0);
    const fired = vi.fn();
    const [track, stop] = createRoot(stop => [createReaction(fired), stop] as const);
    try {
      track(() => {
        void store.x;
        b();
      });
      fail = true;
      expect(() => track(() => {})).toThrow(error);
      fail = false;
      flush();
      expect(fired).not.toHaveBeenCalled();
      setB(1);
      flush();
      expect(fired).toHaveBeenCalledTimes(1);
    } finally {
      fail = false;
      stop();
    }
  });

  test("a write during failed rearming reaches a remaining subscription", () => {
    const error = new Error("descriptor");
    const [b, setB] = createSignal(0);
    let fail = false;
    const [store] = createStore(
      new Proxy(
        { x: 0 },
        {
          getOwnPropertyDescriptor(target, key) {
            if (fail && key === "x") {
              setB(1);
              throw error;
            }
            return Reflect.getOwnPropertyDescriptor(target, key);
          }
        }
      )
    );
    const fired = vi.fn();
    const [track, stop] = createRoot(stop => [createReaction(fired), stop] as const);
    try {
      track(() => {
        void store.x;
        b();
      });
      fail = true;
      expect(() => track(() => {})).toThrow(error);
      fail = false;
      expect(fired).not.toHaveBeenCalled();
      flush();
      expect(fired).toHaveBeenCalledTimes(1);
    } finally {
      fail = false;
      stop();
    }
  });

  test("fires and disposes cleanly when the rerun tracks zero dependencies", () => {
    let fired = 0;
    let readDep = true;
    const [sign, setSign] = createSignal("a");
    createRoot(() => {
      const track = createReaction(() => {
        fired++;
      });
      track(() => {
        // initial run reads a dep; the invalidating rerun reads none
        if (readDep) sign();
      });
    });
    flush();
    expect(fired).toBe(0);

    readDep = false;
    setSign("b");
    expect(() => flush()).not.toThrow();
    expect(fired).toBe(1);
  });

  /**
   * #2861: 1.x replacement semantics — each `track()` call replaces the
   * previous tracked sources. Re-arming before the reaction fired used to
   * leave the superseded arm alive: its sources still fired the callback,
   * each accumulated arm delivered its own fire, and un-fired arms leaked
   * as live effect nodes until they eventually fired or the owner disposed.
   */
  test("re-arming before a fire replaces tracked sources (#2861)", () => {
    let count = 0;
    const [a, setA] = createSignal(0);
    const [b, setB] = createSignal(0);
    const track = createRoot(() =>
      createReaction(() => {
        count++;
      })
    );

    track(() => a());
    track(() => b()); // supersedes the a() arm before any fire

    setA(1);
    flush();
    expect(count).toBe(0); // superseded arm must not fire

    setB(1);
    flush();
    expect(count).toBe(1);

    // Disarmed after the fire — nothing accumulated.
    setB(2);
    setA(2);
    flush();
    expect(count).toBe(1);
  });

  test("re-arm inside the reaction callback arms the next cycle (#2861)", () => {
    let count = 0;
    const [a, setA] = createSignal(0);
    let track!: (fn: () => void) => void;
    createRoot(() => {
      track = createReaction(() => {
        count++;
        track(() => a());
      });
    });

    track(() => a());
    setA(1);
    flush();
    expect(count).toBe(1);

    setA(2);
    flush();
    expect(count).toBe(2);
  });

  test("throws on invalid cleanup values", () => {
    const [sign, setSign] = createSignal("thoughts");
    const track = createRoot(() =>
      createReaction(() => {
        return 123 as any;
      })
    );

    track(sign);
    setSign("mind");
    expect(() => flush()).toThrow(
      "Reaction callback returned an invalid cleanup value. Return a cleanup function or undefined."
    );
    resetErrorHalt();
  });
});

describe("replacing an arm whose tracking read did not finish", () => {
  test.each([false, true])("pending arm is replaced (loading seed: %s)", async seeded => {
    let finish!: (value: number) => void;
    let dispose!: () => void;
    let calls = 0;
    const { setCurrent } = createRoot(d => {
      dispose = d;
      const oldResult = createMemo(
        () => new Promise<number>(resolve => (finish = resolve)),
        seeded ? { loadingValue: 0 } : undefined
      );
      const [current, setCurrent] = createSignal(0);
      const track = createReaction(() => {
        calls++;
      });
      track(oldResult);
      track(current);
      return { setCurrent };
    });
    try {
      flush();
      finish(1);
      await Promise.resolve();
      flush();
      expect(calls).toBe(0);
      setCurrent(1);
      flush();
      expect(calls).toBe(1);
    } finally {
      dispose();
    }
  });

  test("a superseded tracking error does not retain a live arm", () => {
    let dispose!: () => void;
    const error = new Error("old tracking failed");
    const onError = vi.fn();
    let calls = 0;
    const { setFailed, setCurrent } = createRoot(d => {
      dispose = d;
      const [failed, setFailed] = createSignal(true);
      const [current, setCurrent] = createSignal(0);
      const track = createReaction({
        effect: () => {
          calls++;
        },
        error: onError
      });
      track(() => {
        if (failed()) throw error;
      });
      track(current);
      return { setFailed, setCurrent };
    });
    try {
      flush();
      expect(onError).not.toHaveBeenCalled();
      setFailed(false);
      flush();
      expect(calls).toBe(0);
      setCurrent(1);
      flush();
      expect(calls).toBe(1);
    } finally {
      dispose();
    }
  });
});
