/** @vitest-environment jsdom */
import { expect, test } from "vitest";
import { registerElementClaim } from "../src/index.js";
import { createFrame } from "../frames/src/frame-client.js";
import { graft } from "../frames/src/frame-morph.js";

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

test.each([true, false])(
  "a frame restores the server's attribute prefix (value changed: %s)",
  changed => {
    const container = document.createElement("div");
    const frame = createFrame(container);
    const ns = "http://www.w3.org/1999/xlink";
    const apply = (version: number, href: string) =>
      frame.apply({
        version,
        r: { "": { kind: "html", value: `<div><svg><use xlink:href="${href}"></use></svg></div>` } }
      });
    try {
      apply(1, "#a");
      const use = container.querySelector("use")!;
      use.removeAttributeNS(ns, "href");
      use.setAttributeNS(ns, "alternate:href", "#a");
      apply(2, changed ? "#b" : "#a");
      expect(container.querySelector("use")).toBe(use);
      expect(use.getAttribute("xlink:href")).toBe(changed ? "#b" : "#a");
      expect(use.hasAttribute("alternate:href")).toBe(false);
    } finally {
      frame.dispose();
    }
  }
);

function frameWithMarkup(html: string) {
  const container = document.createElement("div");
  const frame = createFrame(container);
  return {
    container,
    apply: (version: number) => frame.apply({ version, r: { "": { kind: "html", value: html } } }),
    dispose: () => frame.dispose()
  };
}

