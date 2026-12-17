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

test.each(["getAttribute", "hasAttribute", "isEqualNode", "setAttribute"])(
  "a changed sibling retains a form with a control named %s",
  name => {
    const container = document.createElement("div");
    const frame = createFrame(container);
    const apply = (version: number) =>
      frame.apply({
        version,
        r: {
          "": {
            kind: "html",
            value: `<div><i>${version}</i><form _key="contact" ${version === 3 ? 'action="/send"' : ""}><input name="${name}"></form></div>`
          }
        }
      });
    try {
      apply(1);
      const form = container.querySelector("form")!;
      const input = form.querySelector("input")!;
      Object.defineProperty(form, name, { value: input });
      apply(2);
      expect(container.querySelector("i")?.textContent).toBe("2");
      apply(3);
      expect(form.getAttributeNode("action")?.value).toBe("/send");
      expect(container.querySelector("form")).toBe(form);
      expect(form.elements.namedItem(name)).toBe(input);
    } finally {
      frame.dispose();
    }
  }
);

test("matching a preserved custom element does not read its attributes collection", () => {
  class Preserved extends HTMLElement {
    override get attributes(): NamedNodeMap {
      throw new Error("attributes read");
    }
  }
  customElements.define("x-frame-preserved-attrs", Preserved);
  const container = document.createElement("div");
  document.body.append(container);
  const frame = createFrame(container);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<x-frame-preserved-attrs data-preserve><b>${version}</b></x-frame-preserved-attrs>`
        }
      }
    });
  try {
    apply(1);
    const retained = container.firstElementChild;
    expect(retained).toBeInstanceOf(Preserved);
    apply(2);
    expect(container.firstElementChild).toBe(retained);
    expect(retained?.textContent).toBe("1");
  } finally {
    frame.dispose();
    container.remove();
  }
});

test("a preserved custom form reads inherited method getters with the form as receiver", () => {
  class PreservedForm extends HTMLFormElement {}
  Object.defineProperty(PreservedForm.prototype, "getAttribute", {
    get(this: HTMLFormElement) {
      return Element.prototype.getAttribute.bind(this);
    }
  });
  customElements.define("x-frame-preserved-form", PreservedForm, { extends: "form" });
  const container = document.createElement("div");
  document.body.append(container);
  const frame = createFrame(container);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<form is="x-frame-preserved-form" data-preserve><b>${version}</b></form>`
        }
      }
    });
  try {
    apply(1);
    const retained = container.firstElementChild;
    expect(retained).toBeInstanceOf(PreservedForm);
    apply(2);
    expect(container.firstElementChild).toBe(retained);
    expect(retained?.textContent).toBe("1");
  } finally {
    frame.dispose();
    container.remove();
  }
});

test.each([false, true])(
  "a frame respects slot ownership under a form with a hasAttribute control (nested: %s)",
  nested => {
    const container = document.createElement("div");
    const frame = createFrame(container);
    const slot = "<!--slot:contact:start--><!--slot:contact:end-->";
    const apply = (version: number) =>
      frame.apply({
        version,
        r: {
          "": {
            kind: "html",
            value:
              '<form _key="contact"' +
              (nested ? ' data-fid="child" data-preserve' : "") +
              '><input name="hasAttribute"><input name="localName">' +
              (version === 1 || nested ? slot : "") +
              "</form><section>" +
              (version === 2 ? slot : "") +
              "</section>"
          }
        }
      });
    try {
      apply(1);
      const form = container.querySelector("form")!;
      const input = form.firstElementChild!;
      Object.defineProperty(form, "hasAttribute", { value: input });
      const second = input.nextElementSibling!;
      Object.defineProperty(form, "localName", { value: second });
      const start = second.nextSibling!;
      const typed = document.createElement("textarea");
      typed.value = "draft";
      form.insertBefore(typed, start.nextSibling);
      apply(2);
      expect(container.querySelector("form")).toBe(form);
      expect(form.firstElementChild).toBe(input);
      const section = container.querySelector("section")!;
      expect(section.firstChild?.nodeValue).toBe("slot:contact:start");
      expect(section.firstChild === start).toBe(!nested);
      expect(typed.parentNode).toBe(nested ? form : section);
      expect(container.querySelector("textarea")).toBe(typed);
      expect(typed.value).toBe("draft");
    } finally {
      frame.dispose();
    }
  }
);

