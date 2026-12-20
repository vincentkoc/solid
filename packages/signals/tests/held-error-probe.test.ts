import { expect, it } from "vitest";
import {
  action,
  createMemo,
  createRoot,
  createSignal,
  flush,
  isPending,
  latest
} from "../src/index.js";

it.each(["throw", "return"] as const)(
  "probes a held %s without comparing an exception as data (D-23, D-41)",
  async kind => {
    const cause = new Error("held");
    const gate = Promise.withResolvers<void>();
    const [changed, change] = createSignal(false);
    const pairs: unknown[][] = [];
    const { read, saved, dispose } = createRoot(dispose => {
      let saved: unknown;
      try {
        createMemo(() => {
          throw cause;
        })();
      } catch (error) {
        saved = error;
      }
      const [read] = createSignal<unknown>(
        () => {
          if (!changed()) return 1;
          if (kind === "return") return saved;
          throw cause;
        },
        {
          equals(a, b) {
            pairs.push([a, b]);
            return Object.is(a, b) || (b instanceof Error && b !== saved);
          }
        }
      );
      return { read, saved, dispose };
    });
    const done = action(function* () {
      change(true);
      yield gate.promise;
    })();
    try {
      flush();
      expect(saved).toHaveProperty("cause", cause);
      if (kind === "return") expect(latest(read)).toBe(saved);
      else expect(() => latest(read)).toThrow();
      pairs.length = 0;
      expect(isPending(read)).toBe(true);
      expect(pairs).toHaveLength(kind === "throw" ? 0 : 1);
      if (kind === "return") {
        expect(pairs[0][0]).toBe(1);
        expect(pairs[0][1]).toBe(saved);
      }
      expect(read()).toBe(1);
    } finally {
      gate.resolve();
      try {
        await done;
      } finally {
        dispose();
        flush();
      }
    }
  }
);
