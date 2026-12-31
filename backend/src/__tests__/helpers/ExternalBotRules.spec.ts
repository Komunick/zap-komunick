import { createHmac } from "crypto";
import {
  EXTERNAL_BOT_LIMITS,
  buildExternalBotEvent,
  externalBotForwardOutOfHours,
  externalBotIncoming,
  externalBotLeaveEvent,
  externalBotMessageType,
  externalBotPendingText,
  externalBotRetryDelay,
  formatExternalBotText,
  generateExternalBotKey,
  hashExternalBotKey,
  isExternalBotActive,
  isPrivateAddress,
  matchExternalBotOption,
  normalizeExternalBotScope,
  normalizeExternalBotUrl,
  parseExternalBotClose,
  parseExternalBotForward,
  parseExternalBotReply,
  readExternalBotKey,
  readExternalBotScope,
  robotTakesSingleQueueTicket,
  shouldExternalBotHandle,
  signExternalBotBody
} from "../../helpers/ExternalBotRules";

const errorCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return `${(err as { statusCode: number }).statusCode} ${
      (err as { message: string }).message
    }`;
  }
  return "no error";
};

describe("normalizeExternalBotUrl", () => {
  it("turns the robot off with an empty address", () => {
    expect(normalizeExternalBotUrl("", true)).toBeNull();
    expect(normalizeExternalBotUrl("   ", true)).toBeNull();
    expect(normalizeExternalBotUrl(null, true)).toBeNull();
  });

  it("accepts a public https address", () => {
    expect(
      normalizeExternalBotUrl(
        " https://bot.komunick.com/superchat/eventos ",
        true
      )
    ).toBe("https://bot.komunick.com/superchat/eventos");
  });

  it("refuses http, credentials and the private network in production", () => {
    [
      "http://bot.komunick.com/eventos",
      "https://user:pass@bot.komunick.com/eventos",
      "https://localhost:5472/superchat/eventos",
      "https://127.0.0.1/eventos",
      "https://10.0.0.5/eventos",
      "https://192.168.0.10/eventos",
      "https://172.20.1.1/eventos",
      "https://169.254.169.254/latest",
      "https://[::1]/eventos",
      "https://backend:3000/eventos",
      "ftp://bot.komunick.com/",
      "não é endereço"
    ].forEach(url =>
      expect(errorCode(() => normalizeExternalBotUrl(url, true))).toBe(
        "400 ERR_EXTERNAL_BOT_URL"
      )
    );
  });

  it("accepts a robot on the developer machine outside production", () => {
    expect(
      normalizeExternalBotUrl("http://localhost:5472/superchat/eventos", false)
    ).toBe("http://localhost:5472/superchat/eventos");
    expect(
      errorCode(() =>
        normalizeExternalBotUrl("http://bot.komunick.com/eventos", false)
      )
    ).toBe("400 ERR_EXTERNAL_BOT_URL");
  });

  it("refuses an address that is too long or not text", () => {
    const long = `https://bot.komunick.com/${"a".repeat(
      EXTERNAL_BOT_LIMITS.urlMax
    )}`;
    expect(errorCode(() => normalizeExternalBotUrl(long, true))).toBe(
      "400 ERR_EXTERNAL_BOT_URL"
    );
    expect(errorCode(() => normalizeExternalBotUrl(42, true))).toBe(
      "400 ERR_EXTERNAL_BOT_URL"
    );
  });
});

describe("isPrivateAddress", () => {
  it("spots the server's own network after the name is resolved", () => {
    [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "fd00::1",
      "::ffff:10.0.0.1"
    ].forEach(address => expect(isPrivateAddress(address)).toBe(true));
    ["8.8.8.8", "172.32.0.1", "2001:4860:4860::8888"].forEach(address =>
      expect(isPrivateAddress(address)).toBe(false)
    );
  });
});

