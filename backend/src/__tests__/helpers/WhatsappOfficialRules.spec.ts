import { createHmac } from "crypto";
import AppError from "../../errors/AppError";
import {
  OFFICIAL_WINDOW_CLOSED,
  isOfficialChannelError,
  maskOfficialNumber,
  officialGraphFailure,
  officialGraphVersion,
  officialInteractive,
  officialMediaKind,
  officialMessagePayload,
  officialOutbound,
  officialRecipient,
  officialSelectedId,
  officialSentMessage,
  officialAckApplies,
  officialStatusAck,
  officialToWAMessage,
  officialWebhookChallenge,
  officialWindowClosesAt,
  officialWindowOpen,
  parseOfficialCredentials,
  parseOfficialWebhook,
  verifyMetaSignature
} from "../../helpers/WhatsappOfficialRules";

// Zap Komunick: official WhatsApp channel (RF-036). Payloads follow the
// examples of Meta's webhook documentation, with fictitious numbers.

const SECRET = "fixture-app-secret";
const sign = (body: Buffer, secret = SECRET) =>
  `sha256=${createHmac("sha256", secret)
    .update(Uint8Array.from(body))
    .digest("hex")}`;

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
              phone_number_id: "106540352242922"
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

const inbound = (message: Record<string, unknown>) =>
  parseOfficialWebhook(
    webhook({
      messages: [
        {
          from: "15550001111",
          id: "wamid.HBgLMTU1NTAwMDExMTEVAgASGBQzQUY",
          timestamp: "1749416383",
          ...message
        }
      ]
    })
  )[0].messages[0];

describe("verifyMetaSignature", () => {
  const body = Buffer.from(JSON.stringify(webhook({ messages: [] })));

  it("accepts the HMAC-SHA256 of the raw body with the app secret", () => {
    expect(verifyMetaSignature(body, sign(body), SECRET)).toBe(true);
  });

  it("refuses a missing, malformed or wrong signature", () => {
    expect(verifyMetaSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyMetaSignature(body, "sha1=abc", SECRET)).toBe(false);
    expect(verifyMetaSignature(body, sign(body, "other-secret"), SECRET)).toBe(
      false
    );
    expect(
      verifyMetaSignature(Buffer.from(`${body} `), sign(body), SECRET)
    ).toBe(false);
  });

  it("never accepts without a secret or without the raw body", () => {
    expect(verifyMetaSignature(body, sign(body, ""), "")).toBe(false);
    expect(verifyMetaSignature(body.toString(), sign(body), SECRET)).toBe(
      false
    );
  });
});

describe("officialWebhookChallenge", () => {
  const query = {
    "hub.mode": "subscribe",
    "hub.verify_token": "fixture-verify-token",
    "hub.challenge": "1158201444"
  };

  it("answers the challenge when the token matches", () => {
    expect(officialWebhookChallenge(query, "fixture-verify-token")).toBe(
      "1158201444"
    );
  });

  it("refuses a wrong token, another mode or no token configured", () => {
    expect(officialWebhookChallenge(query, "other-token")).toBeNull();
    expect(
      officialWebhookChallenge(
        { ...query, "hub.mode": "unsubscribe" },
        "fixture-verify-token"
      )
    ).toBeNull();
    expect(officialWebhookChallenge(query, "")).toBeNull();
  });

  it("does not echo a challenge that is not a plain token", () => {
    expect(
      officialWebhookChallenge(
        { ...query, "hub.challenge": "<script>" },
        "fixture-verify-token"
      )
    ).toBeNull();
  });
});

