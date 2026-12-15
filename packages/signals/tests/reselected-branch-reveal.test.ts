import { expect, it } from "vitest";
import {
  createEffect,
  createErrorBoundary,
  createMemo,
  createRenderEffect,
  createRoot,
  createSignal,
  flush
} from "../src/index.js";

it.each(["reject first", "select first", "drop after rejection"])(
  "a reselected branch delivers its error at reveal, %s (D-3, D-41)",
  async order => {
    const [request, write] = createSignal(false);
    const [selected, select] = createSignal(false);
    const left = Promise.withResolvers<number>(),
      right = Promise.withResolvers<number>();
    const seen: number[] = [];
    let rendered = -1;
    const snapshots: number[][] = [];
    const stop = createRoot(d => {
      const a = createMemo(() => (request() ? left.promise : 0));
      const b = createMemo(() => (request() ? right.promise : 0));
      const chosen = createMemo(() => (request() && !selected() ? 22 : a()));
      const visible = createErrorBoundary(chosen, () => -1);
      createRenderEffect(visible, v => void seen.push(v));
      createRenderEffect(
        request,
        value => {
          rendered = value ? 2 : 0;
        },
        { schedule: true }
      );
      createRenderEffect(b, () => {});
      createEffect(b, value => {
        snapshots.push([value, seen.at(-1)!, rendered]);
      });
      return d;
    });
    const tick = async () => {
      await new Promise(r => setTimeout(r, 0));
      flush();
    };
    try {
      flush();
      write(true);
      flush();
      if (order === "reject first") {
        left.reject(new Error("left"));
        await tick();
        select(true);
        flush();
      } else {
        select(true);
        flush();
        left.reject(new Error("left"));
        await tick();
      }
      if (order === "drop after rejection") {
        select(false);
        flush();
      }
      expect(seen).toEqual([0]);
      right.resolve(2);
      await tick();
      const answer = order === "drop after rejection" ? 22 : -1;
      expect(seen).toEqual([0, answer]);
      expect(snapshots).toEqual([
        [0, 0, 0],
        [2, answer, 2]
      ]);
    } finally {
      stop();
    }
  }
);
