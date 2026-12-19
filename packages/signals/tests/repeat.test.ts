import {
  createEffect,
  createRoot,
  isDisposed,
  getOwner,
  createSignal,
  createStore,
  flush,
  onCleanup,
  repeat
} from "../src/index.js";

it("should compute keyed map", () => {
  const [source, setSource] = createStore<Array<{ id: string }>>([
    { id: "a" },
    { id: "b" },
    { id: "c" }
  ]);

  const computed = vi.fn();

  const map = repeat(
    () => source.length,
    index => {
      computed();
      return {
        get id() {
          return source[index].id;
        },
        get index() {
          return index;
        }
      };
    }
  );

  const [a, b, c] = map();
  expect(a.id).toBe("a");
  expect(a.index).toBe(0);
  expect(b.id).toBe("b");
  expect(b.index).toBe(1);
  expect(c.id).toBe("c");
  expect(c.index).toBe(2);
  expect(computed).toHaveBeenCalledTimes(3);

  // Move values around
  setSource(p => {
    [p[0], p[1]] = [p[1], p[0]];
  });
  flush();

  const [a2, b2, c2] = map();
  expect(a2.id).toBe("b");
  expect(a === a2).toBeTruthy();
  expect(a2.index).toBe(0);
  expect(b2.id).toBe("a");
  expect(b2.index).toBe(1);
  expect(b === b2).toBeTruthy();
  expect(c2.id).toBe("c");
  expect(c2.index).toBe(2);
  expect(c === c2).toBeTruthy();
  expect(computed).toHaveBeenCalledTimes(3);

  // Add new value
  setSource(p => {
    p.push({ id: "d" });
  });
  flush();

  expect(map().length).toBe(4);
  expect(map()[map().length - 1].id).toBe("d");
  expect(map()[map().length - 1].index).toBe(3);
  expect(computed).toHaveBeenCalledTimes(4);

  // Remove value
  setSource(p => {
    p.pop();
  });
  flush();

  expect(map().length).toBe(3);
  expect(map()[0].id).toBe("b");
  expect(map()[0] === a2 && map()[0] === a).toBeTruthy();
  expect(computed).toHaveBeenCalledTimes(4);

  // Empty
  setSource(p => {
    p.length = 0;
  });
  flush();

  expect(map().length).toBe(0);
  expect(computed).toHaveBeenCalledTimes(4);
});

it("should notify observer", () => {
  const [source, setSource] = createStore([{ id: "a" }, { id: "b" }, { id: "c" }]);

  const map = repeat(
    () => source.length,
    index => {
      return {
        get id() {
          return source[index].id;
        }
      };
    }
  );

  const effect = vi.fn();
  createRoot(() => createEffect(map, effect));
  flush();

  setSource(prev => {
    prev.pop();
  });
  flush();
  expect(effect).toHaveBeenCalledTimes(2);
});

it("should compute map when key by index", () => {
  const [source, setSource] = createSignal([1, 2, 3]);

  const computed = vi.fn();
  const map = repeat(
    () => source().length,
    index => {
      computed();
      return {
        get id() {
          return source()[index] * 2;
        },
        get index() {
          return index;
        }
      };
    }
  );

  const [a, b, c] = map();
  expect(a.index).toBe(0);
  expect(a.id).toBe(2);
  expect(b.index).toBe(1);
  expect(b.id).toBe(4);
  expect(c.index).toBe(2);
  expect(c.id).toBe(6);
  expect(computed).toHaveBeenCalledTimes(3);

  // Move values around
  setSource([3, 2, 1]);
  flush();

  const [a2, b2, c2] = map();
  expect(a2.index).toBe(0);
  expect(a2.id).toBe(6);
  expect(a === a2).toBeTruthy();
  expect(b2.index).toBe(1);
  expect(b2.id).toBe(4);
  expect(b === b2).toBeTruthy();
  expect(c2.index).toBe(2);
  expect(c2.id).toBe(2);
  expect(c === c2).toBeTruthy();
  expect(computed).toHaveBeenCalledTimes(3);

  // Add new value
  setSource([3, 2, 1, 4]);
  flush();

  expect(map().length).toBe(4);
  expect(map()[map().length - 1].index).toBe(3);
  expect(map()[map().length - 1].id).toBe(8);
  expect(computed).toHaveBeenCalledTimes(4);

  // Remove value
  setSource([2, 1, 4]);
  flush();

  expect(map().length).toBe(3);
  expect(map()[0].id).toBe(4);

  // Empty
  setSource([]);
  flush();

  expect(map().length).toBe(0);
  expect(computed).toHaveBeenCalledTimes(4);
});

