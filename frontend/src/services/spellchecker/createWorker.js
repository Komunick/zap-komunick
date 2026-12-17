// On its own because the tests replace it (__mocks__/createWorker.js).
export const createWorker = () =>
  new Worker(new URL("./spelling.worker.js", import.meta.url));
