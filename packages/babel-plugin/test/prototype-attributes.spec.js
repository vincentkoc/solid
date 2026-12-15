const babel = require("@babel/core");
const plugin = require("../index");

test.each([false, true])(
  "keeps dynamic prototype names on input attributes (hydratable=%s)",
  hydratable => {
    const { ast } = babel.transformSync(
      "const view = p => <input constructor={p.value} toString={p.value} />",
      {
        ast: true,
        code: false,
        configFile: false,
        babelrc: false,
        filename: "attrs.jsx",
        plugins: [[plugin, { generate: "dom", moduleName: "r-dom", hydratable }]]
      }
    );
    const imports = ast.program.body
      .filter(node => babel.types.isImportDeclaration(node))
      .flatMap(node => node.specifiers.map(specifier => specifier.imported.name));
    expect(imports).toContain("setAttribute");
    expect(imports).not.toContain("setProperty");
  }
);

test.each([
  [
    "DIV",
    {
      get() {
        throw new Error("inherited tag");
      }
    },
    "<div />"
  ],
  ["defaultChecked", { value: true }, '<input type="checkbox" checked={true} />']
])("ignores an inherited %s while normalizing stateful attributes", (key, descriptor, element) => {
  const compile = () =>
    babel.transformSync("const view = " + element, {
      configFile: false,
      babelrc: false,
      filename: "attrs.jsx",
      plugins: [[plugin, { generate: "ssr", moduleName: "r-dom" }]]
    }).code;
  const expected = compile();
  const old = Object.getOwnPropertyDescriptor(Object.prototype, key);
  if (old) Object.setPrototypeOf(old, null);
  let actual;
  try {
    Object.defineProperty(Object.prototype, key, {
      __proto__: null,
      ...descriptor,
      configurable: true
    });
    actual = compile();
  } finally {
    if (old) Object.defineProperty(Object.prototype, key, old);
    else Reflect.deleteProperty(Object.prototype, key);
  }
  expect(actual).toBe(expected);
});

test.each(["constructor", "toString", "__proto__", "hasOwnProperty", "xlink"])(
  "looks up the %s prefix in the namespace table",
  prefix => {
    const { ast } = babel.transformSync(
      `const view = p => <svg><use ${prefix}:href={p.value} /></svg>`,
      {
        ast: true,
        code: false,
        configFile: false,
        babelrc: false,
        filename: "attrs.jsx",
        plugins: [[plugin, { generate: "dom", moduleName: "r-dom" }]]
      }
    );
    const imports = ast.program.body
      .filter(node => babel.types.isImportDeclaration(node))
      .flatMap(node => node.specifiers.map(specifier => specifier.imported.name));
    expect(imports).toContain(prefix === "xlink" ? "setAttributeNS" : "setAttribute");
  }
);

describe.each(["dom", "ssr"])("native attribute names in %s output", generate => {
  test.each(["constructor", "__proto__", "hasOwnProperty", "toString"])(
    "keeps the last %s attribute",
    name => {
      const { ast } = babel.transformSync(
        `const view = <div ${name}="first" ${name}="second" />;`,
        {
          ast: true,
          code: false,
          configFile: false,
          babelrc: false,
          filename: "attrs.jsx",
          plugins: [[plugin, { generate, moduleName: "r-dom" }]]
        }
      );
      const templates = [];
      babel.types.traverseFast(ast, node => {
        if (babel.types.isStringLiteral(node)) templates.push(node.value);
        if (babel.types.isTemplateElement(node)) templates.push(node.value.cooked);
      });
      const markup = templates.find(text => text?.startsWith("<div"));
      expect(markup.replaceAll('"', "")).toContain(` ${name}=second`);
      expect(markup).not.toContain("first");
    }
  );
});
