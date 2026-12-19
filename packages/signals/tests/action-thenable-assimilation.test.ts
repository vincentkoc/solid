// #2918: a yielded thenable whose `then` getter or `then()` method throws
// synchronously must not leak the action's iterator in its transition.
// Assimilation failures behave like `await` of the same value: the error is
// thrown back into the generator at the yield point (catchable there); if
// uncaught, the action settles through done(failed) and pre-yield plain
// writes commit when the transition completes.

import { describe, expect, it, vi } from "vitest";
import {
  action,
  createRenderEffect,
  createRoot,
  createSignal,
  flush,
  resetErrorHalt
} from "../src/index.js";

describe("action thenable assimilation failures (#2918)", () => {
  it("throws a yielded value getter failure back into the generator", async () => {
    const [value, setValue] = createSignal(0);
    const failure = new Error("value lookup");
    const run = action(() => {
      const iterator = (function* () {
        setValue(1);
        try {
          yield;
        } catch (error) {
          expect(error).toBe(failure);
          return "recovered";
        }
      })();
      const next = iterator.next.bind(iterator);
      iterator.next = (...args) => {
        const result = next(...args);
        return result.done
          ? result
          : Object.defineProperty(result, "value", {
              get() {
                throw failure;
              }
            });
      };
      return iterator;
    });
    await expect(run()).resolves.toBe("recovered");
    flush();
    expect(value()).toBe(1);
    setValue(2);
    flush();
    expect(value()).toBe(2);
  });

  it.each(["done", "value"])(
    "releases the hold if reading a completed iterator result's %s throws",
    async key => {
      for (const resumed of [false, true]) {
        const [value, setValue] = createSignal(0);
        const failure = new Error(key);
        const run = action(() => {
          const iterator = (function* () {
            setValue(1);
            if (resumed) yield Promise.resolve();
          })();
          const next = iterator.next.bind(iterator);
          iterator.next = (...args) => {
            const result = next(...args);
            return result.done
              ? Object.defineProperty(result, key, {
                  get() {
                    throw failure;
                  }
                })
              : result;
          };
          return iterator;
        });
        await expect(run()).rejects.toBe(failure);
        flush();
        expect(value()).toBe(1);
        setValue(2);
        flush();
        expect(value()).toBe(2);
      }
    }
  );

  it.each([false, true])(
    "preserves the result getter error if scheduling throws (resumed=%s)",
    async resumed => {
      const failure = new Error("result getter");
      const reporterError = new Error("reporter");
      const halt = new Error("halt");
      const reporter = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const run = action(() => {
          const iterator = (function* () {
            if (resumed) yield Promise.resolve();
          })();
          const next = iterator.next.bind(iterator);
          iterator.next = (...args) => {
            const result = next(...args);
            if (result.done)
              Object.defineProperty(result, "value", {
                get() {
                  expect(() =>
                    createRoot(() =>
                      createRenderEffect(
                        () => 0,
                        () => {
                          throw halt;
                        }
                      )
                    )
                  ).toThrow(halt);
                  reporter.mockImplementation(() => {
                    throw reporterError;
                  });
                  throw failure;
                }
              });
            return result;
          };
          return iterator;
        });
        await expect(run()).rejects.toBe(failure);
      } finally {
        reporter.mockRestore();
        resetErrorHalt();
      }
    }
  );

  it("keeps a peer action held if scheduling throws during completion", async () => {
    const hold = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const [value, write] = createSignal(0);
    const halt = new Error("halt");
    const failure = new Error("reporter");
    const reporter = vi.spyOn(console, "error").mockImplementation(() => {});
    const peer = action(function* () {
      yield hold.promise;
      write(1);
      yield finish.promise;
      write(2);
    })();

    try {
      const completing = action(function* () {
        expect(() =>
          createRoot(() =>
            createRenderEffect(
              () => 0,
              () => {
                throw halt;
              }
            )
          )
        ).toThrow(halt);
        reporter.mockImplementation(() => {
          throw failure;
        });
        return 12;
      })();
      await expect(completing).rejects.toBe(failure);
      resetErrorHalt();
      hold.resolve();
      await Promise.resolve();
      flush();
      expect(value()).toBe(0);
    } finally {
      reporter.mockRestore();
      resetErrorHalt();
      hold.resolve();
      finish.resolve();
      await peer;
    }
    flush();
    expect(value()).toBe(2);
  });

  it("reads a yielded object's then method once with its original receiver", async () => {
    let reads = 0;
    const value = {
      get then() {
        if (++reads > 1) throw new Error("duplicate lookup");
        return Object.assign(
          function (this: unknown, resolve: (n: number) => void) {
            expect(this).toBe(value);
            resolve(42);
          },
          { call: null }
        );
      }
    };
    const run = action(function* () {
      const result: number = yield value;
      return result;
    });
    await expect(run()).resolves.toBe(42);
    expect(reads).toBe(1);
  });

  it("reads a plain iterator result again when delivering its value", async () => {
    let reads = 0;
    const run = action(() => {
      const iterator = (function* () {
        const result: number = yield 0;
        return result;
      })();
      const next = iterator.next.bind(iterator);
      iterator.next = (...args) => {
        const result = next(...args);
        return result.done
          ? result
          : Object.defineProperty(result, "value", { get: () => ++reads });
      };
      return iterator;
    });
    await expect(run()).resolves.toBe(2);
    expect(reads).toBe(2);
  });

  it("keeps writes from the delivery read in the resumed action (D-7)", async () => {
    const [a, setA] = createSignal(0);
    const [b, setB] = createSignal(0);
    const before = Promise.withResolvers<void>();
    const delivered = Promise.withResolvers<void>();
    const after = Promise.withResolvers<void>();
    let reads = 0;
    const run = action(() => {
      const iterator = (async function* () {
        setA(1);
        await before.promise;
        yield 0;
        await after.promise;
      })();
      const next = iterator.next.bind(iterator);
      iterator.next = (...args) =>
        next(...args).then(result =>
          result.done
            ? result
            : Object.defineProperty(result, "value", {
                get() {
                  if (++reads === 2) {
                    setB(1);
                    flush();
                    delivered.resolve();
                  }
                  return 0;
                }
              })
        );
      return iterator;
    });
    const task = run();
    try {
      flush();
      before.resolve();
      await delivered.promise;
      expect([a(), b()]).toEqual([0, 0]);
    } finally {
      after.resolve();
      await task;
    }
    flush();
    expect([a(), b()]).toEqual([1, 1]);
  });

  it("resumes with a yielded function without consulting its properties", async () => {
    const value = Object.defineProperty(() => 42, "then", {
      get() {
        throw new Error("unexpected lookup");
      }
    });
    const run = action(function* () {
      const result: unknown = yield value;
      return result === value;
    });
    await expect(run()).resolves.toBe(true);
  });

  it("rejects and commits pre-yield writes when a yielded thenable's `then` getter throws", async () => {
    const [value, setValue] = createSignal(0);

    const badThenable = Object.defineProperty({}, "then", {
      get() {
        throw new Error("then getter failed");
      }
    });

    const run = action(function* () {
      setValue(1);
      yield badThenable as PromiseLike<void>;
    });

    await expect(run()).rejects.toThrow("then getter failed");

    flush();
    // Plain writes before an action rejection commit.
    expect(value()).toBe(1);

    // Later writes to the same signal must remain usable.
    setValue(2);
    flush();
    expect(value()).toBe(2);
  });

  it("rejects and commits pre-yield writes when a yielded thenable's `then()` method throws", async () => {
    const [value, setValue] = createSignal(0);

    const badThenable = {
      then() {
        throw new Error("then call failed");
      }
    };

    const run = action(function* () {
      setValue(1);
      yield badThenable as unknown as PromiseLike<void>;
    });

    await expect(run()).rejects.toThrow("then call failed");

    flush();
    expect(value()).toBe(1);

    setValue(2);
    flush();
    expect(value()).toBe(2);
  });

  it("throws the assimilation failure back into the generator at the yield point", async () => {
    const steps: string[] = [];

    const badThenable = {
      then() {
        throw new Error("assimilation boom");
      }
    };

    const run = action(function* () {
      steps.push("start");
      try {
        yield badThenable as unknown as PromiseLike<void>;
        steps.push("unreachable");
      } catch (e: any) {
        steps.push("caught: " + e.message);
      }
      steps.push("end");
    });

    await run();
    expect(steps).toEqual(["start", "caught: assimilation boom", "end"]);
  });

  it("ignores a saved callback after then throws", async () => {
    let late: (v: string) => void;
    let release: (v: string) => void;
    const gate = new Promise<string>(resolve => (release = resolve));
    const failure = new Error("registration failed");
    let caught: unknown;
    const run = action(function* () {
      try {
        yield {
          then(resolve: (v: string) => void) {
            late = resolve;
            throw failure;
          }
        };
      } catch (error) {
        caught = error;
      }
      const result: string = yield gate;
      return result;
    });
    const task = run();
    expect(caught).toBe(failure);
    late!("stale");
    release!("current");
    await expect(task).resolves.toBe("current");
  });

  it("ignores a `then()` throw after the thenable already settled synchronously (A+ 2.3.3.3.4.1)", async () => {
    const [value, setValue] = createSignal(0);

    const settleThenThrow = {
      then(onFulfilled: (v: unknown) => void) {
        onFulfilled(42);
        throw new Error("post-settle throw");
      }
    };

    let resumed: unknown;
    const run = action(function* () {
      setValue(1);
      resumed = yield settleThenThrow as unknown as PromiseLike<number>;
      setValue(2);
    });

    await run();
    expect(resumed).toBe(42);
    flush();
    expect(value()).toBe(2);
  });
});