describe("isExternalBotActive", () => {
  it("needs the address and the key", () => {
    expect(isExternalBotActive(null)).toBe(false);
    expect(
      isExternalBotActive({
        url: "https://x.com",
        keyHash: "h",
        keyEncrypted: null
      })
    ).toBe(false);
    expect(
      isExternalBotActive({ url: null, keyHash: "h", keyEncrypted: "e" })
    ).toBe(false);
    expect(
      isExternalBotActive({
        url: "https://x.com",
        keyHash: "h",
        keyEncrypted: "e"
      })
    ).toBe(true);
  });
});

describe("shouldExternalBotHandle", () => {
  const base = {
    botActive: true,
    isGroup: false,
    fromMe: false,
    disableBot: false,
    status: "pending",
    queueId: null,
    userId: null
  };

  it("takes a client message without sector and without attendant", () => {
    expect(shouldExternalBotHandle(base)).toBe(true);
  });

  it("keeps a ticket that is already with the robot", () => {
    expect(
      shouldExternalBotHandle({ ...base, externalBot: true, chatbot: true })
    ).toBe(true);
  });

  it("leaves a ticket that is in the sector menu or in the general triage", () => {
    expect(shouldExternalBotHandle({ ...base, chatbot: true })).toBe(false);
    expect(
      shouldExternalBotHandle({
        ...base,
        generalTriageStartedAt: new Date("2026-12-03T12:00:00Z")
      })
    ).toBe(false);
  });

  it("leaves everything else to the flow of today", () => {
    expect(shouldExternalBotHandle({ ...base, botActive: false })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, isGroup: true })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, fromMe: true })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, disableBot: true })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, status: "open" })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, status: "paused" })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, queueId: 2 })).toBe(false);
    expect(shouldExternalBotHandle({ ...base, userId: 6 })).toBe(false);
    expect(
      shouldExternalBotHandle({ ...base, externalBot: true, queueId: 2 })
    ).toBe(false);
    expect(
      shouldExternalBotHandle({ ...base, externalBot: true, botActive: false })
    ).toBe(false);
  });

  describe("with the scope all (KOM-539)", () => {
    const all = { ...base, scope: "all" };

    it("takes waiting and open tickets, with or without sector or attendant", () => {
      expect(shouldExternalBotHandle(all)).toBe(true);
      expect(shouldExternalBotHandle({ ...all, queueId: 2 })).toBe(true);
      expect(
        shouldExternalBotHandle({
          ...all,
          status: "open",
          queueId: 2,
          userId: 6
        })
      ).toBe(true);
      expect(
        shouldExternalBotHandle({ ...all, externalBot: true, queueId: 2 })
      ).toBe(true);
    });

    it("still leaves closed tickets, groups and the sector menu alone", () => {
      expect(shouldExternalBotHandle({ ...all, status: "closed" })).toBe(false);
      expect(shouldExternalBotHandle({ ...all, status: "paused" })).toBe(false);
      expect(shouldExternalBotHandle({ ...all, isGroup: true })).toBe(false);
      expect(shouldExternalBotHandle({ ...all, fromMe: true })).toBe(false);
      expect(shouldExternalBotHandle({ ...all, disableBot: true })).toBe(false);
      expect(shouldExternalBotHandle({ ...all, botActive: false })).toBe(false);
      expect(shouldExternalBotHandle({ ...all, chatbot: true })).toBe(false);
      expect(
        shouldExternalBotHandle({
          ...all,
          generalTriageStartedAt: new Date("2026-12-18T12:00:00Z")
        })
      ).toBe(false);
    });

    it("treats an unknown stored scope as new", () => {
      expect(
        shouldExternalBotHandle({ ...base, scope: "everyone", queueId: 2 })
      ).toBe(false);
      expect(shouldExternalBotHandle({ ...base, scope: null })).toBe(true);
    });
  });

  describe("with the scope waiting (KOM-622)", () => {
    const waiting = { ...base, scope: "waiting" };

    it("takes every waiting ticket, with or without sector or attendant", () => {
      expect(shouldExternalBotHandle(waiting)).toBe(true);
      expect(shouldExternalBotHandle({ ...waiting, queueId: 2 })).toBe(true);
      expect(shouldExternalBotHandle({ ...waiting, userId: 6 })).toBe(true);
      expect(
        shouldExternalBotHandle({ ...waiting, queueId: 2, userId: 6 })
      ).toBe(true);
      expect(
        shouldExternalBotHandle({ ...waiting, externalBot: true, queueId: 2 })
      ).toBe(true);
    });

    it("stops when an attendant accepts the ticket", () => {
      expect(
        shouldExternalBotHandle({
          ...waiting,
          status: "open",
          queueId: 2,
          userId: 6
        })
      ).toBe(false);
      expect(
        shouldExternalBotHandle({
          ...waiting,
          status: "open",
          queueId: 2,
          userId: 6,
          externalBot: true
        })
      ).toBe(false);
      expect(shouldExternalBotHandle({ ...waiting, status: "open" })).toBe(
        false
      );
    });

    it("still leaves closed tickets, groups and the sector menu alone", () => {
      expect(shouldExternalBotHandle({ ...waiting, status: "closed" })).toBe(
        false
      );
      expect(shouldExternalBotHandle({ ...waiting, status: "paused" })).toBe(
        false
      );
      expect(shouldExternalBotHandle({ ...waiting, isGroup: true })).toBe(
        false
      );
      expect(shouldExternalBotHandle({ ...waiting, fromMe: true })).toBe(false);
      expect(shouldExternalBotHandle({ ...waiting, disableBot: true })).toBe(
        false
      );
      expect(shouldExternalBotHandle({ ...waiting, botActive: false })).toBe(
        false
      );
      expect(
        shouldExternalBotHandle({ ...waiting, queueId: 2, chatbot: true })
      ).toBe(false);
      expect(
        shouldExternalBotHandle({
          ...waiting,
          generalTriageStartedAt: new Date("2026-12-28T12:00:00Z")
        })
      ).toBe(false);
    });
  });
});

