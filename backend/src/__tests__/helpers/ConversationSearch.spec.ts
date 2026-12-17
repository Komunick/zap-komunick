import {
  parseSearchOffset,
  parseSearchTerm,
  searchExcerpt,
  SEARCH_MAX_LENGTH
} from "../../helpers/ConversationSearch";

describe("parseSearchTerm", () => {
  it("keeps the phrase as typed, with single spaces", () => {
    expect(parseSearchTerm("  Guia   do\nFGTS ")).toBe("Guia do FGTS");
    expect(parseSearchTerm("100%")).toBe("100%");
  });

  it.each([undefined, null, 12, ["ab"], "", "  ", "a", " a ", "\u0301\u0301"])(
    "refuses %p",
    value => expect(parseSearchTerm(value)).toBeNull()
  );

  it("limits the length", () => {
    expect(parseSearchTerm("x".repeat(500))).toHaveLength(SEARCH_MAX_LENGTH);
  });
});

describe("parseSearchOffset", () => {
  it.each([
    ["50", 50],
    [undefined, 0],
    ["-1", 0],
    ["1.5", 0],
    ["abc", 0]
  ])("reads %p as %p", (value, expected) =>
    expect(parseSearchOffset(value)).toBe(expected)
  );
});

describe("searchExcerpt", () => {
  it("marks the text as it was written, whatever the case and accents", () => {
    expect(searchExcerpt("Segue a DECLARAÇÃO do IR", "declaracao")).toEqual({
      before: "Segue a ",
      match: "DECLARAÇÃO",
      after: " do IR"
    });
    expect(searchExcerpt("segue a declaracao", "Declaração").match).toBe(
      "declaracao"
    );
  });

  it("keeps the place of the match after emojis and decomposed accents", () => {
    expect(searchExcerpt("😀😀 cafe\u0301 pronto", "pronto")).toEqual({
      before: "😀😀 cafe\u0301 ",
      match: "pronto",
      after: ""
    });
    expect(searchExcerpt("um cafe\u0301 quente", "café").match).toBe(
      "cafe\u0301"
    );
  });

  it("finds a phrase broken by a line", () => {
    expect(searchExcerpt("envie a guia\ndo FGTS hoje", "guia do fgts")).toEqual(
      { before: "envie a ", match: "guia do FGTS", after: " hoje" }
    );
  });

  it("cuts long messages around the match", () => {
    const excerpt = searchExcerpt(
      `${"a".repeat(300)} boleto ${"b".repeat(300)}`,
      "boleto"
    );
    expect(excerpt.before.startsWith("…")).toBe(true);
    expect(excerpt.match).toBe("boleto");
    expect(excerpt.after.endsWith("…")).toBe(true);
    expect(
      (excerpt.before + excerpt.match + excerpt.after).length
    ).toBeLessThan(170);
  });

  it("shows the name of a shared contact, not its data", () => {
    const body = JSON.stringify({
      ticketzvCard: [{ vcard: "BEGIN:VCARD\nFN:Maria Fictícia\nTEL:1\nEND" }]
    });
    expect(searchExcerpt(body, "maria")).toEqual({
      before: "",
      match: "Maria",
      after: " Fictícia"
    });
  });

  it("shows the beginning when the match is not found here", () => {
    expect(searchExcerpt("Olá", "xyz")).toEqual({
      before: "Olá",
      match: "",
      after: ""
    });
    expect(searchExcerpt(null, "xyz").before).toBe("");
  });
});
