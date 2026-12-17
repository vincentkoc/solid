import { setImmediate } from "node:timers/promises";
import { expect, it } from "vitest";
import {
  createErrorBoundary,
  createLoadingBoundary,
  createProjection,
  createRenderEffect,
  createRoot,
  createSignal,
  flush
} from "../../src/index.js";

it("projection: a synchronous throw on a version-bumped rerun reaches Errored (#3956)", async () => {
  type Result = { items: string[] };
  const good = Promise.withResolvers<Result>();
  const bad = Promise.withResolvers<Result>();
  const [key, setKey] = createSignal("good");
  const [version, setVersion] = createSignal(0, { ownedWrite: true });
  type E = {
    status: "pending" | "ok" | "error";
    p: Promise<Result>;
    v?: Result;
    e?: unknown;
  };
  const cache = new Map<string, E>();
  const entry = (k: string) => {
    let e = cache.get(k);
    if (!e) {
      const ne: E = { status: "pending", p: k === "bad" ? bad.promise : good.promise };
      ne.p.then(
        v => {
          ne.status = "ok";
          ne.v = v;
          setVersion(x => x + 1);
        },
        err => {
          ne.status = "error";
          ne.e = err;
          setVersion(x => x + 1);
        }
      );
      cache.set(k, ne);
      e = ne;
    }
    return e;
  };
  let screen: unknown;
  createRoot(() => {
    const p = createProjection<{ value?: { items: string[] } }>(() => {
      version();
      const e = entry(key());
      if (e.status === "error") throw e.e;
      if (e.status === "ok") return { value: e.v! } as never;
      return e.p.then(v => ({ value: v })) as never;
    }, {});
    const view = createErrorBoundary(
      () =>
        createLoadingBoundary(
          () => (p.value?.items ?? []).join(","),
          () => "PENDING"
        ),
      () => "ERRORED"
    );
    createRenderEffect(
      () => {
        let v: any = view();
        while (typeof v === "function") v = v();
        return v;
      },
      v => {
        screen = v;
      }
    );
  });
  flush();
  expect(screen).toBe("PENDING");
  good.resolve({ items: ["row-good"] });
  await setImmediate();
  flush();
  expect(screen).toBe("row-good");
  setKey("bad");
  flush();
  bad.reject(new Error("refused"));
  await setImmediate();
  flush();
  expect(screen).toBe("ERRORED");
});