describe("ticket handed over by the attendant (KOM-540)", () => {
  const handed = {
    botActive: true,
    isGroup: false,
    fromMe: false,
    disableBot: false,
    status: "open",
    queueId: 2,
    userId: 6,
    externalBot: true,
    handover: true
  };

  it("stays with the robot under any scope, even after the accept", () => {
    expect(shouldExternalBotHandle(handed)).toBe(true);
    expect(shouldExternalBotHandle({ ...handed, scope: "new" })).toBe(true);
    expect(shouldExternalBotHandle({ ...handed, scope: "waiting" })).toBe(true);
    expect(shouldExternalBotHandle({ ...handed, status: "pending" })).toBe(
      true
    );
  });

  it("ends when the robot leaves, the ticket stops or the robot is off", () => {
    expect(shouldExternalBotHandle({ ...handed, externalBot: false })).toBe(
      false
    );
    expect(shouldExternalBotHandle({ ...handed, handover: false })).toBe(false);
    expect(shouldExternalBotHandle({ ...handed, status: "paused" })).toBe(
      false
    );
    expect(shouldExternalBotHandle({ ...handed, status: "closed" })).toBe(
      false
    );
    expect(shouldExternalBotHandle({ ...handed, botActive: false })).toBe(
      false
    );
    expect(shouldExternalBotHandle({ ...handed, disableBot: true })).toBe(
      false
    );
  });

  it("finds the client's text that still waits for an answer", () => {
    const text = (message: object, changes: object = {}) =>
      externalBotPendingText({
        fromMe: false,
        isDeleted: false,
        body: " oi ",
        dataJson: JSON.stringify({ message }),
        ...changes
      });

    expect(text({ conversation: "oi" })).toBe("oi");
    expect(text({ messageContextInfo: {}, extendedTextMessage: {} })).toBe(
      "oi"
    );
    expect(
      text({ ephemeralMessage: { message: { extendedTextMessage: {} } } })
    ).toBe("oi");
    expect(text({ imageMessage: {} })).toBeNull();
    expect(text({ conversation: "oi" }, { fromMe: true })).toBeNull();
    expect(text({ conversation: "oi" }, { isDeleted: true })).toBeNull();
    expect(text({ conversation: "" }, { body: " " })).toBeNull();
    expect(text({}, { dataJson: "{" })).toBeNull();
    expect(text({}, { dataJson: null })).toBeNull();
    expect(externalBotPendingText(null)).toBeNull();
  });
});

