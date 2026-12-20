import { expect, it } from "vitest";
import {
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  flush,
  NotReadyError
} from "../src/index.js";

it("keeps the last answer during a refresh through a pending memo (F-9)", async () => {
  const input = Promise.withResolvers<number>();
  const [refresh, setRefresh] = createSignal(false);
  const previous: (number | undefined)[] = [];
  const delivered: number[] = [];
  const { page, dispose } = createRoot(dispose => {
    const source = createMemo(() => input.promise);
    const relay = createMemo(() => source() + 1);
    const load = async () => relay() + 10;
    const page = createMemo<number>(prev => {
      previous.push(prev);
      return refresh() ? load() : 5;
    });
    createEffect(page, value => {
      delivered.push(value);
    });
    return { page, dispose };
  });
  try {
    flush();
    setRefresh(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(page()).toBe(5);
    expect(delivered).toEqual([5]);
    input.resolve(8);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(page()).toBe(19);
    expect(previous).toEqual([undefined, 5, 5]);
    expect(delivered).toEqual([5, 19]);
  } finally {
    dispose();
  }
});

it("retains the loading value when opening an async iterator suspends", () => {
  createRoot(dispose => {
    try {
      const stream: AsyncIterable<number> = {
        [Symbol.asyncIterator]() {
          throw new NotReadyError(null);
        }
      };
      const page = createMemo<number>(() => stream, { loadingValue: 5 });
      expect(page()).toBe(5);
    } finally {
      dispose();
    }
  });
});
