let created;
let checkWord;

const newWorker = () => {
  const worker = { postMessage: jest.fn(), terminate: jest.fn() };
  created.push(worker);
  return worker;
};

beforeEach(() => {
  created = [];
  jest.resetModules();
  jest.doMock("./createWorker", () => ({ createWorker: newWorker }));
  ({ checkWord } = require("./index"));
});

const answer = (worker, data) => worker.onmessage({ data });

test("nothing is downloaded before the first word", async () => {
  expect(created).toHaveLength(0);
  const checking = checkWord("boleto");
  expect(created).toHaveLength(1);
  answer(created[0], { id: 1, correct: true, suggestions: [] });
  await expect(checking).resolves.toEqual({ correct: true, suggestions: [] });
});

test("each word gets its own answer, in any order, from one worker", async () => {
  const first = checkWord("nao");
  const second = checkWord("bolteo");
  expect(created).toHaveLength(1);
  answer(created[0], { id: 2, correct: false, suggestions: ["boleto"] });
  answer(created[0], { id: 1, correct: false, suggestions: ["não"] });
  expect((await first).suggestions).toEqual(["não"]);
  expect((await second).suggestions).toEqual(["boleto"]);
});

test.each([
  ["the dictionary does not arrive", w => answer(w, { id: 1, error: "503" })],
  ["the worker does not load", w => w.onerror({ message: "blocked" })]
])("when %s, it fails and the next word tries again", async (_, fail) => {
  const first = checkWord("nao");
  const second = checkWord("voce");
  fail(created[0]);
  await expect(first).rejects.toThrow();
  await expect(second).rejects.toThrow();
  expect(created[0].terminate).toHaveBeenCalled();

  const again = checkWord("nao");
  expect(created).toHaveLength(2);
  answer(created[1], { id: 3, correct: false, suggestions: ["não"] });
  expect((await again).suggestions).toEqual(["não"]);
});
