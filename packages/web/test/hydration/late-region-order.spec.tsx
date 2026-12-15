/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, test } from "vitest";
import { createRoot } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { getNextMarker, insert, installHydrationRuntime } from "../../src/client.js";

let parent: HTMLElement;
let stop: (() => void) | undefined;
const { hydrating, isClaiming } = sharedConfig;

beforeEach(() => {
  parent = document.body.appendChild(document.createElement("div"));
  installHydrationRuntime();
  sharedConfig.hydrating = true;
  sharedConfig.isClaiming = () => false;
});

afterEach(() => {
  stop?.();
  stop = undefined;
  Object.assign(sharedConfig, { hydrating, isClaiming });
  parent.remove();
});

test("a late claim leaves interleaved server siblings attached", () => {
  const nodes = Array.from({ length: 256 }, () => document.createElement("input"));
  parent.append(...nodes);
  nodes[128].focus();
  const observer = new MutationObserver(() => {});
  observer.observe(parent, { childList: true });
  try {
    insert(
      parent,
      nodes,
      null,
      nodes.filter((_, i) => i % 3 === 1)
    );
    expect(observer.takeRecords()).toHaveLength(0);
    expect(document.activeElement).toBe(nodes[128]);
  } finally {
    observer.disconnect();
  }
});

test("a tracked scalar ends before inherited array entries", () => {
  const a = document.createElement("input");
  const b = document.createElement("input");
  parent.append(a, b);
  b.focus();
  const observer = new MutationObserver(() => {});
  observer.observe(parent, { childList: true });
  const length = Array.prototype.length;
  const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, "1");
  try {
    Object.defineProperty(Array.prototype, "1", { value: b, writable: true, configurable: true });
    insert(parent, [a, b], undefined, a);
  } finally {
    if (descriptor) Object.defineProperty(Array.prototype, "1", descriptor);
    else Reflect.deleteProperty(Array.prototype, "1");
    Array.prototype.length = length;
  }
  try {
    expect(observer.takeRecords()).toHaveLength(0);
    expect(document.activeElement).toBe(b);
  } finally {
    observer.disconnect();
  }
});

test.each([{ order: [2, 0, 1] }, { order: [0, 2] }, { order: [0, 1, 3] }])(
  "a late claim reconciles items $order",
  ({ order }) => {
    const nodes = Array.from({ length: 4 }, () => document.createElement("span"));
    const current = nodes.slice(0, 3);
    const items = order.map(i => nodes[i]);
    parent.append(...current);
    insert(parent, items, null, current);
    expect(parent.childNodes.length).toBe(items.length);
    items.forEach((item, i) => expect(parent.childNodes[i]).toBe(item));
  }
);

test("reclaiming a swapped marker range adopts text across nested holes in order", () => {
  const open = () => document.createComment("$");
  const close = () => document.createComment("/");
  const [outside, first, second, third] = ["outside", "a", "b", "c"].map(text =>
    document.createTextNode(text)
  );
  const left = open(),
    inner = open(),
    innerEnd = close(),
    end = close();
  parent.append(outside, left, first, inner, second, innerEnd, third, end);
  stop = createRoot(stop => {
    insert(parent, () => ["A", inner, "B", innerEnd, "C"], end, [document.createTextNode("gone")]);
    return stop;
  });
  expect([...parent.childNodes]).toEqual([
    outside,
    left,
    first,
    inner,
    second,
    innerEnd,
    third,
    end
  ]);
  expect([outside.data, first.data, second.data, third.data]).toEqual(["outside", "A", "B", "C"]);
});

test("the forward claim stops at the outer close and follows live siblings", () => {
  sharedConfig.isClaiming = () => true;
  const start = document.createComment("$");
  const skipped = document.createComment("/");
  const inner = document.createComment("/");
  const text = document.createTextNode("row");
  const end = document.createComment("/");
  parent.append(start, skipped, inner, text, end);
  Object.defineProperty(start, "nextSibling", {
    get() {
      skipped.remove();
      return parent.childNodes.item(1);
    }
  });
  for (const close of [end, null]) {
    if (!close) end.remove();
    const [stop, nodes] = getNextMarker(start);
    expect(stop).toBe(close);
    expect(nodes).toHaveLength(3);
    [start, inner, text].forEach((node, i) => expect(nodes[i]).toBe(node));
  }
});
