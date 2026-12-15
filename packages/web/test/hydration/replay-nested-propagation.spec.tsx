import { expect, test, vi } from "vitest";
import {
  addEvent,
  delegateEvents,
  getNextElement,
  hydrate,
  runHydrationEvents
} from "@solidjs/web";

test.each([
  "bubble",
  "stopPropagation",
  "stopImmediatePropagation",
  "lockTarget",
  "replaceTarget",
  "throwCancelBubble",
  "hideStop"
] as const)("a recorded click follows live propagation across nested roots (%s)", async mode => {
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
  const locks = mode === "lockTarget" || mode === "replaceTarget";
  const failure = new Error("inner handler");
  const getterFailure = new Error("cancelBubble getter");
  const clicks = mode === "throwCancelBubble" ? 2 : 1;
  const errors: unknown[] = [];
  const onError = (e: ErrorEvent) => {
    errors.push(e.error);
    e.preventDefault();
  };
  try {
    window.addEventListener("error", onError);
    vi.stubGlobal("reportError", (e: unknown) => errors.push(e));
    for (let i = 0; i < clicks; i++) {
      button.addEventListener("click", e => events.push([button, e, e.target]), { once: true });
      button.click();
    }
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
                if (renderId !== "i") return;
                if (mode === "stopPropagation" || mode === "stopImmediatePropagation") e[mode]();
                if (mode === "throwCancelBubble") {
                  Object.defineProperty(e, "cancelBubble", {
                    get() {
                      throw getterFailure;
                    }
                  });
                  throw failure;
                }
                if (mode === "hideStop") {
                  e.stopPropagation();
                  Object.defineProperty(e, "cancelBubble", { value: false });
                  throw failure;
                }
                if (locks) {
                  Object.defineProperty(e, "target", {
                    value: mode === "lockTarget" ? button : inner,
                    configurable: false
                  });
                  throw failure;
                }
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
    const replayErrors = errors.splice(0);
    for (let i = 0; i < clicks; i++) button.click();
    const throws = locks || mode === "throwCancelBubble" || mode === "hideStop";
    expect(errors.filter(error => error === failure)).toHaveLength(throws ? clicks : 0);
    expect(errors.filter(error => error === getterFailure)).toHaveLength(
      mode === "throwCancelBubble" ? clicks : 0
    );
    expect(replayErrors).toEqual(errors);
    const route = mode === "bubble" || mode === "throwCancelBubble" || locks ? ["i", "o"] : ["i"];
    expect(calls).toEqual(Array.from({ length: clicks }, () => route).flat());
    expect(replayed).toEqual(calls);
  } finally {
    window.removeEventListener("error", onError);
    vi.unstubAllGlobals();
    while (disposers.length) disposers.pop()!();
    outer.remove();
    delete globals._$HY;
  }
});
