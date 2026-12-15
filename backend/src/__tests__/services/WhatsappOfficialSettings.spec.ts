import { Request, Response } from "express";
import WhatsAppSessionController from "../../controllers/WhatsAppSessionController";
import {
  decryptCredential,
  encryptCredential
} from "../../helpers/CredentialCipher";
import { getWbot } from "../../libs/wbot";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import {
  OfficialGraphError,
  fetchOfficialPhoneNumber,
  subscribeOfficialApp
} from "../../services/WhatsappOfficialServices/GraphClient";
import { startOfficialSession } from "../../services/WhatsappOfficialServices/OfficialChannel";
import {
  saveOfficialAccount,
  showOfficialAccount
} from "../../services/WhatsappOfficialServices/OfficialSettingsService";
import ShowWhatsAppService from "../../services/WhatsappService/ShowWhatsAppService";

// Zap Komunick: Meta account of an official channel (RF-036). The token is
// checked with Meta (a fake here), saved encrypted and never shown again.

jest.mock("../../services/WhatsappOfficialServices/GraphClient", () => ({
  ...jest.requireActual("../../services/WhatsappOfficialServices/GraphClient"),
  fetchOfficialPhoneNumber: jest.fn(),
  subscribeOfficialApp: jest.fn()
}));
jest.mock("../../services/WhatsappOfficialServices/OfficialChannel", () => ({
  startOfficialSession: jest.fn()
}));
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);
// the session controller is imported for its QR code actions only
jest.mock("../../libs/wbot", () => ({
  getWbot: jest.fn(),
  removeWbot: jest.fn(),
  resolvePasskeyToken: jest.fn(),
  createCaptureToken: jest.fn()
}));
jest.mock("../../libs/socket", () => ({ getIO: jest.fn() }));
jest.mock("../../services/WbotServices/StartWhatsAppSession", () => ({
  StartWhatsAppSession: jest.fn()
}));
jest.mock("../../services/WbotServices/ImportWhatsAppSessionService", () =>
  jest.fn()
);
jest.mock("../../services/WbotServices/BuildCaptureExtensionService", () => ({
  startBuildCaptureExtension: jest.fn()
}));
jest.mock("../../services/WhatsappService/SocketSendWhatsappUpdate", () => ({
  sendWhatsappUpdate: jest.fn()
}));

const TOKEN = "EAAGfixture".padEnd(60, "x");
const OTHER_TOKEN = "EAAGother".padEnd(60, "y");
const IDS = { phoneNumberId: "106540352242922", wabaId: "102290129340398" };
const originalMaster = process.env.CREDENTIALS_MASTER_KEY;

const officialChannel = { id: 501, companyId: 10, official: true } as Whatsapp;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CREDENTIALS_MASTER_KEY = Buffer.alloc(32, 17).toString("base64");
  jest.spyOn(Whatsapp, "findOne").mockResolvedValue(officialChannel);
  jest.spyOn(WhatsappOfficialAccount, "findOne").mockResolvedValue(null);
  jest.spyOn(WhatsappOfficialAccount, "count").mockResolvedValue(0);
  jest
    .spyOn(WhatsappOfficialAccount, "create")
    .mockImplementation(
      async data => data as unknown as WhatsappOfficialAccount
    );
  (subscribeOfficialApp as jest.Mock).mockResolvedValue(undefined);
  (fetchOfficialPhoneNumber as jest.Mock).mockResolvedValue({
    displayPhoneNumber: "+1 555-078-3881",
    verifiedName: "Empresa Fictícia"
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env.CREDENTIALS_MASTER_KEY = originalMaster;
});

it("checks the number with Meta, saves the token encrypted and starts the channel", async () => {
  const view = await saveOfficialAccount(10, "501", { ...IDS, token: TOKEN });

  expect(fetchOfficialPhoneNumber).toHaveBeenCalledWith(
    IDS.phoneNumberId,
    TOKEN
  );
  expect(subscribeOfficialApp).toHaveBeenCalledWith(IDS.wabaId, TOKEN);
  const saved = (WhatsappOfficialAccount.create as jest.Mock).mock.calls[0][0];
  expect(saved).toEqual(
    expect.objectContaining({
      ...IDS,
      companyId: 10,
      whatsappId: 501,
      displayPhoneNumber: "+1 555-078-3881",
      verifiedName: "Empresa Fictícia"
    })
  );
  expect(saved.tokenEncrypted).not.toContain(TOKEN);
  expect(
    decryptCredential(10, "whatsappOfficial:501", saved.tokenEncrypted)
  ).toBe(TOKEN);
  expect(startOfficialSession).toHaveBeenCalledWith(officialChannel);
  expect(view).toEqual({
    configured: true,
    ...IDS,
    displayPhoneNumber: "+1 555-078-3881",
    verifiedName: "Empresa Fictícia"
  });
  expect(JSON.stringify(view)).not.toContain(TOKEN);
});

it("shows Meta's reason and saves nothing when Meta refuses", async () => {
  (fetchOfficialPhoneNumber as jest.Mock).mockRejectedValue(
    new OfficialGraphError({
      status: 400,
      code: 100,
      message: "Unsupported get request."
    })
  );

  await expect(
    saveOfficialAccount(10, "501", { ...IDS, token: TOKEN })
  ).rejects.toMatchObject({
    message: "ERR_WHATSAPP_OFFICIAL_META_REFUSED",
    statusCode: 400,
    details: { reason: "Unsupported get request." }
  });
  expect(subscribeOfficialApp).not.toHaveBeenCalled();
  expect(WhatsappOfficialAccount.create).not.toHaveBeenCalled();
  expect(startOfficialSession).not.toHaveBeenCalled();
});

