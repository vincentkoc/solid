import { expect, test } from "vitest";
import { download, extract } from "gitly";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { locateCompilerBinding, pack } from "./workspace-packages.js";

test("Solid Router navigation works with the workspace runtime and compiler", async () => {
  const root = resolve(__dirname, "../../..");
  const fixture = mkdtempSync(join(tmpdir(), "solid-router-"));
  try {
    const router = "solidjs/solid-router#7347290a64408d8abe1c4c12d35c74ce0625dd7a";
    await extract(await download(router), fixture);
    const manifest = join(fixture, "package.json");
    expect(JSON.parse(readFileSync(manifest, "utf8")).version).toBe("2.0.1");
    const overrides: Record<string, string> = {};
    const compiler = join(root, "packages/compiler");
    const binding = locateCompilerBinding(compiler);
    for (const dir of ["solid", "signals", "web", "compiler"]) {
      const { name, path } = pack(join(root, "packages", dir), fixture);
      overrides[name] = `file:./${basename(path)}`;
    }
    const platforms = JSON.parse(
      readFileSync(join(compiler, "package.json"), "utf8")
    ).optionalDependencies;
    for (const name of Object.keys(platforms)) {
      overrides[name] = `link:${join(compiler, "npm", name.slice("@solidjs/compiler-".length))}`;
    }
    writeFileSync(
      join(fixture, "pnpm-workspace.yaml"),
      JSON.stringify({ packages: ["."], overrides })
    );
    execSync("pnpm install --no-frozen-lockfile", { cwd: fixture, stdio: "inherit" });

    function localEntry(from: string, name: string): string {
      const entry = realpathSync(createRequire(from).resolve(name));
      const parts = entry.split(sep);
      const store = parts[parts.lastIndexOf(".pnpm") + 1];
      expect(store, `${name} resolved from the registry`).toContain(
        "file+" + basename(overrides[name])
      );
      return entry;
    }
    const solid = localEntry(manifest, "solid-js");
    localEntry(solid, "@solidjs/signals");
    localEntry(manifest, "@solidjs/web");
    const plugin = join(
      realpathSync(join(fixture, "node_modules/@solidjs/vite-plugin")),
      "package.json"
    );
    localEntry(plugin, "@solidjs/compiler");
    execSync("pnpm exec vitest run test/navigation-pending.spec.tsx", {
      cwd: fixture,
      env: { ...process.env, SOLID_COMPILER_NATIVE: binding },
      stdio: "inherit"
    });
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 900_000);
