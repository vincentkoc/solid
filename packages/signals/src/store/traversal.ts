export function createStoreTraversal() {
  type Frame = {
    steps: Generator<void>;
    finish?: () => void;
    parent?: Frame;
  };
  let depth = 0;
  let stack: Frame | undefined;

  function* steps<T>(keys: Iterable<T>, visit: (item: T) => void, indexed: boolean) {
    if (indexed) {
      const array = keys as readonly T[];
      for (let i = 0; i < array.length; i++) {
        visit(array[i]);
        yield;
      }
    } else {
      for (const key of keys) {
        visit(key);
        yield;
      }
    }
  }

  return <T>(keys: Iterable<T>, visit: (k: T) => void, finish?: () => void, indexed = false) => {
    if (depth < 32) {
      depth++;
      try {
        if (indexed) {
          const array = keys as readonly T[];
          for (let i = 0; i < array.length; i++) visit(array[i]);
        } else {
          for (const key of keys) visit(key);
        }
        finish?.();
      } finally {
        depth--;
      }
      return;
    }
    const parent = stack;
    stack = { steps: steps(keys, visit, indexed), finish, parent };
    if (parent) return;
    try {
      while (stack) {
        const current: Frame = stack;
        const next = current.steps.next();
        if (next.done) {
          stack = current.parent;
          current.finish?.();
        }
      }
    } catch (cause) {
      while (stack) {
        try {
          stack.steps.throw(cause);
        } catch {}
        stack = stack.parent;
      }
      throw cause;
    }
  };
}
