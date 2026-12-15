import { Session } from "node:inspector/promises";
import { setImmediate } from "node:timers/promises";

export async function collectGarbage() {
  await setImmediate();
  const inspector = new Session();
  inspector.connect();
  try {
    await inspector.post("HeapProfiler.collectGarbage");
    await inspector.post("HeapProfiler.collectGarbage");
  } finally {
    inspector.disconnect();
  }
}
