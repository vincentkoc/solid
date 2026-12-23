/** @vitest-environment jsdom */
import { expect, it } from "vitest";
import { action, createMemo, createRenderEffect, createSignal, flush } from "solid-js";
import { createErrorBoundary } from "solid-js/internal";
import { render } from "../src/index.js";

it("keeps the errored child detached when only the fallback label's action settles", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const child = document.createElement("span");
  const sourceGate = Promise.withResolvers<void>();
  const labelGate = Promise.withResolvers<void>();
  const [input, setInput] = createSignal(0);
  const [label, setLabel] = createSignal(0);
  const reason = new Error("reader failed");
  const stop = render(() => {
    const value = createMemo(() => {
      const n = input();
      if (n === 1) throw reason;
      return n;
    });
    return createErrorBoundary(
      () => {
        createRenderEffect(value, n => {
          child.textContent = `value ${n}`;
        });
        return child;
      },
      error => {
        expect(error()).toBe(reason);
        return `error ${label()}`;
      }
    );
  }, host);
  let sourceRun: Promise<unknown> | undefined;
  let labelRun: Promise<unknown> | undefined;
  try {
    flush();
    expect(host.firstChild).toBe(child);
    expect(host.textContent).toBe("value 0");
    setInput(1);
    flush();
    expect(host.textContent).toBe("error 0");
    sourceRun = action(function* () {
      setInput(2);
      yield sourceGate.promise;
    })();
    flush();
    await new Promise(resolve => setTimeout(resolve, 0));
    flush();
    labelRun = action(function* () {
      setLabel(1);
      yield labelGate.promise;
    })();
    flush();
    await new Promise(resolve => setTimeout(resolve, 0));
    flush();
    labelGate.resolve();
    await labelRun;
    flush();
    expect(child.isConnected).toBe(false);
    expect(host.textContent).toMatch(/^error [01]$/);
    sourceGate.resolve();
    await sourceRun;
    flush();
    expect(host.firstChild).toBe(child);
    expect(host.textContent).toBe("value 2");
  } finally {
    sourceGate.resolve();
    labelGate.resolve();
    try {
      await Promise.allSettled([sourceRun, labelRun]);
    } finally {
      stop();
      host.remove();
    }
  }
});
