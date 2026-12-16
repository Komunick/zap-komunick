import axios, { AxiosRequestConfig } from "axios";
import { Readable } from "stream";
import AppError from "../../errors/AppError";
import { decryptCredential } from "../../helpers/CredentialCipher";
import { OFFICIAL_WINDOW_CLOSED } from "../../helpers/WhatsappOfficialRules";
import Contact from "../../models/Contact";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import { OfficialGraphError } from "../../services/WhatsappOfficialServices/GraphClient";
import { createOfficialSession } from "../../services/WhatsappOfficialServices/OfficialSession";
import { officialWindowOfTicket } from "../../services/WhatsappOfficialServices/OfficialWindow";

// Zap Komunick: the official channel seen as a session (RF-036). Meta is a
// fake axios: no test calls graph.facebook.com.

jest.mock("../../helpers/CredentialCipher", () => ({
  decryptCredential: jest.fn()
}));

const TOKEN = "fixture-meta-token-".padEnd(48, "x");
const GRAPH = "https://graph.facebook.com/v26.0";
const CLIENT = "15550001111@s.whatsapp.net";
const HOUR = 60 * 60 * 1000;

const whatsapp = {
  id: 501,
  companyId: 10,
  name: "Canal fictício"
} as Whatsapp;
const account = {
  phoneNumberId: "106540352242922",
  displayPhoneNumber: "+1 555-078-3881",
  verifiedName: "Empresa Fictícia",
  tokenEncrypted: "{envelope}"
} as WhatsappOfficialAccount;

