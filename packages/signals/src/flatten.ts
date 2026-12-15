import { isNotReadyError, type NotReadyError } from "./core/error.js";

// CARVE 4: `flatten` lived in boundaries.ts but is the general children
// resolver the renderers (`web`, `universal`, `solid`'s `children()`) walk
// through — not a boundary feature. Moved verbatim so the boundary carve
// measures boundaries alone.

function isChildAccessor(value: unknown): value is () => any {
  return typeof value === "function" && !value.length;
}

function isNonRendered(value: unknown): boolean {
  return value == null || typeof value === "boolean" || value === "";
}

/**
 * Resolves nested accessors and arrays in a children tree to their rendered
 * values. See the `children()` helper in solid-js for the memoized form.
 */
export function flatten(
  children: any,
  options?: { skipNonRendered?: boolean; doNotUnwrap?: boolean }
): any {
  if (isChildAccessor(children)) {
    if (options?.doNotUnwrap) return children;
    do {
      children = children();
    } while (isChildAccessor(children));
  }
  if (options?.skipNonRendered && isNonRendered(children)) return;

  if (Array.isArray(children)) {
    let results: any[] = [];
    if (flattenArray(children, results, options)) {
      return () => {
        let nested = [];
        flattenArray(results, nested, { ...options, doNotUnwrap: false });
        return nested;
      };
    }
    return results;
  }
  return children;
}

type FlattenOptions = { skipNonRendered?: boolean; doNotUnwrap?: boolean };

function appendChild(child: any, results: any[], options?: FlattenOptions): any[] | boolean {
  if (isChildAccessor(child)) {
    if (options?.doNotUnwrap) {
      results.push(child);
      return true;
    }
    do {
      child = child();
    } while (isChildAccessor(child));
  }
  if (Array.isArray(child)) return child;
  if (!options?.skipNonRendered || !isNonRendered(child)) results.push(child);
  return false;
}

function flattenArray(
  children: any[],
  results: any[],
  options?: FlattenOptions,
  depth = 0
): boolean {
  if (depth === 16) return flattenDeep(children, results, options);
  let notReady: NotReadyError | null = null;
  let needsUnwrap = false;
  for (let i = 0; i < children.length; i++) {
    try {
      const part = appendChild(children[i], results, options);
      if (part) {
        needsUnwrap =
          part === true || flattenArray(part, results, options, depth + 1) || needsUnwrap;
      }
    } catch (e) {
      if (!isNotReadyError(e)) throw e;
      notReady = e;
    }
  }
  if (notReady) throw notReady;
  return needsUnwrap;
}

function flattenDeep(children: any[], results: any[], options?: FlattenOptions): boolean {
  const parents: [any[], number][] = [];
  let i = 0;
  let notReady: NotReadyError | null = null;
  let needsUnwrap = false;
  for (;;) {
    let readingLength = true;
    try {
      if (i < children.length) {
        readingLength = false;
        const part = appendChild(children[i++], results, options);
        if (part === true) needsUnwrap = true;
        else if (part !== false) {
          // Bound heap frames so endlessly generated arrays still exhaust the native stack.
          if (part === children || parents.length === 64) {
            const deferred = flattenDeep(part, results, options);
            needsUnwrap ||= deferred;
          } else {
            parents.push([children, i]);
            children = part;
            i = 0;
          }
        }
        continue;
      }
    } catch (e) {
      if ((readingLength && !parents.length) || !isNotReadyError(e)) throw e;
      notReady = e;
      if (!readingLength) continue;
    }
    const parent = parents.pop();
    if (!parent) break;
    [children, i] = parent;
  }
  if (notReady) throw notReady;
  return needsUnwrap;
}
