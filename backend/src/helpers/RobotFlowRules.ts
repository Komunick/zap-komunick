// Zap Komunick: the flow of the external robot that the company builds in the
// "Robô" page (KOM-631; spec in docs/specs/fluxo-do-robo.md). The company
// fills the content (subjects of the main menu, options of each subject, ready
// answers, cases and requests for the team); the fixed blocks of the model
// (greeting, checking of the data, handing over, goodbye) belong to the robot.
//
// Pure functions. The flow is stored in Companies.robotFlow (JSONB) with the
// keys of the robot contract, in Portuguese, so the event only forwards it in
// "empresa.robo.fluxo". The limits are the ones the robot checks again
// (chatbot-whatsapp, src/fluxo/ficha.ts): they come from the WhatsApp list.

export const ROBOT_FLOW_LIMITS = {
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
} as const;

export const ROBOT_FLOW_FORMATS = [
  "texto",
  "numero",
  "telefone",
  "cpf",
  "cnpj",
  "cpf_cnpj",
  "email"
] as const;

export const ROBOT_FLOW_KINDS = ["resposta", "caso", "pedido"] as const;

export type RobotFlowFormat = (typeof ROBOT_FLOW_FORMATS)[number];
export type RobotFlowKind = (typeof ROBOT_FLOW_KINDS)[number];

export interface RobotFlowField {
  pergunta: string;
  guarda: string;
  rotulo: string;
  formato: RobotFlowFormat;
}

export interface RobotFlowCase {
  titulo: string;
  descricao?: string;
  texto: string;
  tomSobrio?: boolean;
  frases?: string[];
}

export interface RobotFlowOption {
  titulo: string;
  descricao?: string;
  molde: RobotFlowKind;
  texto?: string;
  tomSobrio?: boolean;
  pergunta?: string;
  casos?: RobotFlowCase[];
  pedido?: string;
  aviso?: string;
  dados?: RobotFlowField[];
  frases?: string[];
}

export interface RobotFlowSubject {
  titulo: string;
  descricao?: string;
  setor: string;
  pergunta?: string;
  tomSobrio?: boolean;
  frases?: string[];
  opcoes: RobotFlowOption[];
}

export interface RobotFlow {
  identificador?: { rotulo: string; formato: RobotFlowFormat };
  setorPadrao?: string;
  assuntos: RobotFlowSubject[];
}

/** Where the flow breaks a rule, as "assuntos.0.opcoes.1.titulo", and why. */
export interface RobotFlowIssue {
  path: string;
  reason:
    | "required"
    | "too_short"
    | "too_long"
    | "too_many"
    | "invalid"
    | "repeated"
    | "unknown_sector"
    | "placeholder";
}

// names the model already uses in its texts and in the summary for the team
const RESERVED_KEYS = [
  "empresa",
  "assistente",
  "tema",
  "horario",
  "endereco",
  "telefone",
  "site",
  "setor",
  "nome",
  "pedido",
  "identificador",
  "cliente",
  "link"
];

// the robot refuses a flow that still has this mark of "fill it in"
const PLACEHOLDER = "PREENCHER";

class Refused extends Error {
  constructor(public issue: RobotFlowIssue) {
    super(issue.reason);
  }
}

const refuse = (path: string, reason: RobotFlowIssue["reason"]): never => {
  throw new Refused({ path, reason });
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const paragraphs = (text: string): number =>
  text.split(/\n\s*\n/).filter(part => part.trim()).length;

/** Trimmed text within the limits; undefined when optional and empty. */
function readText(
  value: unknown,
  path: string,
  {
    min = 1,
    max,
    required = false
  }: { min?: number; max: number; required?: boolean }
): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) refuse(path, "required");
    return undefined;
  }
  if (typeof value !== "string") refuse(path, "invalid");
  const text = (value as string).trim();
  if (!text) {
    if (required) refuse(path, "required");
    return undefined;
  }
  if (text.length < min) refuse(path, "too_short");
  if (text.length > max) refuse(path, "too_long");
  if (text.includes(PLACEHOLDER)) refuse(path, "placeholder");
  return text;
}

function readList(value: unknown, path: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) refuse(path, "invalid");
  const list = value as unknown[];
  if (list.length > max) refuse(path, "too_many");
  return list;
}

function readPhrases(value: unknown, path: string): string[] | undefined {
  const phrases = readList(value, path, ROBOT_FLOW_LIMITS.phrases)
    .map((phrase, i) =>
      readText(phrase, `${path}.${i}`, {
        min: 3,
        max: ROBOT_FLOW_LIMITS.phrase
      })
    )
    .filter((phrase): phrase is string => !!phrase);
  return phrases.length ? Array.from(new Set(phrases)) : undefined;
}