it("maps each slot once when consecutive large indexes round to the same number", () => {
  const start = Number.MAX_SAFE_INTEGER;
  const [from, setFrom] = createSignal(start);
  const [count, setCount] = createSignal(2);
  const calls: number[] = [];
  const retired: number[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      count,
      index => {
        const id = calls.length;
        calls.push(index);
        onCleanup(() => retired.push(id));
        return id;
      },
      { from }
    )
  }));

  expect(view()).toEqual([0, 1]);
  expect(calls).toEqual([start, start + 1]);
  setCount(0);
  flush();
  expect(view()).toEqual([]);
  setCount(3);
  flush();
  expect(view()).toEqual([2, 3, 4]);
  expect(calls.slice(2)).toEqual([start, start + 1, start + 2]);
  setFrom(0);
  flush();
  expect(view()).toEqual([5, 6, 7]);
  expect(retired).toEqual([1, 0, 2, 3, 4]);
  dispose();
  expect([...retired].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

it("keeps existing slots when only the count changes at a rounded index", () => {
  const from = Number.MAX_SAFE_INTEGER;
  const [count, setCount] = createSignal(2);
  const retired: number[] = [];
  let calls = 0;
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      count,
      index => {
        const id = calls++;
        onCleanup(() => retired.push(id));
        return { id, index };
      },
      { from: () => from }
    )
  }));

  try {
    const initial = view();
    expect(initial.map(row => row.id)).toEqual([0, 1]);
    setCount(3);
    flush();
    expect(view().map(row => row.id)).toEqual([0, 1, 2]);
    expect(view()[1]).toBe(initial[1]);
    expect(view()[2].index).toBe(initial[1].index);
    expect(retired).toEqual([]);
    setCount(2);
    flush();
    expect(view()[1]).toBe(initial[1]);
    expect(retired).toEqual([2]);
  } finally {
    dispose();
  }
  expect(calls).toBe(3);
  expect(retired).toEqual([2, 1, 0]);
});

it("keeps the shared fractional row when its slot cannot be recovered by subtraction", () => {
  const [window, setWindow] = createSignal([0.4, 2]);
  const retired: number[] = [];
  const rows: { index: number }[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        onCleanup(() => retired.push(index));
        const row = { index };
        rows.push(row);
        return row;
      },
      { from: () => window()[0] }
    )
  }));

  try {
    view();
    setWindow([1.4, 1]);
    flush();
    expect(view()).toHaveLength(1);
    expect(view()[0]).toBe(rows[1]);
    expect(retired).toEqual([0.4]);
    setWindow([5, 1]);
    flush();
    expect(view()).toEqual([{ index: 5 }]);
    expect(retired).toEqual([0.4, 1.4]);
  } finally {
    dispose();
  }
  expect(retired).toEqual([0.4, 1.4, 5]);
});

it.each([false, true])(
  "disposes a disjoint row across integer and fractional origins (reverse: %s)",
  reverse => {
    const large = 2 ** 54;
    const [first, second] = reverse ? [0.5, large] : [large, 0.5];
    const [from, setFrom] = createSignal(first);
    const retired: number[] = [];
    const { view, dispose } = createRoot(dispose => ({
      dispose,
      view: repeat(
        () => 1,
        index => {
          onCleanup(() => retired.push(index));
          return index;
        },
        { from }
      )
    }));

    try {
      expect(view()).toEqual([first]);
      setFrom(second);
      flush();
      expect(view()).toEqual([second]);
      expect(retired).toEqual([first]);
    } finally {
      dispose();
    }
    expect(retired).toEqual([first, second]);
  }
);

