import { expect, test } from "vitest";
import {
  addEvent,
  delegateEvents,
  getNextElement,
  hydrate,
  runHydrationEvents
} from "@solidjs/web";

test.each(["bubble", "stopPropagation", "stopImmediatePropagation"] as const)(
  "a recorded click follows live propagation across nested roots (%s)",
  async mode => {
    const outer = document.createElement("main");
    outer.innerHTML = '<section _hk="o0"><div><button _hk="i0">go</button></div></section>';
    document.body.append(outer);
    const inner = outer.querySelector("div")!;
    const button = inner.querySelector("button")!;
    const calls: string[] = [];
    const events: [Element, Event, EventTarget | null][] = [];
    const hydration = { events, completed: new WeakSet(), r: {} };
    const globals = globalThis as typeof globalThis & { _$HY?: typeof hydration };
    globals._$HY = hydration;
    const disposers: (() => void)[] = [];
    try {
      button.addEventListener("click", e => events.push([button, e, e.target]), { once: true });
      button.click();
      delegateEvents(["click"]);
      for (const [container, renderId] of [
        [outer, "o"],
        [inner, "i"]
      ] as const) {
        disposers.push(
          hydrate(
            () => {
              const node = getNextElement();
              addEvent(
                node,
                "click",
                (e: Event) => {
                  calls.push(renderId);
                  if (renderId === "i" && mode !== "bubble") e[mode]();
                },
                true
              );
              runHydrationEvents();
              return node;
            },
            container,
            { renderId }
          )
        );
      }
      await Promise.resolve();
      const replayed = calls.splice(0);
      button.click();
      expect(calls).toEqual(mode === "bubble" ? ["i", "o"] : ["i"]);
      expect(replayed).toEqual(calls);
    } finally {
      while (disposers.length) disposers.pop()!();
      outer.remove();
      delete globals._$HY;
    }
  }
);