function readFormat(value: unknown, path: string): RobotFlowFormat {
  if (value === undefined || value === null || value === "") return "texto";
  if (!ROBOT_FLOW_FORMATS.includes(value as RobotFlowFormat)) {
    refuse(path, "invalid");
  }
  return value as RobotFlowFormat;
}

function readSector(
  value: unknown,
  path: string,
  queueNames: string[] | null,
  required: boolean
): string | undefined {
  const sector = readText(value, path, {
    min: 2,
    max: ROBOT_FLOW_LIMITS.title,
    required
  });
  if (sector && queueNames && !queueNames.includes(sector)) {
    refuse(path, "unknown_sector");
  }
  return sector;
}

// the robot compares titles without accents, capitals and punctuation
const titleKey = (title: string): string =>
  title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const refuseRepeatedTitles = (
  items: { titulo: string }[],
  path: string
): void => {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const key = titleKey(item.titulo);
    if (seen.has(key)) refuse(`${path}.${i}.titulo`, "repeated");
    seen.add(key);
  });
};

/** Name of the data in the summary for the team, made from its label. */
export function robotFlowFieldKey(label: string, taken: string[]): string {
  let base = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(base)) base = `dado_${base}`.replace(/_+$/, "");
  let key = base;
  for (let n = 2; RESERVED_KEYS.includes(key) || taken.includes(key); n += 1) {
    key = `${base}_${n}`;
  }
  return key;
}

function readFields(value: unknown, path: string): RobotFlowField[] {
  const keys: string[] = [];
  return readList(value, path, ROBOT_FLOW_LIMITS.fields).map((raw, i) => {
    const at = `${path}.${i}`;
    if (!isObject(raw)) refuse(at, "invalid");
    const field = raw as Record<string, unknown>;
    const pergunta = readText(field.pergunta, `${at}.pergunta`, {
      max: ROBOT_FLOW_LIMITS.text,
      required: true
    }) as string;
    const rotulo = readText(field.rotulo, `${at}.rotulo`, {
      min: 2,
      max: ROBOT_FLOW_LIMITS.label,
      required: true
    }) as string;
    const guarda = robotFlowFieldKey(rotulo, keys);
    keys.push(guarda);
    return {
      pergunta,
      guarda,
      rotulo,
      formato: readFormat(field.formato, `${at}.formato`)
    };
  });
}

function readCases(value: unknown, path: string): RobotFlowCase[] {
  const cases = readList(value, path, ROBOT_FLOW_LIMITS.cases).map((raw, i) => {
    const at = `${path}.${i}`;
    if (!isObject(raw)) refuse(at, "invalid");
    const item = raw as Record<string, unknown>;
    const parsed: RobotFlowCase = {
      titulo: readText(item.titulo, `${at}.titulo`, {
        min: 2,
        max: ROBOT_FLOW_LIMITS.title,
        required: true
      }) as string,
      texto: readText(item.texto, `${at}.texto`, {
        max: ROBOT_FLOW_LIMITS.text,
        required: true
      }) as string
    };
    const descricao = readText(item.descricao, `${at}.descricao`, {
      max: ROBOT_FLOW_LIMITS.description
    });
    if (descricao) parsed.descricao = descricao;
    if (item.tomSobrio === true) parsed.tomSobrio = true;
    const frases = readPhrases(item.frases, `${at}.frases`);
    if (frases) parsed.frases = frases;
    return parsed;
  });
  if (!cases.length) refuse(path, "required");
  refuseRepeatedTitles(cases, path);
  return cases;
}

function readOption(raw: unknown, at: string): RobotFlowOption {
  if (!isObject(raw)) refuse(at, "invalid");
  const item = raw as Record<string, unknown>;
  if (!ROBOT_FLOW_KINDS.includes(item.molde as RobotFlowKind)) {
    refuse(`${at}.molde`, item.molde ? "invalid" : "required");
  }
  const option: RobotFlowOption = {
    titulo: readText(item.titulo, `${at}.titulo`, {
      min: 2,
      max: ROBOT_FLOW_LIMITS.title,
      required: true
    }) as string,
    molde: item.molde as RobotFlowKind
  };
  const descricao = readText(item.descricao, `${at}.descricao`, {
    max: ROBOT_FLOW_LIMITS.description
  });
  if (descricao) option.descricao = descricao;
  const frases = readPhrases(item.frases, `${at}.frases`);
  if (frases) option.frases = frases;

  // each kind keeps only its own fields
  if (option.molde === "resposta") {
    option.texto = readText(item.texto, `${at}.texto`, {
      max: ROBOT_FLOW_LIMITS.text,
      required: true
    });
    if (paragraphs(option.texto as string) > ROBOT_FLOW_LIMITS.paragraphs) {
      refuse(`${at}.texto`, "too_many");
    }
    if (item.tomSobrio === true) option.tomSobrio = true;
  }
  if (option.molde === "caso") {
    option.pergunta = readText(item.pergunta, `${at}.pergunta`, {
      max: ROBOT_FLOW_LIMITS.text,
      required: true
    });
    option.casos = readCases(item.casos, `${at}.casos`);
  }
  if (option.molde === "pedido") {
    const pedido = readText(item.pedido, `${at}.pedido`, {
      min: 3,
      max: ROBOT_FLOW_LIMITS.request
    });
    if (pedido) option.pedido = pedido;
    const aviso = readText(item.aviso, `${at}.aviso`, {
      min: 3,
      max: ROBOT_FLOW_LIMITS.warning
    });
    if (aviso) option.aviso = aviso;
    const dados = readFields(item.dados, `${at}.dados`);
    if (dados.length) option.dados = dados;
  }
  return option;
}

