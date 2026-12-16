import {
  createEffect,
  createRoot,
  createSignal,
  flush,
  getOwner,
  isDisposed,
  mapArray,
  onCleanup,
  repeat,
  resetErrorHalt
} from "../src/index.js";

describe.each(["mapArray", "repeat"])("%s mapper rollback", kind => {
  it.each(["escaped", "handled", "handled before another failure"])(
    "drops a previous cleanup error when a later halt is %s",
    mode => {
      const halt = new Error("halt");
      const mapper = new Error("mapper");
      const later = new Error("later cleanup");
      let nested: unknown;
      const [active, setActive] = createSignal(false);
      let haltRan = false;
      const stopEffect = createRoot(stop => {
        createEffect(active, value => {
          if (value) {
            haltRan = true;
            throw halt;
          }
        });
        return stop;
      });
      flush();
      setActive(true);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const retired: number[] = [];
      let stopRows: () => void = () => {};
      const returned = Symbol();
      let atStop: unknown = returned;
      let caught: unknown;
      try {
        try {
          createRoot(stop => {
            stopRows = stop;
            const row = (i: number) => {
              onCleanup(() => {
                retired.push(i);
                if (i === 0) throw new Error("first cleanup");
                if (i === 1) {
                  try {
                    flush();
                  } catch (error) {
                    nested = error;
                    if (mode === "escaped") throw error;
                  }
                }
                if (i === 2 && mode === "handled before another failure") throw later;
              });
              if (i === 2) throw mapper;
              return i;
            };
            const mapped =
              kind === "mapArray" ? mapArray(() => [0, 1, 2], row) : repeat(() => 3, row);
            mapped();
          });
        } catch (error) {
          caught = error;
        }
        expect(haltRan).toBe(true);
        expect(retired).toEqual([0, 1, 2]);
        expect(nested).toBe(halt);
        expect((caught as Error).cause).toBe(
          mode === "escaped" ? halt : mode === "handled" ? mapper : later
        );
      } finally {
        try {
          stopEffect();
          try {
            stopRows();
          } catch (error) {
            atStop = error;
          }
        } finally {
          resetErrorHalt();
          logged.mockRestore();
        }
      }
      expect(atStop).toBe(returned);
    }
  );

  it("keeps the committed overlap and defers cleanup errors during a flush", () => {
    const [grow, setGrow] = createSignal(false);
    const cleanup = new Error("cleanup");
    const mapper = new Error("mapper");
    const owners = new Map<number, NonNullable<ReturnType<typeof getOwner>>>();
    const retired: number[] = [];
    let read!: () => number[];
    const stop = createRoot(close => {
      const row = (i: number) => {
        owners.set(i, getOwner()!);
        onCleanup(() => {
          retired.push(i);
          if (i === 0) throw cleanup;
        });
        if (i === 4) throw mapper;
        return i;
      };
      read =
        kind === "mapArray"
          ? mapArray(() => (grow() ? [0, 1, 2, 3, 4] : [2, 3]), row)
          : repeat(() => (grow() ? 5 : 2), row, {
              from: () => (grow() ? 0 : 2)
            });
      return close;
    });
    try {
      expect(read()).toEqual([2, 3]);
      flush();
      setGrow(true);
      expect(flush).toThrow(cleanup);
      expect(read).toThrow(expect.objectContaining({ cause: mapper }));
      expect(retired).toEqual([0, 1, 4]);
      expect([...owners].filter(([, owner]) => !isDisposed(owner)).map(([i]) => i)).toEqual([2, 3]);
    } finally {
      stop();
    }
    expect(retired).toEqual([0, 1, 4, 3, 2]);
  });

  it.each(["none", "error", "undefined"])(
    "retires every new row with %s as the first cleanup failure",
    failure => {
      const mapperError = new Error("mapper");
      const cleanupError = failure === "undefined" ? undefined : new Error("first cleanup");
      const retired: number[] = [];
      const returned = Symbol();
      let caught: unknown = returned;
      let dispose: () => void = () => {};
      try {
        createRoot(end => {
          dispose = end;
          const row = (i: number) => {
            onCleanup(() => {
              retired.push(i);
              if (failure === "none") return;
              if (i === 0) throw cleanupError;
              if (i === 1) throw new Error("later cleanup");
            });
            if (i === 2) throw mapperError;
            return i;
          };
          const mapped =
            kind === "mapArray" ? mapArray(() => [0, 1, 2], row) : repeat(() => 3, row);
          mapped();
        });
      } catch (e) {
        caught = e;
      }
      const rolledBack = retired.slice();
      let late: unknown = returned;
      try {
        dispose();
      } catch (e) {
        late = e;
      }
      flush();
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).cause).toBe(failure === "none" ? mapperError : cleanupError);
      expect(rolledBack).toEqual([0, 1, 2]);
      expect(late).toBe(returned);
      expect(retired).toEqual(rolledBack);
    }
  );
});