describe("parseOfficialWebhook", () => {
  it("reads the phone number id, the sender name and a text", () => {
    const [change] = parseOfficialWebhook(
      webhook({
        messages: [
          {
            from: "15550001111",
            id: "wamid.text",
            timestamp: "1749416383",
            type: "text",
            text: { body: "Olá" }
          }
        ]
      })
    );
    expect(change.phoneNumberId).toBe("106540352242922");
    expect(change.messages).toEqual([
      expect.objectContaining({
        id: "wamid.text",
        from: "15550001111",
        name: "Cliente Fictício",
        timestamp: 1749416383,
        type: "text",
        text: "Olá"
      })
    ]);
  });

  it("ignores other objects, other fields and items without ids", () => {
    expect(parseOfficialWebhook({ object: "page", entry: [] })).toEqual([]);
    expect(
      parseOfficialWebhook({
        object: "whatsapp_business_account",
        entry: [{ changes: [{ field: "account_update", value: {} }] }]
      })
    ).toEqual([]);
    const [change] = parseOfficialWebhook(
      webhook({ messages: [{ type: "text", text: { body: "sem id" } }] })
    );
    expect(change.messages).toEqual([]);
  });

  it("reads button and list replies with the picked id and title", () => {
    expect(
      inbound({
        type: "interactive",
        context: { from: "15550783881", id: "wamid.robot" },
        interactive: {
          type: "button_reply",
          button_reply: { id: "boleto", title: "Segunda via" }
        }
      })
    ).toEqual(
      expect.objectContaining({
        reply: { id: "boleto", title: "Segunda via" },
        contextId: "wamid.robot"
      })
    );
    expect(
      inbound({
        type: "interactive",
        interactive: {
          type: "list_reply",
          list_reply: {
            id: "irpf",
            title: "Imposto de renda",
            description: "x"
          }
        }
      }).reply
    ).toEqual({ id: "irpf", title: "Imposto de renda" });
  });

  it("reads media, location, contacts and reactions", () => {
    expect(
      inbound({
        type: "document",
        document: {
          caption: "Contrato",
          filename: "contrato.pdf",
          mime_type: "application/pdf",
          sha256: "fixture",
          id: "1003383421387256"
        }
      })
    ).toEqual(
      expect.objectContaining({
        mediaKind: "document",
        media: expect.objectContaining({
          id: "1003383421387256",
          mimeType: "application/pdf",
          filename: "contrato.pdf",
          caption: "Contrato"
        })
      })
    );
    expect(
      inbound({
        type: "audio",
        audio: { mime_type: "audio/ogg; codecs=opus", id: "1", voice: true }
      }).media.voice
    ).toBe(true);
    expect(
      inbound({
        type: "location",
        location: { latitude: -12.97, longitude: -38.5, name: "Sede" }
      }).location
    ).toEqual(expect.objectContaining({ latitude: -12.97, longitude: -38.5 }));
    expect(
      inbound({
        type: "contacts",
        contacts: [
          {
            name: { formatted_name: "Contato Fictício" },
            phones: [{ phone: "+1 555 000 2222", wa_id: "15550002222" }]
          }
        ]
      }).contacts
    ).toEqual([
      {
        name: "Contato Fictício",
        phones: [{ phone: "+1 555 000 2222", waId: "15550002222" }]
      }
    ]);
    expect(
      inbound({
        type: "reaction",
        reaction: { message_id: "wamid.sent", emoji: "👍" }
      }).reaction
    ).toEqual({ messageId: "wamid.sent", emoji: "👍" });
  });

  it("reads delivery statuses with Meta's reason for a failure", () => {
    const [change] = parseOfficialWebhook(
      webhook({
        statuses: [
          {
            id: "wamid.sent",
            status: "failed",
            timestamp: "1749416400",
            recipient_id: "15550001111",
            errors: [
              {
                code: 131047,
                title: "Re-engagement message",
                message: "Re-engagement message",
                error_data: {
                  details:
                    "Message failed to send because more than 24 hours have passed since the customer last replied to this number."
                }
              }
            ]
          },
          { id: "wamid.other", status: "read", timestamp: "1749416500" }
        ]
      })
    );
    expect(change.statuses).toEqual([
      {
        id: "wamid.sent",
        status: "failed",
        timestamp: 1749416400,
        error: {
          code: 131047,
          title: "Re-engagement message",
          message:
            "Message failed to send because more than 24 hours have passed since the customer last replied to this number."
        }
      },
      { id: "wamid.other", status: "read", timestamp: 1749416500 }
    ]);
  });
});