function readSubject(
  raw: unknown,
  at: string,
  queueNames: string[] | null
): RobotFlowSubject {
  if (!isObject(raw)) refuse(at, "invalid");
  const item = raw as Record<string, unknown>;
  const subject: RobotFlowSubject = {
    titulo: readText(item.titulo, `${at}.titulo`, {
      min: 2,
      max: ROBOT_FLOW_LIMITS.title,
      required: true
    }) as string,
    setor: readSector(item.setor, `${at}.setor`, queueNames, true) as string,
    opcoes: []
  };
  const descricao = readText(item.descricao, `${at}.descricao`, {
    max: ROBOT_FLOW_LIMITS.description
  });
  if (descricao) subject.descricao = descricao;
  const pergunta = readText(item.pergunta, `${at}.pergunta`, {
    max: ROBOT_FLOW_LIMITS.text
  });
  if (pergunta) subject.pergunta = pergunta;
  if (item.tomSobrio === true) subject.tomSobrio = true;
  const frases = readPhrases(item.frases, `${at}.frases`);
  if (frases) subject.frases = frases;

  subject.opcoes = readList(
    item.opcoes,
    `${at}.opcoes`,
    ROBOT_FLOW_LIMITS.options
  ).map((option, i) => readOption(option, `${at}.opcoes.${i}`));
  if (!subject.opcoes.length) refuse(`${at}.opcoes`, "required");
  refuseRepeatedTitles(subject.opcoes, `${at}.opcoes`);
  return subject;
}

export type RobotFlowResult =
  | { flow: RobotFlow | null; issue?: undefined }
  | { flow?: undefined; issue: RobotFlowIssue };

/**
 * Reads the flow sent by the page. `queueNames` are the sectors of the
 * company: a subject must point to one of them; null skips that check.
 * Returns the flow ready to store, null for "no flow", or where it breaks a
 * rule. Unknown keys are dropped.
 */
export function parseRobotFlow(
  value: unknown,
  queueNames: string[] | null
): RobotFlowResult {
  if (value === undefined || value === null) return { flow: null };
  try {
    if (!isObject(value)) refuse("", "invalid");
    const raw = value as Record<string, unknown>;
    const flow: RobotFlow = { assuntos: [] };

    if (raw.identificador !== undefined && raw.identificador !== null) {
      if (!isObject(raw.identificador)) refuse("identificador", "invalid");
      const id = raw.identificador as Record<string, unknown>;
      flow.identificador = {
        rotulo: readText(id.rotulo, "identificador.rotulo", {
          min: 2,
          max: ROBOT_FLOW_LIMITS.label,
          required: true
        }) as string,
        formato: readFormat(id.formato, "identificador.formato")
      };
    }
    const setorPadrao = readSector(
      raw.setorPadrao,
      "setorPadrao",
      queueNames,
      false
    );
    if (setorPadrao) flow.setorPadrao = setorPadrao;

    flow.assuntos = readList(
      raw.assuntos,
      "assuntos",
      ROBOT_FLOW_LIMITS.subjects
    ).map((subject, i) => readSubject(subject, `assuntos.${i}`, queueNames));
    if (!flow.assuntos.length) refuse("assuntos", "required");
    refuseRepeatedTitles(flow.assuntos, "assuntos");
    return { flow };
  } catch (err) {
    if (err instanceof Refused) return { issue: err.issue };
    throw err;
  }
}

/**
 * The "empresa.robo" block of the event with the flow of the company. A
 * company that built a flow without picking a niche gets the general one, so
 * the flow reaches the robot. A stored value the rules no longer accept is
 * left out: the robot keeps what it has.
 */
export function robotBlockWithFlow(
  profileBlock: Record<string, string> | null,
  storedFlow: unknown
): Record<string, unknown> | null {
  const parsed = parseRobotFlow(storedFlow, null);
  if (parsed.issue || !parsed.flow) return profileBlock;
  return { ...(profileBlock || { nicho: "geral" }), fluxo: parsed.flow };
}
