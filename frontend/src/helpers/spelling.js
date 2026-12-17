// Zap Komunick (RF-042): rules of the spelling suggestions of the composer.

// Words of the team that the Portuguese dictionary does not have.
export const KNOWN_WORDS = [
  "ok",
  "vc",
  "vcs",
  "tb",
  "tbm",
  "pq",
  "pra",
  "pras",
  "pro",
  "pros",
  "whatsapp",
  "zap",
  "pix",
  "sped",
  "esocial",
  "ecac",
  "login",
  "online",
  "link",
  "links",
  "site",
  "sites",
  "backup",
  "feedback",
  "print",
  "prints",
  "superchat",
  "komunick",
  "acessórias"
];

const MAX_SUGGESTIONS = 4;
const WORD = /\p{L}+(?:[-'’]\p{L}+)*/gu;
const ADDRESS_OR_CODE = /[@\d/\\]|www\.|\.\p{L}/u;

const withoutAccents = text =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const isKnown = word => KNOWN_WORDS.includes(word.toLowerCase());

// DARF, CNPJ, FGTS
const isAcronym = word => word.length <= 5 && word === word.toUpperCase();

// The single word under the selection, whole even when only a part of it is
// selected; null for several words, addresses, codes and acronyms.
export const selectedWord = (text, start, end) => {
  if (typeof text !== "string" || !(end > start)) return null;
  const words = [...text.matchAll(WORD)]
    .map(match => ({
      word: match[0],
      start: match.index,
      end: match.index + match[0].length
    }))
    .filter(word => word.start < end && word.end > start);
  if (words.length !== 1) return null;

  const [found] = words;
  const before = text.slice(0, found.start).match(/\S*$/)[0];
  const after = text.slice(found.end).match(/^\S*/)[0];
  if (
    found.word.length < 2 ||
    ADDRESS_OR_CODE.test(`${before}${found.word}${after}`) ||
    isAcronym(found.word) ||
    isKnown(found.word)
  ) {
    return null;
  }
  return found;
};

const hasLettersInOrder = (letters, word) => {
  let position = 0;
  for (const letter of word) {
    if (letter === letters[position]) position += 1;
  }
  return position === letters.length;
};

const likelihood = (typed, suggestion) => {
  const wrong = withoutAccents(typed);
  const right = withoutAccents(suggestion);
  if (right === wrong) return 0; // only the accent was missing
  if (right.includes(" ")) return 3; // the word cut in two
  // one letter forgotten: "clinte" is "cliente" before it is "cline"
  if (
    right.length === wrong.length + 1 &&
    right[0] === wrong[0] &&
    hasLettersInOrder(wrong, right)
  ) {
    return 1;
  }
  return 2;
};

const isCapitalized = word => word[0] !== word[0].toLowerCase();

// "segunda-feira" or "Segunda-Feira", as the person was writing, not both
const withoutRepeated = (typed, suggestions) => {
  const words = new Map();
  suggestions.forEach(suggestion => {
    const key = suggestion.toLowerCase();
    if (
      !words.has(key) ||
      (isCapitalized(suggestion) === isCapitalized(typed) &&
        isCapitalized(words.get(key)) !== isCapitalized(typed))
    ) {
      words.set(key, suggestion);
    }
  });
  return [...words.values()];
};

// The order of the dictionary is kept among equals.
export const bestSuggestions = (typed, suggestions) =>
  withoutRepeated(typed, suggestions)
    .filter(suggestion => suggestion !== typed)
    .map((suggestion, index) => ({
      suggestion,
      index,
      rank: likelihood(typed, suggestion)
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ suggestion }) => suggestion);