it("reuses only shared indexes when fractional windows intersect", () => {
  const [from, setFrom] = createSignal(0);
  const cleaned: number[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => 2,
      index => {
        onCleanup(() => cleaned.push(index));
        return { index };
      },
      { from }
    )
  }));

  expect(view().map(row => row.index)).toEqual([0, 1]);
  setFrom(0.5);
  flush();
  const half = view();
  expect(half.map(row => row.index)).toEqual([0.5, 1.5]);
  expect(cleaned).toEqual([0, 1]);
  setFrom(1.5);
  flush();
  expect(view()[0]).toBe(half[1]);
  expect(view().map(row => row.index)).toEqual([1.5, 2.5]);
  expect(cleaned).toEqual([0, 1, 0.5]);
  dispose();
  expect([...cleaned].sort((a, b) => a - b)).toEqual([0, 0.5, 1, 1.5, 2.5]);
});

it("retains an equal numeric index when adjacent fractional offsets round differently", () => {
  const [from, setFrom] = createSignal(0.3);
  const retired: number[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => 2,
      index => {
        onCleanup(() => retired.push(index));
        return { index };
      },
      { from }
    )
  }));
  const [first, second] = view();
  setFrom(0.1 + 0.2);
  flush();
  expect(view()[0]).not.toBe(first);
  expect(view()[0].index).toBe(0.1 + 0.2);
  expect(view()[1]).toBe(second);
  expect(retired).toEqual([0.3]);
  dispose();
  expect([...retired].sort((a, b) => a - b)).toEqual([0.3, 0.1 + 0.2, 1.3]);
});

it.each([2, 3])("recreates %i fractional rows after a disjoint integer window", count => {
  const [window, setWindow] = createSignal([-0.4, 1]);
  const retired: { index: number }[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        const row = { index };
        onCleanup(() => retired.push(row));
        return row;
      },
      { from: () => window()[0] }
    )
  }));
  try {
    const first = view()[0];
    setWindow([-2, 2]);
    flush();
    const integers = view();
    expect(integers.map(row => row.index)).toEqual([-2, -1]);
    expect(retired).toEqual([first]);
    setWindow([-0.4, count]);
    flush();
    const fractional = view();
    expect(fractional.map(row => row.index)).toEqual([-0.4, 0.6, 1.6].slice(0, count));
    expect(fractional[0]).not.toBe(first);
    expect(retired).toEqual([first, ...integers]);
    setWindow([10, 1]);
    flush();
    expect(view().map(row => row.index)).toEqual([10]);
    expect(retired).toEqual([first, ...integers, ...fractional]);
  } finally {
    dispose();
  }
});

it("disposes departing fractional rows in the order their indexes were visited", () => {
  const [window, setWindow] = createSignal([0.4, 3]);
  const made: number[] = [];
  const closed: number[] = [];
  const { dispose, view } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        made.push(index);
        onCleanup(() => closed.push(index));
        return index;
      },
      { from: () => window()[0] }
    )
  }));
  try {
    view();
    const first = made.slice();
    expect(first).toHaveLength(3);
    setWindow([-4, 1]);
    flush();
    expect(view()).toEqual([-4]);
    expect(closed).toEqual(first);
  } finally {
    dispose();
  }
  expect(closed).toEqual(made);
});

it("distinguishes adjacent callback indexes that subtract to the same slot", () => {
  const [window, setWindow] = createSignal([-1.8, 5]);
  const { dispose, view } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => ({ index }),
      { from: () => window()[0] }
    )
  }));
  try {
    const previous = view()[2];
    expect(previous.index).toBe(0.19999999999999996);
    setWindow([-1.7999999999999998, 3]);
    flush();
    const next = view()[2];
    expect(next.index).toBe(0.20000000000000018);
    expect(next).not.toBe(previous);
  } finally {
    dispose();
  }
});

