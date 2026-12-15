import { expect, it } from "vitest";
import {
  createErrorBoundary,
  createMemo,
  createRenderEffect,
  createRoot,
  createSignal,
  flush,
  latest
} from "../src/index.js";

it.each(["error first", "sibling first"])(
  "a branch drops the error from an input it stopped reading, %s (D-10, D-41)",
  async order => {
    const left = Promise.withResolvers<number>();
    const right = Promise.withResolvers<number>();
    const [request, setRequest] = createSignal(0);
    const seen: number[] = [];
    const { dispose, chosen } = createRoot(dispose => {
      const data = createMemo(() => (request() ? left.promise : 0));
      const sibling = createMemo(() => (request() ? right.promise : 0));
      const chosen = createMemo(() => (request() === 2 ? 22 : data()));
      const output = createErrorBoundary(chosen, () => -1);
      createRenderEffect(
        output,
        value => {
          seen.push(value);
        },
        { schedule: true }
      );
      createRenderEffect(sibling, () => {}, { schedule: true });
      return { dispose, chosen };
    });
    const settle = async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
      flush();
    };
    try {
      flush();
      setRequest(2);
      flush();
      if (order === "error first") {
        left.reject(new Error("inactive"));
        await settle();
        expect(latest(chosen)).toBe(22);
        right.resolve(2);
      } else {
        right.resolve(2);
        await settle();
        left.reject(new Error("inactive"));
      }
      await settle();
      expect(seen).toEqual([0, 22]);
    } finally {
      right.resolve(2);
      dispose();
    }
  }
);
