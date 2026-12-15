/**
 * @vitest-environment jsdom
 */
import { describe, expect, test, vi } from "vitest";
import { createRoot, createSignal, flush, merge } from "solid-js";
import { assign, spread, style } from "../src/client.js";
import { ssrElement, ssrStyle } from "../src/server.js";

describe("inherited DOM properties", () => {
  test.each(["input", "option", "select", "textarea", "audio", "video"] as const)(
    "%s treats prototype names as ordinary attributes",
    tag => {
      const element = document.createElement(tag);
      const originalConstructor = element.constructor;
      const previous = Object.create(null);
      assign(element, { constructor: "first", toString: "text" }, true, previous);
      expect(element.constructor).toBe(originalConstructor);
      expect(element.getAttribute("constructor")).toBe("first");
      expect(element.getAttribute("toString")).toBe("text");
      assign(element, { __proto__: null, constructor: "second" }, true, previous);
      expect(element.getAttribute("constructor")).toBe("second");
      expect(element.hasAttribute("toString")).toBe(false);
    }
  );

  test.each(["constructor", "toString", "__proto__", "hasOwnProperty", "xlink"])(
    "looks up the %s attribute prefix on an SVG element",
    prefix => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", "use");
      const name = prefix + ":href";
      const ns = prefix === "xlink" ? "http://www.w3.org/1999/xlink" : null;
      const previous = Object.create(null);
      assign(el, { [name]: "#first" }, true, previous);
      const attr = el.getAttributeNode(name);
      expect(attr?.namespaceURI).toBe(ns);
      expect(attr?.value).toBe("#first");
      assign(el, { [name]: "#second" }, true, previous);
      expect(el.getAttributeNS(ns, ns ? "href" : name)).toBe("#second");
      assign(el, {}, true, previous);
      expect(el.hasAttribute(name)).toBe(false);
    }
  );

  test("style objects ignore inherited enumerable declarations consistently with SSR", () => {
    const value = Object.assign(Object.create({ color: "red" }), { display: "block" });
    const element = document.createElement("div");

    expect(ssrStyle(value)).toBe("display:block");

    style(element, { color: "blue" });
    style(element, value);

    expect(element.style.display).toBe("block");
    expect(element.style.color).toBe("");
  });

  test.each(["single", "layered", "merged"])("keeps selected keys in a %s spread", mode => {
    const element = document.createElement("div");
    const remove = vi.spyOn(element, "removeAttribute");
    const [source, set] = createSignal<Record<string, unknown>>({
      ["__proto__"]: "first",
      constructor: Object
    });
    const props =
      mode === "single" ? source : mode === "layered" ? [{}, source] : merge({}, source);
    let previous: unknown;
    const dispose = createRoot(dispose => {
      previous = spread(element, props, true);
      return dispose;
    });
    try {
      flush();
      expect(element.getAttribute("__proto__")).toBe("first");
      expect(element.getAttribute("constructor")).toBe(String(Object));
      expect(Object.getPrototypeOf(previous)).toBe(Object.prototype);
      const value = { title: "unrelated" };
      set({ ["__proto__"]: value });
      flush();
      expect(element.getAttribute("__proto__")).toBe(String(value));
      expect(element.hasAttribute("title")).toBe(false);
      expect(element.hasAttribute("constructor")).toBe(false);
      expect(Object.getPrototypeOf(previous)).toBe(Object.prototype);
      set({});
      flush();
      expect(element.hasAttribute("__proto__")).toBe(false);
      set({ id: "next" });
      flush();
      expect(remove.mock.calls.filter(([name]) => name === "__proto__")).toHaveLength(1);
    } finally {
      dispose();
    }
  });

  test("direct assign preserves inherited enumerable and nonenumerable shadowing", () => {
    const element = document.createElement("div");
    const previous = {};
    assign(element, Object.create({ title: "inherited" }), true, previous);
    expect(element.title).toBe("inherited");
    assign(element, Object.defineProperty({}, "title", { value: "hidden" }), true, previous);
    expect(element.title).toBe("inherited");
    assign(element, {}, true, previous);
    expect(element.hasAttribute("title")).toBe(false);
  });

  test("spread props ignore inherited enumerable attributes consistently with SSR", () => {
    const ref = vi.fn();
    const props = Object.assign(Object.create({ title: "inherited", children: "inherited", ref }), {
      "data-own": "present"
    });
    const element = document.createElement("div");

    expect(ssrElement("div", props, undefined, false).t).not.toContain("title");

    const dispose = createRoot(dispose => {
      spread(element, props);
      return dispose;
    });
    flush();

    expect(element.getAttribute("data-own")).toBe("present");
    expect(element.hasAttribute("title")).toBe(false);
    expect(element.textContent).toBe("");
    expect(ref).not.toHaveBeenCalled();
    dispose();
  });
});
