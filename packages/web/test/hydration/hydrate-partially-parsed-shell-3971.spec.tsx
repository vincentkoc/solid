/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 *
 * #3971: an `async` entry can run hydrate() while the parser is still inside
 * the server shell. hydrate() parks on the shell-end marker the server writes
 * after the shell (`_$HY.s[renderId] = 1; _$HY.sw(renderId)`), or on
 * DOMContentLoaded, so the shell's later nodes are claimed instead of left
 * dead beside fresh client copies.
 *
 * Server markup (renderToString of the same component):
 *   <main _hk=0><p>one</p><!--$--><button _hk=1 disabled>edit</button><!--/--></main>
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSignal, enableHydration, flush, onHydrationEnd } from "solid-js";
import { delegateEvents, hydrate, render } from "@solidjs/web";

enableHydration();

const HEAD = "<main _hk=0><p>one</p><!--$-->";
const TAIL = "<button _hk=1 disabled>edit</button><!--/-->";

let container: HTMLDivElement;
function setup(hy: Record<string, unknown>) {
  (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: {}, fe() {}, ...hy };
  container = document.createElement("div");
  document.body.appendChild(container);
  Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
  container.innerHTML = HEAD;
  return container.querySelector("main")!;
}
function finishParse(main: Element) {
  main.insertAdjacentHTML("beforeend", TAIL);
}
function App(setter: (f: (n: number) => void) => void) {
  const Row = (props: { n: number }) => <button disabled={props.n === 0}>edit</button>;
  return () => {
    const [count, setCount] = createSignal(0);
    setter(setCount);
    return (
      <main>
        <p>one</p>
        <Row n={count()} />
      </main>
    );
  };
}
const tick = () => new Promise(r => setTimeout(r, 0));

afterEach(() => {
  container.remove();
  delete (document as any).readyState;
  delete (globalThis as any)._$HY;
});

