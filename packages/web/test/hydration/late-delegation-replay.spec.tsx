import { expect, test } from "vitest";
import {
  addEvent,
  delegateEvents,
  getNextElement,
  hydrate,
  runHydrationEvents
} from "@solidjs/web";

test("a queued event can install the first delegation while its type is read", async () => {
  const root = document.createElement("div");
  root.innerHTML = '<button _hk="0">play</button>';
  document.body.append(root);
  const button = root.querySelector("button")!;
  const event = new Event("play", { bubbles: true });
  Object.defineProperty(event, "type", {
    get() {
      delegateEvents(["play"]);
      return "play";
    }
  });
  const hydration = { events: [[button, event, button]], completed: new WeakSet(), r: {} };
  const globals = globalThis as typeof globalThis & { _$HY?: typeof hydration };
  globals._$HY = hydration;
  let plays = 0;
  const dispose = hydrate(() => {
    const element = getNextElement();
    addEvent(element, "play", () => plays++, true);
    return element;
  }, root);
  try {
    runHydrationEvents();
    await Promise.resolve();
    expect(plays).toBe(1);
  } finally {
    dispose();
    root.remove();
    delete globals._$HY;
  }
});
