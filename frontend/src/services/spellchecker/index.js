import { createWorker } from "./createWorker";

// Zap Komunick (RF-043): the dictionary (about 5 MB, kept by the browser's
// cache) is only downloaded when the first word is checked.
let worker = null;
let lastId = 0;
const waiting = new Map();

// The next word starts again, with a new worker.
const giveUp = error => {
  worker?.terminate();
  worker = null;
  waiting.forEach(({ reject }) => reject(error));
  waiting.clear();
};

const getWorker = () => {
  if (!worker) {
    worker = createWorker();
    worker.onmessage = ({ data: { id, error, ...result } }) => {
      if (error) {
        giveUp(new Error(error));
        return;
      }
      waiting.get(id)?.resolve(result);
      waiting.delete(id);
    };
    worker.onerror = event => giveUp(new Error(event.message));
  }
  return worker;
};

// { correct, suggestions }
export const checkWord = word =>
  new Promise((resolve, reject) => {
    const target = getWorker();
    lastId += 1;
    waiting.set(lastId, { resolve, reject });
    target.postMessage({ id: lastId, word });
  });