it("keeps retained fractional rows when a new mapper throws", () => {
  const [window, setWindow] = createSignal([0.5, 2]);
  const failure = new Error("row unavailable");
  const made: { index: number }[] = [];
  const closed: { index: number }[] = [];
  let fail = true;
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        const row = { index };
        made.push(row);
        onCleanup(() => closed.push(row));
        if (index === 3.5 && fail) throw failure;
        return row;
      },
      { from: () => window()[0] }
    )
  }));
  try {
    const initial = view();
    setWindow([1.5, 3]);
    flush();
    let thrown: unknown;
    try {
      view();
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error | undefined)?.cause).toBe(failure);
    expect(closed).toEqual(made.slice(2));
    expect(closed).toHaveLength(2);
    fail = false;
    setWindow([1.5, 4]);
    flush();
    const retried = view();
    expect(retried[0]).toBe(initial[1]);
    expect(retried[1]).not.toBe(made[2]);
    expect(closed).toEqual([made[2], made[3], initial[0]]);
    expect(retried.map(row => row.index)).toEqual([1.5, 2.5, 3.5, 4.5]);
  } finally {
    dispose();
  }
  expect(new Set(closed)).toEqual(new Set(made));
  expect(closed).toHaveLength(made.length);
});

it("keeps the committed owner when rollback crosses rounded fractional indexes", () => {
  const [window, setWindow] = createSignal([0.3, 1]);
  const closed: number[] = [];
  const failure = new Error("row failed");
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        const owner = getOwner()!;
        onCleanup(() => closed.push(index));
        if (index === 1.3) throw failure;
        return { index, owner };
      },
      { from: () => window()[0] }
    )
  }));
  try {
    const committed = view()[0];
    setWindow([-1.7, 5]);
    flush();
    let thrown: unknown;
    try {
      view();
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error | undefined)?.cause).toBe(failure);
    expect(closed).toEqual([-1.7, -0.7, 0.30000000000000004, 1.3]);
    expect(isDisposed(committed.owner)).toBe(false);
    setWindow([0.3, 1]);
    flush();
    expect(view()[0]).toBe(committed);
  } finally {
    dispose();
  }
  expect(closed).toEqual([-1.7, -0.7, 0.30000000000000004, 1.3, 0.3]);
});

it("rolls back newly mapped fractional rows inside the numeric overlap", () => {
  const [window, setWindow] = createSignal([-2, 2]);
  const failure = new Error("new row failed");
  const closed: number[] = [];
  let fail = true;
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        onCleanup(() => closed.push(index));
        if (fail && index === 0.6) throw failure;
        return index;
      },
      { from: () => window()[0] }
    )
  }));
  try {
    expect(view()).toEqual([-2, -1]);
    setWindow([-0.4, 3]);
    flush();
    let thrown: unknown;
    try {
      view();
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error | undefined)?.cause).toBe(failure);
    expect(closed).toEqual([-0.4, 0.6]);
    fail = false;
    setWindow([-0.4, 3]);
    flush();
    expect(view()).toEqual([-0.4, 0.6, 1.6]);
    expect(closed).toEqual([-0.4, 0.6, -2, -1]);
  } finally {
    dispose();
  }
});

it("can shift again after crossing fractional origins with different rounding", () => {
  const [from, setFrom] = createSignal(-1.5e-16);
  const disposed: number[] = [];
  const created: number[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => 1,
      index => {
        created.push(index);
        onCleanup(() => disposed.push(index));
        return { index };
      },
      { from }
    )
  }));
  try {
    view();
    for (const start of [0.1 + 0.2, 0]) {
      setFrom(start);
      flush();
      view();
    }
  } finally {
    dispose();
  }
  expect(disposed.slice().sort((a, b) => a - b)).toEqual(created.slice().sort((a, b) => a - b));
});

it("retains a row reached by incrementing a fractional offset", () => {
  const [window, setWindow] = createSignal([-1.5e-16, 3]);
  const mapped: { index: number }[] = [];
  const retired: number[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        const row = { index };
        mapped.push(row);
        onCleanup(() => retired.push(index));
        return row;
      },
      { from: () => window()[0] }
    )
  }));
  try {
    view();
    expect(mapped[2].index).toBe(2);
    setWindow([2, 1]);
    flush();
    expect(view()[0]).toBe(mapped[2]);
    expect(retired).not.toContain(2);
  } finally {
    dispose();
  }
});

