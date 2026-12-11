// pdf.js reads each page's text with `for await (… of readableStream)`, and
// Safari on iPhone cannot iterate a ReadableStream that way:
// it failed with "TypeError: undefined is not a function (near '...e of t...')".
// Add the iterator where it is missing. Imported before pdf.js.
type IterableStream = ReadableStream & {
  values?: (options?: {
    preventCancel?: boolean;
  }) => AsyncIterableIterator<unknown>;
  [Symbol.asyncIterator]?: () => AsyncIterableIterator<unknown>;
};
const proto =
  typeof ReadableStream === "undefined"
    ? undefined
    : (ReadableStream.prototype as IterableStream);
if (proto && typeof proto[Symbol.asyncIterator] !== "function") {
  const values = function (
    this: ReadableStream,
    { preventCancel = false } = {},
  ): AsyncIterableIterator<unknown> {
    const reader = this.getReader();
    return {
      async next() {
        try {
          const result = await reader.read();
          if (result.done) reader.releaseLock();
          return result as IteratorResult<unknown>;
        } catch (e) {
          reader.releaseLock();
          throw e;
        }
      },
      async return(value?: unknown) {
        if (!preventCancel) {
          const cancelled = reader.cancel(value);
          reader.releaseLock();
          await cancelled;
        } else {
          reader.releaseLock();
        }
        return { done: true, value };
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
  };
  const iterate = proto.values ?? values;
  for (const key of ["values", Symbol.asyncIterator])
    Object.defineProperty(proto, key, {
      value: iterate,
      writable: true,
      configurable: true,
    });
}
export {};
