// Serial promise queue. `add` returns completion; errors don't poison later tasks.
export function createSerialQueue() {
  let tail = Promise.resolve();

  return {
    async add(task) {
      const run = tail.then(task, task);
      tail = run.catch(() => {});
      return run;
    },
  };
}