it("retains a shared row when its exclusive end rounds back to its index", () => {
  const start = Number.MAX_SAFE_INTEGER;
  const [window, setWindow] = createSignal([start, 2]);
  const retired: number[] = [];
  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => window()[1],
      index => {
        onCleanup(() => retired.push(index));
        return { index };
      },
      { from: () => window()[0] }
    )
  }));

  const shared = view()[1];
  expect(shared.index).toBe(start + 1);
  setWindow([start + 1, 1]);
  flush();
  expect(view()[0]).toBe(shared);
  expect(retired).toEqual([start]);
  setWindow([start + 1, 1]);
  flush();
  expect(view()[0]).toBe(shared);
  expect(retired).toEqual([start]);
  dispose();
  expect(retired).toEqual([start, start + 1]);
});

it("disposes the rows that leave the window when `from` advances from a non-zero offset", () => {
  const cleanups: number[] = [];
  const [from, setFrom] = createSignal(1);

  const map = createRoot(() =>
    repeat(
      () => 3,
      index => {
        onCleanup(() => cleanups.push(index));
        return index;
      },
      { from }
    )
  );

  expect(map()).toEqual([1, 2, 3]);

  // slide window 1-3 -> 3-5: rows 1 and 2 leave, row 3 stays
  setFrom(3);
  flush();

  expect(map()).toEqual([3, 4, 5]);
  expect(cleanups.sort((a, b) => a - b)).toEqual([1, 2]);
});

it("should retain instances when only `offset` changes", () => {
  const [source] = createStore<Array<{ id: string }>>([
    { id: "a" },
    { id: "b" },
    { id: "c" },
    { id: "d" },
    { id: "e" }
  ]);
  const [count, setCount] = createSignal(3);
  const [from, setFrom] = createSignal(0);

  const computed = vi.fn();

  const map = repeat(
    count,
    index => {
      computed();
      return {
        get id() {
          return source[index].id;
        },
        get index() {
          return index;
        }
      };
    },
    { from }
  );

  const [a, b, c, d] = map();
  expect(a.id).toBe("a");
  expect(a.index).toBe(0);
  expect(b.id).toBe("b");
  expect(b.index).toBe(1);
  expect(c.id).toBe("c");
  expect(c.index).toBe(2);
  expect(d).toBeUndefined();
  expect(computed).toHaveBeenCalledTimes(3);

  setFrom(2);
  flush();
  const [c2, d2, e2] = map();
  expect(c2.id).toBe("c");
  expect(c2.index).toBe(2);
  expect(d2.id).toBe("d");
  expect(d2.index).toBe(3);
  expect(e2.id).toBe("e");
  expect(e2.index).toBe(4);
  expect(computed).toHaveBeenCalledTimes(5);

  setFrom(1);
  flush();
  const [b3, c3, d3, e3] = map();
  expect(b3.id).toBe("b");
  expect(b3.index).toBe(1);
  expect(c3.id).toBe("c");
  expect(c3.index).toBe(2);
  expect(d3.id).toBe("d");
  expect(d3.index).toBe(3);
  expect(e3).toBeUndefined();
  expect(computed).toHaveBeenCalledTimes(6);

  setCount(4);
  flush();
  const [b4, c4, d4, e4] = map();
  expect(b4.id).toBe("b");
  expect(b4.index).toBe(1);
  expect(c4.id).toBe("c");
  expect(c4.index).toBe(2);
  expect(d4.id).toBe("d");
  expect(d4.index).toBe(3);
  expect(e4.id).toBe("e");
  expect(e4.index).toBe(4);
  expect(computed).toHaveBeenCalledTimes(7);
});

it("recovers when count goes to 0, from changes, and count comes back nonzero (#2767)", () => {
  const [count, setCount] = createSignal(2);
  const [from, setFrom] = createSignal(2);

  const map = repeat(count, index => ({ index }), { from });

  let snapshot: any[] = [];
  createRoot(() => {
    createEffect(map, rows => {
      snapshot = rows;
    });
  });
  flush();
  expect(snapshot.map(r => r.index)).toEqual([2, 3]);

  // 1. clear rows
  setCount(0);
  flush();
  expect(snapshot.map((r: any) => r.index)).toEqual([]);

  // 2. show row 0 — simultaneously moves `from` to 0 and `count` to 1.
  // Without the `_offset` reset this throws "Cannot read properties of
  // undefined (reading 'dispose')" inside updateRepeat.
  setFrom(0);
  setCount(1);
  flush();
  expect(snapshot.map((r: any) => r.index)).toEqual([0]);
});

