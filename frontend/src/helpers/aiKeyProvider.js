// Zap Komunick (KOM-653): the "Robô" page says which provider an AI key is of
// while the administrator types it. The server decides: this is the same rule
// of backend/src/helpers/AiKeyProvider.ts, so change both together.
export const AI_PROVIDER_NAMES = {
  openai: "OpenAI",
  gemini: "Google Gemini",
  groq: "Groq",
  nvidia: "NVIDIA NIM",
  deepseek: "DeepSeek",
  claude: "Claude (Anthropic)"
};

// The first rule that matches wins. null: a key of a service the robot has no
// engine for.
const RULES = [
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

export const aiKeyProvider = key => {
  if (typeof key !== "string") return null;
  const value = key.trim();
  const rule = RULES.find(([format]) => format.test(value));
  return rule ? rule[1] : null;
};
