import { expect, test } from "vitest";
import {
  action,
  affects,
  createOptimisticStore,
  createStore,
  flush,
  isPending
} from "../src/index.js";

test.each(["none", "success", "failure"] as const)(
  "a nested declaration preserves the outer optimistic writer view (%s)",
  async nested => {
    let armed = false;
    const failure = new Error("inner inspection failed");
    const [other] = createStore({
      trap: new Proxy(
        {},
        {
          ownKeys() {
            if (nested === "failure") throw failure;
            return [];
          }
        }
      )
    });
    const previous = { value: 1 },
      next = { value: 2 };
    const trap = new Proxy(
      {},
      {
        ownKeys() {
          if (armed) {
            armed = false;
            if (nested === "success") affects(other);
            if (nested === "failure") {
              let caught: unknown;
              try {
                affects(other);
              } catch (error) {
                caught = error;
              }
              expect(caught).toBe(failure);
            }
          }
          return [];
        }
      }
    );
    const [store, set] = createOptimisticStore({
      branch: { trap, child: previous },
      pool: { previous, next }
    });
    const first = store.pool.previous,
      second = store.pool.next;
    const branch = store.branch;
    let settle!: () => void;
    const gate = new Promise<void>(resolve => {
      settle = resolve;
    });
    const done = action(function* () {
      set(draft => {
        draft.branch.child = draft.pool.next;
      });
      armed = true;
      affects(branch);
      expect(branch.child).toBe(first);
      yield gate;
    })();
    try {
      flush();
      expect(armed).toBe(false);
      expect([isPending(() => first.value), isPending(() => second.value)]).toEqual([false, true]);
    } finally {
      settle();
      await done;
      flush();
    }
    expect([isPending(() => first.value), isPending(() => second.value)]).toEqual([false, false]);
  }
);
