/** @jsxImportSource @solidjs/web */
/** @vitest-environment jsdom */
import { expect, it, vi } from "vitest";
import { createMemo, createSignal, flush, Loading, onCleanup, Reveal } from "solid-js";
import { hydrate } from "@solidjs/web";
import { createLoadingBoundary } from "solid-js/internal";
import { bootPage, quiesce, serovalPromise } from "./support.js";

it.each(["before promotion", "after promotion", "disposed", "content in the same task"])(
  "claims the fallback when it is visible (%s)",
  async timing => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const a = serovalPromise<string>(),
      b = serovalPromise<string>();
    const page = bootPage(
      '<main _hk=2><template id="pl-30"></template><i _hk=300>A?</i><!--pl-30-->' +
        '<template id="pl-31"><button _hk=310>wait</button></template><!--pl-31--></main>',
      { records: { "0": a.promise, "1": b.promise } }
    );
    page.declareFragment("30");
    page.declareFragment("31");
    const click = vi.fn(),
      cleanup = vi.fn();
    const [switched, setSwitched] = createSignal(false);
    let mounts = 0;
    const fallback = () => {
      mounts++;
      onCleanup(cleanup);
      return switched() ? <em>switched</em> : <button onClick={click}>wait</button>;
    };
    const mount = () =>
      hydrate(() => {
        const front = createMemo(() => a.promise);
        const tail = createMemo(() => b.promise);
        return (
          <main>
            <Reveal collapsed>
              <Loading fallback={<i>A?</i>}>
                <b>{front()}</b>
              </Loading>
              <Loading fallback={fallback()}>
                <button onClick={click}>{tail()}</button>
              </Loading>
            </Reveal>
          </main>
        );
      }, page.container);
    const landTail = () => {
      b.settle("B");
      page.revealFragment("31", "<button _hk=31000>B</button>");
    };
    let stop: (() => void) | undefined;
    try {
      if (timing !== "after promotion") stop = mount();
      await quiesce();
      expect(page.container.querySelector("main button")).toBeNull();
      expect(mounts).toBe(0);
      if (timing === "disposed") {
        const main = page.container.querySelector("main")!;
        stop!();
        stop = undefined;
        page.container.append(main);
      }
      a.settle("A");
      page.revealFragment("30", "<b _hk=30000>A</b>");
      page.revealFallback("31");
      if (timing === "disposed") {
        await quiesce();
        expect(mounts).toBe(0);
        return;
      }
      const promoted = page.container.querySelector<HTMLButtonElement>("main button")!;
      expect(promoted.getAttribute("_hk")).toBe("310");
      if (timing === "after promotion") stop = mount();
      if (timing === "content in the same task") landTail();
      else {
        await quiesce();
        expect(page.container.querySelector("main button")).toBe(promoted);
        expect(mounts).toBe(1);
        promoted.click();
        expect(click).toHaveBeenCalledTimes(1);
        setSwitched(true);
        flush();
        expect(page.container.querySelector("main em")?.textContent).toBe("switched");
        landTail();
      }
      await quiesce();
      const buttons = page.container.querySelectorAll<HTMLButtonElement>("main button");
      expect(buttons).toHaveLength(1);
      const content = buttons[0];
      if (timing !== "content in the same task") expect(content.getAttribute("_hk")).toBe("31000");
      expect(content.textContent).toBe("B");
      content.click();
      expect(click).toHaveBeenCalledTimes(timing === "content in the same task" ? 1 : 2);
      expect(cleanup).toHaveBeenCalledTimes(timing === "content in the same task" ? 0 : 2);
    } finally {
      stop?.();
      await page.cleanup();
    }
  }
);

it.each([false, true])(
  "returns the fallback value from a renderer read (function: %s)",
  async asFunction => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const page = bootPage('<template id="pl-0"></template><button _hk=00>wait</button><!--pl-0-->');
    page.declareFragment("0");
    const button = page.container.querySelector("button")!;
    const appValue = () => button;
    let read!: () => unknown;
    const stop = hydrate(() => {
      read = createLoadingBoundary(
        () => 1,
        () => (asFunction ? appValue : <button>wait</button>)
      );
      return undefined;
    }, page.container);
    try {
      expect(read()).toBe(asFunction ? appValue : button);
    } finally {
      stop();
      await page.cleanup();
    }
  }
);
