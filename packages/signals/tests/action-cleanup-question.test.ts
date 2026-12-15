import { expect, test } from "vitest";
import {
  action,
  createMemo,
  createOptimistic,
  createRenderEffect,
  createRoot,
  createSignal,
  flush,
  onCleanup,
  refresh
} from "../src/index.js";

const tick = async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  flush();
};

test.each(["immediate", "deferred"] as const)(
  "%s yield: a throwing cleanup cannot attach a later guess to an older question (D-34, S-34)",
  async mode => {
    const [n, setN] = createSignal(0);
    const failure = new Error("cleanup");
    let cleanups = 0;
    const dispose = createRoot(dispose => {
      const memo = createMemo(() => {
        const value = n();
        if (value === 0)
          onCleanup(() => {
            cleanups++;
            throw failure;
          });
        return value;
      });
      createRenderEffect(memo, () => {});
      return dispose;
    });
    flush();
    let resume!: () => void;
    const pending = action(function* () {
      yield mode === "immediate"
        ? 0
        : {
            then(callback: () => void) {
              resume = callback;
            }
          };
      setN(1);
    })();
    if (mode === "deferred") {
      try {
        resume();
      } catch (error) {
        expect(error).toBe(failure);
      }
    }
    await pending;
    await tick();
    expect(cleanups).toBe(1);
    dispose();

    const starts: number[] = [];
    const flights: Array<PromiseWithResolvers<number>> = [];
    const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const { upstream, guess, setGuess, stop } = createRoot(stop => {
      const upstream = createMemo(() => {
        const request = Promise.withResolvers<number>();
        flights.push(request);
        return request.promise;
      });
      const [guess, setGuess] = createOptimistic(() => upstream());
      const derived = createMemo(() => {
        const value = guess();
        starts.push(value);
        return value;
      });
      createRenderEffect(derived, () => {});
      return { upstream, guess, setGuess, stop };
    });

    flush();
    flights[0].resolve(1);
    await tick();
    const change = action(function* () {
      setGuess(3);
      yield first.promise;
      refresh(upstream);
      yield second.promise;
    })();
    try {
      flush();
      setGuess(7);
      flush();
      first.resolve();
      await tick();
      expect(flights).toHaveLength(2);
      flights[1].resolve(9);
      await tick();
      expect(guess()).toBe(7);
      expect(starts).toEqual([1, 3, 7]);
    } finally {
      second.resolve();
      await change;
      await tick();
      stop();
    }
  }
);