describe("robot scope (KOM-539, KOM-622)", () => {
  it("reads new for anything that is not a known scope", () => {
    expect(readExternalBotScope("all")).toBe("all");
    expect(readExternalBotScope("waiting")).toBe("waiting");
    expect(readExternalBotScope("new")).toBe("new");
    expect(readExternalBotScope(null)).toBe("new");
    expect(readExternalBotScope("ALL")).toBe("new");
    expect(readExternalBotScope("Waiting")).toBe("new");
  });

  it("accepts only the known scopes from the screen", () => {
    expect(normalizeExternalBotScope("all")).toBe("all");
    expect(normalizeExternalBotScope("waiting")).toBe("waiting");
    expect(normalizeExternalBotScope("new")).toBe("new");
    expect(errorCode(() => normalizeExternalBotScope("everyone"))).toBe(
      "400 ERR_EXTERNAL_BOT_SCOPE"
    );
    expect(errorCode(() => normalizeExternalBotScope(undefined))).toBe(
      "400 ERR_EXTERNAL_BOT_SCOPE"
    );
  });
});

describe("robotTakesSingleQueueTicket", () => {
  const base = {
    botActive: true,
    queueCount: 1,
    isGroup: false,
    fromMe: false,
    disableBot: false
  };

  it("starts a client ticket without the only queue when the robot is on", () => {
    expect(robotTakesSingleQueueTicket(base)).toBe(true);
  });

  it("keeps the only queue in every other case, as before", () => {
    expect(robotTakesSingleQueueTicket({ ...base, botActive: false })).toBe(
      false
    );
    expect(robotTakesSingleQueueTicket({ ...base, queueCount: 0 })).toBe(false);
    expect(robotTakesSingleQueueTicket({ ...base, queueCount: 2 })).toBe(false);
    expect(robotTakesSingleQueueTicket({ ...base, isGroup: true })).toBe(false);
    expect(robotTakesSingleQueueTicket({ ...base, fromMe: true })).toBe(false);
    expect(robotTakesSingleQueueTicket({ ...base, disableBot: true })).toBe(
      false
    );
  });
});

describe("externalBotMessageType", () => {
  it("maps the WhatsApp types to the contract", () => {
    expect(externalBotMessageType("conversation")).toBe("texto");
    expect(externalBotMessageType("extendedTextMessage")).toBe("texto");
    expect(externalBotMessageType("audioMessage")).toBe("audio");
    expect(externalBotMessageType("imageMessage")).toBe("imagem");
    expect(externalBotMessageType("videoMessage")).toBe("video");
    expect(externalBotMessageType("documentWithCaptionMessage")).toBe(
      "documento"
    );
    expect(externalBotMessageType("locationMessage")).toBe("localizacao");
    expect(externalBotMessageType("contactMessage")).toBe("outro");
    expect(externalBotMessageType(undefined)).toBe("outro");
  });
});

