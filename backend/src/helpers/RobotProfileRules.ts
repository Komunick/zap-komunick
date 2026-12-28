import AppError from "../errors/AppError";

// Zap Komunick: niche and data of the company for the external robot
// (docs/PRD.md, RF-044; spec in docs/specs/robo-por-nicho.md). The niche comes
// from a catalog that the robot also knows; the rest is data of the company.
// Pure functions: the company services only save what is decided here and the
// robot events only send it.
//
// Stored in Companies.robotProfile (JSONB) with English keys; the robot gets
// them in Portuguese, in the "empresa.robo" block of every event:
//   niche -> nicho, displayName -> nomeExibido, assistantName -> assistente,
//   hours -> horario, address -> endereco, site -> site, phone -> telefone,
//   notes -> informacoes.

export const ROBOT_NICHES = [
  "advocacia",
  "contabilidade",
  "saude",
  "alimentacao",
  "transporte",
  "geral"
] as const;

export type RobotNiche = (typeof ROBOT_NICHES)[number];

/** Longest text of each field, after trimming. */
export const ROBOT_PROFILE_LIMITS = {
  displayName: 80,
  assistantName: 40,
  hours: 200,
  address: 200,
  site: 200,
  phone: 40,
  notes: 1500
} as const;

type RobotProfileText = keyof typeof ROBOT_PROFILE_LIMITS;

export type RobotProfile = { niche: RobotNiche } & Partial<
  Record<RobotProfileText, string>
>;

const TEXT_FIELDS = Object.keys(ROBOT_PROFILE_LIMITS) as RobotProfileText[];

const CONTRACT_NAMES: Record<RobotProfileText, string> = {
  displayName: "nomeExibido",
  assistantName: "assistente",
  hours: "horario",
  address: "endereco",
  site: "site",
  phone: "telefone",
  notes: "informacoes"
};

const invalid = (): never => {
  throw new AppError("ERR_ROBOT_PROFILE_INVALID", 400);
};

export const isRobotNiche = (value: unknown): value is RobotNiche =>
  typeof value === "string" &&
  (ROBOT_NICHES as readonly string[]).includes(value);

/**
 * What is saved for the company. No niche (null, missing or blank) turns the
 * profile off: the robot keeps its own profile. Texts are trimmed, a blank
 * text is left out and line breaks become "\n". A niche outside the catalog,
 * a text that is not a string or a text above its limit refuses the whole
 * profile, so nothing is saved. Keys that are not part of the profile are
 * dropped.
 */
export function normalizeRobotProfile(value: unknown): RobotProfile | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return invalid();
  const data = value as Record<string, unknown>;
  const rawNiche = data.niche;
  if (rawNiche === null || rawNiche === undefined) return null;
  if (typeof rawNiche !== "string") return invalid();
  const niche = rawNiche.trim();
  if (!niche) return null;
  if (!isRobotNiche(niche)) return invalid();

  const profile: RobotProfile = { niche };
  TEXT_FIELDS.forEach(field => {
    const raw = data[field];
    if (raw === null || raw === undefined) return;
    if (typeof raw !== "string") invalid();
    const text = (raw as string).replace(/\r\n?/g, "\n").trim();
    if (!text) return;
    if (text.length > ROBOT_PROFILE_LIMITS[field]) invalid();
    profile[field] = text;
  });
  return profile;
}

/**
 * The "robo" block of the events, in the names of the contract. A company
 * without a niche gets null. A saved profile that no longer passes the rules
 * (a niche taken out of the catalog, say) also gets null, so the robot keeps
 * its own profile instead of guessing.
 */
export function robotProfileForEvent(
  value: unknown
): Record<string, string> | null {
  let profile: RobotProfile | null;
  try {
    profile = normalizeRobotProfile(value);
  } catch {
    return null;
  }
  if (!profile) return null;
  const block: Record<string, string> = { nicho: profile.niche };
  TEXT_FIELDS.forEach(field => {
    const text = profile?.[field];
    if (text) block[CONTRACT_NAMES[field]] = text;
  });
  return block;
}
