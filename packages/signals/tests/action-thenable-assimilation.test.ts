// #2918: a yielded thenable whose `then` getter or `then()` method throws
// synchronously must not leak the action's iterator in its transition.
// Assimilation failures behave like `await` of the same value: the error is
// thrown back into the generator at the yield point (catchable there); if
// uncaught, the action settles through done(failed) and pre-yield plain
// writes commit when the transition completes.

import { describe, expect, it } from "vitest";
import { action, createSignal, flush } from "../src/index.js";

describe("action thenable assimilation failures (#2918)", () => {
  it.each([false, true])("reads the yielded then method once (callable=%s)", async callable => {
    const value = callable ? () => {} : {};
    let reads = 0;
    const then = Object.assign(
      function (this: unknown, resolve: (n: number) => void) {
        expect(this).toBe(value);
        resolve(42);
      },
      { call: null }
    );
    Object.defineProperty(value, "then", {
      get() {
        if (++reads !== 1) throw new Error("duplicate lookup");
        return then;
      }
    });
    const run = action(function* () {
      const result: unknown = yield value;
      return [result];
    });
    await expect(run()).resolves.toEqual([42]);
    expect(reads).toBe(1);
  });

  it.each([false, true])(
    "releases the hold when an iterator result's then lookup throws (resumed=%s)",
    async resumed => {
      const [value, setValue] = createSignal(0);
      const failure = new Error("iterator result lookup");
      const run = action(() => {
        const iterator = (function* () {
          setValue(1);
          yield Promise.resolve();
        })();
        const next = iterator.next.bind(iterator);
        iterator.next = (...args) => {
          const result = next(...args);
          return resumed && !result.done
            ? result
            : Object.defineProperty(result, "then", {
                get() {
                  throw failure;
                }
              });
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
  );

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
      const [value, setValue] = createSignal(0);
      const failure = new Error(key);
      const run = action(() => {
        const iterator = (function* () {
          setValue(1);
        })();
        const next = iterator.next.bind(iterator);
        iterator.next = (...args) =>
          Object.defineProperty(next(...args), key, {
            get() {
              throw failure;
            }
          });
        return iterator;
      });
      await expect(run()).rejects.toBe(failure);
      flush();
      expect(value()).toBe(1);
    }
  );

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
    const run = action(function* () {
      try {
        yield {
          then(resolve: (v: string) => void) {
            late = resolve;
            throw failure;
          }
        };
      } catch (error) {
        expect(error).toBe(failure);
      }
      const result: string = yield gate;
      return result;
    });
    const task = run();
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