describe("officialToWAMessage", () => {
  it("turns a text into the message shape of today", () => {
    expect(
      officialToWAMessage(inbound({ type: "text", text: { body: "Oi" } }))
    ).toEqual({
      key: {
        id: "wamid.HBgLMTU1NTAwMDExMTEVAgASGBQzQUY",
        remoteJid: "15550001111@s.whatsapp.net",
        fromMe: false
      },
      pushName: "Cliente Fictício",
      messageTimestamp: 1749416383,
      message: { conversation: "Oi" }
    });
  });

  it("keeps the quoted message of a reply", () => {
    expect(
      officialToWAMessage(
        inbound({
          type: "text",
          text: { body: "Esse" },
          context: { id: "wamid.quoted" }
        })
      ).message
    ).toEqual({
      extendedTextMessage: {
        text: "Esse",
        contextInfo: { stanzaId: "wamid.quoted" }
      }
    });
  });

  it("shows a button reply with its title and keeps the picked id", () => {
    const message = officialToWAMessage(
      inbound({
        type: "interactive",
        interactive: {
          type: "button_reply",
          button_reply: { id: "boleto", title: "Segunda via" }
        }
      })
    );
    expect(message.message).toEqual({
      extendedTextMessage: { text: "Segunda via", contextInfo: undefined }
    });
    expect(officialSelectedId(message)).toBe("boleto");
  });

  it("keeps the Meta media id for the download", () => {
    expect(
      officialToWAMessage(
        inbound({
          type: "image",
          image: { caption: "Foto", mime_type: "image/jpeg", id: "777" }
        })
      ).message
    ).toEqual({
      imageMessage: expect.objectContaining({
        mimetype: "image/jpeg",
        caption: "Foto",
        officialMediaId: "777"
      })
    });
  });

  it("builds a vCard for a shared contact and a reaction to a message", () => {
    const contact = officialToWAMessage(
      inbound({
        type: "contacts",
        contacts: [
          {
            name: { formatted_name: "Contato Fictício" },
            phones: [{ phone: "+1 555 000 2222", wa_id: "15550002222" }]
          }
        ]
      })
    ).message as { contactMessage: { vcard: string } };
    expect(contact.contactMessage.vcard).toContain(
      "TEL;type=CELL;waid=15550002222:+1 555 000 2222"
    );
    expect(
      officialToWAMessage(
        inbound({
          type: "reaction",
          reaction: { message_id: "wamid.sent", emoji: "❤️" }
        })
      ).message
    ).toEqual({
      reactionMessage: {
        key: { id: "wamid.sent", remoteJid: "15550001111@s.whatsapp.net" },
        text: "❤️"
      }
    });
  });

  it("returns null for what the SuperChat does not show", () => {
    expect(
      officialToWAMessage(inbound({ type: "unsupported", errors: [] }))
    ).toBeNull();
    expect(officialSelectedId({})).toBeNull();
  });
});

describe("officialAckApplies", () => {
  it("moves the ticks forward only", () => {
    expect(officialAckApplies(0, 2)).toBe(true);
    expect(officialAckApplies(2, 4)).toBe(true);
    expect(officialAckApplies(4, 3)).toBe(false);
    expect(officialAckApplies(3, 3)).toBe(false);
  });

  it("keeps a failed message failed", () => {
    expect(officialAckApplies(2, -1)).toBe(true);
    expect(officialAckApplies(-1, 2)).toBe(false);
    expect(officialAckApplies(-1, 3)).toBe(false);
    expect(officialAckApplies(-1, -1)).toBe(false);
  });
});

describe("officialStatusAck", () => {
  it("maps sent, delivered and read to the acks of today", () => {
    const status = (value: string) => ({
      id: "w",
      status: value,
      timestamp: 1
    });
    expect(officialStatusAck(status("sent"))).toEqual({ ack: 2 });
    expect(officialStatusAck(status("delivered"))).toEqual({ ack: 3 });
    expect(officialStatusAck(status("read"))).toEqual({ ack: 4 });
    expect(officialStatusAck(status("deleted"))).toBeNull();
  });

  it("marks a failure with Meta's reason", () => {
    expect(
      officialStatusAck({
        id: "w",
        status: "failed",
        timestamp: 1,
        error: {
          code: 131026,
          title: "Undeliverable",
          message: "Not on WhatsApp"
        }
      })
    ).toEqual({
      ack: -1,
      error: {
        code: "META-131026",
        message: "Not on WhatsApp",
        rawPayload: { code: 131026, title: "Undeliverable" }
      }
    });
  });
});

