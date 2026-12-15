/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 */
import { describe, expect, test } from "vitest";
import { createRoot, createSignal, flush } from "solid-js";
import { className } from "@solidjs/web";

describe("class primitive values (#3189)", () => {
  test("dynamic numeric class matches the static form", () => {
    createRoot(() => {
      const [value] = createSignal(1);
      const staticClass = (<div class={1} />) as unknown as HTMLDivElement;
      const dynamicClass = (<div class={value()} />) as unknown as HTMLDivElement;
      flush();
      expect(staticClass.getAttribute("class")).toBe("1");
      expect(dynamicClass.getAttribute("class")).toBe("1");
    });
  });

  test("dynamic zero class matches the static form", () => {
    createRoot(() => {
      const [value] = createSignal(0);
      const staticClass = (<div class={0} />) as unknown as HTMLDivElement;
      const dynamicClass = (<div class={value()} />) as unknown as HTMLDivElement;
      flush();
      expect(staticClass.getAttribute("class")).toBe("0");
      expect(dynamicClass.getAttribute("class")).toBe("0");
    });
  });

  test("dynamic numeric class updates", () => {
    let div!: HTMLDivElement;
    let setValue!: (v: number) => number;
    createRoot(() => {
      const [value, _setValue] = createSignal(1);
      setValue = _setValue;
      div = (<div class={value()} />) as unknown as HTMLDivElement;
    });
    flush();
    expect(div.getAttribute("class")).toBe("1");
    setValue(2);
    flush();
    expect(div.getAttribute("class")).toBe("2");
  });

  test("standalone booleans in arrays are ignored", () => {
    createRoot(() => {
      const div = (<div class={[true, false, "active"]} />) as unknown as HTMLDivElement;
      expect(div.className).toBe("active");
    });
  });

  test("numbers in arrays still become classes", () => {
    createRoot(() => {
      const div = (<div class={[0, 1, "active"]} />) as unknown as HTMLDivElement;
      expect(div.classList.contains("0")).toBe(true);
      expect(div.classList.contains("1")).toBe(true);
      expect(div.classList.contains("active")).toBe(true);
    });
  });

  test("diffs truthy fields of a callable class record", () => {
    const element = document.createElement("div");
    const fields: Record<string, boolean | undefined> = { inactive: false, active: true };
    const classes = Object.assign(() => 0, fields);
    className(element, classes);
    expect([...element.classList]).toEqual(["active"]);
    classes.active = false;
    classes.inactive = true;
    className(element, classes, classes);
    expect([...element.classList]).toEqual(["inactive"]);
  });

  test.each([false, true])("keeps an own __proto__ class through updates (array=%s)", array => {
    const [enabled, setEnabled] = createSignal(true);
    let element!: HTMLDivElement;
    const dispose = createRoot(d => {
      const value = () => {
        const classes = { ["__proto__"]: enabled(), ordinary: true };
        return array ? [classes] : classes;
      };
      element = (<div class={value()} />) as HTMLDivElement;
      return d;
    });
    try {
      flush();
      expect([...element.classList]).toEqual(["__proto__", "ordinary"]);
      setEnabled(false);
      flush();
      expect([...element.classList]).toEqual(["ordinary"]);
    } finally {
      dispose();
    }
  });
});