it("saves nothing when Meta refuses the subscription to the WhatsApp account", async () => {
  (subscribeOfficialApp as jest.Mock).mockRejectedValue(
    new OfficialGraphError({
      status: 403,
      code: 200,
      message: "Permissions error"
    })
  );

  await expect(
    saveOfficialAccount(10, "501", { ...IDS, token: TOKEN })
  ).rejects.toMatchObject({
    message: "ERR_WHATSAPP_OFFICIAL_META_REFUSED",
    statusCode: 400,
    details: { reason: "Permissions error" }
  });
  expect(WhatsappOfficialAccount.create).not.toHaveBeenCalled();
  expect(startOfficialSession).not.toHaveBeenCalled();
});

it("refuses a number already used by another channel before calling Meta", async () => {
  jest.spyOn(WhatsappOfficialAccount, "count").mockResolvedValue(1);

  await expect(
    saveOfficialAccount(10, "501", { ...IDS, token: TOKEN })
  ).rejects.toMatchObject({
    message: "ERR_WHATSAPP_OFFICIAL_NUMBER_IN_USE",
    statusCode: 409
  });
  expect(fetchOfficialPhoneNumber).not.toHaveBeenCalled();
});

it("keeps the saved token when the form sends none, and replaces it when it sends one", async () => {
  const tokenEncrypted = encryptCredential(
    10,
    "whatsappOfficial:501",
    TOKEN
  ).encryptedValue;
  const existing = {
    ...IDS,
    tokenEncrypted,
    update: jest.fn(async data => ({ ...IDS, ...data }))
  };
  jest
    .spyOn(WhatsappOfficialAccount, "findOne")
    .mockResolvedValue(existing as never);

  await saveOfficialAccount(10, "501", IDS);
  expect(fetchOfficialPhoneNumber).toHaveBeenLastCalledWith(
    IDS.phoneNumberId,
    TOKEN
  );
  expect(existing.update.mock.calls[0][0].tokenEncrypted).toBe(tokenEncrypted);

  await saveOfficialAccount(10, "501", { ...IDS, token: OTHER_TOKEN });
  expect(fetchOfficialPhoneNumber).toHaveBeenLastCalledWith(
    IDS.phoneNumberId,
    OTHER_TOKEN
  );
  // a channel configured before the subscription existed gets it on saving
  expect((subscribeOfficialApp as jest.Mock).mock.calls).toEqual([
    [IDS.wabaId, TOKEN],
    [IDS.wabaId, OTHER_TOKEN]
  ]);
  expect(
    decryptCredential(
      10,
      "whatsappOfficial:501",
      existing.update.mock.calls[1][0].tokenEncrypted
    )
  ).toBe(OTHER_TOKEN);
  expect(WhatsappOfficialAccount.create).not.toHaveBeenCalled();
});

it("only touches official channels of the same company", async () => {
  jest.spyOn(Whatsapp, "findOne").mockResolvedValueOnce(null);
  await expect(
    saveOfficialAccount(10, "501", { ...IDS, token: TOKEN })
  ).rejects.toMatchObject({ message: "ERR_NO_WAPP_FOUND", statusCode: 404 });
  expect((Whatsapp.findOne as jest.Mock).mock.calls[0][0].where).toEqual({
    id: 501,
    companyId: 10
  });

  jest
    .spyOn(Whatsapp, "findOne")
    .mockResolvedValueOnce({ ...officialChannel, official: false } as Whatsapp);
  await expect(showOfficialAccount(10, "501")).rejects.toMatchObject({
    message: "ERR_WHATSAPP_OFFICIAL_NOT_OFFICIAL"
  });

  await expect(showOfficialAccount(10, "abc")).rejects.toMatchObject({
    statusCode: 404
  });
});

it("never shows the token on the screen", async () => {
  jest.spyOn(WhatsappOfficialAccount, "findOne").mockResolvedValue({
    ...IDS,
    tokenEncrypted: "{envelope}",
    displayPhoneNumber: "+1 555-078-3881",
    verifiedName: "Empresa Fictícia"
  } as WhatsappOfficialAccount);

  const view = await showOfficialAccount(10, "501");

  expect(view).toEqual({
    configured: true,
    ...IDS,
    displayPhoneNumber: "+1 555-078-3881",
    verifiedName: "Empresa Fictícia"
  });
  expect(view).not.toHaveProperty("tokenEncrypted");
});

describe("QR code actions", () => {
  const request = {
    params: { whatsappId: "501" },
    user: { companyId: 10 }
  } as unknown as Request;
  const res = {
    status: jest.fn(() => res),
    json: jest.fn(() => res)
  } as unknown as Response;

  it.each(["remove", "refresh", "requestCaptureToken", "reset"])(
    "%s is refused on an official channel",
    async action => {
      (ShowWhatsAppService as jest.Mock).mockResolvedValue({
        ...officialChannel,
        channel: "whatsapp",
        update: jest.fn()
      });

      await expect(
        WhatsAppSessionController[action](request, res)
      ).rejects.toMatchObject({ message: "ERR_WHATSAPP_OFFICIAL_NO_SESSION" });
      expect(getWbot).not.toHaveBeenCalled();
    }
  );
});
