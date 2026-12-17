/** @vitest-environment node */
import { expect, test } from "vitest";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { createFrame } from "../../frames/src/frame-client.js";

test("adoption finds a form slot with only a DOM document supplied", () => {
  const window = new JSDOM(
    "<main><form><input name=hasAttribute><!--slot:contact:start--><textarea></textarea><!--slot:contact:end--></form></main>"
  ).window;
  try {
    const root: HTMLElement = window.document.querySelector("main");
    const form = root.querySelector("form")!;
    Object.defineProperty(form, "hasAttribute", { value: form.querySelector("input") });
    const field = form.querySelector("textarea")!;
    field.value = "typed";
    const existing: ChildNode[] = [];
    const frame = createFrame(root, {
      adopt: true,
      slots: { contact: (_, ctx) => existing.push(...ctx.existing) }
    });
    try {
      expect(existing).toHaveLength(1);
      expect(existing[0]).toBe(field);
      expect(field.value).toBe("typed");
    } finally {
      frame.dispose();
    }
  } finally {
    window.close();
  }
});
