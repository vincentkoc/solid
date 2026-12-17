/** @vitest-environment jsdom */
import { expect, test } from "vitest";
import { createFrame } from "../frames/src/frame-client.js";

test("a frame morph preserves XML and XLink attribute namespaces on a retained SVG element", () => {
  const container = document.createElement("div");
  const frame = createFrame(container);
  const apply = (version: number, attrs: string) =>
    frame.apply({ version, r: { "": { kind: "html", value: `<svg><use ${attrs}></use></svg>` } } });
  const xlink = "http://www.w3.org/1999/xlink";
  const xml = "http://www.w3.org/XML/1998/namespace";
  try {
    apply(1, 'href="#local"');
    const use = container.querySelector("use")!;
    apply(2, 'href="#local" xlink:href="#first" xml:lang="en"');
    expect(container.querySelector("use")).toBe(use);
    expect(use.getAttributeNS(xlink, "href")).toBe("#first");
    expect(use.getAttributeNS(xml, "lang")).toBe("en");
    expect(use.getAttributeNS(null, "href")).toBe("#local");

    apply(3, 'xlink:href="#second" lang="fr"');
    expect(use.getAttributeNS(xlink, "href")).toBe("#second");
    expect(use.getAttributeNS(null, "href")).toBeNull();
    expect(use.getAttributeNS(xml, "lang")).toBeNull();
    expect(use.getAttributeNS(null, "lang")).toBe("fr");

    // A client can introduce the same qualified name in a different namespace.
    use.removeAttributeNS(xlink, "href");
    use.setAttribute("xlink:href", "#second");
    apply(4, 'href="#local" xlink:href="#second"');
    expect(use.getAttributeNS(null, "xlink:href")).toBeNull();
    expect(use.getAttributeNS(xlink, "href")).toBe("#second");
    expect(use.getAttributeNS(null, "href")).toBe("#local");
  } finally {
    frame.dispose();
  }
});

test("a frame retains a form with controls named after DOM methods", () => {
  const container = document.createElement("div");
  const frame = createFrame(container);
  const inputs =
    '<input name="querySelector"><input name="hasAttributeNS"><input name="removeAttributeNS"><input name="attributes">';
  const apply = (version: number, attrs: string) =>
    frame.apply({ version, r: { "": { kind: "html", value: `<form ${attrs}>${inputs}</form>` } } });
  try {
    apply(1, 'title="one"');
    const form = container.firstElementChild!;
    const input = form.firstElementChild;
    apply(2, 'title="one"');
    apply(3, 'id="two"');
    expect(container.firstElementChild).toBe(form);
    expect(form.firstElementChild).toBe(input);
    expect(form.id).toBe("two");
    expect(form.hasAttribute("title")).toBe(false);
  } finally {
    frame.dispose();
  }
});

test.each(["getAttribute", "isEqualNode"])(
  "an unchanged frame retains a form with a control named %s next to SVG",
  name => {
    const container = document.createElement("div");
    const frame = createFrame(container);
    const value = `<section><svg></svg><form><input name="${name}"></form></section>`;
    const apply = (version: number) => frame.apply({ version, r: { "": { kind: "html", value } } });
    try {
      apply(1);
      const form = container.querySelector("form")!;
      const input = form.querySelector("input")!;
      Object.defineProperty(form, name, { value: input });
      apply(2);
      expect(container.querySelector("form")).toBe(form);
      expect(form.elements.namedItem(name)).toBe(input);
    } finally {
      frame.dispose();
    }
  }
);
