import AppError from "../errors/AppError";
import { CredentialKey } from "./CredentialRules";

// Zap Komunick (KOM-653): the "Robô" page takes the API key of any provider the
// robot can answer with, and the format of the key says which one it is. The
// same rule is in frontend/src/helpers/aiKeyProvider.js: change both together.
// Nothing here calls the provider, so a recognized key can still be refused by
// it; the robot then answers without AI.
export const AI_PROVIDERS = [
  "openai",
  "gemini",
  "groq",
  "nvidia",
  "deepseek",
  "claude"
] as const;

export type AiProvider = (typeof AI_PROVIDERS)[number];

// The first rule that matches wins. null: a key of a service the robot has no
// engine for.
const RULES: [RegExp, AiProvider | null][] = [
  [/^sk-ant-/, "claude"],
  // an aggregator with keys that also begin with "sk-"
  [/^sk-or-/, null],
  // DeepSeek: "sk-" and 32 hexadecimal characters; no key of OpenAI is that short
  [/^sk-[0-9a-f]{32}$/, "deepseek"],
  [/^sk-[A-Za-z0-9_-]{20,}$/, "openai"],
  [/^gsk_[A-Za-z0-9]{20,}$/, "groq"],
  // NVIDIA NIM (build.nvidia.com)
  [/^nvapi-[A-Za-z0-9_-]{20,}$/, "nvidia"],
  [/^AIza[A-Za-z0-9_-]{30,}$/, "gemini"]
];

export const aiKeyProvider = (key: unknown): AiProvider | null => {
  if (typeof key !== "string") return null;
  const value = key.trim();
  const rule = RULES.find(([format]) => format.test(value));
  return rule ? rule[1] : null;
};

// The keys of the robot in the vault, in the order the robot tries them: when
// the provider of one runs out of quota or fails, the robot goes to the next.
// "robotOpenAiKey" is the name of the first delivery (KOM-639), when the only
// key was of OpenAI; it stays so nothing saved has to move.
export const ROBOT_AI_KEYS: readonly CredentialKey[] = [
  "robotOpenAiKey",
  "robotAiKey2",
  "robotAiKey3"
];

export const isRobotAiKey = (key: string): boolean =>
  (ROBOT_AI_KEYS as readonly string[]).includes(key);

export interface RobotAiKey {
  chave: string;
  provedor: AiProvider;
}

// What the robot receives: the saved keys in order, each with its provider. A
// key saved before the provider was recognized (KOM-639) stays as OpenAI.
export const robotAiKeys = (
  values: (string | null | undefined)[]
): RobotAiKey[] =>
  values
    .filter((value): value is string => !!value && !!value.trim())
    .map(value => ({
      chave: value,
      provedor: aiKeyProvider(value) || "openai"
    }));

// What the vault keeps for the robot: the key without the spaces of a paste.
export const requireRobotAiKey = (value: string): string => {
  if (!aiKeyProvider(value)) {
    throw new AppError("ERR_ROBOT_AI_KEY_UNKNOWN", 400);
  }
  return value.trim();
};
