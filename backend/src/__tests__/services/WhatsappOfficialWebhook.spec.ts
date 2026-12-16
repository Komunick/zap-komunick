import { createHmac } from "crypto";
import { Request, Response } from "express";
import { receive, verify } from "../../controllers/WhatsappOfficialController";
import { cacheLayer } from "../../libs/cache";
import { getWbot, registerSession } from "../../libs/wbot";
import isAdmin from "../../middleware/isAdmin";
import isAuth from "../../middleware/isAuth";
import Message from "../../models/Message";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import whatsappOfficialRoutes from "../../routes/whatsappOfficialRoutes";
import { emitTicketContext } from "../../services/SocketServices/TicketContextSocketService";
import { handleMessage } from "../../services/WbotServices/wbotMessageListener";
import { startOfficialSession } from "../../services/WhatsappOfficialServices/OfficialChannel";
import {
  enqueueOfficialWebhook,
  processOfficialWebhook
} from "../../services/WhatsappOfficialServices/OfficialEvents";
import { createOfficialSession } from "../../services/WhatsappOfficialServices/OfficialSession";
import { logger } from "../../utils/logger";

// Zap Komunick: webhook of the official channel (RF-036). Payloads follow
// Meta's documentation examples, with fictitious numbers; Meta, Redis and
// the database are fakes.

const mockAdd = jest.fn();
jest.mock("bull", () =>
  jest.fn().mockImplementation(() => ({ add: mockAdd, process: jest.fn() }))
);
jest.mock("../../libs/cache", () => ({
  cacheLayer: {
    setIfAbsent: jest.fn(),
    del: jest.fn(),
    // the login middleware reads its secrets when imported
    get: jest.fn(async () => "fixture-jwt-secret"),
    set: jest.fn()
  }
}));
jest.mock("../../libs/wbot", () => ({
  getWbot: jest.fn(),
  registerSession: jest.fn(),
  removeWbot: jest.fn()
}));
jest.mock("../../libs/socket", () => ({ getIO: jest.fn(() => ({})) }));
jest.mock("../../services/SocketServices/TicketContextSocketService", () => ({
  emitTicketContext: jest.fn()
}));
jest.mock("../../services/WhatsappService/SocketSendWhatsappUpdate", () => ({
  sendWhatsappUpdate: jest.fn()
}));
jest.mock("../../services/WbotServices/wbotMessageListener", () => ({
  handleMessage: jest.fn()
}));
jest.mock("../../services/WhatsappOfficialServices/OfficialSession", () => ({
  createOfficialSession: jest.fn(),
  officialTokenName: (id: number) => `whatsappOfficial:${id}`
}));
jest.mock("../../utils/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn()
  }
}));

const SECRET = "fixture-app-secret";
const PHONE_NUMBER_ID = "106540352242922";

const webhook = (value: Record<string, unknown>) => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "102290129340398",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: {
              display_phone_number: "15550783881",
              phone_number_id: PHONE_NUMBER_ID
            },
            contacts: [
              { profile: { name: "Cliente Fictício" }, wa_id: "15550001111" }
            ],
            ...value
          }
        }
      ]
    }
  ]
});
const text = (id = "wamid.in-1") =>
  webhook({
    messages: [
      {
        from: "15550001111",
        id,
        timestamp: "1749416383",
        type: "text",
        text: { body: "Oi" }
      }
    ]
  });
const statusOf = (status: Record<string, unknown>) =>
  webhook({
    statuses: [{ id: "wamid.out-1", timestamp: "1749416400", ...status }]
  });

const officialSession = {
  id: 501,
  official: true,
  fetchOfficialMediaInfo: jest.fn()
};

const response = () => {
  const res = {
    sendStatus: jest.fn(),
    type: jest.fn(),
    send: jest.fn()
  };
  res.sendStatus.mockReturnValue(res);
  res.type.mockReturnValue(res);
  res.send.mockReturnValue(res);
  return res;
};

