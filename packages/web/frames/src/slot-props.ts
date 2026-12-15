export function setSlotProp(props: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(props, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    });
  } else props[key] = value;
}
