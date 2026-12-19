import { afterAll, beforeAll, describe, test } from "vitest";
import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

describe("Packed package type resolution", () => {
  const fixtureSource = resolve(__dirname, "..", "fixtures", "packaged-types", "nodenext-cjs");
  const repoRoot = resolve(__dirname, "../../..");
  let fixtureRun: string;

  beforeAll(() => {
    fixtureRun = mkdtempSync(resolve(tmpdir(), "solid-packaged-types-"));
    cpSync(fixtureSource, fixtureRun, { recursive: true });
    const manifestPath = join(fixtureRun, "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const rootManifest = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    manifest.devDependencies = {
      ...manifest.devDependencies,
      typescript: rootManifest.devDependencies.typescript
    };
    manifest.dependencies = { ...manifest.dependencies };
    for (const dir of ["signals", "solid", "web", "h", "html", "universal"]) {
      const packageRoot = join(repoRoot, "packages", dir);
      if (!existsSync(join(packageRoot, "dist")))
        throw new Error(`Package is not built: ${packageRoot}`);
      const packed = execSync("npm pack --json", {
        cwd: packageRoot,
        encoding: "utf8",
        env: { ...process.env, npm_config_pack_destination: fixtureRun }
      });
      const [{ name, filename }] = JSON.parse(packed);
      manifest.dependencies[name] = `file:./${filename}`;
    }
    writeFileSync(manifestPath, JSON.stringify(manifest));
    execSync("npm install --ignore-scripts", { cwd: fixtureRun, stdio: "inherit" });
  }, 180_000);

  test("CommonJS consumers on Node >= 22.12 (module: NodeNext, require(esm)) resolve packed types", () => {
    execFileSync(
      process.execPath,
      [join(fixtureRun, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json"],
      {
        cwd: fixtureRun,
        stdio: "inherit"
      }
    );
  });

  afterAll(() => {
    if (fixtureRun) rmSync(fixtureRun, { recursive: true, force: true });
  });
});
