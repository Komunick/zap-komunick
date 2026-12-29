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

it("gives the robot the key of its own company and forbids caching", async () => {
  (resolveCredential as jest.Mock).mockResolvedValue("chave-ficticia");
  const response = await read(ROBOT_KEY);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    empresaId: 7,
    chave: "chave-ficticia"
  });
  expect(resolveCredential).toHaveBeenCalledWith(7, "robotOpenAiKey");
});

it("answers null when the company saved no key", async () => {
  (resolveCredential as jest.Mock).mockResolvedValue(null);
  expect(await (await read(ROBOT_KEY)).json()).toEqual({
    empresaId: 7,
    chave: null
  });
});

it("refuses a call without the key of a robot and never opens the vault", async () => {
  expect((await read()).status).toBe(401);
  expect((await read(`scr_${"b".repeat(43)}`)).status).toBe(401);
  expect(resolveCredential).not.toHaveBeenCalled();
});
