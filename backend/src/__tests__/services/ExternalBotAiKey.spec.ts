import express from "express";
import "express-async-errors";
import { AddressInfo } from "net";
import { Server } from "http";
import externalBotRoutes from "../../routes/externalBotRoutes";
import { hashExternalBotKey } from "../../helpers/ExternalBotRules";
import ExternalBot from "../../models/ExternalBot";
import { resolveCredential } from "../../services/CredentialServices/CredentialService";

// Zap Komunick (KOM-639): the external robot reads the OpenAI key of its own
// company, and only with the key of the robot.

jest.mock("../../models/ExternalBot", () => ({ findOne: jest.fn() }));
jest.mock("../../services/CredentialServices/CredentialService", () => ({
  resolveCredential: jest.fn()
}));
jest.mock("../../services/ExternalBotServices/ExternalBotActions", () => ({}));
jest.mock(
  "../../services/ExternalBotServices/ExternalBotHandoverService",
  () => ({})
);
jest.mock(
  "../../services/ExternalBotServices/ExternalBotSettingsService",
  () => ({})
);
jest.mock("../../middleware/isAuth", () => jest.fn());
jest.mock("../../middleware/isAdmin", () => jest.fn());
jest.mock("../../utils/logger", () => ({ logger: { error: jest.fn() } }));

const ROBOT_KEY = `scr_${"a".repeat(43)}`;
let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use(externalBotRoutes);
  await new Promise<void>(done => {
    server = app.listen(0, "127.0.0.1", () => done());
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/robo/ia`;
});
afterAll(() => new Promise(done => server.close(done)));
beforeEach(() => {
  jest.clearAllMocks();
  (ExternalBot.findOne as jest.Mock).mockImplementation(async ({ where }) =>
    where.keyHash === hashExternalBotKey(ROBOT_KEY)
      ? {
          companyId: 7,
          whatsappId: 14,
          url: "https://robo.example.com/superchat/eventos",
          keyHash: where.keyHash,
          keyEncrypted: "cifrada"
        }
      : null
  );
});

const read = (key?: string) =>
  fetch(url, key ? { headers: { Authorization: `Bearer ${key}` } } : {});

// built in pieces: keys of no account
const GROQ_KEY = `gsk_${"Ab1c".repeat(13)}`;
const NVIDIA_KEY = `nvapi-${"Ab1_-c".repeat(11)}`;
const CLAUDE_KEY = `sk-ant-api03-${"Ab1_".repeat(20)}`;

// what the vault holds, by name
const vault = (saved: Record<string, string>) =>
  (resolveCredential as jest.Mock).mockImplementation(
    async (_company: number, key: string) => saved[key] || null
  );

it("gives the robot the key of its own company and forbids caching", async () => {
  vault({ robotOpenAiKey: GROQ_KEY });
  const response = await read(ROBOT_KEY);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    empresaId: 7,
    chave: GROQ_KEY,
    provedor: "groq",
    chaves: [{ chave: GROQ_KEY, provedor: "groq" }]
  });
  expect(resolveCredential).toHaveBeenCalledWith(7, "robotOpenAiKey");
});

// KOM-653: the robot learns the provider of each key and the order to try them
it("lists the keys in the order of the page, each with its provider", async () => {
  vault({
    robotOpenAiKey: NVIDIA_KEY,
    robotAiKey2: GROQ_KEY,
    robotAiKey3: CLAUDE_KEY
  });
  expect(await (await read(ROBOT_KEY)).json()).toEqual({
    empresaId: 7,
    chave: NVIDIA_KEY,
    provedor: "nvidia",
    chaves: [
      { chave: NVIDIA_KEY, provedor: "nvidia" },
      { chave: GROQ_KEY, provedor: "groq" },
      { chave: CLAUDE_KEY, provedor: "claude" }
    ]
  });
  ["robotOpenAiKey", "robotAiKey2", "robotAiKey3"].forEach(key =>
    expect(resolveCredential).toHaveBeenCalledWith(7, key)
  );
});

it("a reserve key alone becomes the first one the robot uses", async () => {
  vault({ robotAiKey3: GROQ_KEY });
  expect(await (await read(ROBOT_KEY)).json()).toMatchObject({
    chave: GROQ_KEY,
    provedor: "groq",
    chaves: [{ chave: GROQ_KEY, provedor: "groq" }]
  });
});

it("keeps as OpenAI a key saved before the provider was recognized", async () => {
  vault({ robotOpenAiKey: "chave-ficticia" });
  expect(await (await read(ROBOT_KEY)).json()).toMatchObject({
    chave: "chave-ficticia",
    provedor: "openai"
  });
});

it("answers null when the company saved no key", async () => {
  vault({});
  expect(await (await read(ROBOT_KEY)).json()).toEqual({
    empresaId: 7,
    chave: null,
    provedor: null,
    chaves: []
  });
});

it("refuses a call without the key of a robot and never opens the vault", async () => {
  expect((await read()).status).toBe(401);
  expect((await read(`scr_${"b".repeat(43)}`)).status).toBe(401);
  expect(resolveCredential).not.toHaveBeenCalled();
});