interface LooseSession {
  myJid: string;
  official: boolean;
  sendMessage(
    jid: string,
    content: unknown,
    options?: unknown
  ): Promise<{
    key: { id: string; fromMe: boolean };
    message: Record<string, Record<string, unknown>>;
  }>;
  readMessages(keys: unknown[]): Promise<void>;
  downloadOfficialMedia(
    media: unknown,
    maxBytes: number
  ): Promise<{ data: Buffer; mimetype: string; filename: string }>;
  fetchPrivacySettings(): Promise<unknown>;
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

let calls: Call[];
interface Reply {
  status: number;
  data: unknown;
}

let replies: (() => Reply)[];

const json = (status: number, body: unknown) => () => ({
  status,
  data: JSON.stringify(body)
});
const sentId = json(200, { messages: [{ id: "wamid.out" }] });
const bodyOf = (call: Call) => JSON.parse(String(call.body));

const lastInbound = (date: Date | null) =>
  jest
    .spyOn(Message, "findOne")
    .mockResolvedValue(date ? ({ createdAt: date } as Message) : null);

const session = () =>
  createOfficialSession(whatsapp, account) as unknown as LooseSession;

beforeEach(() => {
  calls = [];
  replies = [];
  (decryptCredential as jest.Mock).mockReturnValue(TOKEN);
  jest
    .spyOn(axios, "request")
    .mockImplementation(async (config: AxiosRequestConfig) => {
      calls.push({
        url: config.url,
        method: config.method,
        headers: config.headers as Record<string, string>,
        body: config.data
      });
      return (replies.shift() || sentId)();
    });
  jest.spyOn(Contact, "findAll").mockResolvedValue([{ id: 201 }] as Contact[]);
  lastInbound(new Date(Date.now() - HOUR));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("sending", () => {
  it("sends a text to the client's number with the channel's token", async () => {
    const sent = await session().sendMessage(CLIENT, { text: "Olá" });

    expect(sent.key).toEqual(
      expect.objectContaining({ id: "wamid.out", fromMe: true })
    );
    expect(sent.message.extendedTextMessage.text).toBe("Olá");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GRAPH}/106540352242922/messages`);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(bodyOf(calls[0])).toEqual(
      expect.objectContaining({
        messaging_product: "whatsapp",
        to: "15550001111",
        type: "text",
        text: expect.objectContaining({ body: "Olá" })
      })
    );
  });

  it("looks for the client's last message on this channel only", async () => {
    await session().sendMessage(CLIENT, { text: "Olá" });

    expect(Contact.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 10, isGroup: false })
      })
    );
    const query = (Message.findOne as jest.Mock).mock.calls[0][0];
    expect(query.where).toEqual(
      expect.objectContaining({ companyId: 10, fromMe: false })
    );
    expect(query.include[0]).toEqual(
      expect.objectContaining({ where: { whatsappId: 501 }, required: true })
    );
  });

  it("refuses free text 24 hours after the client's last message, without calling Meta", async () => {
    lastInbound(new Date(Date.now() - 25 * HOUR));
    await expect(
      session().sendMessage(CLIENT, { text: "Olá" })
    ).rejects.toMatchObject({ message: OFFICIAL_WINDOW_CLOSED });

    lastInbound(null);
    await expect(
      session().sendMessage(CLIENT, { text: "Olá" })
    ).rejects.toBeInstanceOf(AppError);
    expect(calls).toHaveLength(0);
  });

  it("turns Meta's re-engagement refusal into the window error", async () => {
    replies.push(
      json(400, {
        error: {
          code: 131047,
          message: "Re-engagement message",
          error_data: { details: "More than 24 hours have passed." }
        }
      })
    );
    await expect(
      session().sendMessage(CLIENT, { text: "Olá" })
    ).rejects.toMatchObject({ message: OFFICIAL_WINDOW_CLOSED });
  });

  it("keeps Meta's reason for other refusals and never the token", async () => {
    replies.push(
      json(400, {
        error: {
          code: 131026,
          message: "Message undeliverable",
          error_data: { details: "Recipient cannot be reached." }
        }
      })
    );
    const error = await session()
      .sendMessage(CLIENT, { text: "Olá" })
      .catch(err => err);

    expect(error).toBeInstanceOf(OfficialGraphError);
    expect(error.failure).toEqual({
      status: 400,
      code: 131026,
      message: "Recipient cannot be reached."
    });
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(String(error.message)).not.toContain(TOKEN);
  });

  it("uploads a file first and sends formats Meta does not take as a document", async () => {
    replies.push(json(200, { id: "media-1" }), sentId);

    const sent = await session().sendMessage(CLIENT, {
      image: { stream: Readable.from([Buffer.from("GIF89a-fixture")]) },
      mimetype: "image/gif",
      caption: "Foto"
    });

    expect(calls.map(call => call.url)).toEqual([
      `${GRAPH}/106540352242922/media`,
      `${GRAPH}/106540352242922/messages`
    ]);
    const form = calls[0].body as FormData;
    expect(form.get("messaging_product")).toBe("whatsapp");
    expect(form.get("type")).toBe("image/gif");
    const file = form.get("file") as File;
    expect(file.name).toBe("document.gif");
    expect(await file.text()).toBe("GIF89a-fixture");
    expect(bodyOf(calls[1])).toEqual(
      expect.objectContaining({
        type: "document",
        document: { id: "media-1", caption: "Foto", filename: "document.gif" }
      })
    );
    // a file that goes to the history is read back by this id
    expect(sent.message.documentMessage.officialMediaId).toBe("media-1");
  });

  it("answers in the thread only of messages that came from Meta", async () => {
    await session().sendMessage(
      CLIENT,
      { text: "Sim" },
      { quoted: { key: { id: "wamid.client" } } }
    );
    await session().sendMessage(
      CLIENT,
      { text: "Sim" },
      { quoted: { key: { id: "3EB0BAILEYSID" } } }
    );

    expect(bodyOf(calls[0]).context).toEqual({ message_id: "wamid.client" });
    expect(bodyOf(calls[1]).context).toBeUndefined();
  });

  it("refuses groups, lid ids and edits without calling Meta", async () => {
    await expect(
      session().sendMessage("120363000000000000@g.us", { text: "Oi" })
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      session().sendMessage("123456789012345@lid", { text: "Oi" })
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      session().sendMessage(CLIENT, { text: "novo", edit: { id: "x" } })
    ).rejects.toMatchObject({ message: "ERR_WHATSAPP_OFFICIAL_UNSUPPORTED" });
    await expect(session().fetchPrivacySettings()).rejects.toMatchObject({
      message: "ERR_WHATSAPP_OFFICIAL_UNSUPPORTED"
    });
    expect(calls).toHaveLength(0);
  });
});

describe("reading and media", () => {
  it("marks only the newest client message as read", async () => {
    await session().readMessages([
      { id: "wamid.new", fromMe: false },
      { id: "wamid.old", fromMe: false }
    ]);
    await session().readMessages([{ id: "wamid.mine", fromMe: true }]);

    expect(calls).toHaveLength(1);
    expect(bodyOf(calls[0])).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.new"
    });
  });

  it("downloads a received file with the token, inside the size limit", async () => {
    replies.push(
      json(200, {
        url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=777",
        mime_type: "image/jpeg",
        file_size: 4
      }),
      () => ({ status: 200, data: Buffer.from("abcd") })
    );

    const media = await session().downloadOfficialMedia(
      { officialMediaId: "777", mimetype: "image/jpeg" },
      1000
    );

    expect(media.data.toString()).toBe("abcd");
    expect(media.mimetype).toBe("image/jpeg");
    expect(media.filename).toMatch(/\.jpeg$/);
    expect(calls[0].url).toBe(`${GRAPH}/777`);
    expect(calls[1].headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("does not download a file above the limit", async () => {
    replies.push(
      json(200, {
        url: "https://lookaside.fbsbx.com/x",
        mime_type: "video/mp4",
        file_size: 5000
      })
    );

    await expect(
      session().downloadOfficialMedia({ officialMediaId: "888" }, 1000)
    ).rejects.toThrow("ERR_FILESIZE_OVER_LIMIT");
    expect(calls).toHaveLength(1);
  });
});

describe("window of a ticket", () => {
  it("is always open on channels that are not official", async () => {
    jest.spyOn(Ticket, "findOne").mockResolvedValue({
      id: 301,
      contactId: 201,
      whatsappId: 77,
      whatsapp: { official: false }
    } as unknown as Ticket);

    expect(await officialWindowOfTicket(10, 301)).toEqual({
      official: false,
      open: true,
      closesAt: null
    });
  });

  it("says until when the reply field stays open", async () => {
    const last = new Date(Date.now() - 2 * HOUR);
    lastInbound(last);
    jest.spyOn(Ticket, "findOne").mockResolvedValue({
      id: 301,
      contactId: 201,
      whatsappId: 501,
      whatsapp: { official: true }
    } as unknown as Ticket);

    expect(await officialWindowOfTicket(10, 301)).toEqual({
      official: true,
      open: true,
      closesAt: new Date(last.getTime() + 24 * HOUR)
    });
    expect((Ticket.findOne as jest.Mock).mock.calls[0][0].where).toEqual({
      id: 301,
      companyId: 10
    });
  });

  it("does not show tickets of another company", async () => {
    jest.spyOn(Ticket, "findOne").mockResolvedValue(null);
    await expect(officialWindowOfTicket(10, 999)).rejects.toMatchObject({
      statusCode: 404
    });
  });
});