describe("24-hour window", () => {
  const now = new Date("2026-12-04T12:00:00Z");

  it("is open up to 24 hours after the client's last message", () => {
    expect(officialWindowOpen(new Date("2026-12-03T12:00:01Z"), now)).toBe(
      true
    );
    expect(officialWindowOpen(new Date("2026-12-03T12:00:00Z"), now)).toBe(
      false
    );
    expect(officialWindowOpen(null, now)).toBe(false);
  });

  it("says when it closes", () => {
    expect(officialWindowClosesAt(new Date("2026-12-03T12:00:00Z"))).toEqual(
      new Date("2026-12-04T12:00:00Z")
    );
    expect(officialWindowClosesAt(null)).toBeNull();
  });
});

describe("outbound", () => {
  it("only reaches phone numbers", () => {
    expect(officialRecipient("15550001111@s.whatsapp.net")).toBe("15550001111");
    expect(() => officialRecipient("120363@g.us")).toThrow(AppError);
    expect(() => officialRecipient("1234567890@lid")).toThrow(AppError);
  });

  it("reads text, reactions and media from the content of today", () => {
    expect(officialOutbound({ text: "Oi", mentions: [] })).toEqual({
      type: "text",
      text: "Oi"
    });
    expect(
      officialOutbound({ react: { text: "👍", key: { id: "wamid.x" } } })
    ).toEqual({ type: "reaction", messageId: "wamid.x", emoji: "👍" });
    expect(
      officialOutbound({
        document: { url: "/tmp/a.pdf" },
        fileName: "a.pdf",
        mimetype: "application/pdf",
        caption: "Segue"
      })
    ).toEqual(
      expect.objectContaining({
        type: "media",
        kind: "document",
        filename: "a.pdf",
        caption: "Segue"
      })
    );
  });

  it("refuses what the official API cannot do", () => {
    expect(() => officialOutbound({ delete: { id: "x" } })).toThrow(AppError);
    expect(() => officialOutbound({ text: "novo", edit: { id: "x" } })).toThrow(
      AppError
    );
    expect(() => officialOutbound({ text: "  " })).toThrow(AppError);
  });

  it("sends formats Meta does not take as a document", () => {
    expect(officialMediaKind("image", "image/png")).toBe("image");
    expect(officialMediaKind("image", "image/gif")).toBe("document");
    expect(officialMediaKind("audio", "audio/ogg; codecs=opus")).toBe("audio");
    expect(officialMediaKind("video", "video/quicktime")).toBe("document");
  });

  it("builds the Graph API body with the quoted message", () => {
    expect(
      officialMessagePayload(
        "15550001111",
        { type: "text", text: "Veja https://exemplo.com" },
        { contextId: "wamid.quoted" }
      )
    ).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "15550001111",
      context: { message_id: "wamid.quoted" },
      type: "text",
      text: { body: "Veja https://exemplo.com", preview_url: true }
    });
    expect(
      officialMessagePayload(
        "15550001111",
        {
          type: "media",
          kind: "document",
          source: null,
          caption: "Segue",
          filename: "a.pdf"
        },
        { mediaId: "999" }
      )
    ).toEqual(
      expect.objectContaining({
        type: "document",
        document: { id: "999", caption: "Segue", filename: "a.pdf" }
      })
    );
    expect(
      officialMessagePayload(
        "15550001111",
        { type: "media", kind: "audio", source: null, caption: "x" },
        { mediaId: "1" }
      ).audio
    ).toEqual({ id: "1" });
  });

  it("records what went out in the shape the listener stores", () => {
    expect(
      officialSentMessage("wamid.out", "15550001111@s.whatsapp.net", {
        type: "text",
        text: "Oi"
      })
    ).toEqual({
      key: {
        id: "wamid.out",
        remoteJid: "15550001111@s.whatsapp.net",
        fromMe: true
      },
      message: { extendedTextMessage: { text: "Oi", contextInfo: undefined } },
      messageTimestamp: expect.any(Number),
      status: 1
    });
  });
});

