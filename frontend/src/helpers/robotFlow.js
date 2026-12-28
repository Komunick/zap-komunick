// Zap Komunick (KOM-631): "Robô" page, where the company builds the flow of
// the external robot. The server decides what is valid (backend
// helpers/RobotFlowRules.ts) and answers where a flow breaks a rule; these
// functions only shape the draft on the screen.

// the server sends its own; these hold the screen until it answers
export const DEFAULT_ROBOT_FLOW_LIMITS = {
  title: 24,
  description: 72,
  text: 4096,
  subjects: 8,
  options: 8,
  cases: 9,
  fields: 3,
  paragraphs: 3,
  phrases: 20,
  phrase: 120,
  request: 500,
  warning: 300,
  label: 40
};

export const ROBOT_FLOW_KINDS = ["resposta", "caso", "pedido"];

export const newField = () => ({ pergunta: "", rotulo: "", formato: "texto" });

export const newCase = () => ({ titulo: "", descricao: "", texto: "" });

/** An option of the kind chosen; the fields of the other kinds are left out. */
export const newOption = (kind = "resposta") => ({
  titulo: "",
  descricao: "",
  molde: kind,
  frases: [],
  ...(kind === "resposta" ? { texto: "" } : {}),
  ...(kind === "caso" ? { pergunta: "", casos: [newCase()] } : {}),
  ...(kind === "pedido" ? { pedido: "", aviso: "", dados: [] } : {})
});

/** Changing the kind keeps what the kinds share and starts the rest empty. */
export const changeOptionKind = (option, kind) => ({
  ...newOption(kind),
  titulo: option.titulo,
  descricao: option.descricao,
  frases: option.frases || []
});

export const newSubject = (sector = "") => ({
  titulo: "",
  descricao: "",
  setor: sector,
  pergunta: "",
  frases: [],
  opcoes: [newOption("resposta")]
});

/** The draft the page starts with when the company has no flow yet. */
export const newFlow = (sector = "") => ({ assuntos: [newSubject(sector)] });

/** The stored flow as a draft: every list and text the page edits exists. */
export const draftFromFlow = flow => ({
  ...(flow.identificador ? { identificador: { ...flow.identificador } } : {}),
  ...(flow.setorPadrao ? { setorPadrao: flow.setorPadrao } : {}),
  assuntos: (flow.assuntos || []).map(subject => ({
    ...newSubject(),
    ...subject,
    frases: subject.frases || [],
    opcoes: (subject.opcoes || []).map(option => ({
      ...newOption(option.molde),
      ...option,
      frases: option.frases || [],
      ...(option.molde === "pedido" ? { dados: option.dados || [] } : {}),
      ...(option.molde === "caso"
        ? {
            casos: (option.casos || []).map(item => ({ ...newCase(), ...item }))
          }
        : {})
    }))
  }))
});

/** Ways of asking, one per line in the text box. */
export const phrasesFromText = text =>
  text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);

export const textFromPhrases = phrases => (phrases || []).join("\n");

export const moveItem = (list, index, step) => {
  const target = index + step;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
};

export const removeItem = (list, index) => list.filter((_, i) => i !== index);

export const replaceItem = (list, index, item) =>
  list.map((current, i) => (i === index ? item : current));

const PARTS = {
  assuntos: "subject",
  opcoes: "option",
  casos: "case",
  dados: "field",
  frases: "phrase"
};

/**
 * The place of a refused value for the user: "assuntos.0.opcoes.1.titulo"
 * becomes [{ part: "subject", number: 1 }, { part: "option", number: 2 },
 * { field: "titulo" }]. The page turns it into words.
 */
export const describeIssuePath = path => {
  const pieces = (path || "").split(".").filter(Boolean);
  const steps = [];
  for (let i = 0; i < pieces.length; i += 1) {
    const piece = pieces[i];
    const next = pieces[i + 1];
    if (PARTS[piece] && next !== undefined && /^\d+$/.test(next)) {
      steps.push({ part: PARTS[piece], number: Number(next) + 1 });
      i += 1;
    } else if (PARTS[piece]) {
      steps.push({ list: PARTS[piece] });
    } else {
      steps.push({ field: piece });
    }
  }
  return steps;
};

/** Index of the subject an issue points to, to open it on the screen. */
export const subjectOfIssue = path => {
  const match = /^assuntos\.(\d+)/.exec(path || "");
  return match ? Number(match[1]) : null;
};
