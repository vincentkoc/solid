/**
 * @vitest-environment jsdom
 */

const fs = require("fs");
const path = require("path");
const { TextDecoder, TextEncoder } = require("util");

const environmentEncoding = {
  TextEncoder: globalThis.TextEncoder,
  TextDecoder: globalThis.TextDecoder,
  Uint8Array: globalThis.Uint8Array
};
globalThis.TextEncoder = TextEncoder;
globalThis.TextDecoder = TextDecoder;
globalThis.Uint8Array = new TextEncoder().encode("").constructor;
const { build } = require("esbuild");
const { compileBabel, compileOxc } = require("./parity/harness");

const compilerDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(compilerDir, "../..");
const workspaceSourceRoots = ["solid", "web", "signals"].map(
  name => path.join(repoRoot, "packages", name, "src") + path.sep
);
const aliases = new Map([
  ["@solidjs/web", path.join(repoRoot, "packages/web/src/index.ts")],
  ["solid-js", path.join(repoRoot, "packages/solid/src/index.ts")],
  ["solid-js/internal", path.join(repoRoot, "packages/solid/src/internal.ts")],
  ["@solidjs/signals", path.join(repoRoot, "packages/signals/src/index.ts")]
]);

const source = `
import { render } from "@solidjs/web";

const views = {
  selectValue: () => (
    <div>
      <span />
      <select value="b">
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
    </div>
  ),
  optionSelected: () => (
    <select>
      <option value="a">A</option>
      <option value="b" selected defaultSelected>B</option>
    </select>
  ),
  inputValue: () => (
    <div>
      <input value="a" />
      <input value="x" defaultValue="y" />
    </div>
  ),
  inputChecked: () => (
    <div>
      <input type="checkbox" />
      <input type="checkbox" checked defaultChecked />
    </div>
  ),
  videoMuted: () => (
    <div>
      <span />
      <video muted defaultMuted />
    </div>
  )
};

export function mount(root, view) {
  return render(views[view], root);
}
`;

const styleSource = `
import { render } from "@solidjs/web";

export function mount(root) {
  return render(
    () => (
      <div>
        <span />
        <p style="color: red" />
      </div>
    ),
    root
  );
}
`;

