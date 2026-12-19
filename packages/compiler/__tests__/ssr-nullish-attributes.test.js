const fs = require("fs");
const path = require("path");
const { build } = require("esbuild");
const { compileBabel, compileOxc } = require("./parity/harness");

const repoRoot = path.resolve(__dirname, "../../..");
const source = `
export { renderToString } from "@solidjs/web";
export const App = p => <div style={p.style} class={p.class} title={p.title} />;
export const Calls = p => <div style={p.style()} class={p.class()} />;
export const Nulls = () => <div style={null} class={undefined} />;
export const Statics = () => <div style={false} class="" />;
export const Objects = p => <div style={{ color: p.color }} class={{ active: p.active }} />;
export const Accessors = p => <div class={{
  base: true, get active() { return this.base && p.read(); }, set ignored(value) { p.write(value); }
}} />;
export function AccessorScopes(p) {
  const base = p.flag(), node = <div class={["scope", {base, get active() {
    const seen = p.read(this), nested = <i title={seen ? "on" : "off"}/>;
    p.capture(nested);
    return seen;
  }}]}/>;
  return node;
}
export function ReturnedAccessor(p) {
  return <div class={["scope", {get active() { return p.read() }}]}/>;
}
export const SpreadObjects = p => <div style={{ ...p.style }} class={{ ...p.class }} />;
`;

