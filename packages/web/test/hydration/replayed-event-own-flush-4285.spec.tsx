/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 */
import { expect, test, vi } from "vitest";
import { action, createSignal, enableHydration } from "solid-js";
import {
  addEvent,
  delegateEvents,
  getNextElement,
  hydrate,
  runHydrationEvents
} from "@solidjs/web";

enableHydration();

// #4285: each replayed event is its own instant, as it would have been live.
// Two clicks queued before hydration must bump an action-driven counter twice.
test("#4285: replayed events each flush before the next runs", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: {} };
  container.innerHTML = "<p _hk=0>0</p><button _hk=2>+</button>";
  const button = container.querySelector("button")!;
  const record = (event: Event) => (globalThis as any)._$HY.events.push([button, event]);
  button.addEventListener("click", record, true);
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  button.removeEventListener("click", record, true);

  const dispose = hydrate(() => {
    const [n, setN] = createSignal(0);
    const bump = action(function* () {
      setN(n() + 1);
    });
    return (
      <>
        <p>{n()}</p>
        <button onClick={() => bump()}>+</button>
      </>
    );
  }, container);

  await new Promise(r => setTimeout(r, 50));
  expect(container.querySelector("p")!.textContent).toBe("2");
  dispose();
  container.remove();
});

test("a failed replay reports its original error and leaves later clicks runnable", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const events: [Element, Event][] = [];
  const hy = ((globalThis as any)._$HY = { events, completed: new WeakSet(), r: {} });
  container.innerHTML = "<button _hk=0>+</button>";
  const button = container.firstElementChild!;
  for (let i = 0; i < 2; i++) {
    const e = new MouseEvent("click", { bubbles: true });
    button.dispatchEvent(e);
    events.push([button, e]);
  }
  const failure = new Error("first click");
  const firstEvent = events[0][1];
  const afterReport = vi.fn(() => false);
  const report = vi.fn(() => {
    Object.defineProperty(firstEvent, "cancelBubble", { configurable: true, get: afterReport });
  });
  vi.stubGlobal("reportError", report);
  let calls = 0;
  let dispose: (() => void) | undefined;
  try {
    dispose = hydrate(
      () => (
        <button
          onClick={() => {
            if (++calls === 1) throw failure;
          }}
        >
          +
        </button>
      ),
      container
    );
    await new Promise(r => setTimeout(r, 0));
    expect(calls).toBe(2);
    expect(report.mock.calls).toEqual([[failure]]);
    expect(afterReport).not.toHaveBeenCalled();
    expect(hy.events).toBe(null);
  } finally {
    dispose?.();
    container.remove();
    vi.unstubAllGlobals();
    delete (globalThis as any)._$HY;
  }
});

test("a failed target installation reports an error and preserves the next click", async () => {
  const container = document.body.appendChild(document.createElement("main"));
  container.innerHTML = '<button _hk="a0"></button><button _hk="a1"></button>';
  const [first, second] = Array.from(container.children);
  const events: [Element, Event, Element][] = [];
  const hy = ((globalThis as any)._$HY = { events, completed: new WeakSet(), r: {} });
  const seen: string[] = [];
  const report = (error: unknown) =>
    seen.push(error instanceof TypeError ? "TypeError" : "unexpected");
  const onError = (e: ErrorEvent) => {
    report(e.error);
    e.preventDefault();
  };
  const clickBoth = (record: boolean) => {
    for (const el of [first, second]) {
      const event = new MouseEvent("click", { bubbles: true, composed: true });
      if (el === first) Object.preventExtensions(event);
      el.dispatchEvent(event);
      if (record) events.push([el, event, el]);
    }
  };
  let dispose: (() => void) | undefined;
  try {
    vi.stubGlobal("reportError", report);
    window.addEventListener("error", onError);
    clickBoth(true);
    delegateEvents(["click"]);
    dispose = hydrate(
      () => {
        const a = getNextElement(),
          b = getNextElement();
        addEvent(b, "click", () => seen.push("click"), true);
        runHydrationEvents();
        return [a, b];
      },
      container,
      { renderId: "a" }
    );
    await Promise.resolve();
    const replay = seen.splice(0);
    clickBoth(false);
    expect(seen).toEqual(["TypeError", "click"]);
    expect(replay).toEqual(seen);
    expect(hy.events).toBe(null);
  } finally {
    dispose?.();
    window.removeEventListener("error", onError);
    vi.unstubAllGlobals();
    delete (globalThis as any)._$HY;
    container.remove();
  }
});