it("slides the window backwards: disposes departing rows and retains the overlap (#2767)", () => {
  const [from, setFrom] = createSignal(3);
  const disposed: number[] = [];

  const map = repeat(
    () => 3,
    index => {
      onCleanup(() => disposed.push(index));
      return { index };
    },
    { from }
  );

  let snapshot: any[] = [];
  createRoot(() => {
    createEffect(map, rows => {
      snapshot = rows.slice();
    });
  });
  flush();
  expect(snapshot.map(r => r.index)).toEqual([3, 4, 5]);
  const retained = snapshot[0]; // row at global index 3

  // window 3-5 -> 1-3: rows 4 and 5 leave, rows 1 and 2 enter, row 3 stays
  setFrom(1);
  flush();
  expect(snapshot.map(r => r.index)).toEqual([1, 2, 3]);
  // overlap row is the same instance, now at the tail
  expect(snapshot[2]).toBe(retained);
  // only the departing rows were disposed
  expect(disposed.sort()).toEqual([4, 5]);
});

describe("disjoint window jumps", () => {
  function windowed() {
    const [from, setFrom] = createSignal(0);
    let created = 0;
    let cleaned = 0;
    let view!: () => number[];
    createRoot(() => {
      view = repeat(
        () => 3,
        i => {
          created++;
          onCleanup(() => cleaned++);
          return i;
        },
        { from }
      );
    });
    flush();
    return {
      view,
      jump: (n: number) => {
        setFrom(n);
        flush();
      },
      live: () => created - cleaned
    };
  }

  it("a forward jump larger than the window creates only the window's rows", () => {
    const w = windowed();
    expect(w.view()).toEqual([0, 1, 2]);
    expect(w.live()).toBe(3);
    w.jump(10);
    expect(w.view()).toEqual([10, 11, 12]);
    expect(w.live()).toBe(3);
  });

  it("repeated disjoint jumps do not accumulate live scopes", () => {
    const w = windowed();
    w.jump(10);
    w.jump(20);
    expect(w.view()).toEqual([20, 21, 22]);
    expect(w.live()).toBe(3);
  });

  it("a backward disjoint jump maps the new window without crashing", () => {
    const w = windowed();
    w.jump(20);
    expect(() => w.jump(0)).not.toThrow();
    expect(w.view()).toEqual([0, 1, 2]);
    expect(w.live()).toBe(3);
  });

  it("initial render with a nonzero `from` maps only the window", () => {
    const [from] = createSignal(10);
    let created = 0;
    let view!: () => number[];
    createRoot(() => {
      view = repeat(
        () => 3,
        i => {
          created++;
          return i;
        },
        { from }
      );
    });
    flush();
    expect(view()).toEqual([10, 11, 12]);
    expect(created).toBe(3);
  });
});

it("disposes rows and shows the fallback when count becomes undefined", () => {
  const [count, setCount] = createSignal<number | undefined>(2);
  const disposed: number[] = [];

  const { view, dispose } = createRoot(dispose => ({
    dispose,
    view: repeat(
      () => count()!,
      index => {
        onCleanup(() => disposed.push(index));
        return index;
      },
      { fallback: () => "empty" }
    )
  }));

  try {
    expect(view()).toEqual([0, 1]);

    setCount(undefined);
    flush();

    const rows = view();
    expect(disposed.sort((a, b) => a - b)).toEqual([0, 1]);
    expect(rows).toEqual(["empty"]);
  } finally {
    dispose();
  }
});

it("shows the fallback when count is NaN", () => {
  createRoot(dispose => {
    try {
      const view = repeat(
        () => NaN,
        index => index,
        { fallback: () => "empty" }
      );

      expect(view()).toEqual(["empty"]);
    } finally {
      dispose();
    }
  });
});

it("shows the fallback when count is negative", () => {
  createRoot(dispose => {
    try {
      const view = repeat(
        () => -1,
        index => index,
        { fallback: () => "empty" }
      );

      expect(view()).toEqual(["empty"]);
    } finally {
      dispose();
    }
  });
});
