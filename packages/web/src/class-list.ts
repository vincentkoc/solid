import type { JSX } from "../jsx/jsx.js";

export function flattenClassList(
  list: JSX.ClassValue[],
  result: Record<string, boolean | undefined> = Object.create(null)
): Record<string, boolean | undefined> {
  for (let i = 0, len = list.length; i < len; i++) {
    const item = list[i];
    if (Array.isArray(item)) flattenClassList(item, result);
    else if (typeof item === "object") Object.assign(result, item);
    else if (typeof item !== "boolean" && (item || item === 0)) result[item] = true;
  }
  return result;
}
