/**
 * @jsxImportSource @solidjs/web
 * @vitest-environment jsdom
 */
import { createMemo, flush, Loading, Reveal } from "solid-js";
import { expect, it } from "vitest";
import { render } from "../src/index.js";

it.each([false, true])(
  "holds ready grandchildren behind the outer frontier (collapsed: %s)",
  async collapsed => {
    let answer!: (value: string) => void;
    const pending = new Promise<string>(resolve => (answer = resolve));
    const el = document.createElement("div");
    const dispose = render(() => {
      const a = createMemo(() => pending);
      return (
        <Reveal collapsed={collapsed}>
          <Loading fallback="a?">{a()}</Loading>
          <Reveal>
            <Loading fallback="b?">B</Loading>
            <Reveal order="together">
              <Loading fallback="c?">C</Loading>
            </Reveal>
          </Reveal>
        </Reveal>
      );
    }, el);
    try {
      flush();
      expect(el.textContent).toBe(collapsed ? "a?" : "a?b?c?");
      answer("A");
      await pending;
      flush();
      expect(el.textContent).toBe("ABC");
    } finally {
      dispose();
    }
  }
);
