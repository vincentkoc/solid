/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 */
import { describe, expect, test } from "vitest";
import { render } from "@solidjs/web";

describe("delegated dispatch restores the native Event", () => {
  test("a native listener above the render root sees its own currentTarget", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    let btn!: HTMLButtonElement;
    const seen: any[] = [];
    const listener = (e: Event) => seen.push(e.currentTarget);
    document.addEventListener("click", listener);
    const dispose = render(
      () => (
        <section>
          <button ref={btn} onClick={() => {}} />
        </section>
      ),
      root
    );
    btn.click();
    document.removeEventListener("click", listener);
    dispose();
    root.remove();
    expect(seen[0]).toBe(document);
  });

  test("a throwing handler restores the native target and currentTarget", () => {
    const root = document.createElement("div");
    const host = document.createElement("div");
    document.body.append(host);
    host.attachShadow({ mode: "open" }).append(root);
    const failure = new Error("delegated handler failed");
    const event = new MouseEvent("click", { bubbles: true, composed: true });
    const targets: (EventTarget | null)[] = [];
    const listener = (e: Event) => targets.push(e.target, e.currentTarget);
    const onError = (e: ErrorEvent) => {
      if (e.error === failure) e.preventDefault();
    };
    let btn!: HTMLButtonElement;
    const dispose = render(
      () => (
        <button
          ref={btn}
          onClick={() => {
            throw failure;
          }}
        />
      ),
      root
    );
    try {
      window.addEventListener("error", onError);
      document.addEventListener("click", listener);
      btn.dispatchEvent(event);
      expect(targets).toEqual([host, document]);
      expect(event.currentTarget).toBe(null);
      expect(Object.hasOwn(event, "target")).toBe(false);
      expect(Object.hasOwn(event, "currentTarget")).toBe(false);
    } finally {
      document.removeEventListener("click", listener);
      window.removeEventListener("error", onError);
      dispose();
      host.remove();
    }
  });

  test("a locked target cannot mask a handler error or strand currentTarget", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const failure = new Error("delegated handler failed");
    const event = new MouseEvent("click", { bubbles: true });
    let reported: unknown;
    const onError = (e: ErrorEvent) => {
      reported = e.error;
      e.preventDefault();
    };
    let btn!: HTMLButtonElement;
    const dispose = render(
      () => (
        <button
          ref={btn}
          onClick={e => {
            Object.defineProperty(e, "target", { configurable: false });
            throw failure;
          }}
        />
      ),
      root
    );
    try {
      window.addEventListener("error", onError);
      btn.dispatchEvent(event);
      expect(reported).toBe(failure);
      expect(event.currentTarget).toBe(null);
    } finally {
      window.removeEventListener("error", onError);
      dispose();
      root.remove();
    }
  });

  test("a native listener on the root's ancestor sees its own currentTarget", () => {
    const outer = document.createElement("div");
    const root = document.createElement("div");
    outer.appendChild(root);
    document.body.appendChild(outer);
    let btn!: HTMLButtonElement;
    const seen: any[] = [];
    outer.addEventListener("click", e => seen.push(e.currentTarget));
    const dispose = render(() => <button ref={btn} onClick={() => {}} />, root);
    btn.click();
    dispose();
    outer.remove();
    expect(seen[0]).toBe(outer);
  });

  test("currentTarget is simulated without a per-event getter", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    let outer!: HTMLDivElement, btn!: HTMLButtonElement;
    const seen: any[] = [];
    const record = (e: Event) => {
      const own = Object.getOwnPropertyDescriptor(e, "currentTarget")!;
      seen.push(own.get, e.currentTarget);
    };
    const dispose = render(
      () => (
        <div ref={outer} onClick={record}>
          <button ref={btn} onClick={record} />
        </div>
      ),
      root
    );
    btn.click();
    dispose();
    root.remove();
    expect(seen).toEqual([undefined, btn, undefined, outer]);
  });

  test("the same Event object dispatched twice runs the handler twice", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    let btn!: HTMLButtonElement;
    let calls = 0;
    const dispose = render(() => <button ref={btn} onClick={() => calls++} />, root);
    const e = new MouseEvent("click", { bubbles: true });
    btn.dispatchEvent(e);
    btn.dispatchEvent(e);
    expect(calls).toBe(2);
    dispose();
    root.remove();
  });
  test("re-dispatching to another element reports the new target", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    let a!: HTMLButtonElement, b!: HTMLButtonElement;
    const targets: any[] = [];
    const dispose = render(
      () => (
        <div>
          <button ref={a} onClick={() => {}} />
          <button ref={b} />
        </div>
      ),
      root
    );
    const e = new MouseEvent("click", { bubbles: true });
    a.dispatchEvent(e);
    const native: any[] = [];
    b.addEventListener("click", ev => native.push(ev.target));
    b.dispatchEvent(e);
    expect(native[0]).toBe(b);
    dispose();
    root.remove();
  });

  test("dispatch uses the remaining composed path after a handler shortens it", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const path: EventTarget[] = [];
    const calls: EventTarget[] = [];
    let button!: HTMLButtonElement;
    const dispose = render(
      () => (
        <div onClick={e => calls.push(e.currentTarget)}>
          <button
            ref={button}
            onClick={e => {
              calls.push(e.currentTarget);
              path.length = 1;
            }}
          />
        </div>
      ),
      root
    );
    try {
      path.push(button, button.parentNode!, root);
      const event = new MouseEvent("click", { bubbles: true });
      event.composedPath = () => path;
      button.dispatchEvent(event);
      expect(calls).toEqual([button]);
      expect(Object.hasOwn(event, "currentTarget")).toBe(false);
    } finally {
      dispose();
      root.remove();
    }
  });

  test("nested roots each run once per dispatch of the same Event object", () => {
    const outerRoot = document.createElement("div");
    document.body.appendChild(outerRoot);
    let slot!: HTMLDivElement, btn!: HTMLButtonElement;
    const calls: string[] = [];
    const disposeOuter = render(
      () => <div ref={slot} onClick={() => calls.push("outer")} />,
      outerRoot
    );
    const innerRoot = document.createElement("div");
    slot.appendChild(innerRoot);
    const disposeInner = render(
      () => <button ref={btn} onClick={() => calls.push("inner")} />,
      innerRoot
    );
    const e = new MouseEvent("click", { bubbles: true });
    btn.dispatchEvent(e);
    btn.dispatchEvent(e);
    expect(calls).toEqual(["inner", "outer", "inner", "outer"]);
    disposeInner();
    disposeOuter();
    outerRoot.remove();
  });
});
