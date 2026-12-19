/**
 * @vitest-environment jsdom
 */
import { describe, expect, test, vi } from "vitest";
import {
  addEvent,
  delegateEvents,
  getDelegatedRoot,
  registerDelegatedRoot,
  render,
  unregisterDelegatedRoot
} from "../src/client.js";

describe("delegated EventListenerObject handlers", () => {
  test("dispatches delegated events through handleEvent", () => {
    const handleEvent = vi.fn();
    const listener = { handleEvent };
    const element = document.createElement("button");
    const container = document.createElement("div");
    document.body.append(container);
    const dispose = render(() => element, container);

    try {
      addEvent(element, "click", listener, true);
      delegateEvents(["click"]);
      element.click();

      expect(handleEvent).toHaveBeenCalledOnce();
      expect(handleEvent.mock.instances[0]).toBe(listener);
      expect(handleEvent.mock.calls[0][0]).toBeInstanceOf(MouseEvent);
    } finally {
      dispose();
      container.remove();
    }
  });

  test("replaces a bound tuple without retaining its data slot", () => {
    const previous = vi.fn();
    const handleEvent = vi.fn();
    const element = document.createElement("button");
    const container = document.createElement("div");
    document.body.append(container);
    const dispose = render(() => element, container);

    try {
      addEvent(element, "click", [previous, "stale"] as any, true);
      addEvent(element, "click", { handleEvent }, true);
      delegateEvents(["click"]);
      element.click();

      expect(previous).not.toHaveBeenCalled();
      expect(handleEvent).toHaveBeenCalledOnce();
    } finally {
      dispose();
      container.remove();
    }
  });
});

test("late delegation detaches the listener pair only after the last root registration", () => {
  const root = document.createElement("div");
  const button = document.createElement("button");
  root.append(button);
  const add = vi.spyOn(root, "addEventListener");
  const remove = vi.spyOn(root, "removeEventListener");
  const name = "late-root-event";
  const listener = vi.fn();
  addEvent(button, name, listener, true);
  registerDelegatedRoot(root);
  registerDelegatedRoot(root);
  try {
    delegateEvents([name, name]);
    const installed = add.mock.calls.filter(([type]) => type === name);
    expect(installed).toHaveLength(2);
    expect(installed.map(call => Boolean(call[2]))).toEqual([true, false]);
    unregisterDelegatedRoot(root);
    button.dispatchEvent(new Event(name, { bubbles: true }));
    expect(listener).toHaveBeenCalledOnce();
    expect(remove.mock.calls.filter(([type]) => type === name)).toEqual([]);

    unregisterDelegatedRoot(root);
    expect(remove.mock.calls.filter(([type]) => type === name)).toEqual(installed);
    button.dispatchEvent(new Event(name, { bubbles: true }));
    expect(listener).toHaveBeenCalledOnce();

    registerDelegatedRoot(root);
    button.dispatchEvent(new Event(name, { bubbles: true }));
    expect(listener).toHaveBeenCalledTimes(2);
  } finally {
    unregisterDelegatedRoot(root);
    unregisterDelegatedRoot(root);
    add.mockRestore();
    remove.mockRestore();
  }
});

test("a listener attached during final teardown is removed with its container", () => {
  const a = document.createElement("div");
  const b = document.createElement("div");
  const first = "during-attach";
  const second = "during-detach";
  const listener = vi.fn();
  const add = a.addEventListener.bind(a);
  const remove = b.removeEventListener.bind(b);
  const onAdd = vi.spyOn(a, "addEventListener").mockImplementation((name, fn, options) => {
    add(name, fn, options);
    if (name === first && options === true) {
      delegateEvents([second]);
      unregisterDelegatedRoot(b);
    }
  });
  const onRemove = vi.spyOn(b, "removeEventListener").mockImplementation((name, fn, options) => {
    remove(name, fn, options);
    if (name === second && !options) registerDelegatedRoot(b);
  });
  try {
    registerDelegatedRoot(a);
    registerDelegatedRoot(b);
    addEvent(b, first, listener, true);
    delegateEvents([first]);
    unregisterDelegatedRoot(b);
    b.dispatchEvent(new Event(first, { bubbles: true }));
    expect(listener).not.toHaveBeenCalled();
  } finally {
    onAdd.mockRestore();
    onRemove.mockRestore();
    unregisterDelegatedRoot(a);
    unregisterDelegatedRoot(b);
  }
});

test.each([
  ["capture", false],
  ["capture", true],
  ["bubble", false],
  ["bubble", true]
])(
  "removing the old %s listener preserves a replacement group (forward first: %s)",
  (phase, first) => {
    const root = document.createElement("section");
    const probe = root.appendChild(document.createElement("button"));
    const names = ["replace-group", "replace-group-next"];
    const delivered = vi.fn();
    for (const name of names) addEvent(probe, name, delivered, true);
    delegateEvents(names);
    registerDelegatedRoot(root);
    let armed = true;
    const native = root.removeEventListener.bind(root);
    const hook = vi.spyOn(root, "removeEventListener").mockImplementation((type, fn, capture) => {
      if (armed && type === names[0] && !!capture === (phase === "capture")) {
        armed = false;
        if (first) native(type, fn, capture);
        registerDelegatedRoot(root);
        unregisterDelegatedRoot(root);
        registerDelegatedRoot(root);
        if (!first) native(type, fn, capture);
      } else native(type, fn, capture);
    });
    try {
      unregisterDelegatedRoot(root);
      for (const name of names) {
        const event = new Event(name, { bubbles: true });
        probe.dispatchEvent(event);
        probe.dispatchEvent(event);
      }
      expect(delivered).toHaveBeenCalledTimes(4);
      expect(getDelegatedRoot(probe)).toBe(root);
      unregisterDelegatedRoot(root);
      probe.dispatchEvent(new Event(names[0], { bubbles: true }));
      expect(delivered).toHaveBeenCalledTimes(4);
      expect(getDelegatedRoot(probe)).toBeUndefined();
    } finally {
      hook.mockRestore();
      unregisterDelegatedRoot(root);
    }
  }
);