const post = (raw: unknown, signature?: string) =>
  ({
    body: raw,
    get: (name: string) =>
      name.toLowerCase() === "x-hub-signature-256" ? signature : undefined
  }) as unknown as Request;

const sign = (raw: Buffer, secret = SECRET) =>
  `sha256=${createHmac("sha256", secret)
    .update(Uint8Array.from(raw))
    .digest("hex")}`;

const originalSecret = process.env.META_APP_SECRET;
const originalVerifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.META_APP_SECRET = SECRET;
  process.env.META_WEBHOOK_VERIFY_TOKEN = "fixture-verify-token";
  (cacheLayer.setIfAbsent as jest.Mock).mockResolvedValue(true);
  (getWbot as jest.Mock).mockReturnValue(officialSession);
  jest.spyOn(WhatsappOfficialAccount, "findOne").mockResolvedValue({
    whatsappId: 501,
    companyId: 10
  } as WhatsappOfficialAccount);
  jest.spyOn(Message, "count").mockResolvedValue(0);
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env.META_APP_SECRET = originalSecret;
  process.env.META_WEBHOOK_VERIFY_TOKEN = originalVerifyToken;
});

describe("webhook address", () => {
  it("answers Meta's subscription check only with the right token", () => {
    const ok = response();
    verify(
      {
        query: {
          "hub.mode": "subscribe",
          "hub.verify_token": "fixture-verify-token",
          "hub.challenge": "1158201444"
        }
      } as unknown as Request,
      ok as unknown as Response
    );
    expect(ok.send).toHaveBeenCalledWith("1158201444");

    const refused = response();
    verify(
      {
        query: {
          "hub.mode": "subscribe",
          "hub.verify_token": "wrong",
          "hub.challenge": "1158201444"
        }
      } as unknown as Request,
      refused as unknown as Response
    );
    expect(refused.sendStatus).toHaveBeenCalledWith(403);
    expect(refused.send).not.toHaveBeenCalled();
  });

  it("is closed while the app secret is not configured", async () => {
    delete process.env.META_APP_SECRET;
    const raw = Buffer.from(JSON.stringify(text()));
    const res = response();

    await receive(post(raw, sign(raw)), res as unknown as Response);

    expect(res.sendStatus).toHaveBeenCalledWith(503);
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("accepts nothing without Meta's signature", async () => {
    const raw = Buffer.from(JSON.stringify(text()));
    // eslint-disable-next-line no-restricted-syntax
    for (const request of [
      post(raw),
      post(raw, sign(raw, "other-secret")),
      // a body already parsed by express.json cannot be checked
      post(text(), sign(raw))
    ]) {
      const res = response();

      await receive(request, res as unknown as Response);
      expect(res.sendStatus).toHaveBeenCalledWith(401);
    }
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("queues a signed post and answers 200 at once", async () => {
    const raw = Buffer.from(JSON.stringify(text()));
    const res = response();

    await receive(post(raw, sign(raw)), res as unknown as Response);

    expect(res.sendStatus).toHaveBeenCalledWith(200);
    expect(mockAdd).toHaveBeenCalledWith(
      { payload: text() },
      expect.objectContaining({ attempts: 3 })
    );
    expect(handleMessage).not.toHaveBeenCalled();
  });

  it("refuses a signed body that is not JSON", async () => {
    const raw = Buffer.from("not json");
    const res = response();
    await receive(post(raw, sign(raw)), res as unknown as Response);
    expect(res.sendStatus).toHaveBeenCalledWith(400);
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("keeps the webhook public and the Meta account for admins", () => {
    const handlers = (method: string, path: string) =>
      whatsappOfficialRoutes.stack
        .find(
          layer =>
            layer.route?.path === path &&
            (layer.route as unknown as { methods: Record<string, boolean> })
              .methods[method]
        )
        .route.stack.map(item => item.handle);

    expect(handlers("post", "/webhooks/whatsapp-oficial")).not.toContain(
      isAuth
    );
    expect(handlers("get", "/whatsapp/:whatsappId/official")).toEqual(
      expect.arrayContaining([isAuth, isAdmin])
    );
    expect(handlers("put", "/whatsapp/:whatsappId/official")).toEqual(
      expect.arrayContaining([isAuth, isAdmin])
    );
    expect(handlers("get", "/tickets/:ticketId/official-window")).toContain(
      isAuth
    );
  });

  it("uses the queue that the worker reads", async () => {
    await enqueueOfficialWebhook({ any: 1 });
    expect(mockAdd).toHaveBeenCalledWith(
      { payload: { any: 1 } },
      expect.objectContaining({ removeOnComplete: true })
    );
  });
});

describe("messages from the queue", () => {
  it("hands a new message to the same flow as the QR code channels", async () => {
    await processOfficialWebhook(text());

    expect(WhatsappOfficialAccount.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { phoneNumberId: PHONE_NUMBER_ID } })
    );
    expect(handleMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        key: {
          id: "wamid.in-1",
          remoteJid: "15550001111@s.whatsapp.net",
          fromMe: false
        },
        pushName: "Cliente Fictício",
        message: { conversation: "Oi" }
      }),
      officialSession,
      10
    );
  });

  it("ignores a number that is not registered here, without its digits in the log", async () => {
    jest.spyOn(WhatsappOfficialAccount, "findOne").mockResolvedValue(null);

    await processOfficialWebhook(text());

    expect(handleMessage).not.toHaveBeenCalled();
    expect(JSON.stringify((logger.info as jest.Mock).mock.calls)).not.toContain(
      PHONE_NUMBER_ID
    );
  });

  it("does not show twice a message Meta sends again", async () => {
    jest.spyOn(Message, "count").mockResolvedValue(1);
    await processOfficialWebhook(text());

    jest.spyOn(Message, "count").mockResolvedValue(0);
    (cacheLayer.setIfAbsent as jest.Mock).mockResolvedValue(false);
    await processOfficialWebhook(text());

    expect(handleMessage).not.toHaveBeenCalled();
    expect(cacheLayer.setIfAbsent).toHaveBeenCalledWith(
      "official-wamid:wamid.in-1",
      "1",
      600
    );
  });

  it("frees the message for the queue's retry when it fails", async () => {
    (handleMessage as jest.Mock).mockRejectedValueOnce(new Error("db down"));

    await expect(processOfficialWebhook(text())).rejects.toThrow("db down");
    expect(cacheLayer.del).toHaveBeenCalledWith("official-wamid:wamid.in-1");
  });

  it("records the size and address of a received file before the download", async () => {
    officialSession.fetchOfficialMediaInfo.mockResolvedValue({
      url: "https://lookaside.fbsbx.com/x",
      mimeType: "image/jpeg",
      fileSize: 2048
    });

    await processOfficialWebhook(
      webhook({
        messages: [
          {
            from: "15550001111",
            id: "wamid.in-2",
            timestamp: "1749416383",
            type: "image",
            image: { mime_type: "image/jpeg", id: "777", caption: "Foto" }
          }
        ]
      })
    );

    expect(officialSession.fetchOfficialMediaInfo).toHaveBeenCalledWith("777");
    expect(
      (handleMessage as jest.Mock).mock.calls[0][0].message.imageMessage
    ).toEqual(
      expect.objectContaining({
        officialMediaId: "777",
        officialMediaUrl: "https://lookaside.fbsbx.com/x",
        fileLength: 2048
      })
    );
  });
});

describe("delivery statuses", () => {
  const sentMessage = (ack: number) => {
    const message = {
      id: "wamid.out-1",
      ack,
      ticketId: 301,
      companyId: 10,
      update: jest.fn()
    };
    jest.spyOn(Message, "findOne").mockResolvedValue(message as never);
    return message;
  };

  it("moves the ticks of a message sent from this channel", async () => {
    const message = sentMessage(2);

    await processOfficialWebhook(statusOf({ status: "read" }));

    expect(message.update).toHaveBeenCalledWith({ ack: 4 });
    expect(emitTicketContext).toHaveBeenCalledWith(
      expect.anything(),
      301,
      "company-10-appMessage",
      { action: "update", message },
      ["301"]
    );
    const query = (Message.findOne as jest.Mock).mock.calls[0][0];
    expect(query.where).toEqual({ id: "wamid.out-1" });
    expect(query.include).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ where: { whatsappId: 501 }, required: true })
      ])
    );
  });

  it("does not move the ticks back when Meta's statuses arrive out of order", async () => {
    const message = sentMessage(4);
    await processOfficialWebhook(statusOf({ status: "delivered" }));
    expect(message.update).not.toHaveBeenCalled();
    expect(emitTicketContext).not.toHaveBeenCalled();
  });

  it("marks a message Meta did not deliver, with Meta's reason", async () => {
    const message = sentMessage(2);

    await processOfficialWebhook(
      statusOf({
        status: "failed",
        errors: [
          {
            code: 131047,
            title: "Re-engagement message",
            error_data: { details: "More than 24 hours have passed." }
          }
        ]
      })
    );

    expect(message.update).toHaveBeenCalledWith({
      ack: -1,
      error: expect.objectContaining({
        code: "META-131047",
        message: "More than 24 hours have passed."
      })
    });
  });

  it.each(["sent", "delivered", "failed"])(
    "keeps a failed message failed when an older %s arrives later",
    async status => {
      const message = sentMessage(-1);
      await processOfficialWebhook(statusOf({ status }));
      expect(message.update).not.toHaveBeenCalled();
      expect(emitTicketContext).not.toHaveBeenCalled();
    }
  );

  it("ignores statuses of messages of another channel", async () => {
    jest.spyOn(Message, "findOne").mockResolvedValue(null);
    await processOfficialWebhook(statusOf({ status: "read" }));
    expect(emitTicketContext).not.toHaveBeenCalled();
  });
});