describe("officialInteractive", () => {
  const short = [
    { id: "a", titulo: "Boleto" },
    { id: "b", titulo: "Imposto de renda" }
  ];

  it("uses buttons for up to 3 short options", () => {
    expect(officialInteractive("Escolha", short, "Ver opções")).toEqual({
      type: "button",
      body: { text: "Escolha" },
      action: {
        buttons: [
          { type: "reply", reply: { id: "a", title: "Boleto" } },
          { type: "reply", reply: { id: "b", title: "Imposto de renda" } }
        ]
      }
    });
  });

  it("uses a list for up to 10 options or options with a description", () => {
    const list = officialInteractive(
      "Escolha",
      [...short, { id: "c", titulo: "Abrir empresa", descricao: "MEI" }],
      "Ver opções"
    );
    expect(list).toEqual(
      expect.objectContaining({
        type: "list",
        action: {
          button: "Ver opções",
          sections: [
            {
              rows: [
                { id: "a", title: "Boleto" },
                { id: "b", title: "Imposto de renda" },
                { id: "c", title: "Abrir empresa", description: "MEI" }
              ]
            }
          ]
        }
      })
    );
  });

  it("keeps the numbered text when the API limits do not fit", () => {
    const many = Array.from({ length: 11 }, (_, index) => ({
      id: `o${index}`,
      titulo: `Opção ${index}`
    }));
    expect(officialInteractive("Escolha", many, "Ver opções")).toBeNull();
    expect(
      officialInteractive("x".repeat(1025), short, "Ver opções")
    ).toBeNull();
    expect(officialInteractive("Escolha", [], "Ver opções")).toBeNull();
    expect(
      officialInteractive(
        "Escolha",
        [{ id: "a", titulo: "Um título bem comprido demais" }],
        "Ver opções"
      )
    ).toBeNull();
  });
});

describe("parseOfficialCredentials", () => {
  const token = "EAAG".padEnd(40, "x");

  it("takes the ids and a new token", () => {
    expect(
      parseOfficialCredentials(
        {
          phoneNumberId: " 106540352242922 ",
          wabaId: "102290129340398",
          token
        },
        true
      )
    ).toEqual({
      phoneNumberId: "106540352242922",
      wabaId: "102290129340398",
      token
    });
  });

  it("keeps the saved token when none is sent on an update", () => {
    expect(
      parseOfficialCredentials(
        { phoneNumberId: "106540352242922", wabaId: "102290129340398" },
        false
      )
    ).toEqual({ phoneNumberId: "106540352242922", wabaId: "102290129340398" });
  });

  it("refuses ids that are not numbers and missing or odd tokens", () => {
    expect(() =>
      parseOfficialCredentials(
        { phoneNumberId: "abc", wabaId: "1", token },
        true
      )
    ).toThrow(AppError);
    expect(() =>
      parseOfficialCredentials(
        { phoneNumberId: "106540352242922", wabaId: "102290129340398" },
        true
      )
    ).toThrow(AppError);
    expect(() =>
      parseOfficialCredentials(
        {
          phoneNumberId: "106540352242922",
          wabaId: "102290129340398",
          token: "short token"
        },
        false
      )
    ).toThrow(AppError);
  });
});

describe("small helpers", () => {
  it("reads Meta's error without the request", () => {
    expect(
      officialGraphFailure(400, {
        error: {
          message: "(#100) Invalid parameter",
          code: 100,
          error_data: { details: "Invalid phone number id" }
        }
      })
    ).toEqual({ status: 400, code: 100, message: "Invalid phone number id" });
    expect(officialGraphFailure(500, "not json")).toEqual({
      status: 500,
      code: null,
      message: "HTTP 500"
    });
  });

  it("accepts only Graph versions in Meta's format", () => {
    expect(officialGraphVersion("v25.0")).toBe("v25.0");
    expect(officialGraphVersion("../evil")).toBe("v26.0");
    expect(officialGraphVersion(undefined)).toBe("v26.0");
  });

  it("lets the official channel errors reach the screen", () => {
    expect(isOfficialChannelError(new AppError(OFFICIAL_WINDOW_CLOSED))).toBe(
      true
    );
    expect(isOfficialChannelError(new AppError("ERR_SENDING_WAPP_MSG"))).toBe(
      false
    );
    expect(isOfficialChannelError(new Error(OFFICIAL_WINDOW_CLOSED))).toBe(
      false
    );
  });

  it("never logs the full number", () => {
    expect(maskOfficialNumber("15550001111")).toBe("***1111");
    expect(maskOfficialNumber(null)).toBe("");
  });
});