test("repairing a frame attribute prefix keeps the neighboring form and its edited field", () => {
  const html =
    '<section><svg><use xlink:href="#a"></use></svg><form><input name="nodeType"><template><b>saved</b></template></form></section>';
  const { container, apply, dispose } = frameWithMarkup(html);
  try {
    apply(1);
    const use = container.querySelector("use")!;
    const form = container.querySelector("form")!;
    const input = form.querySelector("input")!;
    Object.defineProperty(form, "nodeType", { value: input });
    input.value = "edited";
    const ns = "http://www.w3.org/1999/xlink";
    use.removeAttributeNS(ns, "href");
    use.setAttributeNS(ns, "other:href", "#a");
    apply(2);
    expect(use.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
    expect(container.querySelector("form")).toBe(form);
    expect(container.querySelector("input")).toBe(input);
    expect(input.value).toBe("edited");
  } finally {
    dispose();
  }
});

test.each([
  ["preserved element", "<div data-preserve>", "</div>"],
  ["nested frame", '<solid-frame data-fid="child">', "</solid-frame>"],
  ["live slot", "<!--slot:item:start-->", "<!--slot:item:end-->"]
])("reapplying a frame keeps attribute prefixes inside a %s", (_, before, after) => {
  const svg = '<svg><use xlink:href="#a"></use></svg>';
  const html = "<section>" + svg + before + svg + after + "</section>";
  const { container, apply, dispose } = frameWithMarkup(html);
  const ns = "http://www.w3.org/1999/xlink";
  try {
    apply(1);
    const [owned, protectedLeaf] = container.querySelectorAll("use");
    for (const el of [owned, protectedLeaf]) {
      el.removeAttributeNS(ns, "href");
      el.setAttributeNS(ns, "other:href", "#a");
    }
    apply(2);
    const updated = container.querySelectorAll("use");
    expect(updated[0]).toBe(owned);
    expect(updated[1]).toBe(protectedLeaf);
    expect(owned.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
    expect(protectedLeaf.getAttributeNodeNS(ns, "href")?.name).toBe("other:href");
  } finally {
    dispose();
  }
});

test.each(["detach", "move into a preserved subtree"])(
  "a link claim can %s its child during a prefix repair",
  action => {
    const html =
      '<svg><g data-preserve></g><a href="/go" xlink:href="#a"><use xlink:href="#a"></use></a><use xlink:href="#a"></use></svg>';
    const { container, apply, dispose } = frameWithMarkup(html);
    const ns = "http://www.w3.org/1999/xlink";
    let unregister;
    try {
      apply(1);
      const link = container.querySelector("a")!;
      const [removed, retained] = container.querySelectorAll("use");
      for (const el of [link, removed, retained]) {
        el.removeAttributeNS(ns, "href");
        el.setAttributeNS(ns, "other:href", "#a");
      }
      unregister = registerElementClaim(el => {
        if (action === "detach") el.replaceChildren();
        else container.querySelector("g")!.append(removed);
      });
      apply(2);
      expect(container.querySelector("a")).toBe(link);
      expect(link.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
      expect(link.firstChild).toBeNull();
      expect(removed.getAttributeNodeNS(ns, "href")?.name).toBe("other:href");
      expect(container.querySelector("svg")!.lastElementChild).toBe(retained);
      expect(retained.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
    } finally {
      unregister?.();
      dispose();
    }
  }
);

test.each(["append", "prepend"] as const)(
  "a link claim can %s the matching SVG to a preserved subtree",
  move => {
    const html =
      '<aside data-preserve><b>keep</b></aside><svg><a href="/go" xlink:href="#a"><title>link</title></a><use xlink:href="#a"></use></svg><input value="initial">';
    const { container, apply, dispose } = frameWithMarkup(html);
    let unregister;
    try {
      apply(1);
      const svg = container.querySelector("svg")!;
      const link = svg.querySelector("a")!;
      const leaf = svg.querySelector("use")!;
      const input = container.querySelector("input")!;
      input.value = "edited";
      const aside = container.querySelector("aside")!;
      const ns = "http://www.w3.org/1999/xlink";
      for (const el of [link, leaf]) {
        el.removeAttributeNS(ns, "href");
        el.setAttributeNS(ns, "other:href", "#a");
      }
      unregister = registerElementClaim(() => aside[move](svg));
      apply(2);
      expect(svg.parentNode).toBe(aside);
      expect(aside.querySelector("b")?.textContent).toBe("keep");
      expect(container.querySelectorAll("input")).toHaveLength(1);
      expect(container.querySelector("input")).toBe(input);
      expect(input.value).toBe("edited");
      expect(link.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
      expect(leaf.getAttributeNodeNS(ns, "href")?.name).toBe("other:href");
    } finally {
      unregister?.();
      dispose();
    }
  }
);

test("checking a prefix repair leaves an unrelated preserved widget opaque", () => {
  const html =
    '<section><svg><use xlink:href="#a"></use></svg><x-frame-widget data-preserve></x-frame-widget></section>';
  const { container, apply, dispose } = frameWithMarkup(html);
  try {
    apply(1);
    const widget = container.querySelector("x-frame-widget")!;
    Object.defineProperty(widget, "nodeType", {
      get() {
        throw Error("unexpected widget read");
      }
    });
    const use = container.querySelector("use")!;
    const ns = "http://www.w3.org/1999/xlink";
    use.removeAttributeNS(ns, "href");
    use.setAttributeNS(ns, "other:href", "#a");
    apply(2);
    expect(container.querySelector("x-frame-widget")).toBe(widget);
    expect(use.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
  } finally {
    dispose();
  }
});

test("an unchanged SVG attribute keeps its live qualified-name getter untouched", () => {
  const html = '<svg><use xlink:href="#a"></use></svg>';
  const { container, apply, dispose } = frameWithMarkup(html);
  try {
    apply(1);
    const use = container.querySelector("use")!;
    const attr = use.getAttributeNodeNS("http://www.w3.org/1999/xlink", "href")!;
    Object.defineProperty(attr, "name", {
      get() {
        throw Error("unexpected name read");
      }
    });
    apply(2);
    expect(container.querySelector("use")).toBe(use);
    expect(use.getAttributeNode("xlink:href")).toBe(attr);
  } finally {
    dispose();
  }
});

test("repairing an SVG prefix does not read an unchanged attribute's name getter", () => {
  const html = '<svg><use xml:lang="en" xlink:href="#a"></use></svg>';
  const { container, apply, dispose } = frameWithMarkup(html);
  try {
    apply(1);
    const use = container.querySelector("use")!;
    const lang = use.getAttributeNode("xml:lang")!;
    Object.defineProperty(lang, "name", {
      get() {
        throw Error("unexpected attribute read");
      }
    });
    const ns = "http://www.w3.org/1999/xlink";
    use.removeAttributeNS(ns, "href");
    use.setAttributeNS(ns, "other:href", "#a");
    apply(2);
    expect(use.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
    expect(use.getAttributeNode("xml:lang")).toBe(lang);
  } finally {
    dispose();
  }
});

test("claiming a link keeps a pending prefix repair on another decorated link", () => {
  const html = '<svg><a href="/one" xlink:href="#a"></a><a href="/two" xlink:href="#a"></a></svg>';
  const { container, apply, dispose } = frameWithMarkup(html);
  let unregister;
  try {
    apply(1);
    const [first, second] = container.querySelectorAll("a");
    const ns = "http://www.w3.org/1999/xlink";
    for (const el of [first, second]) {
      el.removeAttributeNS(ns, "href");
      el.setAttributeNS(ns, "other:href", "#a");
    }
    const claimed: Element[] = [];
    unregister = registerElementClaim(el => {
      claimed.push(el);
      if (el === first) second.setAttribute("aria-current", "page");
    });
    apply(2);
    expect(claimed).toEqual([first, second]);
    expect(second.getAttribute("aria-current")).toBe("page");
    expect(second.getAttributeNodeNS(ns, "href")?.name).toBe("xlink:href");
  } finally {
    unregister?.();
    dispose();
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

test.each(["getAttribute", "isEqualNode", "nodeType"])(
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
      input.value = "edited";
      apply(2);
      expect(container.querySelector("form")).toBe(form);
      expect(form.elements.namedItem(name)).toBe(input);
      expect(input.value).toBe("edited");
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

test.each([1, 2])(
  "a changed sibling preserves an unchanged form with %i nodeType controls",
  count => {
    const root = document.createElement("main");
    const frame = createFrame(root);
    const controls = '<input name="nodeType" value="initial">'.repeat(count);
    const apply = (version: number) =>
      frame.apply({
        version,
        r: {
          "": {
            kind: "html",
            value: `<i>${version}</i><form _key="entry">${controls}</form><b>${version}</b>`
          }
        }
      });
    try {
      apply(1);
      const form = root.querySelector("form")!;
      const fields = Array.from(form.querySelectorAll("input"));
      Object.defineProperty(form, "nodeType", { value: form.elements.namedItem("nodeType") });
      fields.forEach((field, i) => {
        field.value = "edit" + i;
      });
      apply(2);
      expect(root.querySelector("i")?.textContent).toBe("2");
      expect(root.querySelector("b")?.textContent).toBe("2");
      expect(root.querySelector("form")).toBe(form);
      fields.forEach((field, i) => {
        expect(form.children[i]).toBe(field);
        expect(field.value).toBe("edit" + i);
      });
    } finally {
      frame.dispose();
    }
  }
);

test("a frame updates template contents in a form with a nodeType control", () => {
  const root = document.createElement("main");
  const frame = createFrame(root);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<form><input name="nodeType"><template><b>${version}</b></template></form><i>${version}</i>`
        }
      }
    });
  try {
    apply(1);
    const form = root.querySelector("form")!;
    Object.defineProperty(form, "nodeType", { value: form.querySelector("input") });
    apply(2);
    expect(root.querySelector("template")?.content.textContent).toBe("2");
    expect(root.querySelector("i")?.textContent).toBe("2");
  } finally {
    frame.dispose();
  }
});

test("a frame restores a changed attribute prefix inside a form with a nodeType control", () => {
  const root = document.createElement("main");
  const frame = createFrame(root);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<form><input name="nodeType"><svg><use xlink:href="#a"></use></svg></form><i>${version}</i>`
        }
      }
    });
  try {
    apply(1);
    const form = root.querySelector("form")!;
    Object.defineProperty(form, "nodeType", { value: form.querySelector("input") });
    const use = form.querySelector("use")!;
    const ns = "http://www.w3.org/1999/xlink";
    use.removeAttributeNS(ns, "href");
    use.setAttributeNS(ns, "other:href", "#a");
    apply(2);
    const updated = root.querySelector("use")!;
    expect(updated.getAttribute("xlink:href")).toBe("#a");
    expect(updated.getAttribute("other:href")).toBeNull();
    expect(root.querySelector("i")?.textContent).toBe("2");
  } finally {
    frame.dispose();
  }
});

test("a frame applies a change to attribute order inside a form with a nodeType control", () => {
  class DatasetOrder extends HTMLElement {
    connectedCallback() {
      (this.shadowRoot ?? this.attachShadow({ mode: "open" })).textContent = Object.keys(
        this.dataset
      ).join(",");
    }
  }
  customElements.define("frame-form-dataset-order", DatasetOrder);
  const root = document.createElement("main");
  document.body.append(root);
  const frame = createFrame(root);
  const apply = (version: number, attrs: string) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<form><input name="nodeType"><frame-form-dataset-order ${attrs}></frame-form-dataset-order></form><i>${version}</i>`
        }
      }
    });
  try {
    apply(1, 'data-a="1" data-b="2"');
    const form = root.querySelector("form")!;
    Object.defineProperty(form, "nodeType", { value: form.querySelector("input") });
    const display = () => root.querySelector("frame-form-dataset-order")?.shadowRoot?.textContent;
    expect(display()).toBe("a,b");
    apply(2, 'data-b="2" data-a="1"');
    expect(display()).toBe("b,a");
    expect(root.querySelector("i")?.textContent).toBe("2");
  } finally {
    frame.dispose();
    root.remove();
  }
});

test("an unchanged form keeps its fields without invoking an attribute's namespace getter", () => {
  const root = document.createElement("main");
  const frame = createFrame(root);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<form><input name="nodeType"><span title="hello"></span></form><i>${version}</i>`
        }
      }
    });
  try {
    apply(1);
    const form = root.querySelector("form")!;
    const field = form.querySelector("input")!;
    Object.defineProperty(form, "nodeType", { value: field });
    Object.defineProperty(form.querySelector("span")!.getAttributeNode("title")!, "namespaceURI", {
      get() {
        throw Error("unexpected attribute read");
      }
    });
    field.value = "edited";
    apply(2);
    expect(root.querySelector("i")?.textContent).toBe("2");
    expect(root.querySelector("form")).toBe(form);
    expect(form.querySelector("input")).toBe(field);
    expect(field.value).toBe("edited");
  } finally {
    frame.dispose();
  }
});

test("retaining an unchanged form does not invoke its custom equality method", () => {
  const root = document.createElement("main");
  const frame = createFrame(root);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: { "": { kind: "html", value: `<form><input name="nodeType"></form><i>${version}</i>` } }
    });
  const proto = HTMLFormElement.prototype;
  const previous = Object.getOwnPropertyDescriptor(proto, "isEqualNode");
  try {
    apply(1);
    const form = root.querySelector("form")!;
    const field = form.querySelector("input")!;
    Object.defineProperty(form, "nodeType", { value: field });
    Object.defineProperty(proto, "isEqualNode", {
      configurable: true,
      value() {
        throw Error("unexpected form equality call");
      }
    });
    field.value = "edited";
    apply(2);
    expect(root.querySelector("i")?.textContent).toBe("2");
    expect(root.querySelector("form")).toBe(form);
    expect(form.querySelector("input")).toBe(field);
    expect(field.value).toBe("edited");
  } finally {
    if (previous) Object.defineProperty(proto, "isEqualNode", previous);
    else Reflect.deleteProperty(proto, "isEqualNode");
    frame.dispose();
  }
});

test.each([1, 2])("a frame updates children before %i named firstChild control(s)", count => {
  const container = document.createElement("div");
  const frame = createFrame(container);
  const controls = '<input name="firstChild">'.repeat(count);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: { "": { kind: "html", value: `<form><span>${version}</span>${controls}</form>` } }
    });
  try {
    apply(1);
    const form = container.querySelector("form")!;
    const label = form.querySelector("span")!;
    const inputs = Array.from(form.querySelectorAll("input"));
    Object.defineProperty(form, "firstChild", { value: form.elements.namedItem("firstChild") });
    inputs.forEach((input, i) => (input.value = `edit${i}`));
    apply(2);
    expect(container.querySelector("form")).toBe(form);
    expect(form.querySelectorAll("span")).toHaveLength(1);
    expect(form.querySelector("span")).toBe(label);
    expect(label.textContent).toBe("2");
    const updated = form.querySelectorAll("input");
    expect(updated).toHaveLength(count);
    inputs.forEach((input, i) => {
      expect(updated[i]).toBe(input);
      expect(input.value).toBe(`edit${i}`);
    });
  } finally {
    frame.dispose();
  }
});