test("a nested frame keeps its slot when a form control shadows nodeType", () => {
  const container = document.createElement("div");
  const frame = createFrame(container);
  const slot = "<!--slot:contact:start--><!--slot:contact:end-->";
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value:
            '<div data-preserve><form data-fid="child"><input name="nodeType">' +
            slot +
            "</form></div><section>" +
            (version === 2 ? slot : "") +
            "</section>"
        }
      }
    });
  try {
    apply(1);
    const form = container.querySelector("form")!;
    const input = form.firstElementChild!;
    Object.defineProperty(form, "nodeType", { value: input });
    const start = input.nextSibling!;
    const typed = document.createElement("textarea");
    typed.value = "draft";
    form.insertBefore(typed, start.nextSibling);
    apply(2);
    const section = container.querySelector("section")!;
    expect(section.firstChild?.nodeValue).toBe("slot:contact:start");
    expect(section.firstChild).not.toBe(start);
    expect(start.parentNode).toBe(form);
    expect(typed.parentNode).toBe(form);
    expect(typed.value).toBe("draft");
  } finally {
    frame.dispose();
  }
});

test("grafting a slot into a new form keeps the original textarea with a hasAttribute control", () => {
  class Destination extends HTMLFormElement {
    connectedCallback() {
      const input = this.elements.namedItem("hasAttribute");
      if (input) Object.defineProperty(this, "hasAttribute", { value: input });
    }
  }
  customElements.define("x-slot-graft-form", Destination, { extends: "form" });
  const root = document.createElement("main");
  document.body.append(root);
  const frame = createFrame(root);
  const slot = "<!--slot:contact:start--><!--slot:contact:end-->";
  const apply = (version: number, value: string) =>
    frame.apply({ version, r: { "": { kind: "html", value } } });
  try {
    apply(1, "<section>" + slot + "</section>");
    const start = root.firstElementChild!.firstChild!;
    const end = start.nextSibling;
    const field = document.createElement("textarea");
    field.value = "typed";
    start.parentNode!.insertBefore(field, end);
    apply(2, '<form is="x-slot-graft-form"><input name="hasAttribute">' + slot + "</form>");
    const form = root.querySelector("form")!;
    expect(form).toBeInstanceOf(Destination);
    expect(form.firstElementChild!.nextSibling).toBe(start);
    expect(start.nextSibling).toBe(field);
    expect(field.nextSibling).toBe(end);
    expect(field.value).toBe("typed");
  } finally {
    frame.dispose();
    root.remove();
  }
});

test("grafting through a custom element uses its attribute method without reading its node name", () => {
  class Box extends HTMLElement {
    override get nodeName(): string {
      throw new Error("unexpected node name read");
    }
  }
  customElements.define("x-slot-graft-box", Box);
  const root = document.createElement("main");
  document.body.append(root);
  const frame = createFrame(root);
  const slot = "<!--slot:contact:start--><!--slot:contact:end-->";
  const apply = (version: number, value: string) =>
    frame.apply({ version, r: { "": { kind: "html", value } } });
  try {
    apply(1, "<section>" + slot + "</section>");
    const start = root.firstElementChild!.firstChild!;
    const field = document.createElement("textarea");
    field.value = "typed";
    start.parentNode!.insertBefore(field, start.nextSibling);
    apply(2, "<article><x-slot-graft-box>" + slot + "</x-slot-graft-box></article>");
    const box = root.querySelector("x-slot-graft-box")!;
    expect(box).toBeInstanceOf(Box);
    expect(box.firstChild).toBe(start);
    expect(field.parentNode).toBe(box);
    expect(field.value).toBe("typed");
  } finally {
    frame.dispose();
    root.remove();
  }
});
