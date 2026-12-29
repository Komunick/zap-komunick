import { AI_PROVIDER_NAMES, aiKeyProvider } from "./aiKeyProvider";

// Zap Komunick (KOM-653): same cases of the server rule
// (backend/src/__tests__/helpers/AiKeyProvider.spec.ts). The keys are built in
// pieces and belong to no account.
const fake = {
  openaiProject: `sk-proj-${"Ab1_".repeat(12)}`,
  openaiLegacy: `sk-${"Ab1".repeat(16)}`,
  deepseek: `sk-${"0a1b2c3d".repeat(4)}`,
  claude: `sk-ant-api03-${"Ab1_".repeat(20)}`,
  groq: `gsk_${"Ab1c".repeat(13)}`,
  nvidia: `nvapi-${"Ab1_-c".repeat(11)}`,
  gemini: `AIza${"Sy-_1bC".repeat(5)}`,
  aggregator: `sk-or-v1-${"0a1b2c3d".repeat(8)}`
};

describe("provider of an AI key", () => {
  it.each([
    [fake.openaiProject, "openai"],
    [fake.openaiLegacy, "openai"],
    [fake.deepseek, "deepseek"],
    [fake.claude, "claude"],
    [fake.groq, "groq"],
    [fake.nvidia, "nvidia"],
    [fake.gemini, "gemini"]
  ])("recognizes %s as %s", (key, provider) => {
    expect(aiKeyProvider(key)).toBe(provider);
    expect(AI_PROVIDER_NAMES[provider]).toBeTruthy();
  });

  it("tells DeepSeek from OpenAI by the 32 hexadecimal characters", () => {
    expect(aiKeyProvider(`${fake.deepseek}0`)).toBe("openai");
  });

  it("ignores the spaces of a paste", () => {
    expect(aiKeyProvider(`  ${fake.nvidia}\n`)).toBe("nvidia");
  });

  it.each([
    "",
    "sk-short",
    "nvapi-short",
    "minha chave",
    fake.aggregator,
    `${fake.gemini} ${fake.groq}`,
    null,
    undefined
  ])("does not recognize %p", key => {
    expect(aiKeyProvider(key)).toBeNull();
  });
});
