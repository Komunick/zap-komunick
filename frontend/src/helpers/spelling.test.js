import { bestSuggestions, selectedWord } from "./spelling";

const select = (text, part) => {
  const start = text.indexOf(part);
  return selectedWord(text, start, start + part.length);
};

describe("selectedWord", () => {
  it("finds the word that was selected", () => {
    expect(select("Segue a declaracao assinada", "declaracao")).toEqual({
      word: "declaracao",
      start: 8,
      end: 18
    });
  });

  it("leaves out the space that a double click on Windows also selects", () => {
    expect(select("Bom dia, obrigdo pelo envio", "obrigdo ")).toEqual({
      word: "obrigdo",
      start: 9,
      end: 16
    });
  });

  it("takes the whole word when only a part is selected", () => {
    expect(select("o recebimeto foi", "cebi").word).toBe("recebimeto");
  });

  it("leaves punctuation and formatting out", () => {
    expect(select("*excessão*, certo?", "*excessão*,")).toEqual({
      word: "excessão",
      start: 1,
      end: 9
    });
  });

  it("keeps compound words together", () => {
    expect(select("na seguda-feira", "feira").word).toBe("seguda-feira");
  });

  it.each([
    ["several words", "nao sei", "nao sei"],
    ["nothing but spaces", "oi   tudo", "   "],
    ["a single letter", "x y", "x"],
    ["an acronym", "pagar o DARF hoje", "DARF"],
    ["a word of the team", "vc viu o Whatsapp?", "Whatsapp"],
    ["an e-mail", "fulano@exemplo.com.br", "fulano"],
    ["a link", "https://exemplo.com/boletto", "boletto"],
    ["a code", "nota NFe123", "NFe"]
  ])("ignores %s", (_, text, part) => {
    expect(select(text, part)).toBeNull();
  });

  it("ignores a caret with nothing selected", () => {
    expect(selectedWord("obrigdo", 3, 3)).toBeNull();
    expect(selectedWord(undefined, 0, 3)).toBeNull();
  });
});

// the lists are the real answers of the dictionary
describe("bestSuggestions", () => {
  it("puts first the word that only missed the accent", () => {
    expect(bestSuggestions("voce", ["vice", "boce", "você"])[0]).toBe("você");
  });

  it("prefers the word with the letter that was forgotten", () => {
    expect(
      bestSuggestions("clinte", ["cline", "cinte", "cliente", "cintel"])[0]
    ).toBe("cliente");
    expect(
      bestSuggestions("obrigdo", ["obrigo", "obrigado", "obrigar"])[0]
    ).toBe("obrigado");
  });

  it("leaves the word cut in two for last, but keeps it", () => {
    expect(
      bestSuggestions("recebimeto", ["recebi meto", "recebimento"])
    ).toEqual(["recebimento", "recebi meto"]);
    expect(bestSuggestions("concerteza", ["com certeza"])).toEqual([
      "com certeza"
    ]);
  });

  it("does not repeat a word that only changes the capitals", () => {
    expect(
      bestSuggestions("seguda-feira", [
        "segunda-feira",
        "Segunda-Feira",
        "Segundas-Feiras",
        "segundas-feiras"
      ])
    ).toEqual(["segunda-feira", "segundas-feiras"]);
    expect(
      bestSuggestions("Seguda-feira", ["segunda-feira", "Segunda-Feira"])
    ).toEqual(["Segunda-Feira"]);
  });

  it("keeps the order of the dictionary, without repeating, up to four", () => {
    expect(
      bestSuggestions("feijoadasd", [
        "feijoadas",
        "feijoada",
        "feijoadas",
        "meijoada",
        "feijoal",
        "feijoa"
      ])
    ).toEqual(["feijoadas", "feijoada", "meijoada", "feijoal"]);
  });
});