describe("matchExternalBotOption", () => {
  const options = [
    { id: "area:advocacia", titulo: "Advocacia" },
    { id: "area:contabilidade", titulo: "Contabilidade", descricao: "MEI" },
    { id: "setor:fiscal", titulo: "Fiscal e tributos" }
  ];

  it("finds the option by the number shown next to it", () => {
    expect(matchExternalBotOption("2", options)?.id).toBe("area:contabilidade");
    expect(matchExternalBotOption(" [ 1 ] ", options)?.id).toBe(
      "area:advocacia"
    );
    expect(matchExternalBotOption("*[ 3 ]*", options)?.id).toBe("setor:fiscal");
    expect(matchExternalBotOption("3.", options)?.id).toBe("setor:fiscal");
    expect(matchExternalBotOption("2️⃣", options)?.id).toBe(
      "area:contabilidade"
    );
  });

  it("finds the option by its title, ignoring case, accents and punctuation", () => {
    expect(matchExternalBotOption("contabilidade", options)?.id).toBe(
      "area:contabilidade"
    );
    expect(matchExternalBotOption("FISCAL e tributos!", options)?.id).toBe(
      "setor:fiscal"
    );
  });

  it("keeps free text and numbers out of range as text", () => {
    expect(matchExternalBotOption("4", options)).toBeNull();
    expect(matchExternalBotOption("0", options)).toBeNull();
    expect(
      matchExternalBotOption("quero falar de contabilidade", options)
    ).toBeNull();
    expect(matchExternalBotOption("2 vezes", options)).toBeNull();
    expect(matchExternalBotOption("2", [])).toBeNull();
    expect(matchExternalBotOption("", options)).toBeNull();
  });
});

describe("externalBotIncoming", () => {
  const options = [
    { id: "area:advocacia", titulo: "Advocacia" },
    { id: "area:contabilidade", titulo: "Contabilidade" }
  ];

  it("sends a picked option with its title as text, and what was typed", () => {
    expect(externalBotIncoming("conversation", " 2 ", options)).toEqual({
      type: "opcao",
      text: "Contabilidade",
      optionId: "area:contabilidade",
      typed: "2"
    });
    expect(
      externalBotIncoming("conversation", "contabilidade!", options)
    ).toEqual({
      type: "opcao",
      text: "Contabilidade",
      optionId: "area:contabilidade",
      typed: "contabilidade!"
    });
  });

  it("sends free text and media without option", () => {
    expect(
      externalBotIncoming(
        "extendedTextMessage",
        "Preciso abrir um MEI",
        options
      )
    ).toEqual({ type: "texto", text: "Preciso abrir um MEI", optionId: null });
    expect(externalBotIncoming("imageMessage", "1", options)).toEqual({
      type: "imagem",
      text: "1",
      optionId: null
    });
    expect(externalBotIncoming("audioMessage", undefined, options)).toEqual({
      type: "audio",
      text: "",
      optionId: null
    });
  });

  it("takes the button or list row picked on the official channel by its id", () => {
    expect(
      externalBotIncoming("extendedTextMessage", "2", options, "area:advocacia")
    ).toEqual({ type: "opcao", text: "Advocacia", optionId: "area:advocacia" });
    // a button of an older message: the text is read as usual
    expect(
      externalBotIncoming(
        "extendedTextMessage",
        "Outro assunto",
        options,
        "area:antiga"
      )
    ).toEqual({ type: "texto", text: "Outro assunto", optionId: null });
  });
});

