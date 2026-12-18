import { createEffect, createRoot, createStore, deep, flush, snapshot } from "../../src/index.js";

type Row = { next?: Row; shared?: Row; back?: Row; value?: number };

const depth = 8192;

function chain(size = depth) {
  const leaf: Row = { value: 0 };
  let raw = leaf;
  for (let i = 0; i < size; i++) raw = { next: raw };
  return { raw, leaf };
}

function last(row: Row, size = depth) {
  for (let i = 0; i < size; i++) row = row.next!;
  return row;
}

for (const [name, capture] of [
  ["snapshot", snapshot],
  ["deep", deep]
] as const) {
  it(`${name} preserves sharing through a deep store graph`, () => {
    const { raw, leaf } = chain();
    raw.shared = leaf;
    leaf.back = raw;
    const [store, setStore] = createStore(raw);
    expect(last(store).value).toBe(0);
    expect(capture(store) === raw).toBe(true);
    setStore(draft => {
      last(draft).value = 1;
    });
    flush();

    const copy = capture(store);
    const updated = last(copy);
    expect(updated.value).toBe(1);
    expect(updated === copy.shared).toBe(true);
    expect(updated.back === copy).toBe(true);
    expect(leaf.value).toBe(0);
  });
}

it("snapshot keeps the source identity of a long materialized chain", () => {
  const size = 65536;
  const { raw } = chain(size);
  const [store] = createStore(raw);
  expect(last(store, size).value).toBe(0);
  expect(snapshot(store) === raw).toBe(true);
});

it("deep keeps the source identity of a long unread chain", () => {
  let raw: Row = { value: 1 };
  for (let i = 0; i < 65536; i++) raw = { next: raw };
  const [store] = createStore(raw);
  expect(deep(store) === raw).toBe(true);
});

it("deep tracks the leaf until the observer is disposed", () => {
  const { raw } = chain();
  const [store, setStore] = createStore(raw);
  const values: (number | undefined)[] = [];
  const dispose = createRoot(dispose => {
    createEffect(
      () => deep(store),
      copy => void values.push(last(copy).value)
    );
    return dispose;
  });
  try {
    flush();
    setStore(draft => {
      last(draft).value = 1;
    });
    flush();
    expect(values).toEqual([0, 1]);
  } finally {
    dispose();
  }
  setStore(draft => {
    last(draft).value = 2;
  });
  flush();
  expect(values).toEqual([0, 1]);
});

it("traverses a materialized chain with an inherited read-only array index", () => {
  const { raw } = chain(300);
  const [store] = createStore(raw);
  expect(last(store, 300).value).toBe(0);
  const length = Array.prototype.length;
  const original = Object.getOwnPropertyDescriptor(Array.prototype, "257");
  let plain, tracked;
  try {
    Object.defineProperty(Array.prototype, "257", { value: 0, configurable: true });
    plain = snapshot(store);
    tracked = deep(store);
  } finally {
    if (original) Object.defineProperty(Array.prototype, "257", original);
    else Reflect.deleteProperty(Array.prototype, "257");
    Array.prototype.length = length;
  }
  expect(plain === raw).toBe(true);
  expect(tracked === raw).toBe(true);
});
