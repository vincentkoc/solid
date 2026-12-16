import { expect, it } from "vitest";
import {
  createOptimisticStore,
  createProjection,
  createRenderEffect,
  createRoot,
  createStore,
  flush
} from "../../src/index.js";

const rows = () => Object.assign([10, 20, 30], { note: "keep" });

function mount(chained: boolean) {
  return createRoot(dispose => {
    const [source, setSource] = createStore(rows());
    const [view, setView] = chained
      ? createStore(() => source, rows())
      : ([source, setSource] as const);
    const seen: (readonly [number, boolean, number | undefined])[] = [];
    createRenderEffect(
      () => [view.length, 2 in view, view[2]],
      value => void seen.push(value)
    );
    return { view, setView, setSource, seen, dispose };
  });
}

it.each([false, true])("rejects an invalid length before changing rows (chained=%s)", chained => {
  const { view, setView, setSource, seen, dispose } = mount(chained);
  try {
    flush();
    for (const length of [-1, 1.5, NaN]) {
      expect(() =>
        setView(draft => {
          Reflect.set(draft, "length", length);
        })
      ).toThrow(RangeError);
      flush();
      expect(view.length).toBe(3);
      expect(view[2]).toBe(30);
      expect(view.note).toBe("keep");
      expect(Object.keys(view)).toEqual(["0", "1", "2", "note"]);
    }
    expect(seen).toEqual([[3, true, 30]]);
    setSource(draft => {
      draft[2] = 40;
    });
    flush();
    expect(seen).toEqual([
      [3, true, 30],
      [3, true, 40]
    ]);
  } finally {
    dispose();
  }
});

it.each([false, true])("stores a coerced numeric length (chained=%s)", chained => {
  const { view, setView, seen, dispose } = mount(chained);
  try {
    flush();
    setView(draft => {
      Reflect.set(draft, "length", "2");
    });
    flush();
    expect(seen).toEqual([
      [3, true, 30],
      [2, false, undefined]
    ]);
    expect(Object.keys(view)).toEqual(["0", "1", "note"]);
  } finally {
    dispose();
  }
});

it("truncates rows added while converting the length", () => {
  const [view, set] = createStore([10, 20, 30]);
  let calls = 0;
  set(draft => {
    Reflect.set(draft, "length", {
      valueOf() {
        if (++calls === 2) draft.push(40);
        return 2;
      }
    });
  });
  flush();
  expect(calls).toBe(2);
  expect(view.length).toBe(2);
  expect(3 in view).toBe(false);
});

it("checks a length descriptor before truncating the draft", () => {
  const [view, set] = createStore([10, 20, 30]);
  expect(() =>
    set(draft => {
      Object.defineProperty(draft, "length", { value: -1 });
    })
  ).toThrow(RangeError);
  flush();
  expect(Array.from(view)).toEqual([10, 20, 30]);
  set(draft => {
    Object.defineProperty(draft, "length", { value: "2" });
  });
  flush();
  expect(view.length).toBe(2);
  expect(2 in view).toBe(false);
});

it("rejects invalid optimistic list lengths before writing any rows", () => {
  const [view, set] = createOptimisticStore([10, 20, 30]);
  expect(() =>
    set(draft => {
      draft.length = 1.5;
    })
  ).toThrow(RangeError);
  flush();
  expect(Array.from(view)).toEqual([10, 20, 30]);
});

it.each(["set", "define"] as const)("reads array length before a %s metadata write", method => {
  const error = new Error("length read");
  let armed = false;
  let reads = 0;
  const source = new Proxy(Object.assign([7], { note: 0 }), {
    get(target, key, receiver) {
      if (armed && key === "length") {
        reads++;
        throw error;
      }
      return Reflect.get(target, key, receiver);
    }
  });
  const [view, setView] = createStore(source);
  armed = true;
  let caught: unknown;
  try {
    setView(draft => {
      if (method === "set") draft.note = 1;
      else Object.defineProperty(draft, "note", { value: 1 });
    });
  } catch (reason) {
    caught = reason;
  } finally {
    armed = false;
  }
  flush();
  expect(caught).toBe(error);
  expect(reads).toBe(1);
  expect(view.note).toBe(0);
});

it.each([false, true])(
  "preserves the attributes of an explicitly defined array length (chained=%s)",
  chained => {
    const { view, setView, seen, dispose } = mount(chained);
    try {
      flush();
      setView(draft => {
        Object.defineProperty(draft, "length", { enumerable: false });
        expect(draft.length).toBe(3);
        Object.defineProperty(draft, "length", {
          value: 2,
          writable: true,
          enumerable: false,
          configurable: false
        });
        expect(2 in draft).toBe(false);
      });
      flush();
      expect(Object.getOwnPropertyDescriptor(view, "length")).toEqual({
        value: 2,
        writable: true,
        enumerable: false,
        configurable: false
      });
      expect(seen).toEqual([
        [3, true, 30],
        [2, false, undefined]
      ]);
    } finally {
      dispose();
    }
  }
);