// Execute the generated JSX against the real workspace SSR runtime. Bundle
// in memory so this suite does not depend on published or stale runtime builds.
async function loadRuntime(code, generate = "ssr") {
  const aliases = {
    "@solidjs/web": `packages/web/src/${generate === "ssr" ? "index.server.ts" : "index.ts"}`,
    "solid-js": `packages/solid/src/${generate === "ssr" ? "server/index.ts" : "index.ts"}`,
    "solid-js/internal": "packages/solid/src/internal.ts",
    "@solidjs/signals": "packages/signals/src/index.ts"
  };
  const result = await build({
    stdin: { contents: code, resolveDir: repoRoot, sourcefile: "nullish-ssr.js" },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    minifySyntax: true,
    define: { __DEV__: "false", __OBSERVE__: "false", __TEST__: "false" },
    plugins: [
      {
        name: "workspace-ssr-runtime",
        setup(esbuild) {
          esbuild.onResolve(
            { filter: /^(?:@solidjs\/web|solid-js(?:\/internal)?|@solidjs\/signals)$/ },
            args => ({ path: path.join(repoRoot, aliases[args.path]) })
          );
          esbuild.onLoad({ filter: /\.ts$/ }, args => {
            if (!args.path.startsWith(path.join(repoRoot, "packages") + path.sep)) return;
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
  const mod = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(
    require,
    mod,
    mod.exports
  );
  return mod.exports;
}

test.each(["<Tag />", "<></>"])("Babel accepts a JSX-valued class beside a spread: %s", value => {
  const source = `export const View = p => <div class=${value} {...p} class="ok" />;`;
  expect(() => compileBabel(source, { moduleName: "@solidjs/web", generate: "ssr" })).not.toThrow();
});

for (const compiler of ["babel", "oxc"]) {
  for (const hydratable of [false, true]) {
    describe(`${compiler}, hydratable=${hydratable}`, () => {
      let runtime;
      beforeAll(async () => {
        const options = {
          moduleName: "@solidjs/web",
          generate: "ssr",
          hydratable
        };
        const code =
          compiler === "babel"
            ? compileBabel(source, options)
            : compileOxc(source, "nullish-attributes", options);
        runtime = await loadRuntime(code);
      });
      const render = (name, props = {}) => runtime.renderToString(() => runtime[name](props));
      const div = attrs => `<div${hydratable ? " _hk=0" : ""}${attrs}></div>`;

      test.each([false, true])("reads a class getter with its receiver (enabled=%s)", enabled => {
        const read = vi.fn(() => enabled),
          write = vi.fn();
        expect(render("Accessors", { read, write })).toBe(
          div(enabled ? ' class="base active"' : ' class="base"')
        );
        expect(read).toHaveBeenCalledOnce();
        expect(write).not.toHaveBeenCalled();
      });

      test("keeps the hydration key in the statement that returns the class object", () => {
        const read = vi.fn(() => true);
        expect(render("ReturnedAccessor", { read })).toBe(div(' class="scope active"'));
        expect(read).toHaveBeenCalledOnce();
      });

      test.each([false, true])("evaluates setup in each getter scope (base=%s)", base => {
        const events = [];
        let nested;
        const html = render("AccessorScopes", {
          flag() {
            events.push("flag");
            return base;
          },
          read(object) {
            events.push("read");
            expect(typeof Object.getOwnPropertyDescriptor(object, "active").get).toBe("function");
            return object.base;
          },
          capture(value) {
            events.push("capture");
            nested = value;
          }
        });

        expect(events).toEqual(["flag", "read", "capture"]);
        expect(html).toBe(div(base ? ' class="scope base active"' : ' class="scope"'));
        expect(runtime.renderToString(() => nested)).toBe(
          `<i${hydratable ? " _hk=1" : ""} title="${base ? "on" : "off"}"></i>`
        );
      });

      test.each([undefined, null])("omits nullish dynamic attributes: %s", value => {
        expect(render("App", { style: value, class: value, title: value })).toBe(div(""));
      });
      test("omits literal null and undefined", () => {
        expect(render("Nulls")).toBe(div(""));
      });
      test.each([false, "", {}, { color: null }])("preserves present empty values: %j", value => {
        expect(render("App", { style: value, class: value })).toBe(div(' style="" class=""'));
      });
      test("preserves static literals and object paths", () => {
        expect(render("Statics")).toBe(div(" class"));
        expect(render("Objects", { color: "red", active: true })).toBe(
          div(' style="color:red" class="active"')
        );
        expect(render("Objects")).toBe(div(' style="" class=""'));
        expect(render("SpreadObjects")).toBe(div(' style="" class=""'));
      });
      test("escapes strings and object keys once", () => {
        expect(render("App", { style: 'color:"red"&', class: 'a"&', title: 't"&' })).toBe(
          div(' style="color:&quot;red&quot;&amp;" class="a&quot;&amp;" title="t&quot;&amp;"')
        );
        expect(render("App", { style: { 'x"': "<&" }, class: { 'a"&': true } })).toBe(
          div(' style="x&quot;:&lt;&amp;" class="a&quot;&amp;"')
        );
        expect(
          render("App", { style: { color: "red" }, class: ["a", { b: true, c: false }] })
        ).toBe(div(' style="color:red" class="a b"'));
      });
      const renderSource = async (code, name, props = {}) => {
        const options = { moduleName: "@solidjs/web", generate: "ssr", hydratable };
        const keys = await loadRuntime(
          'export { renderToString } from "@solidjs/web";' +
            (compiler === "babel"
              ? compileBabel(code, options)
              : compileOxc(code, "literal-keys", options))
        );
        return keys.renderToString(() => keys[name](props));
      };
      test.each([0, 1, 2])(
        "normalizes repeated state and frame keys with a spread at %i",
        async index => {
          const attrs = ['defaultValue="old" $key="old"', 'defaultValue="win" $key="win"'];
          attrs.splice(index, 0, "{...{}}");
          const code = `export const Keys = () => <input ${attrs.join(" ")} />;`;
          const html = await renderSource(code, "Keys", {});
          const input = require("jsdom").JSDOM.fragment(html).firstChild;
          expect(input.value).toBe("win");
          expect(input.getAttribute("_key")).toBe("win");
          expect(input.hasAttribute("defaultValue")).toBe(false);
          expect(input.hasAttribute("$key")).toBe(false);
        }
      );

      test.runIf(compiler === "oxc").each([
        ["$key", "$key"],
        ["$key", "_key"],
        ["_key", "$key"],
        ["_key", "_key"]
      ])("serializes the last quoted %s and %s in a spread tail", async (first, last) => {
        const read = vi.fn(() => "unused");
        const html = await renderSource(
          `export const Keys = p => <i {...p.fields} ${first}="old" title="middle" ${last}="win" />;`,
          "Keys",
          {
            fields: {
              get _key() {
                return read();
              }
            }
          }
        );
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect(html.match(/ _key=/g)).toHaveLength(1);
        expect(node.getAttribute("_key")).toBe("win");
        expect(node.hasAttribute("$key")).toBe(false);
        expect(node.getAttributeNames().filter(key => key !== "_hk")).toEqual(["_key", "title"]);
        expect(read).not.toHaveBeenCalled();
      });

      test("a quoted key in the tail suppresses a known spread frame attribute", async () => {
        const read = vi.fn(() => "unused");
        const code =
          'export const Keys = p => <i {...{get _key() {return p.read();}}} $key="old" title="middle" $key="win" />;';
        const html = await renderSource(code, "Keys", { read });
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect(node.getAttribute("_key")).toBe("win");
        expect(html.match(/ _key=/g)).toHaveLength(1);
        expect(node.hasAttribute("$key")).toBe(false);
        expect(read).not.toHaveBeenCalled();
      });

      test.runIf(compiler === "babel").each(['"win"', "{p.win()}"])(
        "keeps a raw spread key unread before %s",
        async winner => {
          const read = vi.fn(() => {
            throw Error("shadowed spread getter");
          });
          const code = `export const Keys = p => <i {...p.fields} $key="old" $key=${winner} />;`;
          await renderSource(code, "Keys", {
            win: () => "win",
            fields: {
              get $key() {
                return read();
              }
            }
          });
          expect(read).not.toHaveBeenCalled();
        }
      );

      test("skips a discarded getter when the last key is nullish", async () => {
        const fail = vi.fn(() => {
          throw Error("discarded frame key");
        });
        const code =
          "export const Keys = p => <i $key={undefined} $key={p.fail()} {...{}} $key={undefined} />;";
        const html = await renderSource(code, "Keys", { fail });
        expect(require("jsdom").JSDOM.fragment(html).firstChild.hasAttribute("_key")).toBe(false);
        expect(fail).not.toHaveBeenCalled();
      });

      test("keeps enumerable array spread properties between quoted frame keys", async () => {
        const html = await renderSource(
          'export const Keys = p => <i $key="old" {...p.fields} _key="win" />;',
          "Keys",
          { fields: Object.assign([], { title: "kept" }) }
        );
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect([node.getAttribute("title"), node.getAttribute("_key")]).toEqual(["kept", "win"]);
      });

      test("reports removed attributes inside a superseded frame-key getter", async () => {
        const code =
          'export const Keys = p => <i $key={p.read(<b classList={{on:true}} />)} {...p.fields} $key="last" />;';
        await expect(renderSource(code, "Keys")).rejects.toThrow(/classList.*on <b> was removed/);
      });

      test.each(["winner", null])(
        "reads the winning computed frame key at its first position: %s",
        async value => {
          const reads = [];
          const html = await renderSource(
            'export const Keys = p => <i {...{}} $key={p.read("shadowed")} title={p.read("title")} _key={p.read("winner")} />;',
            "Keys",
            {
              read(name) {
                reads.push(name);
                return name === "winner" ? value : name;
              }
            }
          );
          const node = require("jsdom").JSDOM.fragment(html).firstChild;
          expect(reads).toEqual(["winner", "title"]);
          expect(node.getAttribute("_key")).toBe(value);
          expect(node.getAttribute("title")).toBe("title");
          expect(html.match(/ _key=/g) || []).toHaveLength(value === null ? 0 : 1);
        }
      );

      test("validates JSX inside a shadowed computed tail key", async () => {
        const code =
          'export const Keys = p => <i {...{}} $key={p.read(<b classList={{on:true}} />)} _key={p.read("winner")} />;';
        await expect(renderSource(code, "Keys")).rejects.toThrow(/classList.*on <b> was removed/);
      });

      test("drops shadowed frame keys before capturing this", async () => {
        const code = `class Row extends class {} {
          constructor() {
            const element = <i {...{}} $key={this.old} _key="kept" />;
            super();
            this.element = element;
          }
        }
        export const View = () => new Row().element;`;
        const html = await renderSource(code, "View");
        expect(require("jsdom").JSDOM.fragment(html).firstChild.getAttribute("_key")).toBe("kept");
      });

      test.runIf(compiler === "oxc")("omits templates from a shadowed frame key", () => {
        const code =
          'export const View = () => <i {...{}} $key={false && <b>unused-template</b>} _key="kept" />;';
        const output = compileOxc(code, "shadowed-frame-key", { generate: "ssr", hydratable });
        expect(output).not.toContain("unused-template");
      });

      test.runIf(compiler === "oxc")(
        "keeps array properties when a JSX frame key is shadowed",
        async () => {
          const fields = Object.assign([], { "data-owned": "retained" });
          const read = vi.fn(() => {
            throw Error("shadowed spread key");
          });
          Object.defineProperty(fields, "_key", { enumerable: true, get: read });
          const html = await renderSource(
            'export const View = p => <i {...p.fields} $key={<b/>} _key="winner" />;',
            "View",
            { fields }
          );
          const node = require("jsdom").JSDOM.fragment(html).firstChild;
          expect([node.getAttribute("data-owned"), node.getAttribute("_key")]).toEqual([
            "retained",
            "winner"
          ]);
          expect(read).not.toHaveBeenCalled();
        }
      );

      test.runIf(compiler === "oxc")(
        "keeps eager JSX field initializers in source order",
        async () => {
          const code = `export const View = p => {
          const Lose = () => p.read("old"), Key = () => p.read("key");
          return <a {...{}} $key={<Lose/>} href={/*@static*/ p.read("href")} _key={/*@static*/ <Key/>} />;
        };`;
          const reads = [],
            failure = Error("href");
          await expect(
            renderSource(code, "View", {
              read(name) {
                reads.push(name);
                if (name === "href") throw failure;
                return name;
              }
            })
          ).rejects.toBe(failure);
          expect(reads).toEqual(["href"]);
        }
      );

      test.runIf(compiler === "oxc").each(["href", "jsx"])(
        "reads a JSX-only key before a later source attribute: %s",
        async kind => {
          const tag = kind === "href" ? "a" : "i";
          const field = kind === "href" ? 'href={p.read("later")}' : "title={<Later/>}";
          const code = `export const View = p => {
            const Lose = () => p.read("loser"), Key = () => p.read("key"), Later = () => p.read("later");
            return <${tag} {...{}} $key={<Lose/>} _key={<Key/>} ${field} />;
          };`;
          const reads = [],
            failure = Error("later attribute");
          await expect(
            renderSource(code, "View", {
              read(name) {
                reads.push(name);
                if (name === "later") throw failure;
                return name;
              }
            })
          ).rejects.toBe(failure);
          expect(reads).toEqual(["key", "later"]);
        }
      );

      test.runIf(compiler === "oxc")(
        "keeps a mixed frame key in its emitted markup position",
        async () => {
          const code = `export const View = p => {
          const Lose = () => p.read("loser");
          return <i {...{}} $key={<Lose/>} title={p.read("title")} _key={p.read("key")} />;
        };`;
          const reads = [];
          const html = await renderSource(code, "View", {
            read(name) {
              reads.push(name);
              return name;
            }
          });
          const node = require("jsdom").JSDOM.fragment(html).firstChild;
          expect(reads).toEqual(["title", "key"]);
          expect(node.getAttributeNames().filter(k => k !== "_hk")).toEqual(["title", "_key"]);
        }
      );

      test("reads only the winning repeated form default after a spread", async () => {
        const old = vi.fn(() => {
          throw new Error("shadowed defaultValue");
        });
        const last = vi.fn(() => "final");
        const html = await renderSource(
          "export const Keys = p => <input {...{}} defaultValue={p.old()} defaultValue={p.last()} />;",
          "Keys",
          { old, last }
        );
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect(node.getAttribute("value")).toBe("final");
        expect(node.hasAttribute("defaultValue")).toBe(false);
        expect(old).not.toHaveBeenCalled();
        expect(last).toHaveBeenCalledOnce();
      });

      test.each([0, 1, 2])(
        "serializes the final input default with a spread at position %i",
        async index => {
          const attrs = [
            'defaultValue={p.read("old")}',
            'title={p.read("title")}',
            'defaultValue={p.read("reset")}'
          ];
          attrs.splice(index, 0, "{...p.fields}");
          const calls = [];
          const html = await renderSource(
            `export const Keys = p => <input value={p.read("live")} ${attrs.join(" ")} />;`,
            "Keys",
            { fields: {}, read: label => (calls.push(label), label) }
          );
          expect(html.match(/ value=/g)).toHaveLength(1);
          const node = require("jsdom").JSDOM.fragment(html).firstChild;
          expect(node.defaultValue).toBe("reset");
          expect(node.hasAttribute("defaultValue")).toBe(false);
          expect(calls).toEqual(
            index === 1 || index === 2 ? ["title", "reset"] : ["reset", "title"]
          );
        }
      );

      test("a repeated leading input default keeps its first property position", async () => {
        const calls = [];
        const html = await renderSource(
          'export const Keys = p => <input defaultValue={p.read("old")} title={p.read("title")} defaultValue={p.read("reset")} {...p.fields} />;',
          "Keys",
          { fields: {}, read: label => (calls.push(label), label) }
        );
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect(node.defaultValue).toBe("reset");
        expect(node.title).toBe("title");
        expect(calls).toEqual(["reset", "title"]);
      });

      test.each([
        ["input", "checked", "defaultChecked"],
        ["option", "selected", "defaultSelected"],
        ["audio", "muted", "defaultMuted"],
        ["video", "muted", "defaultMuted"]
      ])(
        "omits a false winning %s default without reading the live value",
        async (tag, live, saved) => {
          const calls = [];
          const html = await renderSource(
            `export const Keys = p => <${tag} {...{}} ${saved}={p.read("old")} ${live}={p.read("live")} ${saved}={p.read("reset")} />;`,
            "Keys",
            { read: label => (calls.push(label), label !== "reset") }
          );
          const node = require("jsdom").JSDOM.fragment(html).firstChild;
          expect(node.hasAttribute(live)).toBe(false);
          expect(node.hasAttribute(saved)).toBe(false);
          expect(calls).toEqual(["reset"]);
        }
      );

      test("a trailing input default suppresses its spread aliases before reading", async () => {
        const fields = {
          get value() {
            throw new Error("shadowed spread value");
          },
          get defaultValue() {
            throw new Error("shadowed spread default");
          }
        };
        const html = await renderSource(
          'export const Keys = p => <input {...p.fields} defaultValue="old" defaultValue="reset" />;',
          "Keys",
          { fields }
        );
        expect(html.match(/ value=/g)).toHaveLength(1);
        expect(require("jsdom").JSDOM.fragment(html).firstChild.defaultValue).toBe("reset");
      });

      test.each([
        ["input", "value", "defaultValue"],
        ["input", "checked", "defaultChecked"],
        ["option", "selected", "defaultSelected"],
        ["audio", "muted", "defaultMuted"],
        ["video", "muted", "defaultMuted"]
      ])("a final spread owns %s.%s after repeated named defaults", async (tag, live, saved) => {
        for (const trailing of ["", "{...{}}"]) {
          const calls = [];
          const html = await renderSource(
            `export const Keys = p => <${tag} ${saved}={p.read("old")} ${live}={p.read("live")} ${saved}={p.read("saved")} ${live}={p.read("later")} {...p.fields} ${trailing} />;`,
            "Keys",
            {
              read(label) {
                calls.push(label);
                return live === "value" ? label : true;
              },
              fields: {
                get [live]() {
                  calls.push("spread");
                  return live === "value" ? "" : false;
                }
              }
            }
          );
          const node = require("jsdom").JSDOM.fragment(html).firstChild;
          expect(node.getAttribute(live)).toBe(live === "value" ? "" : null);
          expect(node.hasAttribute(saved)).toBe(false);
          expect(calls).toEqual(["spread"]);
        }
      });

      test("reads a style getter with its original receiver", async () => {
        const read = vi.fn(value => value);
        const write = vi.fn();
        const source = `export const Item = p => <i style={{
          "--base": "red", get color() { return p.read(this["--base"]); },
          set ignored(value) { p.write(value); }
        }} />`;
        const html = await renderSource(source, "Item", { read, write });
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect(node.style.color).toBe("red");
        expect(node.style.getPropertyValue("--base")).toBe("red");
        expect(read.mock.calls).toEqual([["red"]]);
        expect(write).not.toHaveBeenCalled();
      });

      test("escapes literal class and style object keys once", async () => {
        const code = `export const Keys = p => <div style={{ 'x"': p.color }} class={{ 'a"&': true, 'b"': p.on, base: true }} />;`;
        expect(await renderSource(code, "Keys", { color: "<&", on: true })).toBe(
          div(' style="x&quot;:&lt;&amp;" class="a&quot;&amp; b&quot;  base"')
        );
      });
      test("preserves a literal backslash in repeated class attributes beside a spread", async () => {
        const html = await renderSource(
          String.raw`export const Keys = p => <div class="md\:wide" {...p.attrs} class="md\:wide" />;`,
          "Keys",
          { attrs: {} }
        );
        const node = require("jsdom").JSDOM.fragment(html).firstChild;
        expect([...node.classList]).toEqual(["md\\:wide"]);
      });
      test("keeps template delimiters in literal class object keys", async () => {
        const code =
          "export const Keys = p => <div class={{ 'a\\\\b': true, 'c`d': true, 'e${f}': true, g: p.on }} />;";
        expect(await renderSource(code, "Keys", { on: true })).toBe(
          div(' class="a\\b  c`d  e${f} g"')
        );
      });
      test("evaluates each getter and call once, in attribute order", () => {
        const reads = [];
        expect(
          render("App", {
            get style() {
              reads.push("style");
              return null;
            },
            get class() {
              reads.push("class");
              return "a";
            },
            get title() {
              reads.push("title");
              return undefined;
            }
          })
        ).toBe(div(' class="a"'));
        expect(reads).toEqual(["style", "class", "title"]);
        reads.length = 0;
        expect(
          render("Calls", {
            style() {
              reads.push("style");
              return undefined;
            },
            class() {
              reads.push("class");
              return "a";
            }
          })
        ).toBe(div(' class="a"'));
        expect(reads).toEqual(["style", "class"]);
      });
    });
  }

  test(`${compiler} hydrates the existing node without adding nullish attributes`, async () => {
    const { JSDOM } = require("jsdom");
    const dom = new JSDOM("<div id='root'></div>", { pretendToBeVisual: true });
    const names = [
      "window",
      "document",
      "Node",
      "Element",
      "HTMLElement",
      "SVGElement",
      "MutationObserver",
      "_$HY",
      "Solid$$"
    ];
    const descriptors = new Map(
      names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
    );
    try {
      for (const name of names) {
        Object.defineProperty(globalThis, name, {
          configurable: true,
          writable: true,
          value: dom.window[name]
        });
      }
      const app = "export const App = p => <div style={p.style} class={p.class} />;";
      const compile = (code, generate) => {
        const options = { moduleName: "@solidjs/web", generate, hydratable: true };
        return compiler === "babel"
          ? compileBabel(code, options)
          : compileOxc(code, "nullish-hydration", options);
      };
      const server = await loadRuntime(
        compile('export { renderToString } from "@solidjs/web";' + app, "ssr")
      );
      const client = await loadRuntime(
        compile('export { hydrate } from "@solidjs/web";' + app, "dom"),
        "dom"
      );
      const props = { style: undefined, class: null };
      const root = document.getElementById("root");
      root.innerHTML = server.renderToString(() => server.App(props));
      const node = root.firstChild;
      globalThis._$HY = { events: [], completed: new WeakSet(), r: {}, fe() {} };
      const dispose = client.hydrate(() => client.App(props), root);
      try {
        expect(root.firstChild).toBe(node);
        expect(node.hasAttribute("style")).toBe(false);
        expect(node.hasAttribute("class")).toBe(false);
      } finally {
        dispose();
      }
    } finally {
      dom.window.close();
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
}

test.each(["babel", "oxc"])(
  "%s keeps the module receiver in scope during SSR setup",
  async compiler => {
    const source = `export { renderToString } from "@solidjs/web";
    export const page = <main><Child value={this?.label ?? "ready"} /></main>;
    function Child(props) { return props.value; }`;
    const options = { moduleName: "@solidjs/web", generate: "ssr", hydratable: false };
    const code =
      compiler === "babel"
        ? compileBabel(source, options)
        : compileOxc(source, "module-capture", options);
    const runtime = await loadRuntime(code);
    expect(runtime.renderToString(() => runtime.page)).toBe("<main>ready</main>");
  }
);

test.each([false, true])(
  "keeps earlier TSRX setup outside a later capture (sourceMap=%s)",
  async sourceMap => {
    const source = `export { renderToString } from "@solidjs/web";
    function Child(p) { return p.x; }
    export const first = <div/>, second = <Child x={this?.label ?? "ready"}/>;`;
    const { code } = require("../index").transform(source, {
      filename: "module-capture.tsrx",
      moduleName: "@solidjs/web",
      generate: "ssr",
      hydratable: true,
      sourceMap
    });
    const runtime = await loadRuntime(code);
    expect(runtime.renderToString(() => runtime.first)).toBe("<div></div>");
    expect(runtime.second).toBe("ready");
  }
);

test("keeps each fragment child's setup inside its TSRX receiver capture", async () => {
  const source = `export { renderToString } from "@solidjs/web";
    function Child(p) { return p.x; }
    export const first = <Child x="first"/>,
      second = <><div title={this?.label ?? "ready"}/><i/></>;`;
  const { code } = require("../index").transform(source, {
    filename: "fragment-capture.tsrx",
    moduleName: "@solidjs/web",
    generate: "ssr",
    hydratable: true,
    sourceMap: false
  });
  const runtime = await loadRuntime(code);
  expect(runtime.first).toBe("first");
  expect(runtime.renderToString(() => runtime.second)).toBe('<div title="ready"></div><i></i>');
});
