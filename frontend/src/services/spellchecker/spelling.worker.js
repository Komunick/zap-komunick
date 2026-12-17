/* eslint-disable no-restricted-globals */
// Zap Komunick (RF-042): Hunspell with the Brazilian Portuguese dictionary
// (VERO), in the browser and off the main thread. What the person writes never
// leaves the computer.
import { loadModule } from "hunspell-asm";

// by path: the package only exports a loader for Node
const AFFIXES = new URL(
  "../../../node_modules/dictionary-pt/index.aff",
  import.meta.url
);
const WORDS = new URL(
  "../../../node_modules/dictionary-pt/index.dic",
  import.meta.url
);

const download = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`dictionary: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};

const start = async () => {
  const [factory, affixes, words] = await Promise.all([
    loadModule(),
    download(AFFIXES),
    download(WORDS)
  ]);
  return factory.create(
    factory.mountBuffer(affixes, "pt.aff"),
    factory.mountBuffer(words, "pt.dic")
  );
};

const dictionary = start();
// each request reports the failure
dictionary.catch(() => {});

self.onmessage = async ({ data: { id, word } }) => {
  try {
    const hunspell = await dictionary;
    const correct = hunspell.spell(word);
    self.postMessage({
      id,
      correct,
      suggestions: correct ? [] : hunspell.suggest(word)
    });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