describe("starting the channel", () => {
  const channel = () =>
    ({
      id: 501,
      companyId: 10,
      official: true,
      update: jest.fn()
    }) as unknown as Whatsapp & { update: jest.Mock };

  it("starts the session after a restart when Meta sends a message", async () => {
    (getWbot as jest.Mock).mockImplementation(() => {
      throw new Error("ERR_WAPP_NOT_INITIALIZED");
    });
    const whatsapp = channel();
    jest.spyOn(Whatsapp, "findByPk").mockResolvedValue(whatsapp);
    (createOfficialSession as jest.Mock).mockReturnValue(officialSession);

    await processOfficialWebhook(text());

    expect(registerSession).toHaveBeenCalledWith(officialSession);
    expect(whatsapp.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "CONNECTED" })
    );
    expect(handleMessage).toHaveBeenCalledWith(
      expect.anything(),
      officialSession,
      10
    );
  });

  it("shows the channel disconnected without a Meta account", async () => {
    jest.spyOn(WhatsappOfficialAccount, "findOne").mockResolvedValue(null);
    const whatsapp = channel();

    expect(await startOfficialSession(whatsapp)).toBeNull();
    expect(whatsapp.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "DISCONNECTED" })
    );
    expect(registerSession).not.toHaveBeenCalled();
  });

  it("shows the channel disconnected when the token does not open", async () => {
    (createOfficialSession as jest.Mock).mockImplementationOnce(() => {
      throw new Error("invalid envelope");
    });
    const whatsapp = channel();

    expect(await startOfficialSession(whatsapp)).toBeNull();
    expect(whatsapp.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "DISCONNECTED" })
    );
    expect(registerSession).not.toHaveBeenCalled();
  });
});