test("a frame reads an own firstChild accessor on a form", () => {
  const container = document.createElement("div");
  const frame = createFrame(container);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: { "": { kind: "html", value: `<form><span>${version}</span></form>` } }
    });
  try {
    apply(1);
    const form = container.querySelector("form")!;
    const error = new Error("first child read");
    Object.defineProperty(form, "firstChild", {
      get() {
        throw error;
      }
    });
    expect(() => apply(2)).toThrow(error);
    expect(form.querySelector("span")?.textContent).toBe("1");
  } finally {
    frame.dispose();
  }
});

test("a frame uses the DOM child cursor without calling author-defined form collection methods", () => {
  class ContactForm extends HTMLFormElement {
    override get elements(): HTMLFormControlsCollection {
      throw new Error("unexpected elements read");
    }
  }
  customElements.define("x-frame-contact-cursor", ContactForm, { extends: "form" });
  const root = document.createElement("main");
  document.body.append(root);
  const frame = createFrame(root);
  const apply = (version: number) =>
    frame.apply({
      version,
      r: {
        "": {
          kind: "html",
          value: `<form is="x-frame-contact-cursor"><input name="firstChild"><span>${version}</span></form>`
        }
      }
    });
  try {
    apply(1);
    const form = root.querySelector("form")!;
    expect(form).toBeInstanceOf(ContactForm);
    const input = form.querySelector("input")!;
    const collection = Reflect.get(HTMLFormElement.prototype, "elements", form);
    Object.defineProperty(collection, "namedItem", {
      value() {
        throw new Error("unexpected namedItem call");
      }
    });
    Object.defineProperty(form, "firstChild", { value: input });
    input.value = "draft";
    apply(2);
    expect(root.querySelector("form")).toBe(form);
    expect(form.querySelector("span")?.textContent).toBe("2");
    expect(form.querySelector("input")).toBe(input);
    expect(input.value).toBe("draft");
  } finally {
    frame.dispose();
    root.remove();
  }
});

