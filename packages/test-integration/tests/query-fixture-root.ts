import { mkdtempSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    solidQueryFixtureRoot: string;
  }
}

export default function setup(project: TestProject) {
  const directory = mkdtempSync(resolve(tmpdir(), "solid-query-project-"));
  const remove = () => rmSync(directory, { recursive: true, force: true });
  process.once("exit", remove);
  project.provide("solidQueryFixtureRoot", directory);

  return async () => {
    // The adapter install can take longer to delete than a Vitest worker hook allows.
    for (const name of readdirSync(directory)) {
      if (name.endsWith(".complete")) await rm(resolve(directory, name), { recursive: true });
    }
    try {
      rmdirSync(directory);
    } catch (error) {
      // A timed-out worker can still be writing when global teardown begins.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOTEMPTY" || code === "EEXIST") return;
      throw error;
    }
    process.off("exit", remove);
  };
}
