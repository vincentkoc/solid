/** @jsxImportSource @solidjs/web */
// @ts-expect-error jsdom ships no types; used only to parse the rendered document
import { JSDOM } from "jsdom";
import { createContext, createMemo, Errored } from "solid-js";
import { Loading, renderToStream, Reveal, useHead } from "@solidjs/web";
import { expect, it } from "vitest";

const transports = ["pipe", "pipeTo"] as const;

function consume(
  stream: ReturnType<typeof renderToStream>,
  method: (typeof transports)[number],
  write: (chunk: string) => void
) {
  if (method === "pipe") return new Promise<void>(end => stream.pipe({ write, end }));
  const decoder = new TextDecoder();
  return stream.pipeTo(new WritableStream({ write: bytes => write(decoder.decode(bytes)) }));
}

it.each(transports)(
  "keeps a tail that resolves before the shell behind its frontier (%s)",
  async method => {
    const { promise: head, resolve: releaseHead } = Promise.withResolvers<void>();
    const { promise: shell, resolve: writeShell } = Promise.withResolvers<void>();
    const chunks: string[] = [];
    const stream = renderToStream(() => {
      const a = createMemo(() => head.then(() => "A"));
      const b = createMemo(() => Promise.resolve("B"));
      return (
        <main>
          <Reveal>
            <Loading fallback={<i data-slot="a?" />}>
              <b data-slot="A">{a()}</b>
            </Loading>
            <Loading fallback={<i data-slot="b?" />}>
              <b data-slot="B">{b()}</b>
            </Loading>
          </Reveal>
        </main>
      );
    });
    const done = consume(stream, method, chunk => {
      chunks.push(chunk);
      writeShell();
    });
    try {
      await shell;
      const doc: DocumentFragment = JSDOM.fragment(chunks.join(""));
      expect(
        Array.from(doc.querySelectorAll("main [data-slot]"), n => n.getAttribute("data-slot"))
      ).toEqual(["a?", "b?"]);
    } finally {
      releaseHead();
      await done;
    }
    const full = chunks.join("");
    const doc: DocumentFragment = JSDOM.fragment(full);
    const payload = Array.from(doc.querySelectorAll("template[id]")).find(t =>
      (t as HTMLTemplateElement).content.querySelector('[data-slot="B"]')
    );
    expect(payload).toBeDefined();
    expect(full).toContain('$dfj(["' + payload!.id + '"])');
  }
);

it.each(transports)("ends %s when a held fragment fails at shell handoff", async method => {
  const { promise: head, resolve: resolveHead } = Promise.withResolvers<void>();
  const abort = new AbortController();
  const errors: unknown[] = [];
  const stream = renderToStream(
    () => {
      const a = createMemo(() => head.then(() => "A"));
      const b = createMemo(() => Promise.resolve("B"));
      function Tail() {
        const value = b();
        useHead({ tag: "title", props: { children: 123n } });
        return value;
      }
      return (
        <Reveal>
          <Loading fallback="a?">{a()}</Loading>
          <Loading fallback="b?">
            <Tail />
          </Loading>
        </Reveal>
      );
    },
    {
      signal: abort.signal,
      onError(error, info) {
        if (info.handling === "failed") errors.push(error);
      }
    }
  );
  const timeout = setTimeout(() => abort.abort(), 1500);
  try {
    await consume(stream, method, () => resolveHead());
    expect(abort.signal.aborted).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
  } finally {
    clearTimeout(timeout);
    resolveHead();
    abort.abort();
  }
});

it.each([
  ["pipe", true],
  ["pipe", false],
  ["pipeTo", true],
  ["pipeTo", false]
] as const)(
  "updates the held tail on a page retry (%s, replacement: %s)",
  async (method, replacement) => {
    const { promise: root, resolve: releaseRoot } = Promise.withResolvers<void>();
    const { promise: front, resolve: releaseFront } = Promise.withResolvers<void>();
    const { promise: tail, resolve: releaseTail } = Promise.withResolvers<void>();
    const { promise: shell, resolve: writeShell } = Promise.withResolvers<void>();
    const Context = createContext<boolean>();
    const chunks: string[] = [];
    let pages = 0;
    const stream = renderToStream(() => {
      const sibling = createMemo(() => root.then(() => "root"));
      const readFront = createMemo(() => front.then(() => "front"));
      const first = createMemo(() => Promise.resolve("first tail"));
      const second = createMemo(() => tail.then(() => "second tail"));
      function Page() {
        const original = ++pages === 1;
        if (!original && !replacement) return "gone";
        const readTail = original ? first : second;
        return (
          <Reveal>
            <Loading fallback="front?">{readFront()}</Loading>
            <Loading fallback="tail?">
              {original ? "abandoned body " : ""}
              {readTail()}
            </Loading>
          </Reveal>
        );
      }
      return (
        <Context value={true}>
          {[
            <Errored fallback="error">
              <Page />
            </Errored>,
            () => sibling()
          ]}
        </Context>
      );
    });
    const done = consume(stream, method, chunk => {
      chunks.push(chunk);
      writeShell();
    });
    let tailKey: string | undefined;
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      releaseRoot();
      await shell;
      tailKey = /<template id="pl-(\w+)"><\/template>tail\?/.exec(chunks.join(""))?.[1];
      if (replacement) expect(tailKey).toBeDefined();
      else expect(chunks[0]).toContain("gone");
      expect(pages).toBeGreaterThan(1);
    } finally {
      releaseRoot();
      releaseTail();
      releaseFront();
      await done;
    }
    const response = chunks.join("");
    expect(response).not.toContain("abandoned body");
    if (!replacement) return;
    const doc: DocumentFragment = JSDOM.fragment(response);
    const payloads = doc.querySelectorAll(`template[id="${tailKey}"]`);
    expect(Array.from(payloads, t => (t as HTMLTemplateElement).content.textContent)).toEqual([
      "second tail"
    ]);
  }
);
