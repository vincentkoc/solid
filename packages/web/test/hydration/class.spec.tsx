/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { hydrate } from "@solidjs/web";
import { createSignal, flush } from "solid-js";

describe("class hydration", () => {
  const container = document.createElement("div");
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    (globalThis as any)._$HY = { events: [], completed: new WeakSet(), r: {}, fe() {} };
    document.body.appendChild(container);
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    container.remove();
    container.innerHTML = "";
  });

  test.each(["left\u00a0right", "\v", "\ufeffedge", "a\fb"])(
    "removes exactly the server class tokens for %j",
    key => {
      container.innerHTML = '<div _hk="0"></div>';
      const element = container.firstElementChild!;
      element.setAttribute("class", key);
      const expected = [...element.classList];
      const [enabled, setEnabled] = createSignal(true);
      const classes = () => ({ [key]: enabled() });
      dispose = hydrate(() => <div class={classes()} />, container);
      flush();
      expect(container.firstElementChild).toBe(element);
      setEnabled(false);
      flush();
      expect([...element.classList]).toEqual([]);
      setEnabled(true);
      flush();
      expect([...element.classList]).toEqual(expected);
    }
  );

  test("releases a claimed undefined token from a compound class key", () => {
    container.innerHTML = '<div _hk="0" class="ready undefined"></div>';
    const original = container.firstElementChild!;
    const [active, setActive] = createSignal(true);
    const value = () => ({ undefined: true, "ready undefined": active() });
    dispose = hydrate(() => <div class={value()} />, container);
    expect(container.firstElementChild).toBe(original);
    original.classList.add("external");

    setActive(false);
    flush();
    expect([...original.classList]).toEqual(["external"]);
    setActive(true);
    flush();
    expect([...original.classList]).toEqual(["external", "ready", "undefined"]);
  });

  test("updates an object value after an in-place mutation", () => {
    const classes = { before: true, after: false };
    const [value, setValue] = createSignal(classes, { equals: false });
    container.innerHTML = '<div class="before" _hk="0"></div>';

    dispose = hydrate(() => <div class={value()} />, container);
    const element = container.firstElementChild as HTMLDivElement;
    element.classList.add("external");

    classes.before = false;
    classes.after = true;
    setValue(classes);
    flush();

    expect(element.className).toBe("external after");
  });

  test("removes a claimed own __proto__ class when its value turns false", () => {
    const [enabled, setEnabled] = createSignal(true);
    container.innerHTML = '<div _hk="0" class="__proto__ ordinary"></div>';
    const original = container.firstElementChild;
    dispose = hydrate(
      () => <div class={[{ ["__proto__"]: enabled(), ordinary: true }]} />,
      container
    );
    expect(container.childElementCount).toBe(1);
    expect(container.firstElementChild).toBe(original);

    setEnabled(false);
    flush();
    expect(original?.className).toBe("ordinary");
  });
});
