import { expect, it } from "vitest";
import { $REFRESH } from "../src/core/constants.js";
import type { Computed } from "../src/core/types.js";
import {
  action,
  createEffect,
  createLoadingBoundary,
  createMemo,
  createOptimisticStore,
  createRenderEffect,
  createRoot,
  createSignal,
  flush,
  refresh
} from "../src/index.js";

const tick = async () => {
  for (let i = 0; i < 4; i++) {
    await new Promise(r => setTimeout(r, 0));
    flush();
  }
};

async function withHeldDiamond(
  depth: number,
  check: (memos: (() => unknown)[], close: () => void) => void
) {
  const memos: (() => unknown)[] = [];
  const asks: { key: string; res: (v: any) => void }[] = [];
  const ask = (key: string) => new Promise<any>(res => asks.push({ key, res }));
  const settle = async (key: string, v: any) => {
    asks
      .splice(
        asks.findIndex(a => a.key === key),
        1
      )[0]
      .res(v);
    await tick();
  };
  let setFilter!: (f: string) => void, closeOne!: (id: number) => any;
  const dispose = createRoot(d => {
    const [filter, sf] = createSignal("open");
    setFilter = sf;
    const [issues, set] = createOptimisticStore<any[]>(() => ask(`issues:${filter()}`), [], {
      key: "id"
    });
    closeOne = action(function* (id: number) {
      set(
        l =>
          void l.splice(
            l.findIndex(t => t.id === id),
            1
          )
      );
      yield ask(`close:${id}`);
      refresh(issues);
    });
    const b = createLoadingBoundary(
      () => {
        createRenderEffect(filter, () => {});
        let layer: (() => any)[] = [createMemo(() => issues.map((i: any) => i.id).join(","))];
        memos.push(...layer);
        for (let i = 0; i < depth; i++) {
          const p = layer;
          layer = [
            createMemo(() => p.map(m => m()).join("|").length),
            createMemo(() => p.map(m => m()).join("|").length + 1)
          ];
          memos.push(...layer);
        }
        const top = layer;
        createEffect(
          () => top.map(m => m()).join(),
          () => {}
        );
        return "c";
      },
      () => "L"
    );
    createRenderEffect(b, () => {});
    return d;
  });
  try {
    await tick();
    await settle("issues:open", [{ id: 1 }, { id: 3 }, { id: 4 }]);
    setFilter("closed");
    await tick();
    check(memos, () => {
      closeOne(1);
      flush();
    });
  } finally {
    dispose();
  }
}

it("#4561 held(): a diamond lattice of pending memos is walked linearly", async () => {
  await withHeldDiamond(22, (_, close) => {
    const start = performance.now();
    close();
    expect(performance.now() - start).toBeLessThan(50);
  });
});

it("bounds subscriber-edge reads when closing an item in a pending diamond", async () => {
  const depth = 10;
  await withHeldDiamond(depth, (memos, close) => {
    let reads = 0;
    const restore: (() => void)[] = [];
    try {
      for (const memo of memos) {
        const node = (memo as typeof memo & { [$REFRESH]: Computed<unknown> })[$REFRESH];
        for (let link = node._subs; link; link = link._nextSub) {
          const edge = link;
          const descriptor = Object.getOwnPropertyDescriptor(edge, "_sub")!;
          Object.defineProperty(edge, "_sub", {
            get() {
              reads++;
              return descriptor.value;
            }
          });
          restore.push(() => Object.defineProperty(edge, "_sub", descriptor));
        }
      }
      expect(restore).toHaveLength(4 * depth);
      close();
      expect(reads).toBeGreaterThan(0);
      expect(reads).toBeLessThanOrEqual(16 * restore.length);
    } finally {
      for (const reset of restore) reset();
    }
  });
});
