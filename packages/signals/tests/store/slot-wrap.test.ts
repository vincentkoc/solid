import {
  createOptimisticStore,
  createRenderEffect,
  createRoot,
  createStore,
  flush,
  runWithOwner,
  untrack
} from "../../src/index.js";

function watchFirst(list: (object | number)[]) {
  return createRoot(stop => {
    createRenderEffect(
      () => list[0],
      () => {}
    );
    return stop;
  });
}

it.each([false, true])("keeps the cached wrapper through a staged write (slice: %s)", slice => {
  let probes = 0;
  const raw = new Proxy(
    {},
    {
      getPrototypeOf(target) {
        probes++;
        return Reflect.getPrototypeOf(target);
      }
    }
  );
  const [list, setList] = createStore<(object | number)[]>([raw]);
  const read = () => (slice ? list.slice()[0] : list[0]);
  const stop = watchFirst(list);
  const prior = read();
  setList(draft => {
    draft[0] = 3;
  });
  const before = probes;
  expect(read() === prior).toBe(true);
  expect(probes).toBe(before);
  flush();
  expect(read()).toBe(3);
  stop();
});

it("keeps a replacement made while wrapping a store value", () => {
  let replace: (() => void) | undefined;
  const raw = new Proxy(
    {},
    {
      getPrototypeOf(target) {
        const run = replace;
        replace = undefined;
        run?.();
        return Reflect.getPrototypeOf(target);
      }
    }
  );
  const [list, setList] = createStore<(object | number)[]>([raw]);
  replace = () =>
    runWithOwner(null, () =>
      setList(draft => {
        draft[0] = 3;
      })
    );
  const stop = watchFirst(list);
  flush();
  expect(replace).toBeUndefined();
  expect(list[0]).toBe(3);
  stop();
});

it.each([false, true])("serves a reentrant family slot read (optimistic: %s)", optimistic => {
  for (const shallow of [false, true]) {
    let probe: (() => void) | undefined;
    let nested: object | undefined;
    const raw = new Proxy(
      { child: { a: 3 } },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === "child" && probe) {
            const read = probe;
            probe = undefined;
            try {
              read();
            } finally {
              probe = read;
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, key);
        }
      }
    );
    const stop = createRoot(dispose => {
      const [store] = optimistic
        ? createOptimisticStore(raw, { shallow })
        : createStore<typeof raw>(() => {}, raw, { shallow });
      probe = () => {
        nested = untrack(() => store.child);
      };
      let shown: object | undefined;
      createRenderEffect(
        () => {
          shown = store.child;
        },
        () => {}
      );
      probe = undefined;
      expect(shown).toBe(nested);
      expect(shown).toBe(store.child);
      return dispose;
    });
    stop();
  }
});
