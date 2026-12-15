/**
 * #3133: `flattenArray` must OR its `needsUnwrap` flag with a nested call's
 * result, not overwrite it. Under `doNotUnwrap`, a function child (a
 * `<For>`/`<Repeat>`/memo accessor) followed at the same level by an array
 * child containing no functions (a fragment) reset the flag, so `flatten`
 * returned the plain results array with the raw accessor still inside it
 * instead of the resolving wrapper. `@solidjs/web` masked this with its
 * insertExpression function branch; universal renderers passed the raw memo
 * to the host's insertNode and crashed.
 */
import { describe, expect, it } from "vitest";
import { createMemo, createRoot, flatten, NotReadyError } from "../src/index.js";

const OPTS = { skipNonRendered: true, doNotUnwrap: true };

describe("#3133: flatten needsUnwrap under doNotUnwrap", () => {
  it("keeps the wrapper when a function-free fragment follows an accessor", () => {
    createRoot(() => {
      const accessor = createMemo(() => "from memo");
      const out = flatten([accessor, ["a", "b"]], OPTS);
      expect(typeof out).toBe("function");
      expect(out()).toEqual(["from memo", "a", "b"]);
    });
  });

  it("keeps the wrapper when the accessor is inside an earlier fragment", () => {
    createRoot(() => {
      const accessor = createMemo(() => "nested");
      const out = flatten([[accessor], ["plain"]], OPTS);
      expect(typeof out).toBe("function");
      expect(out()).toEqual(["nested", "plain"]);
    });
  });

  it("still returns a plain array when nothing needs unwrapping", () => {
    const out = flatten(["a", ["b", "c"]], OPTS);
    expect(Array.isArray(out)).toBe(true);
    expect(out).toEqual(["a", "b", "c"]);
  });
});

it("resolves deeply nested fragments without exhausting the call stack", () => {
  let tree: any[] = [() => "leaf"];
  for (let i = 0; i < 100000; i++) tree = [tree];
  expect(flatten(tree)).toEqual(["leaf"]);
  expect(flatten(tree, OPTS)()).toEqual(["leaf"]);
});

it("propagates an exception from the root array's length unchanged", () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const tree = new Proxy([], {
    get() {
      throw proxy;
    }
  });
  let caught;
  try {
    flatten(tree);
  } catch (e) {
    caught = e;
  }
  expect(caught === proxy).toBe(true);
});

it("visits siblings after a nested array's length suspends", () => {
  const first = new NotReadyError({});
  const last = new NotReadyError({});
  const touched: string[] = [];
  const nested = new Proxy([], {
    get(target, key, receiver) {
      if (key === "length") throw first;
      return Reflect.get(target, key, receiver);
    }
  });
  const sibling = () => {
    touched.push("sibling");
    throw last;
  };
  let caught;
  let tree: any[] = [nested, [sibling]];
  for (let i = 0; i < 100; i++) tree = [tree];
  try {
    flatten(tree);
  } catch (e) {
    caught = e;
  }
  expect(caught).toBe(last);
  expect(touched).toEqual(["sibling"]);
});

it("revisits a shared fragment and an ancestor returned once by a getter", () => {
  let reads = 0;
  const child: any[] = [];
  Object.defineProperty(child, 0, {
    get() {
      return ++reads === 1 ? child : reads;
    }
  });
  expect(flatten([child, child])).toEqual([2, 3]);
  const cycle: any[] = [];
  cycle.push(cycle);
  expect(() => flatten(cycle)).toThrow(RangeError);
});

it("uses the same child rules at the root and in nested arrays", () => {
  const renderProp = (value: number) => value;
  for (const value of [null, undefined, false, true, "", 0, "0", renderProp]) {
    const accessor = () => () => value;
    const hidden = value == null || value === true || value === false || value === "";
    expect(flatten(accessor, { skipNonRendered: true })).toBe(hidden ? undefined : value);
    expect(flatten([[accessor]], { skipNonRendered: true })).toEqual(hidden ? [] : [value]);
    expect(flatten(accessor, { doNotUnwrap: true })).toBe(accessor);
    expect(flatten([[accessor]], { doNotUnwrap: true })()).toEqual([value]);
  }
});