describe("parseExternalBotReply", () => {
  it("keeps the text and the options", () => {
    expect(
      parseExternalBotReply({
        texto: " Sobre qual assunto? ",
        opcoes: [
          { id: "a", titulo: "Advocacia" },
          { id: "b", titulo: "Contabilidade", descricao: "MEI e impostos" }
        ],
        rotuloLista: "Ver opções"
      })
    ).toEqual({
      text: "Sobre qual assunto?",
      options: [
        { id: "a", titulo: "Advocacia" },
        { id: "b", titulo: "Contabilidade", descricao: "MEI e impostos" }
      ],
      listLabel: "Ver opções"
    });
    expect(parseExternalBotReply({ texto: "Oi" })).toEqual({
      text: "Oi",
      options: [],
      listLabel: undefined
    });
  });

  it("refuses an empty or too long text", () => {
    expect(errorCode(() => parseExternalBotReply({}))).toBe(
      "422 ERR_EXTERNAL_BOT_INVALID_TEXT"
    );
    expect(errorCode(() => parseExternalBotReply({ texto: "  " }))).toBe(
      "422 ERR_EXTERNAL_BOT_INVALID_TEXT"
    );
    expect(
      errorCode(() =>
        parseExternalBotReply({
          texto: "a".repeat(EXTERNAL_BOT_LIMITS.textMax + 1)
        })
      )
    ).toBe("422 ERR_EXTERNAL_BOT_INVALID_TEXT");
  });

  it("refuses more than 10 options, long titles and repeated ids", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({
      id: `o${i}`,
      titulo: `Opção ${i}`
    }));
    expect(
      errorCode(() => parseExternalBotReply({ texto: "x", opcoes: many }))
    ).toBe("422 ERR_EXTERNAL_BOT_TOO_MANY_OPTIONS");
    expect(
      errorCode(() =>
        parseExternalBotReply({
          texto: "x",
          opcoes: [{ id: "a", titulo: "a".repeat(25) }]
        })
      )
    ).toBe("422 ERR_EXTERNAL_BOT_INVALID_OPTION");
    expect(
      errorCode(() =>
        parseExternalBotReply({
          texto: "x",
          opcoes: [
            { id: "a", titulo: "Um" },
            { id: "a", titulo: "Dois" }
          ]
        })
      )
    ).toBe("422 ERR_EXTERNAL_BOT_INVALID_OPTION");
    expect(
      errorCode(() =>
        parseExternalBotReply({
          texto: "x",
          opcoes: [{ id: "a", titulo: "Um", descricao: "d".repeat(73) }]
        })
      )
    ).toBe("422 ERR_EXTERNAL_BOT_INVALID_OPTION");
    expect(
      errorCode(() => parseExternalBotReply({ texto: "x", opcoes: "a" }))
    ).toBe("422 ERR_EXTERNAL_BOT_INVALID_OPTION");
  });
});

describe("formatExternalBotText", () => {
  it("numbers the options under the text", () => {
    expect(
      formatExternalBotText("Sobre qual assunto?", [
        { id: "a", titulo: "Advocacia" },
        { id: "b", titulo: "Contabilidade", descricao: "MEI" }
      ])
    ).toBe(
      "Sobre qual assunto?\n\n*[ 1 ]* - Advocacia\n*[ 2 ]* - Contabilidade (MEI)"
    );
    expect(formatExternalBotText("Só texto", [])).toBe("Só texto");
  });
});

describe("parseExternalBotForward", () => {
  it("accepts a sector of the connection with a summary", () => {
    expect(
      parseExternalBotForward(
        { setorId: 2, resumo: " Maria, MEI ", mensagem: "Encaminhei." },
        [2, 7]
      )
    ).toEqual({ queueId: 2, summary: "Maria, MEI", message: "Encaminhei." });
    expect(
      parseExternalBotForward({ setorId: "7", resumo: "x" }, [2, 7])
    ).toEqual({ queueId: 7, summary: "x" });
  });

  it("refuses a sector outside the connection or a missing summary", () => {
    expect(
      errorCode(() => parseExternalBotForward({ setorId: 3, resumo: "x" }, [2]))
    ).toBe("422 ERR_EXTERNAL_BOT_INVALID_QUEUE");
    expect(errorCode(() => parseExternalBotForward({ resumo: "x" }, [2]))).toBe(
      "422 ERR_EXTERNAL_BOT_INVALID_QUEUE"
    );
    expect(errorCode(() => parseExternalBotForward({ setorId: 2 }, [2]))).toBe(
      "422 ERR_EXTERNAL_BOT_INVALID_SUMMARY"
    );
  });
});

