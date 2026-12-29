import {
  AI_PROVIDERS,
  ROBOT_AI_KEYS,
  aiKeyProvider,
  isRobotAiKey,
  requireRobotAiKey,
  robotAiKeys
} from "../../helpers/AiKeyProvider";
import { isCredentialKey } from "../../helpers/CredentialRules";

// Zap Komunick (KOM-653): the format of the key says which provider the robot
// answers with. The keys below are built in pieces and belong to no account.
const fake = {
  openaiProject: `sk-proj-${"Ab1_".repeat(12)}`,
  openaiLegacy: `sk-${"Ab1".repeat(16)}`,
  openaiService: `sk-svcacct-${"Ab1-".repeat(12)}`,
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
    [fake.openaiService, "openai"],
    [fake.deepseek, "deepseek"],
    [fake.claude, "claude"],
    [fake.groq, "groq"],
    [fake.nvidia, "nvidia"],
    [fake.gemini, "gemini"]
  ])("recognizes %s as %s", (key, provider) => {
    expect(aiKeyProvider(key)).toBe(provider);
    expect(AI_PROVIDERS).toContain(provider);
  });

  it("tells DeepSeek from OpenAI by the 32 hexadecimal characters", () => {
    expect(aiKeyProvider(fake.deepseek)).toBe("deepseek");
    // one character more, or one outside 0-9a-f, is no longer DeepSeek
    expect(aiKeyProvider(`${fake.deepseek}0`)).toBe("openai");
    expect(aiKeyProvider(`sk-${"0a1b2c3G".repeat(4)}`)).toBe("openai");
  });

  it("does not take the key of Claude or of an aggregator for OpenAI", () => {
    expect(aiKeyProvider(fake.claude)).toBe("claude");
    expect(aiKeyProvider(fake.aggregator)).toBeNull();
  });

  it("ignores the spaces of a paste", () => {
    expect(aiKeyProvider(`  ${fake.groq}\n`)).toBe("groq");
  });

  it.each([
    "",
    "   ",
    "sk-",
    "sk-short",
    "gsk_short",
    "nvapi-short",
    "AIzaShort",
    "minha chave",
    `xai-${"Ab1".repeat(20)}`,
    `${fake.gemini} ${fake.groq}`,
    null,
    undefined,
    42
  ])("does not recognize %p", key => {
    expect(aiKeyProvider(key)).toBeNull();
  });
});

describe("AI key the vault keeps for the robot", () => {
  it("keeps a recognized key without the spaces around it", () => {
    expect(requireRobotAiKey(` ${fake.gemini} `)).toBe(fake.gemini);
  });

  it("refuses a key of no known provider, before anything is stored", () => {
    expect(() => requireRobotAiKey("minha chave")).toThrow(
      "ERR_ROBOT_AI_KEY_UNKNOWN"
    );
    expect(() => requireRobotAiKey(fake.aggregator)).toThrow(
      "ERR_ROBOT_AI_KEY_UNKNOWN"
    );
  });
});

describe("keys the robot receives", () => {
  it("has three places in the vault, the first with the name of KOM-639", () => {
    expect(ROBOT_AI_KEYS).toEqual([
      "robotOpenAiKey",
      "robotAiKey2",
      "robotAiKey3"
    ]);
    ROBOT_AI_KEYS.forEach(key => {
      expect(isCredentialKey(key)).toBe(true);
      expect(isRobotAiKey(key)).toBe(true);
    });
    // the key that transcribes audio is not of the robot
    expect(isRobotAiKey("openAiKey")).toBe(false);
  });

  it("keeps the order and skips the places with nothing saved", () => {
    expect(robotAiKeys([fake.nvidia, null, fake.groq])).toEqual([
      { chave: fake.nvidia, provedor: "nvidia" },
      { chave: fake.groq, provedor: "groq" }
    ]);
    expect(robotAiKeys([null, undefined, "  "])).toEqual([]);
  });

  it("keeps as OpenAI a key saved before the provider was recognized", () => {
    expect(robotAiKeys(["chave-ficticia"])).toEqual([
      { chave: "chave-ficticia", provedor: "openai" }
    ]);
  });
});
