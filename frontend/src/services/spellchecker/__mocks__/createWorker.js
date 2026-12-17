// Jest does not read `import.meta` and has no Web Worker (see "jest" in
// package.json): in the tests, the dictionary never answers by itself.
export const createWorker = () => ({
  postMessage: () => {},
  terminate: () => {}
});
