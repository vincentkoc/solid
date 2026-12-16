/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, test } from "vitest";
import { sharedConfig } from "solid-js/internal";
import { getNextMarker, installHydrationRuntime } from "../../src/client.js";

let parent: HTMLElement;
const { hydrating, isClaiming } = sharedConfig;

beforeEach(() => {
  parent = document.body.appendChild(document.createElement("div"));
  installHydrationRuntime();
  sharedConfig.hydrating = true;
});

afterEach(() => {
  Object.assign(sharedConfig, { hydrating, isClaiming });
  parent.remove();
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
