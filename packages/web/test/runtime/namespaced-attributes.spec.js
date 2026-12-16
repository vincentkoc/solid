import { expect, test } from "vitest";
import { assign, setAttributeNS } from "../../src/client.js";

const xlink = "http://www.w3.org/1999/xlink";

test("spread attributes use the declared namespace prefix", () => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", "use");
  const previous = {};
  assign(
    el,
    { "xlink:href": "#target", "item:href": "#plain", "prop:label": "icon" },
    false,
    previous
  );
  expect(el.getAttributeNS(xlink, "href")).toBe("#target");
  expect(el.getAttributeNS(null, "item:href")).toBe("#plain");
  expect(el.label).toBe("icon");
  assign(el, {}, false, previous);
  expect(el.hasAttributeNS(xlink, "href")).toBe(false);
  expect(el.hasAttribute("item:href")).toBe(false);
});

test.each(["href", "xlink:href", "nested:xlink:href"])(
  "removes the local part of %s from the supplied namespace",
  name => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", "use");
    el.setAttribute("href", "#plain");
    el.setAttributeNS(xlink, "xlink:href", "#target");
    setAttributeNS(el, xlink, name, null);
    expect(el.getAttributeNS(xlink, "href")).toBeNull();
    expect(el.getAttribute("href")).toBe("#plain");
  }
);
