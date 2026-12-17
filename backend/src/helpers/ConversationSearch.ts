// Zap Komunick: the search inside one conversation (docs/PRD.md, RF-041).
// Pure rules: what may be searched and the excerpt shown for each result.

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 200;
export const SEARCH_PAGE_SIZE = 50;

const EXCERPT_BEFORE = 40;
const EXCERPT_LENGTH = 160;
const VCARD_PREFIX = '{"ticketzvCard":';

export interface SearchExcerpt {
  before: string;
  match: string;
  after: string;
}

// Spaces and line breaks count as one space, on both sides of the comparison:
// a phrase is found even when the message breaks the line in the middle of it.
export const collapseSpaces = (text: string): string =>
  text.replace(/\s+/g, " ").trim();

// What the attendant typed, ready to search; null when it is too short (or
// has no letter, number or symbol at all) and would match everything.
export const parseSearchTerm = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const term = collapseSpaces(value).slice(0, SEARCH_MAX_LENGTH).trim();
  const visible = term.normalize("NFD").replace(/[̀-ͯ\s]/g, "");
  return visible.length >= SEARCH_MIN_LENGTH ? term : null;
};

export const parseSearchOffset = (value: unknown): number => {
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
};

// Lower case and no accents, keeping for each resulting character the place it
// came from, so that the excerpt shows the text as it was written.
const fold = (text: string): { folded: string; origin: number[] } => {
  let folded = "";
  const origin: number[] = [];
  let index = 0;
  Array.from(text).forEach(character => {
    const plain = character.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    folded += plain;
    for (let unit = 0; unit < plain.length; unit += 1) origin.push(index);
    index += character.length;
  });
  origin.push(index);
  return { folded, origin };
};

// A shared contact is stored as JSON; the conversation shows its card, and the
// excerpt shows its name.
const readableBody = (body: string): string => {
  if (!body.startsWith(VCARD_PREFIX)) return body;
  const name = /FN[^:]*:(.*?)(?:\\r|\\n|\r|\n|"|$)/.exec(body);
  return name ? name[1] : "";
};

// The text around the first occurrence. Without one (the database folds a few
// characters this code does not), the beginning of the message.
export const searchExcerpt = (
  body: string | null | undefined,
  term: string
): SearchExcerpt => {
  const text = collapseSpaces(readableBody(body || ""));
  const { folded, origin } = fold(text);
  const wanted = fold(collapseSpaces(term)).folded;
  const found = wanted ? folded.indexOf(wanted) : -1;
  if (found < 0) {
    return {
      before:
        text.length > EXCERPT_LENGTH
          ? `${text.slice(0, EXCERPT_LENGTH)}…`
          : text,
      match: "",
      after: ""
    };
  }
  const start = origin[found];
  const end = origin[found + wanted.length];
  const from = Math.max(0, start - EXCERPT_BEFORE);
  const to = Math.min(text.length, Math.max(end, from + EXCERPT_LENGTH));
  return {
    before: `${from > 0 ? "…" : ""}${text.slice(from, start)}`,
    match: text.slice(start, end),
    after: `${text.slice(end, to)}${to < text.length ? "…" : ""}`
  };
};