async function loadModule(code) {
  const result = await build({
    stdin: { contents: code, resolveDir: compilerDir, sourcefile: "static-runtime-props.js" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    minifySyntax: true,
    write: false,
    define: { __DEV__: "false", __OBSERVE__: "false", __TEST__: "false" },
    plugins: [
      {
        name: "workspace-runtime-sources",
        setup(esbuild) {
          esbuild.onResolve(
            { filter: /^(?:@solidjs\/web|solid-js(?:\/internal)?|@solidjs\/signals)$/ },
            args => ({ path: aliases.get(args.path) })
          );
          esbuild.onLoad({ filter: /\.ts$/ }, args => {
            if (!workspaceSourceRoots.some(root => args.path.startsWith(root))) return;
            return {
              contents: fs
                .readFileSync(args.path, "utf8")
                .replaceAll('"_SOLID_DEV_"', "false")
                .replaceAll('"_SOLID_OBSERVE_"', "false"),
              loader: "ts"
            };
          });
        }
      }
    ]
  });
  delete globalThis.Solid$$;
  const mod = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(
    require,
    mod,
    mod.exports
  );
  return mod.exports;
}

function compile(compiler, hydratable, code = source, extra = {}) {
  const options = { moduleName: "@solidjs/web", generate: "dom", hydratable, ...extra };
  return compiler === "babel"
    ? compileBabel(code, options, "static-runtime-props.jsx")
    : compileOxc(code, "static-runtime-props", options);
}

afterEach(() => {
  document.body.textContent = "";
  delete globalThis.Solid$$;
});

afterAll(() => {
  Object.assign(globalThis, environmentEncoding);
});

describe.each(["babel", "oxc"])("%s", compiler => {
  test.each(["dom", "ssr", "universal"])(
    "%s preserves __proto__ as an own component prop",
    async generate => {
      const source = `
      export function collect(Probe, value, read) {
        return [
          <Probe __proto__="given" />, <Probe __proto__={null} />,
          <Probe __proto__={value} />, <Probe __proto__={{ data: 1 }} />,
          <Probe __proto__={read()} />
        ];
      }
    `;
      const runtime = await loadModule(compile(compiler, false, source, { generate }));
      const supplied = { inherited: true };
      const read = vi.fn(() => supplied);
      const props = runtime.collect(p => p, supplied, read);
      expect(read).not.toHaveBeenCalled();
      for (const p of props) {
        expect(Object.getPrototypeOf(p)).toBe(Object.prototype);
        expect(Object.keys(p)).toEqual(["__proto__"]);
      }
      expect(props.map(p => p.__proto__)).toEqual(["given", null, supplied, { data: 1 }, supplied]);
      expect(props[2].__proto__).toBe(supplied);
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  test.runIf(compiler === "oxc")(
    "a shadowed style getter stays unread beside a literal CSS priority",
    async () => {
      const source = `export const view = hit => <i style={{
      get color() { hit(); return "red"; }, color: "green", "background-color": "blue !important"
    }} />;`;
      const hit = vi.fn();
      const { view } = await loadModule(compile(compiler, false, source));
      const { style } = view(hit);
      expect(style.color).toBe("green");
      expect(style.backgroundColor).toBe("blue");
      expect(style.getPropertyPriority("background-color")).toBe("important");
      expect(hit).not.toHaveBeenCalled();
    }
  );

  test("lowercases Unicode in direct and delegated custom event names", async () => {
    const source = `
      import { render } from "@solidjs/web";
      export const mount = (root, hit) =>
        render(() => <button prop:label-text="ready" onXÉ={hit}
          onXİ-event={event => hit(event)} onXΟΣ-event={[(_, event) => hit(event), 1]} />, root);
    `;
    const names = ["XÉ", "Xİ-event", "XΟΣ-event"];
    const lower = names.map(name => name.toLowerCase());
    const runtime = await loadModule(
      compile(compiler, false, source, { delegatedEvents: lower.slice(1) })
    );
    const root = document.createElement("div");
    document.body.appendChild(root);
    const received = [];
    const dispose = runtime.mount(root, event => received.push(event.type));
    try {
      expect(root.firstChild["label-text"]).toBe("ready");
      for (const name of [...lower, ...names])
        root.firstChild.dispatchEvent(new CustomEvent(name, { bubbles: true }));
      expect(received).toEqual(lower);
    } finally {
      dispose();
    }
  });

  test("refs reach the elements in nested template contents", async () => {
    const source = `
      export const seen = {};
      export const view = () => <main>
        <template ref={el => seen.outer = el}>
          <b /><teMplate><i ref={el => seen.inner = el}/></teMplate>
          <span ref={el => seen.last = el}/>
        </template>
        <i ref={el => seen.sibling = el}/>
        <svg><template><g ref={el => seen.foreign = el}/></template></svg>
      </main>;`;
    const { seen, view } = await loadModule(compile(compiler, false, source));
    const [outer, sibling, svg] = view().children;
    const [, inner, last] = outer.content.children;
    expect(seen.outer).toBe(outer);
    expect(seen.inner).toBe(inner.content.firstElementChild);
    expect(seen.last).toBe(last);
    expect(seen.sibling).toBe(sibling);
    expect(seen.foreign).toBe(svg.firstElementChild.firstElementChild);
  });

  test("a mixed-case XHTML element keeps its own children", async () => {
    const { JSDOM } = require("jsdom");
    const xml = new JSDOM('<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>', {
      contentType: "application/xhtml+xml",
      url: "https://example.test/"
    });
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(xml.window.HTMLUnknownElement.prototype, "content", {
      get() {
        throw new Error("unexpected template content read");
      }
    });
    try {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: xml.window.document
      });
      const source = "export const view = visit => <teMplate><i ref={visit}></i></teMplate>";
      const { view } = await loadModule(
        compile(compiler, false, source, {
          omitLastClosingTag: false,
          omitNestedClosingTags: false
        })
      );
      const visit = vi.fn();
      const root = view(visit);
      expect(root.localName).toBe("teMplate");
      expect(visit).toHaveBeenCalledOnce();
      expect(visit.mock.calls[0][0]).toBe(root.firstChild);
      expect(root.firstChild.localName).toBe("i");
    } finally {
      Object.defineProperty(globalThis, "document", descriptor);
      xml.window.close();
    }
  });

  test("direct template children update inside the content fragment", async () => {
    const source = `
      import { createSignal, createRoot, flush } from "solid-js";
      export function view() {
        return createRoot(dispose => {
          const [label, setLabel] = createSignal("first");
          const root = <template><i />{label()}<b /></template>;
          return { root, update: value => { setLabel(value); flush(); }, dispose };
        });
      }`;
    const { view } = await loadModule(compile(compiler, false, source));
    const { root, update, dispose } = view();
    try {
      const [first, last] = root.content.children;
      function expectSlot(value) {
        expect(root.content.firstChild).toBe(first);
        expect(root.content.lastChild).toBe(last);
        expect(root.content.textContent).toBe(value);
      }
      expectSlot("first");
      for (const value of ["second", "", "third"]) {
        update(value);
        expectSlot(value);
      }
      expect(root.childNodes).toHaveLength(0);
    } finally {
      dispose();
    }
  });

  describe.each([false, true])("hydratable=%s", hydratable => {
    let runtime;
    beforeAll(async () => {
      runtime = await loadModule(compile(compiler, hydratable));
    });

    function mount(view) {
      const root = document.createElement("div");
      document.body.appendChild(root);
      const dispose = runtime.mount(root, view);
      return { root, dispose };
    }

    test.each([true, false])(
      "style accessors retain their receiver with inlineStyles=%s",
      async inlineStyles => {
        const source = `
        import { render } from "@solidjs/web";
        import { flush } from "solid-js";
        export function mount(root, read, write) {
          const dispose = render(() => <i style={{
            get "--base"() { return "red"; },
            get color() { return read(this["--base"]); },
            set ignored(value) { write(value); }
          }} />, root);
          flush();
          return dispose;
        }`;
        const { mount } = await loadModule(compile(compiler, hydratable, source, { inlineStyles }));
        const root = document.createElement("div");
        const read = vi.fn(value => value);
        const write = vi.fn();
        const dispose = mount(root, read, write);
        try {
          const { style } = root.firstElementChild;
          expect(read.mock.calls).toEqual([["red"]]);
          expect(style.color).toBe("red");
          expect(style.getPropertyValue("--base")).toBe("red");
          expect(write).not.toHaveBeenCalled();
        } finally {
          dispose();
        }
      }
    );

    test.each([false, true])(
      "omits repeated frame keys from a client element with spread=%s",
      async spread => {
        const attrs = spread ? "{...p.attrs}" : "";
        const source = `export const view = p => <i $key={p.frame(0)} ${attrs} title="label"
        $key={p.frame(1)} data-name={p.name()} $key={p.frame(2)} />;`;
        const { view } = await loadModule(compile(compiler, hydratable, source));
        const frame = vi.fn(() => {
          throw new Error("client evaluated a frame key");
        });
        const node = view({ attrs: {}, frame, name: () => "kept" });
        expect(node.title).toBe("label");
        expect(node.getAttribute("data-name")).toBe("kept");
        expect(node.hasAttribute("$key")).toBe(false);
        expect(node.hasAttribute("_key")).toBe(false);
        expect(frame).not.toHaveBeenCalled();
      }
    );

    test.each([
      ["=", "old", "new", "new"],
      ["+=", "first", "last", "firstlast"],
      ["||=", "keep", "ignored", "keep"],
      ["??=", null, "fallback", "fallback"]
    ])("preserves %s assignments in style values", async (operator, initial, next, expected) => {
      const code = `export const view = (value, next) => {
        const el = <i style={{ "--result": value ${operator} next }} />;
        return [el, value];
      };`;
      const { view } = await loadModule(compile(compiler, hydratable, code));
      const [el, value] = view(initial, next);
      expect(value).toBe(expected);
      expect(el.style.getPropertyValue("--result")).toBe(expected);
    });

    test("assigns hyphenated DOM properties by their exact names", async () => {
      const source = `
        import { createSignal, flush } from "solid-js";
        import { render } from "@solidjs/web";

        export function mount(host, initial) {
          const [value, setValue] = createSignal(initial);
          const dispose = render(() => <i prop:static-name="kept" prop:live-name={value()} />, host);
          return { dispose, update(next) { setValue(next); flush(); } };
        }
      `;
      const { mount } = await loadModule(compile(compiler, hydratable, source));
      const host = document.createElement("div");
      const initial = {},
        next = {};
      const { dispose, update } = mount(host, initial);
      try {
        const node = host.firstChild;
        expect(node["static-name"]).toBe("kept");
        expect(node["live-name"]).toBe(initial);
        expect(node.hasAttribute("static-name")).toBe(false);
        expect(node.hasAttribute("live-name")).toBe(false);
        update(next);
        expect(host.firstChild).toBe(node);
        expect(node["live-name"]).toBe(next);
      } finally {
        dispose();
      }
    });

    test.each(["left\tright", "left\nright", "left\fright", "2\r3"])(
      "updates the tokens in a standalone dynamic class key %j",
      async key => {
        const source = `
          import { render } from "@solidjs/web";
          import { createSignal, flush } from "solid-js";
          export function mount(root, read) {
            const [on, set] = createSignal(true);
            const stop = render(() => <i class={{${JSON.stringify(key)}: read(on())}} />, root);
            return { stop, update(value) { set(value); flush(); } };
          }
        `;
        const { mount } = await loadModule(compile(compiler, hydratable, source));
        const root = document.createElement("div");
        const read = vi.fn(value => value);
        const { stop, update } = mount(root, read);
        try {
          const node = root.firstChild;
          const tokens = key.split(/[\t\n\f\r]/);
          expect([...node.classList]).toEqual(tokens);
          node.classList.add("external");
          update(false);
          expect([...node.classList]).toEqual(["external"]);
          update(true);
          expect(root.firstChild).toBe(node);
          expect([...node.classList]).toEqual(["external", ...tokens]);
          expect(read.mock.calls).toEqual([[true], [false], [true]]);
        } finally {
          stop();
        }
      }
    );

    test.each(["@static", "@once"])(
      "keeps the %s marker on a standalone class group",
      async marker => {
        const source = `
        import { render } from "@solidjs/web";
        import { createSignal, flush } from "solid-js";
        export function mount(root, read) {
          const [on, set] = createSignal(true);
          const stop = render(() => <i class={{"left\\tright": /* ${marker} */ read(on())}} />, root);
          return { stop, disable() { set(false); flush(); } };
        }
      `;
        const { mount } = await loadModule(
          compile(compiler, hydratable, source, { staticMarker: marker })
        );
        const read = vi.fn(value => value);
        const root = document.createElement("div");
        const { stop, disable } = mount(root, read);
        try {
          const node = root.firstChild;
          expect([...node.classList]).toEqual(["left", "right"]);
          disable();
          expect(root.firstChild).toBe(node);
          expect([...node.classList]).toEqual(["left", "right"]);
          expect(read.mock.calls).toEqual([[true]]);
        } finally {
          stop();
        }
      }
    );

    test.each([false, true])("evaluates empty class keys with a static prefix %s", async prefix => {
      const classes = '{"left\\u00a0right": on(), "": observe(on())}';
      const source = `
        import { render } from "@solidjs/web";
        import { createSignal, flush } from "solid-js";
        export function mount(host, observe) {
          const [on, set] = createSignal(true);
          const stop = render(() => <i class={${prefix ? '["base", ' + classes + "]" : classes}} />, host);
          return { stop, set(value) { set(value); flush(); } };
        }
      `;
      const { mount } = await loadModule(compile(compiler, hydratable, source));
      const host = document.createElement("div");
      const observe = vi.fn(value => value);
      const { stop, set } = mount(host, observe);
      try {
        const node = host.firstChild;
        const base = prefix ? ["base"] : [];
        expect([...node.classList]).toEqual([...base, "left\u00a0right"]);
        node.classList.add("external");
        set(false);
        expect([...node.classList]).toEqual([...base, "external"]);
        set(true);
        expect([...node.classList]).toEqual([...base, "external", "left\u00a0right"]);
        expect(observe.mock.calls).toEqual([[true], [false], [true]]);
      } finally {
        stop();
      }
    });

    test("retains form feeds inside static attributes", async () => {
      const source = `export const view = () => <main><span title={"left\\fright"} data-end="ok" /></main>`;
      const runtime = await loadModule(compile(compiler, hydratable, source));
      const span = runtime.view().querySelector("span");
      expect(span.getAttribute("title")).toBe("left\fright");
      expect(span.hasAttribute("right")).toBe(false);
      expect(span.getAttribute("data-end")).toBe("ok");
    });

    test("HTML script and style preserve ampersands in static expressions", async () => {
      const source = `
        export const seen = [];
        const first = '"A&';
        export const view = () => <main>
          <script type="application/json" ref={el => seen.push(el.textContent)}>{first}{'B"'}</script>
          <style>{'a::after { content: "&amp;"; }'}</style>
          <template><script type="application/json">{'"R&D"'}</script></template>
          <svg><style>{'/* A&B */'}</style></svg>
          <p>{'A&amp;B'}</p>
          <sVg><style>{'/* &amp; */'}</style></sVg>
          <mAth><style>{'/* &amp; */'}</style></mAth>
          <math><title><style>{'/* &amp; */'}</style></title></math>
        </main>;`;
      const { seen, view } = await loadModule(compile(compiler, hydratable, source));
      const [script, style, template, svg, paragraph, mixedSvg, mixedMath, math] = view().children;
      expect(seen).toEqual(['"A&B"']);
      expect(JSON.parse(script.textContent)).toBe("A&B");
      expect(style.textContent).toBe('a::after { content: "&amp;"; }');
      expect(JSON.parse(template.content.firstElementChild.textContent)).toBe("R&D");
      expect(svg.firstElementChild.textContent).toBe("/* A&B */");
      expect(paragraph.textContent).toBe("A&amp;B");
      for (const foreign of [mixedSvg, mixedMath, math]) {
        const child = foreign.querySelector("style");
        expect(child.namespaceURI).toBe(foreign.namespaceURI);
        expect(child.textContent).toBe("/* &amp; */");
      }
    });

    test("HTML script and style keep less-than signs in folded comparison text", async () => {
      const source = `
        export const seen = [];
        const op = "<";
        export const view = () => <section>
          <script type="application/json" ref={el => seen.push(el.textContent)}>{'"1'}{op}{'2"'}</script>
          <style>{'/* x < y && z <'}</style>
          <template><style>{'/* x<<3 */'}</style></template>
          <i/>
        </section>;`;
      const { seen, view } = await loadModule(compile(compiler, hydratable, source));
      const [script, style, template, end] = view().children;
      expect(JSON.parse(script.textContent)).toBe("1<2");
      expect(seen).toEqual(['"1<2"']);
      expect(style.textContent).toBe("/* x < y && z <");
      expect(template.content.firstElementChild.textContent).toBe("/* x<<3 */");
      expect(end.localName).toBe("i");
    });

    test("validation preserves comparison text next to a literal entity spelling", async () => {
      const source = `
        export const seen = [];
        export const view = () => <section>
          <script type="application/json">{'"x<y &lt;"'}</script>
          <style>{'/* x<y &lt; */'}</style>
          <i ref={el => seen.push(el)}/>
        </section>;`;
      const { view, seen } = await loadModule(
        compile(compiler, hydratable, source, { validate: true })
      );
      const [script, style, end] = view().children;
      expect(JSON.parse(script.textContent)).toBe("x<y &lt;");
      expect(style.textContent).toBe("/* x<y &lt; */");
      expect(seen).toHaveLength(1);
      expect(seen[0]).toBe(end);
    });

    test("a static select value after a sibling selects its option", () => {
      const { root, dispose } = mount("selectValue");
      try {
        expect(root.querySelector("select").value).toBe("b");
        expect(root.querySelector("span").value).toBeUndefined();
      } finally {
        dispose();
      }
    });

    test("a selected option beside defaultSelected is the one selected", () => {
      const { root, dispose } = mount("optionSelected");
      try {
        const select = root.querySelector("select");
        expect([...select.options].map(option => option.selected)).toEqual([false, true]);
        expect(select.value).toBe("b");
      } finally {
        dispose();
      }
    });

    test("a spread input keeps authored live and default properties separate", async () => {
      const source = `
        import { render } from "@solidjs/web";
        export const mount = (root, read) => render(() => (
          <form>
            <input {...{}} value={read()} defaultValue="reset" />
            <input defaultValue="reset" {...{}} value={read()} />
            <input type="checkbox" checked={false} defaultChecked {...{}} />
          </form>
        ), root);`;
      const { mount } = await loadModule(compile(compiler, hydratable, source));
      const root = document.createElement("div");
      const read = vi.fn(() => "live");
      const dispose = mount(root, read);
      try {
        const form = root.firstElementChild;
        const [first, second, checkbox] = form.elements;
        expect(read).toHaveBeenCalledTimes(2);
        for (const input of [first, second]) {
          expect([input.value, input.defaultValue]).toEqual(["live", "reset"]);
          input.value = "edited";
          expect(input.value).toBe("edited");
        }
        expect([checkbox.checked, checkbox.defaultChecked]).toEqual([false, true]);
        form.reset();
        expect([first.value, second.value, checkbox.checked]).toEqual(["reset", "reset", true]);
      } finally {
        dispose();
      }
    });

    test("spread elements assign text, option and media defaults to their DOM properties", async () => {
      const source = `
        import { render } from "@solidjs/web";
        export const mount = root => render(() => (
          <form>
            <textarea {...{}} value="live" defaultValue="reset" />
            <select multiple><option {...{}} selected={false} defaultSelected /></select>
            <audio {...{}} defaultMuted />
            <video defaultMuted {...{}} />
          </form>
        ), root);`;
      const { mount } = await loadModule(compile(compiler, hydratable, source));
      const root = document.createElement("div");
      const dispose = mount(root);
      try {
        const form = root.firstElementChild;
        const [text, select, audio, video] = form.children;
        const option = select.options[0];
        const nativeSelect = document.createElement("select");
        nativeSelect.multiple = true;
        const nativeOption = nativeSelect.appendChild(document.createElement("option"));
        nativeOption.selected = false;
        nativeOption.defaultSelected = true;
        expect([text.value, text.defaultValue]).toEqual(["live", "reset"]);
        expect([option.selected, option.defaultSelected]).toEqual([nativeOption.selected, true]);
        for (const media of [audio, video]) {
          expect([media.muted, media.defaultMuted]).toEqual([false, true]);
        }
        form.reset();
        expect([text.value, option.selected]).toEqual(["reset", true]);
      } finally {
        dispose();
      }
    });

    test("a repeated input default keeps the independent live value", async () => {
      const source = `
        import { render } from "@solidjs/web";
        export const mount = (root, read) => render(() => (
          <form><input {...{}} defaultValue="old" value={read()} defaultValue="reset" /></form>
        ), root);`;
      const { mount } = await loadModule(compile(compiler, hydratable, source));
      const root = document.createElement("div");
      const read = vi.fn(() => "live");
      const dispose = mount(root, read);
      try {
        const form = root.firstElementChild;
        const input = form.firstElementChild;
        expect(read).toHaveBeenCalledTimes(1);
        expect(input.value).toBe("live");
        expect(input.defaultValue).toBe("reset");
        input.value = "edited";
        form.reset();
        expect(input.value).toBe("reset");
      } finally {
        dispose();
      }
    });

    test("repeated form defaults set the last value and frame keys stay off the DOM", async () => {
      const source =
        'export const view = () => <input {...{}} defaultValue="old" $key="old" defaultValue="win" $key="win" />;';
      const { view } = await loadModule(compile(compiler, hydratable, source));
      const input = view();
      expect(input.value).toBe("win");
      expect(input.hasAttribute("$key")).toBe(false);
      expect(input.hasAttribute("_key")).toBe(false);
    });

    test("mixed literal and computed defaults use only the winning binding", async () => {
      const inputs = [],
        controls = [];
      for (let position = -1; position <= 2; position++) {
        for (const attrs of [
          ['defaultValue="old"', "defaultValue={p.read()}"],
          ["defaultValue={p.shadowed()}", 'defaultValue="win"']
        ]) {
          const shadowed = attrs[0];
          if (position >= 0) attrs.splice(position, 0, "{...{}}");
          inputs.push(`<input ${attrs.join(" ")} />`);
          controls.push(`<input ${attrs.filter(a => a !== shadowed).join(" ")} />`);
        }
      }
      const source = `export const view = p => <main>${inputs.join("")}</main>;
        export const control = p => <main>${controls.join("")}</main>;`;
      const { view, control } = await loadModule(compile(compiler, hydratable, source));
      const read = vi.fn(() => "win"),
        shadowed = vi.fn(() => "old");
      const main = view({ read, shadowed });
      const reference = control({ read: () => "win" });
      expect(Array.from(main.children, input => input.value)).toEqual(Array(8).fill("win"));
      expect(Array.from(main.children, input => input.defaultValue)).toEqual(
        Array.from(reference.children, input => input.defaultValue)
      );
      expect(shadowed).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(4);
    });

    test("an earlier computed checkbox default stays unread when a literal wins", async () => {
      const source =
        'export const view=p=><form><input type="checkbox" defaultChecked={p.old()} defaultChecked={false}/><input type="checkbox" defaultChecked={p.old()} defaultChecked/></form>';
      const { view } = await loadModule(compile(compiler, hydratable, source));
      const old = vi.fn(() => {
        throw new Error("shadowed checkbox default");
      });
      const form = view({ old });
      const [unchecked, checked] = form.elements;
      expect([
        unchecked.checked,
        unchecked.defaultChecked,
        checked.checked,
        checked.defaultChecked
      ]).toEqual([false, false, true, true]);
      unchecked.checked = true;
      checked.checked = false;
      form.reset();
      expect([unchecked.checked, checked.checked]).toEqual([false, true]);
      expect(old).not.toHaveBeenCalled();
    });

    test("a discarded input default does not capture this before super", async () => {
      const source = `export class FormRow extends Object {
        constructor() {
          const element = <input defaultValue={this.loser} defaultValue="win" />;
          super();
          this.element = element;
        }
        render() { return <input defaultValue="old" defaultValue={this.element.value} />; }
      }`;
      const { FormRow } = await loadModule(compile(compiler, hydratable, source));
      const row = new FormRow();
      expect(row.element.defaultValue).toBe("win");
      expect(row.render().defaultValue).toBe("win");
    });

    test("mixed-case intrinsic inputs retain the winning default when validation is off", async () => {
      const source = 'export const view=p=><inPut defaultValue={p.old()} defaultValue="win" />;';
      const { view } = await loadModule(compile(compiler, hydratable, source, { validate: false }));
      const old = vi.fn(() => "old");
      const input = view({ old });
      expect(input).toBeInstanceOf(HTMLInputElement);
      expect([input.value, input.defaultValue]).toEqual(["win", "win"]);
      expect(old).not.toHaveBeenCalled();
    });

    test("an input value beside defaultValue lands on that input", () => {
      const { root, dispose } = mount("inputValue");
      try {
        const inputs = [...root.querySelectorAll("input")];
        expect(inputs.map(input => input.value)).toEqual(["a", "x"]);
        expect(inputs[1].defaultValue).toBe("y");
      } finally {
        dispose();
      }
    });

    test("a checked box beside defaultChecked is the one checked", () => {
      const { root, dispose } = mount("inputChecked");
      try {
        const boxes = [...root.querySelectorAll("input")];
        expect(boxes.map(box => box.checked)).toEqual([false, true]);
      } finally {
        dispose();
      }
    });

    test("a static style after a sibling lands on its element with inlineStyles off", async () => {
      const styled = await loadModule(
        compile(compiler, hydratable, styleSource, { inlineStyles: false })
      );
      const root = document.createElement("div");
      document.body.appendChild(root);
      const dispose = styled.mount(root);
      try {
        expect(root.querySelector("p").style.color).toBe("red");
        expect(root.querySelector("span").getAttribute("style")).toBeNull();
      } finally {
        dispose();
      }
    });

    test("a muted video beside defaultMuted is the one muted", () => {
      const { root, dispose } = mount("videoMuted");
      try {
        expect(root.querySelector("video").muted).toBe(true);
        expect(root.querySelector("span").muted).toBeUndefined();
      } finally {
        dispose();
      }
    });
  });
});
