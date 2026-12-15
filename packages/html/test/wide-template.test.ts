import { expect, it, vi } from "vitest";

it("builds and clones a flat template when append exceeds the host argument limit", async () => {
  const width = 4097;
  const append = Element.prototype.append;
  let failures = 0;
  const host = vi.spyOn(Element.prototype, "append").mockImplementation(function (
    this: Element,
    ...children
  ) {
    if (children.length >= width) {
      failures++;
      throw new RangeError("too many arguments");
    }
    return Reflect.apply(append, this, children);
  });
  try {
    const { default: html } = await import("../src/tagged-jsx.js");
    const markup = "<div><b/>" + "<br/>".repeat(width - 2) + "<i/></div>";
    const strings = Object.assign([markup], { raw: [markup] });
    for (let pass = 0; pass < 2; pass++) {
      const view = html(strings) as Element;
      expect(view.childElementCount).toBe(width);
      expect(view.firstElementChild!.localName).toBe("b");
      expect(view.lastElementChild!.localName).toBe("i");
    }
    expect(failures).toBe(1);
  } finally {
    host.mockRestore();
  }
});