describe("hydrate() started mid-parse (#3971)", () => {
  test("parks on the shell-end marker and claims the whole shell", async () => {
    const main = setup({ s: {} });
    let setCount!: (n: number) => void;
    const dispose = hydrate(
      App(f => (setCount = f)),
      container
    );
    flush();
    // Nothing claimed or created while parked.
    expect(main.querySelectorAll("button").length).toBe(0);

    finishParse(main);
    const serverButton = main.querySelector("button")!;
    // The marker script, as the server writes it after the shell.
    const hy = (globalThis as any)._$HY;
    hy.s[""] = 1;
    hy.sw && hy.sw("");
    await tick();
    flush();

    expect(main.querySelectorAll("button").length).toBe(1);
    expect(main.querySelector("button")).toBe(serverButton);
    setCount(1);
    flush();
    expect(serverButton.disabled).toBe(false);
    dispose();
  });

  test("falls back to DOMContentLoaded when no marker comes", async () => {
    const main = setup({ s: {} });
    let setCount!: (n: number) => void;
    const dispose = hydrate(
      App(f => (setCount = f)),
      container
    );
    finishParse(main);
    const serverButton = main.querySelector("button")!;
    Object.defineProperty(document, "readyState", { value: "interactive", configurable: true });
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await tick();
    flush();

    expect(main.querySelectorAll("button").length).toBe(1);
    setCount(1);
    flush();
    expect(serverButton.disabled).toBe(false);
    dispose();
  });

  test("starts at once when the marker already ran", () => {
    const main = setup({ s: { "": 1 } });
    finishParse(main);
    const serverButton = main.querySelector("button")!;
    let setCount!: (n: number) => void;
    const dispose = hydrate(
      App(f => (setCount = f)),
      container
    );
    setCount(1);
    flush();
    expect(serverButton.disabled).toBe(false);
    dispose();
  });

  test("a hand-built _$HY (no shell ledger) never parks", () => {
    const main = setup({});
    finishParse(main);
    const serverButton = main.querySelector("button")!;
    let setCount!: (n: number) => void;
    const dispose = hydrate(
      App(f => (setCount = f)),
      container
    );
    setCount(1);
    flush();
    expect(serverButton.disabled).toBe(false);
    dispose();
  });

  test("disposing parked roots detaches only their own starts", async () => {
    setup({ s: {} });
    const hy = (globalThis as any)._$HY;
    const mounts: number[] = [];
    const roots = [0, 1, 2].map(i =>
      hydrate(
        () => {
          mounts.push(i);
          return null;
        },
        container.appendChild(document.createElement("div")),
        { renderId: "a" }
      )
    );
    const [first, middle, last] = hy.sp;
    const remove = vi.spyOn(document, "removeEventListener");
    try {
      hy.s.a = 1;
      hy.sw("a");
      roots[1]();
      roots[1]();
      expect(hy.sp).toEqual([first, last]);
      expect(remove).toHaveBeenCalledWith("DOMContentLoaded", middle[1]);
      await tick();
      expect(mounts).toEqual([0, 2]);
    } finally {
      for (const dispose of roots) dispose();
      remove.mockRestore();
    }
    expect(hy.sp).toHaveLength(0);
  });

  test("cancellation during listener removal prevents a parked root from mounting", async () => {
    setup({ s: {} });
    const hy = (globalThis as any)._$HY;
    const mount = vi.fn(() => null);
    const dispose = hydrate(mount, container);
    const remove = document.removeEventListener.bind(document);
    const listener = vi
      .spyOn(document, "removeEventListener")
      .mockImplementation((type, fn, options) => {
        remove(type, fn, options);
        if (type === "DOMContentLoaded") dispose();
      });
    try {
      hy.s[""] = 1;
      hy.sw("");
      await tick();
      expect(mount).not.toHaveBeenCalled();
    } finally {
      listener.mockRestore();
      dispose();
    }
  });

  test("cancelling in a hydration-end callback preserves its replacement root", async () => {
    setup({ s: {} });
    container.replaceChildren();
    const button = document.createElement("button");
    let stopReplacement: (() => void) | undefined;
    const dispose = hydrate(() => {
      onHydrationEnd(() => {
        dispose();
        stopReplacement = render(() => button, container);
      });
      return null;
    }, container);

    try {
      const hy = (globalThis as any)._$HY;
      hy.s[""] = 1;
      hy.sw("");
      await tick();
      expect(container.firstChild).toBe(button);
    } finally {
      stopReplacement?.();
      dispose();
    }
  });

  test("retains only waiting roots and wakes matching roots in registration order", async () => {
    setup({ s: {} });
    const mounts: string[] = [];
    const hy = (globalThis as any)._$HY;
    const park = (id: string, label: string) =>
      hydrate(
        () => {
          mounts.push(label);
          return null;
        },
        container.appendChild(document.createElement("div")),
        { renderId: id }
      );
    const waiting = () => hy.sp.filter(Boolean).map(([id]: [string]) => id);

    const a = park("a", "first");
    const cancelled = park("a", "cancelled");
    const b = park("b", "other");
    const otherWaiter = hy.sp.at(-1);
    const last = park("a", "last");
    try {
      hy.s.a = 1;
      hy.sw("a");
      cancelled();
      expect(waiting()).toEqual(["a", "b", "a"]);
      await tick();
      expect(mounts).toEqual(["first", "last"]);
      expect(waiting()).toEqual(["b"]);
      expect(hy.sp.find(Boolean)).toBe(otherWaiter);

      hy.s[""] = 1;
      hy.sw("");
      hy.sw("");
      await tick();
      expect(mounts).toEqual(["first", "last", "other"]);
      expect(hy.sp).toHaveLength(0);
    } finally {
      for (const dispose of [a, cancelled, b, last]) dispose();
    }
  });

  test("a resumed root retries listener teardown before relinquishing its container", async () => {
    const main = setup({ s: {} });
    finishParse(main);
    delegateEvents(["click"]);
    const dispose = hydrate(() => main, container);
    const hy = (globalThis as any)._$HY;
    hy.s[""] = 1;
    hy.sw("");
    await tick();

    const failure = new Error("remove listener");
    const remove = vi.spyOn(container, "removeEventListener").mockImplementationOnce(() => {
      throw failure;
    });
    try {
      expect(dispose).toThrow(failure);
      expect(container.firstChild).toBe(main);
      const [name, listener, capture] = remove.mock.calls[0];
      dispose();
      const retry = remove.mock.calls[1];
      expect(retry[0]).toBe(name);
      expect(retry[1]).toBe(listener);
      expect(retry[2]).toBe(capture);
      expect(container.firstChild).toBeNull();
      const button = document.createElement("button");
      const stop = render(() => button, container);
      try {
        dispose();
        expect(container.firstChild).toBe(button);
      } finally {
        stop();
      }
    } finally {
      remove.mockRestore();
      dispose();
    }
  });

  test("a re-parked root can be disposed while its module is loading", async () => {
    const serverRoot = setup({ s: {}, r: { b_assets: { module: "/widget.js" } } });
    const hy = (globalThis as any)._$HY;
    let land!: () => void;
    const pending = new Promise<void>(resolve => (land = resolve));
    const readModule = vi.fn(() => pending);
    hy.loading = Object.defineProperty({}, "module", { get: readModule });
    const options = { renderId: "a" };
    const mount = vi.fn(() => null);
    const stop = hydrate(mount, container, options);
    options.renderId = "b";
    hy.sw("a");
    await Promise.resolve();
    expect(hy.sp.map(([id]: [string]) => id)).toEqual(["b"]);

    expect(readModule).not.toHaveBeenCalled();
    hy.s.b = 1;
    hy.sw("b");
    await Promise.resolve();
    expect(hy.sp).toHaveLength(0);
    expect(readModule).toHaveBeenCalled();
    expect(mount).not.toHaveBeenCalled();
    stop();
    const replacement = document.createElement("button");
    const unmount = render(() => replacement, container);
    try {
      land();
      await tick();
      stop();
      expect(mount).not.toHaveBeenCalled();
      expect(container.firstChild).toBe(serverRoot);
      expect(container.lastChild).toBe(replacement);
    } finally {
      unmount();
    }
  });

  test("dispose before the marker cancels the parked start", async () => {
    const main = setup({ s: {} });
    const dispose = hydrate(
      App(() => {}),
      container
    );
    dispose();
    finishParse(main);
    const hy = (globalThis as any)._$HY;
    hy.s[""] = 1;
    hy.sw && hy.sw("");
    await tick();
    flush();
    // Still the untouched server node: no claim, no client copy.
    expect(main.querySelectorAll("button").length).toBe(1);
    expect(main.querySelector("button")!.disabled).toBe(true);
  });
});
