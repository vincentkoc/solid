/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 */
import { describe, expect, test } from "vitest";
import { className, render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";

describe("class", () => {
  test("removes spread class keys that match Object.prototype properties", () => {
    const [enabled, setEnabled] = createSignal(true);
    const container = document.createElement("div");
    const dispose = render(
      () => (
        <div {...{ class: { constructor: enabled(), toString: enabled(), active: enabled() } }} />
      ),
      container
    );
    const element = container.firstElementChild as HTMLDivElement;

    expect(element.className).toBe("constructor toString active");

    setEnabled(false);
    flush();
    expect(element.className).toBe("");

    setEnabled(true);
    flush();
    expect(element.className).toBe("constructor toString active");
    dispose();
  });

  test("retains undefined inside a compound class key", () => {
    const element = document.createElement("div");
    let reads = 0;
    const standalone = {
      get undefined() {
        reads++;
        return true;
      }
    };
    className(element, [standalone, "ready undefined"]);
    expect([...element.classList]).toEqual(["ready", "undefined"]);
    className(element, standalone);
    expect([...element.classList]).toEqual([]);
    expect(reads).toBe(2);
  });

  test.each([false, true])(
    "keeps numeric tokens at their class key's position (array=%s)",
    array => {
      const element = document.createElement("div");
      const classes = { "7": true, base: true, "2\t3": true, "end 2": true };
      className(element, array ? ["first", classes] : classes);
      const expected = ["7", ...(array ? ["first"] : []), "base", "2", "3", "end"];
      expect([...element.classList]).toEqual(expected);

      element.classList.add("external");
      className(element, {});
      expect([...element.classList]).toEqual(["external"]);
      className(element, array ? ["first", classes] : classes);
      expect([...element.classList]).toEqual(["external", ...expected]);
    }
  );

  test("updates an object value after an in-place mutation", () => {
    const classes = { before: true, after: false };
    const [value, setValue] = createSignal(classes, { equals: false });
    const container = document.createElement("div");
    const dispose = render(() => <div class={value()} />, container);
    const element = container.firstElementChild as HTMLDivElement;

    expect(element.className).toBe("before");
    element.classList.add("external");

    classes.before = false;
    classes.after = true;
    setValue(classes);
    flush();

    expect(element.className).toBe("external after");
    dispose();
  });

  test("resets the applied snapshot when switching value forms", () => {
    const [value, setValue] = createSignal<string | Record<string, boolean> | null>({
      first: true
    });
    const container = document.createElement("div");
    const dispose = render(() => <div class={value()} />, container);
    const element = container.firstElementChild as HTMLDivElement;

    setValue("second");
    flush();
    expect(element.className).toBe("second");

    setValue({ third: true });
    flush();
    expect(element.className).toBe("third");

    setValue(null);
    flush();
    expect(element.hasAttribute("class")).toBe(false);
    dispose();
  });

  test("a string value drops the applied snapshot of an earlier object value", () => {
    const element = document.createElement("div");
    className(element, { a: true });
    className(element, "a b");
    className(element, { c: true });
    expect(element.className).toBe("a b c");
  });

  test("a string value stores nothing on an element that never had an object value", () => {
    const [value, setValue] = createSignal("first");
    const container = document.createElement("div");
    const dispose = render(() => <div class={value()} />, container);
    const element = container.firstElementChild as HTMLDivElement;

    setValue("second");
    flush();
    expect(element.className).toBe("second");
    expect(Object.hasOwn(element, "_$classes")).toBe(false);
    dispose();
  });
});
