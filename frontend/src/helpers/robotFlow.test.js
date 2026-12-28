import {
  changeOptionKind,
  describeIssuePath,
  draftFromFlow,
  moveItem,
  newFlow,
  newOption,
  phrasesFromText,
  removeItem,
  replaceItem,
  subjectOfIssue,
  textFromPhrases
} from "./robotFlow";

// Zap Komunick (KOM-631): draft of the robot flow on the "Robô" page.
describe("draft of the robot flow", () => {
  it("starts with one subject in the sector given and one ready answer", () => {
    expect(newFlow("Financeiro")).toEqual({
      assuntos: [
        {
          titulo: "",
          descricao: "",
          setor: "Financeiro",
          pergunta: "",
          frases: [],
          opcoes: [
            {
              titulo: "",
              descricao: "",
              molde: "resposta",
              frases: [],
              texto: ""
            }
          ]
        }
      ]
    });
  });

  it("gives each kind of option only its own fields", () => {
    expect(Object.keys(newOption("resposta")).sort()).toEqual(
      ["descricao", "frases", "molde", "texto", "titulo"].sort()
    );
    expect(Object.keys(newOption("pedido")).sort()).toEqual(
      [
        "aviso",
        "dados",
        "descricao",
        "frases",
        "molde",
        "pedido",
        "titulo"
      ].sort()
    );
    expect(newOption("caso").casos).toHaveLength(1);
  });

  it("keeps title, description and phrases when the kind changes", () => {
    const answer = {
      ...newOption("resposta"),
      titulo: "Segunda via",
      descricao: "Do boleto",
      frases: ["segunda via"],
      texto: "Texto antigo"
    };
    const request = changeOptionKind(answer, "pedido");
    expect(request).toEqual({
      titulo: "Segunda via",
      descricao: "Do boleto",
      molde: "pedido",
      frases: ["segunda via"],
      pedido: "",
      aviso: "",
      dados: []
    });
    expect(request.texto).toBeUndefined();
  });

  it("opens a stored flow with every list the page edits", () => {
    const draft = draftFromFlow({
      identificador: { rotulo: "CNPJ", formato: "cnpj" },
      assuntos: [
        {
          titulo: "Boletos",
          setor: "Financeiro",
          opcoes: [
            { titulo: "Segunda via", molde: "pedido" },
            {
              titulo: "Não reconheço",
              molde: "caso",
              pergunta: "O que houve?",
              casos: [{ titulo: "Já paguei", texto: "Envie o comprovante." }]
            }
          ]
        }
      ]
    });
    expect(draft.identificador).toEqual({ rotulo: "CNPJ", formato: "cnpj" });
    expect(draft.setorPadrao).toBeUndefined();
    const [subject] = draft.assuntos;
    expect(subject.frases).toEqual([]);
    expect(subject.descricao).toBe("");
    expect(subject.opcoes[0].dados).toEqual([]);
    expect(subject.opcoes[0].frases).toEqual([]);
    expect(subject.opcoes[1].casos[0].descricao).toBe("");
  });

  it("reads the ways of asking one per line", () => {
    expect(phrasesFromText(" segunda via \n\n boleto atrasado\n")).toEqual([
      "segunda via",
      "boleto atrasado"
    ]);
    expect(textFromPhrases(["a", "b"])).toBe("a\nb");
    expect(textFromPhrases(undefined)).toBe("");
  });

  it("moves, removes and replaces items without changing the original list", () => {
    const list = ["a", "b", "c"];
    expect(moveItem(list, 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(list, 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(moveItem(list, 2, 1)).toBe(list);
    expect(removeItem(list, 1)).toEqual(["a", "c"]);
    expect(replaceItem(list, 1, "x")).toEqual(["a", "x", "c"]);
    expect(list).toEqual(["a", "b", "c"]);
  });
});

describe("place of a value the server refused", () => {
  it("counts from one and names each level", () => {
    expect(describeIssuePath("assuntos.0.opcoes.1.titulo")).toEqual([
      { part: "subject", number: 1 },
      { part: "option", number: 2 },
      { field: "titulo" }
    ]);
    expect(describeIssuePath("assuntos.2.opcoes.0.dados.1.rotulo")).toEqual([
      { part: "subject", number: 3 },
      { part: "option", number: 1 },
      { part: "field", number: 2 },
      { field: "rotulo" }
    ]);
    expect(describeIssuePath("assuntos.0.opcoes.3.casos.0.texto")).toEqual([
      { part: "subject", number: 1 },
      { part: "option", number: 4 },
      { part: "case", number: 1 },
      { field: "texto" }
    ]);
  });

  it("names a whole list and the fields outside the menu", () => {
    expect(describeIssuePath("assuntos")).toEqual([{ list: "subject" }]);
    expect(describeIssuePath("assuntos.1.opcoes")).toEqual([
      { part: "subject", number: 2 },
      { list: "option" }
    ]);
    expect(describeIssuePath("identificador.rotulo")).toEqual([
      { field: "identificador" },
      { field: "rotulo" }
    ]);
    expect(describeIssuePath("setorPadrao")).toEqual([
      { field: "setorPadrao" }
    ]);
    expect(describeIssuePath("")).toEqual([]);
  });

  it("finds the subject to open on the screen", () => {
    expect(subjectOfIssue("assuntos.3.opcoes.0.titulo")).toBe(3);
    expect(subjectOfIssue("assuntos")).toBeNull();
    expect(subjectOfIssue("setorPadrao")).toBeNull();
  });
});
