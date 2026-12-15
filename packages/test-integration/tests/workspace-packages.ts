import { execSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export function pack(
  packageRoot: string,
  destination = packageRoot
): { name: string; path: string } {
  const output = execSync("npm pack --json", {
    cwd: packageRoot,
    encoding: "utf8",
    env: { ...process.env, npm_config_pack_destination: destination }
  });
  const [{ name, filename }] = JSON.parse(output);
  return { name, path: join(destination, filename) };
}

// Newest mtime under a directory tree — the honest "when was this last
// touched" for a source folder.
function newestMtime(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtime(full) : statSync(full).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

// The native binding `pnpm --filter @solidjs/compiler run build` leaves next
// to index.js, in the loader's own preference order. The published package
// ships no local binary (see its "files"), so the packed tarball needs this
// handed to it explicitly.
export function locateCompilerBinding(compilerDir: string): string {
  const { platform, arch } = process;
  const suffix =
    platform === "darwin" && (arch === "x64" || arch === "arm64")
      ? `darwin-${arch}`
      : platform === "linux" && (arch === "x64" || arch === "arm64")
        ? `linux-${arch}-gnu`
        : platform === "win32" && arch === "x64"
          ? "win32-x64-msvc"
          : null;
  const candidates = suffix ? [`compiler.${suffix}.node`, "compiler.node"] : ["compiler.node"];
  const found = candidates.map(file => join(compilerDir, file)).find(existsSync);
  if (!found) {
    throw new Error(
      "packages/compiler has no native binding. Run `pnpm --filter @solidjs/compiler run build` first."
    );
  }
  // A binding older than the compiler's sources would silently gate the
  // release on the previous compiler — the exact failure this gate exists
  // to catch. (CI builds it in the release job; this guards local runs.)
  if (statSync(found).mtimeMs < newestMtime(join(compilerDir, "src"))) {
    throw new Error(
      `${found} is older than packages/compiler/src. Rebuild with \`pnpm --filter @solidjs/compiler run build\`.`
    );
  }
  return found;
}