describe("parseExternalBotClose", () => {
  it("has an optional last message", () => {
    expect(parseExternalBotClose({})).toEqual({});
    expect(parseExternalBotClose({ mensagem: " Até logo " })).toEqual({
      message: "Até logo"
    });
    expect(errorCode(() => parseExternalBotClose({ mensagem: 3 }))).toBe(
      "422 ERR_EXTERNAL_BOT_INVALID_TEXT"
    );
  });
});

describe("robot key", () => {
  it("is long, random and read back from the Bearer header", () => {
    const key = generateExternalBotKey();
    expect(key).toMatch(/^scr_[A-Za-z0-9_-]{43}$/);
    expect(generateExternalBotKey()).not.toBe(key);
    expect(readExternalBotKey(`Bearer ${key}`)).toBe(key);
    expect(readExternalBotKey(key)).toBeNull();
    expect(readExternalBotKey("Bearer abc")).toBeNull();
    expect(readExternalBotKey(undefined)).toBeNull();
  });

  it("is stored only as a hash", () => {
    const key = generateExternalBotKey();
    expect(hashExternalBotKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashExternalBotKey(key)).not.toContain(key);
  });

  it("signs the exact body with HMAC-SHA256", () => {
    const body = '{"evento":"mensagem"}';
    const expected = createHmac("sha256", "scr_chave")
      .update(body)
      .digest("hex");
    expect(signExternalBotBody(body, "scr_chave")).toBe(`sha256=${expected}`);
    expect(signExternalBotBody(`${body} `, "scr_chave")).not.toBe(
      `sha256=${expected}`
    );
  });
});

describe("buildExternalBotEvent", () => {
  const common = {
    connection: { id: 9, channel: "whatsapp" },
    ticketId: 81234,
    contact: { number: "5571900000000", name: "Maria" },
    company: { id: 4, name: "Contábil Exemplo", robotProfile: null },
    queues: [
      { id: 2, name: "Fiscal" },
      { id: 7, name: "Atendimento geral" }
    ],
    now: new Date("2026-12-03T15:04:05.000Z"),
    eventId: "evt_1"
  };

  it("builds a message event in the format of the contract", () => {
    expect(
      buildExternalBotEvent({
        ...common,
        evento: "mensagem",
        message: {
          id: "3EB0",
          type: "opcao",
          text: "Contabilidade",
          optionId: "area:contabilidade"
        }
      })
    ).toEqual({
      evento: "mensagem",
      id: "evt_1",
      enviadoEm: "2026-12-03T15:04:05.000Z",
      conexao: { id: 9, canal: "whatsapp" },
      atendimento: { id: 81234 },
      contato: { numero: "5571900000000", nome: "Maria" },
      empresa: { id: 4, nome: "Contábil Exemplo", robo: null },
      setores: [
        { id: 2, nome: "Fiscal" },
        { id: 7, nome: "Atendimento geral" }
      ],
      mensagem: {
        id: "3EB0",
        tipo: "opcao",
        texto: "Contabilidade",
        opcaoId: "area:contabilidade"
      }
    });
  });

  it("says what the client typed only when there is something typed", () => {
    const message = {
      id: "3EB0",
      type: "opcao" as const,
      text: "Contabilidade",
      optionId: "area:contabilidade"
    };
    const typed = buildExternalBotEvent({
      ...common,
      evento: "mensagem",
      message: { ...message, typed: "2" }
    });
    const tapped = buildExternalBotEvent({
      ...common,
      evento: "mensagem",
      message
    });
    expect(typed.mensagem).toEqual({
      id: "3EB0",
      tipo: "opcao",
      texto: "Contabilidade",
      opcaoId: "area:contabilidade",
      digitado: "2"
    });
    expect(tapped.mensagem).not.toHaveProperty("digitado");
  });

  it("has no message in the other events and a fresh id by default", () => {
    const event = buildExternalBotEvent({
      ...common,
      eventId: undefined,
      evento: "atendimento_assumido"
    });
    expect(event.mensagem).toBeUndefined();
    expect(event.id).toMatch(/^evt_[0-9a-f-]{36}$/);
  });

  it("sends the niche and the data of the company (RF-044)", () => {
    const company = {
      id: 4,
      name: "Contábil Exemplo",
      robotProfile: {
        niche: "contabilidade",
        displayName: "Exemplo Contabilidade",
        hours: "segunda a sexta, das 8h às 17h",
        notes: "Atendemos MEI e pequenas empresas."
      }
    };
    const message = buildExternalBotEvent({
      ...common,
      company,
      evento: "mensagem",
      message: { id: "3EB1", type: "texto", text: "oi" }
    });
    const left = buildExternalBotEvent({
      ...common,
      company,
      evento: "atendimento_encerrado"
    });
    const expected = {
      id: 4,
      nome: "Contábil Exemplo",
      robo: {
        nicho: "contabilidade",
        nomeExibido: "Exemplo Contabilidade",
        horario: "segunda a sexta, das 8h às 17h",
        informacoes: "Atendemos MEI e pequenas empresas."
      }
    };
    expect(message.empresa).toEqual(expected);
    expect(left.empresa).toEqual(expected);
  });

  it("sends robo null when the company has no niche", () => {
    expect(
      buildExternalBotEvent({
        ...common,
        company: {
          id: 4,
          name: "Contábil Exemplo",
          robotProfile: { niche: "" }
        },
        evento: "atendimento_assumido"
      }).empresa
    ).toEqual({ id: 4, nome: "Contábil Exemplo", robo: null });
  });
});

