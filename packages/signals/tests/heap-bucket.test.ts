import { expect, it } from "vitest";
import { createRoot } from "../src/index.js";
import { computed } from "../src/core/core.js";
import {
  deleteFromHeap,
  heapBuckets,
  insertIntoHeap,
  insertIntoHeapHeight
} from "../src/core/heap.js";
import type { Computed } from "../src/core/types.js";

function expectBucket(height: number, nodes: Computed<unknown>[]) {
  expect(heapBuckets[height]).toBe(nodes[0]);
  for (const [index, node] of nodes.entries()) {
    expect(node._nextHeap).toBe(nodes[index + 1]);
    expect(node._prevHeap).toBe(nodes.at(index - 1));
  }
}

it.each([false, true])("unlinks and requeues every position (height-only head: %s)", heightOnly => {
  for (let size = 1; size <= 8; size++) {
    for (let position = 0; position < size; position++) {
      createRoot(dispose => {
        const nodes = Array.from({ length: size }, () =>
          computed<unknown>(() => 0, { lazy: true })
        );
        try {
          nodes.forEach((node, i) =>
            (Boolean(i % 2) !== heightOnly ? insertIntoHeapHeight : insertIntoHeap)(node)
          );
          const removed = nodes[position];
          const height = removed._height;
          const rest = nodes.filter(node => node !== removed);
          deleteFromHeap(removed);
          expectBucket(height, rest);
          expect(removed._prevHeap).toBe(removed);
          expect(removed._nextHeap).toBeUndefined();
          insertIntoHeapHeight(removed);
          expectBucket(height, [...rest, removed]);
        } finally {
          dispose();
        }
      });
    }
  }
});
