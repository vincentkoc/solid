import {
  addEvent,
  delegateEvents,
  registerDelegatedRoot,
  unregisterDelegatedRoot
} from "../../src/client.js";

describe("delegated root registration", () => {
  it.each([false, true])(
    "stops installing listeners on a released root (replacement = %s)",
    replace => {
      const first = "registration-first",
        next = "registration-next";
      delegateEvents([first, next]);
      const root = document.createElement("div");
      const button = root.appendChild(document.createElement("button"));
      const handler = vi.fn();
      addEvent(button, first, handler, true);
      const nativeAdd = root.addEventListener;
      const staleAdds = [];
      let interrupted = false,
        released = false;
      root.addEventListener = function (name, fn, capture) {
        const result = nativeAdd.call(this, name, fn, capture);
        if (released) staleAdds.push([name, !!capture]);
        if (!interrupted && name === first && capture) {
          interrupted = true;
          unregisterDelegatedRoot(root);
          if (replace) registerDelegatedRoot(root);
          released = true;
        }
        return result;
      };
      try {
        registerDelegatedRoot(root);
        expect(interrupted).toBe(true);
        expect(staleAdds).toEqual([]);
        button.dispatchEvent(new Event(first, { bubbles: true }));
        expect(handler).toHaveBeenCalledTimes(replace ? 1 : 0);
        unregisterDelegatedRoot(root);
        button.dispatchEvent(new Event(first, { bubbles: true }));
        expect(handler).toHaveBeenCalledTimes(replace ? 1 : 0);
      } finally {
        unregisterDelegatedRoot(root);
      }
    }
  );
});
