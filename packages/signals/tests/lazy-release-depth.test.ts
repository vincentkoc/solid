import { expect, it } from "vitest";
import { createMemo, createRenderEffect, createRoot, flush, onCleanup } from "../src/index.js";

it("releases a deep lazy dependency chain before its owning root is disposed", () => {
  const depth = 16384;
  let tail = () => 0;
  const released: number[] = [];
  const cleaned: number[] = [];
  const stopSource = createRoot(stop => {
    for (let i = 1; i <= depth; i++) {
      const read = tail;
      tail = createMemo(
        () => {
          onCleanup(() => void cleaned.push(i));
          return read() + 1;
        },
        { lazy: true, unobserved: () => void released.push(i) }
      );
      tail();
    }
    return stop;
  });
  let shown = 0;
  const stopReader = createRoot(stop => {
    createRenderEffect(tail, n => {
      shown = n;
    });
    return stop;
  });
  flush();
  expect(shown).toBe(depth);
  stopReader();
  expect(released).toEqual(Array.from({ length: depth }, (_, i) => depth - i));
  expect(cleaned).toEqual(Array.from({ length: depth }, (_, i) => i + 1));
  stopSource();
  expect(cleaned.length).toBe(depth);
});

it("finishes releasing each dependency before unlinking its sibling", () => {
  const events: string[] = [];
  let tail!: () => number;
  const stopSource = createRoot(stop => {
    const lazy = (name: string, value: () => number) =>
      createMemo(
        () => {
          onCleanup(() => void events.push("cleanup " + name));
          return value();
        },
        { lazy: true, unobserved: () => void events.push("release " + name) }
      );
    const left = lazy("left", () => 1);
    const right = lazy("right", () => 2);
    tail = lazy("sum", () => left() + right());
    return stop;
  });
  const stopReader = createRoot(stop => {
    createRenderEffect(tail, () => {});
    return stop;
  });
  flush();
  stopReader();
  expect(events).toEqual([
    "release sum",
    "release left",
    "cleanup left",
    "release right",
    "cleanup right",
    "cleanup sum"
  ]);
  stopSource();
});

it("cleans up interleaved lazy memos and their render effects before the last reader returns", () => {
  const depth = 16384;
  const events: number[] = [];
  let tail = () => 0;
  const stopSource = createRoot(stop => {
    for (let i = 0; i < depth; i++) {
      const read = tail;
      tail = createMemo(
        () => {
          onCleanup(() => void events.push(2 * i));
          if (i > 0) {
            createRenderEffect(
              () => {
                onCleanup(() => void events.push(2 * i - 1));
                return read();
              },
              () => {}
            );
          }
          return read() + 1;
        },
        { lazy: true }
      );
      tail();
    }
    return stop;
  });
  let shown = 0;
  const stopReader = createRoot(stop => {
    createRenderEffect(tail, value => {
      shown = value;
    });
    return stop;
  });
  flush();
  expect(shown).toBe(depth);
  stopReader();
  expect(events).toEqual(Array.from({ length: 2 * depth - 1 }, (_, i) => i));
  stopSource();
  expect(events.length).toBe(2 * depth - 1);
});
