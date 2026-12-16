export function iteratorResult<D extends boolean, T = undefined>(done: D, value?: T) {
  return { done, value };
}
