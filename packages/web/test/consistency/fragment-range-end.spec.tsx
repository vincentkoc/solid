/** @vitest-environment jsdom */
import { expect, it } from "vitest";
import { sharedConfig } from "solid-js/internal";
import { hydrate } from "@solidjs/web";
import { bootPage } from "./support.js";

it("preserves the live region until a fragment's closing marker is available", async () => {
  const page = bootPage(
    '<main><template id="pl-x"></template><i>waiting</i><button>keep</button></main>'
  );
  const main = page.container.querySelector("main")!;
  const fallback = main.querySelector("i")!;
  const keep = main.querySelector("button")!;
  try {
    expect(page.revealFragment("x", "<b>ready</b>", false)).toBe(0);
    expect(fallback.parentNode).toBe(main);
    expect(keep.parentNode).toBe(main);
    main.insertBefore(document.createComment("pl-x"), keep);
    (globalThis as any).$dfd();
    expect(main.textContent).toBe("readykeep");
    expect(main.lastChild).toBe(keep);
  } finally {
    await page.cleanup();
  }
});

it("leaves unrelated siblings in place when disposing an incomplete fragment range", async () => {
  const page = bootPage(
    '<main><template id="pl-x"></template><i>waiting</i><button>keep</button></main>'
  );
  const main = page.container.querySelector("main")!;
  const keep = main.querySelector("button")!;
  const root = document.createElement("div");
  page.container.append(root);
  const stop = hydrate(() => undefined, root);
  try {
    sharedConfig.cleanupFragment!("x");
    expect(keep.parentNode).toBe(main);
    main.insertBefore(document.createComment("pl-x"), keep);
    sharedConfig.cleanupFragment!("x");
    expect(main.childNodes).toHaveLength(1);
    expect(main.firstChild).toBe(keep);
  } finally {
    stop();
    await page.cleanup();
  }
});

it.each(["remove", "elsewhere", "after sibling"] as const)(
  "lands at the original range when a disconnect callback moves its end (%s)",
  async mutation => {
    const tag = "x-disconnect-" + mutation.replace(" ", "-");
    let mutate: () => void;
    customElements.define(
      tag,
      class extends HTMLElement {
        disconnectedCallback() {
          mutate();
        }
      }
    );
    const page = bootPage(
      '<main><template id="pl-x"></template><' +
        tag +
        "></" +
        tag +
        '><i>old</i><!--pl-x--><button>keep</button></main><aside></aside><template id="x"><b>ready</b></template>'
    );
    const main = page.container.querySelector("main")!;
    const keep = main.querySelector("button")!;
    const end = keep.previousSibling!;
    const elsewhere = page.container.querySelector("aside")!;
    mutate = () => {
      if (mutation === "remove") end.remove();
      else (mutation === "elsewhere" ? elsewhere : main).append(end);
    };
    try {
      expect((globalThis as any).$dfr("x")).toBe(1);
      expect(main.textContent).toBe("readykeep");
      expect(main.querySelector("button")).toBe(keep);
      expect(elsewhere.textContent).toBe("");
    } finally {
      await page.cleanup();
    }
  }
);

it("keeps streamed content in its original parent when disconnection detaches the whole region", async () => {
  customElements.define(
    "x-detach-region",
    class extends HTMLElement {
      disconnectedCallback() {
        main.remove();
      }
    }
  );
  const page = bootPage(
    '<form><input name="insertBefore"><b>first</b><template id="pl-x"></template><x-detach-region></x-detach-region><!--pl-x--><i>last</i></form><button>keep</button><template id="x"><b>ready</b></template>'
  );
  const main = page.container.querySelector("form")!;
  Object.defineProperty(main, "insertBefore", { value: main.elements.namedItem("insertBefore") });
  const keep = page.container.querySelector("button")!;
  try {
    expect((globalThis as any).$dfr("x")).toBe(1);
    expect(main.isConnected).toBe(false);
    expect(main.textContent).toBe("firstreadylast");
    expect(page.container.textContent).toBe("keep");
    expect(page.container.querySelector("button")).toBe(keep);
  } finally {
    await page.cleanup();
  }
});

it.each(["prepend", "before end", "after end", "detach then insert"] as const)(
  "retains sibling order when a disconnect callback inserts at %s",
  async position => {
    const tag = "x-insert-" + position.split(" ").join("-");
    let insert: () => void;
    customElements.define(
      tag,
      class extends HTMLElement {
        disconnectedCallback() {
          insert();
        }
      }
    );
    const page = bootPage(
      `<main><template id="pl-x"></template><${tag}></${tag}><!--pl-x--><button>keep</button></main><template id="x"><b>ready</b></template>`
    );
    const main = page.container.querySelector("main")!;
    const keep = main.querySelector("button")!;
    const end = keep.previousSibling as Comment;
    const added = document.createElement("i");
    const ready = page.container.querySelector<HTMLTemplateElement>("#x")!.content.firstChild!;
    insert = () => {
      if (position === "detach then insert") main.remove();
      if (position === "prepend") main.prepend(added);
      else if (position === "before end") end.before(added);
      else end.after(added);
    };
    try {
      expect((globalThis as any).$dfr("x")).toBe(1);
      expect([...main.childNodes]).toEqual(
        position === "after end" || position === "detach then insert"
          ? [ready, added, keep]
          : [added, ready, keep]
      );
    } finally {
      await page.cleanup();
    }
  }
);
