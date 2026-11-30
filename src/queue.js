// Serial promise queue. `add` returns completion; errors don't poison later tasks.
export function createSerialQueue() {
  let tail = Promise.resolve();
  let size = 0;

  return {
    get size() { return size; },
    async add(task) {
      size++;
      const run = tail.then(task, task);
      tail = run.catch(() => {});
      try { return await run; } finally { size--; }
    },
    async drain() { await tail; },
  };
}
