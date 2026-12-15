import { expect, it } from "vitest";
import { createMemo, createRenderEffect, createRoot, createSignal, flush } from "../src/index.js";

it("wakes a held reader on the write after a netted rewrite (D-8)", async () => {
  const [key, setKey] = createSignal(0);
  const questions: number[] = [];
  const answers: ((value: number) => void)[] = [];
  const shown: number[] = [];
  const stop = createRoot(dispose => {
    const item = createMemo(() => {
      questions.push(key());
      return new Promise<number>(resolve => answers.push(resolve));
    });
    createRenderEffect(item, value => {
      shown.push(value);
    });
    return dispose;
  });
  try {
    flush();
    answers[0](7);
    await Promise.resolve();
    flush();
    setKey(1);
    flush();
    setKey(2);
    setKey(1);
    flush();
    expect(questions).toEqual([0, 1]);
    setKey(2);
    flush();
    expect(questions).toEqual([0, 1, 2]);
    answers[1](11);
    await Promise.resolve();
    flush();
    expect(shown).toEqual([7]);
    answers[2](12);
    await Promise.resolve();
    flush();
    expect([key(), shown]).toEqual([2, [7, 12]]);
  } finally {
    stop();
  }
});
