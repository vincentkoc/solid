const babel = require("@babel/core");
const plugin = require("../index");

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