describe("externalBotRetryDelay", () => {
  it("waits 5 s, then 30 s", () => {
    expect(externalBotRetryDelay(1)).toBe(5000);
    expect(externalBotRetryDelay(2)).toBe(30000);
    expect(externalBotRetryDelay(5)).toBe(30000);
  });
});

describe("externalBotLeaveEvent", () => {
  it("ends the robot conversation on close", () => {
    expect(externalBotLeaveEvent({ externalBot: true, status: "closed" })).toBe(
      "atendimento_encerrado"
    );
  });

  it("takes the conversation from the robot on accept or transfer", () => {
    expect(
      externalBotLeaveEvent({ externalBot: true, status: "open", userId: 1 })
    ).toBe("atendimento_assumido");
    expect(
      externalBotLeaveEvent({
        externalBot: true,
        status: "pending",
        queueId: 2
      })
    ).toBe("atendimento_assumido");
    expect(externalBotLeaveEvent({ externalBot: true, userId: 6 })).toBe(
      "atendimento_assumido"
    );
  });

  it("keeps the robot for other changes and ignores tickets without robot", () => {
    expect(
      externalBotLeaveEvent({ externalBot: true, status: "pending" })
    ).toBeNull();
    expect(
      externalBotLeaveEvent({ externalBot: false, status: "closed" })
    ).toBeNull();
  });
});

describe("externalBotForwardOutOfHours", () => {
  it("sends the sector's out-of-hours message when the sector is closed", () => {
    expect(externalBotForwardOutOfHours("queue", { inActivity: false })).toBe(
      true
    );
  });

  it("forwards as usual while the sector is open or has no hours today", () => {
    expect(externalBotForwardOutOfHours("queue", { inActivity: true })).toBe(
      false
    );
    expect(externalBotForwardOutOfHours("queue", null)).toBe(false);
    expect(externalBotForwardOutOfHours("queue", undefined)).toBe(false);
  });

  it("ignores the sector hours when they are not per sector", () => {
    expect(externalBotForwardOutOfHours("company", { inActivity: false })).toBe(
      false
    );
    expect(
      externalBotForwardOutOfHours("disabled", { inActivity: false })
    ).toBe(false);
  });
});