test.each(["insertBefore", "removeChild", "matches"])(
  "a retained form updates attributes and children with a control named %s",
  name => {
    const root = document.createElement("main");
    const frame = createFrame(root);
    const apply = (version: number, tail: boolean) =>
      frame.apply({
        version,
        r: {
          "": {
            kind: "html",
            value: `<form _key="row" class="v${version}"><input name="${name}"><span>${version}</span>${tail ? "<b>tail</b>" : ""}</form>`
          }
        }
      });
    try {
      apply(1, false);
      const form = root.querySelector("form")!;
      const field = form.querySelector("input")!;
      const label = form.querySelector("span")!;
      Object.defineProperty(form, name, { value: field });
      field.value = "edited";
      apply(2, true);
      expect(form.querySelector("b")?.textContent).toBe("tail");
      expect(label.textContent).toBe("2");
      apply(3, false);
      expect(root.querySelector("form")).toBe(form);
      expect(form.className).toBe("v3");
      expect(form.querySelector("b")).toBeNull();
      expect(form.querySelector("span")).toBe(label);
      expect(label.textContent).toBe("3");
      expect(form.querySelector("input")).toBe(field);
      expect(field.value).toBe("edited");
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

test.each([
  { name: "hasAttribute", count: 1, nested: false },
  { name: "nodeType", count: 1, nested: false },
  { name: "nodeType", count: 2, nested: false },
  { name: "nodeType", count: 1, nested: true }
])(
  "grafting into a form with $count $name controls respects ownership (nested: $nested)",
  ({ name, count, nested }) => {
    class Destination extends HTMLFormElement {
      connectedCallback() {
        Object.defineProperty(this, name, { value: this.elements.namedItem(name) });
      }
    }
    const tag = `x-slot-graft-${name.toLowerCase()}-${count}-${nested}`;
    customElements.define(tag, Destination, { extends: "form" });
    const root = document.createElement("main");
    document.body.append(root);
    const frame = createFrame(root);
    const slot = "<!--slot:contact:start--><!--slot:contact:end-->";
    const apply = (version: number, value: string) =>
      frame.apply({ version, r: { "": { kind: "html", value } } });
    try {
      apply(1, "<section>" + slot + "</section>");
      const source = root.firstElementChild!;
      const start = source.firstChild!,
        end = start.nextSibling;
      const field = document.createElement("textarea");
      field.value = "typed";
      source.insertBefore(field, end);
      const inputs = `<input name="${name}">`.repeat(count);
      apply(2, `<form is="${tag}"${nested ? ' data-fid="child"' : ""}>${inputs}${slot}</form>`);
      const form = root.querySelector("form")!;
      expect(form).toBeInstanceOf(Destination);
      expect(form.isConnected).toBe(true);
      expect(source.isConnected).toBe(false);
      const controls = form.querySelectorAll("input");
      expect(controls).toHaveLength(count);
      const targetStart = controls[count - 1].nextSibling;
      expect(targetStart?.nodeType).toBe(Node.COMMENT_NODE);
      expect(targetStart?.nodeValue).toBe("slot:contact:start");
      expect(targetStart === start).toBe(!nested);
      expect(field.parentNode).toBe(nested ? source : form);
      expect(start.nextSibling).toBe(field);
      expect(field.nextSibling).toBe(end);
      expect(field.value).toBe("typed");
    } finally {
      frame.dispose();
      root.remove();
    }
  }
);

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

test("an opaque custom element does not interrupt a sibling slot graft", () => {
  class Opaque extends HTMLElement {
    connectedCallback() {
      Object.defineProperty(this, "nodeType", { value: {} });
    }
    override get localName(): string {
      throw new Error("unexpected local name read");
    }
  }
  customElements.define("x-graft-opaque-kind", Opaque);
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
    apply(
      2,
      "<article><x-graft-opaque-kind></x-graft-opaque-kind><div>" + slot + "</div></article>"
    );
    const target = root.querySelector("article > div")!;
    expect(target.firstChild).toBe(start);
    expect(field.parentNode).toBe(target);
    expect(field.value).toBe("typed");
  } finally {
    frame.dispose();
    root.remove();
  }
});

test.each([
  ["http://www.w3.org/1999/xhtml", "form", true],
  ["http://www.w3.org/1999/xhtml", "h:form", true],
  ["urn:example:forms", "form", false]
] as const)("grafting respects the namespace of an XML form (%s, %s)", (ns, name, moves) => {
  const xml = document.implementation.createDocument(ns, name);
  const form = xml.documentElement;
  const input = xml.createElementNS(ns, "input");
  input.setAttribute("name", "nodeType");
  const slot = () => [xml.createComment("slot:a:start"), xml.createComment("slot:a:end")];
  const incoming = slot();
  form.append(input, ...incoming);
  Object.defineProperty(form, "nodeType", { value: input });
  const source = xml.createDocumentFragment();
  const [start, end] = slot();
  const field = document.createElement("textarea");
  field.value = "draft";
  source.append(start, field, end);
  const ranges = new Map([["a", source]]);
  graft([form], ranges);
  expect(input.nextSibling).toBe(moves ? start : incoming[0]);
  expect(field.parentNode).toBe(moves ? form : source);
  expect(start.nextSibling).toBe(field);
  expect(field.nextSibling).toBe(end);
  expect(field.value).toBe("draft");
  expect(ranges.has("a")).toBe(!moves);
});