it("validates the length value before rejecting incompatible descriptors", () => {
  const [view, set] = createStore([10, 20, 30]);
  const calls: string[] = [];
  set(draft => {
    expect(() => Reflect.defineProperty(draft, "length", { value: 1.5, enumerable: true })).toThrow(
      RangeError
    );
    expect(
      Reflect.defineProperty(draft, "length", {
        enumerable: true,
        value: {
          [Symbol.toPrimitive](hint: string) {
            calls.push(hint);
            return 1;
          }
        }
      })
    ).toBe(false);
    expect(Reflect.defineProperty(draft, "length", { get: undefined })).toBe(false);
    expect(() => Object.defineProperty(draft, "length", { value: 0, configurable: true })).toThrow(
      TypeError
    );
  });
  flush();
  expect(calls).toEqual(["number", "number"]);
  expect(Array.from(view)).toEqual([10, 20, 30]);
});

it("rejects incompatible length flags even when the descriptor requests a lock", () => {
  const [view, set] = createStore([10, 20, 30]);
  let calls = 0;
  set(draft => {
    expect(
      Reflect.defineProperty(draft, "length", {
        value: {
          valueOf() {
            calls++;
            return 1;
          }
        },
        writable: false,
        enumerable: true
      })
    ).toBe(false);
    expect(() =>
      Object.defineProperty(draft, "length", {
        value: 1.5,
        configurable: true,
        writable: false
      })
    ).toThrow(RangeError);
  });
  flush();
  expect(calls).toBe(2);
  expect(Array.from(view)).toEqual([10, 20, 30]);
});

it("forwards a rejected length descriptor through a projection draft", () => {
  let accepted: boolean | undefined;
  const view = createProjection(
    draft => {
      accepted = Reflect.defineProperty(draft, "length", { value: 1, enumerable: true });
    },
    [10, 20, 30]
  );
  expect(Array.from(view)).toEqual([10, 20, 30]);
  expect(accepted).toBe(false);
});

it.each([
  ["get", undefined],
  ["set", undefined],
  ["value", 1],
  ["enumerable", true],
  ["configurable", true],
  ["writable", false]
] as const)(
  "uses only supplied length descriptor fields when %s is inherited",
  (field, inherited) => {
    const descriptor: PropertyDescriptor = Object.create(null);
    if (field !== "value") descriptor.value = "2";
    const [view, set] = createStore([10, 20, 30]);
    const results: boolean[] = [];
    const define = (draft: number[]) => {
      const previous = Object.getOwnPropertyDescriptor(Object.prototype, field);
      Object.defineProperty(Object.prototype, field, { value: inherited, configurable: true });
      try {
        results.push(Reflect.defineProperty(draft, "length", descriptor));
      } finally {
        Reflect.deleteProperty(Object.prototype, field);
        if (previous) Object.defineProperty(Object.prototype, field, previous);
      }
    };
    set(define);
    const projection = createProjection(define, [10, 20, 30]);
    flush();
    for (const rows of [view, projection]) {
      expect(rows.length).toBe(field === "value" ? 3 : 2);
      expect(2 in rows).toBe(field === "value");
    }
    expect(results).toEqual([true, true]);
  }
);

it.each([false, true])("rejects length deletion without staging it (chained=%s)", chained => {
  const { view, setView, dispose } = mount(chained);
  try {
    const keys = Object.keys(view);
    setView(draft => {
      expect(Reflect.deleteProperty(draft, "length")).toBe(false);
      expect(() => delete (draft as any).length).toThrow(TypeError);
      expect(draft.length).toBe(3);
      expect(Reflect.ownKeys(draft)).toContain("length");
    });
    flush();
    expect(view.length).toBe(3);
    expect(Object.keys(view)).toEqual(keys);
    expect(Reflect.ownKeys(view)).toContain("length");
  } finally {
    dispose();
  }
});

it("forwards a rejected length deletion through a projection draft", () => {
  let accepted: boolean | undefined;
  const view = createProjection(
    draft => {
      accepted = Reflect.deleteProperty(draft, "length");
    },
    [10, 20, 30]
  );
  expect(Array.from(view)).toEqual([10, 20, 30]);
  expect(accepted).toBe(false);
});
