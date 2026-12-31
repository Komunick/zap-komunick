import { cacheLayer } from "../../libs/cache";
import Company from "../../models/Company";
import ExternalBot from "../../models/ExternalBot";
import HandleExternalBotMessage from "../../services/ExternalBotServices/HandleExternalBotMessage";
import ShowWhatsAppService from "../../services/WhatsappService/ShowWhatsAppService";

// Zap Komunick: the last options of the robot stay valid while it asks
// something else, so the event also carries what the client typed (KOM-676).
// These cases go from the message of the client to the job of the event.

const mockAdd = jest.fn();
jest.mock("bull", () => jest.fn(() => ({ add: mockAdd })));
jest.mock("axios", () => ({ post: jest.fn() }));
jest.mock("../../helpers/CredentialCipher", () => ({
  decryptCredential: jest.fn()
}));
jest.mock("../../helpers/WhatsAppProxyAgent", () => ({
  getWhatsAppHttpAgent: jest.fn()
}));
jest.mock("../../libs/cache", () => ({
  cacheLayer: { get: jest.fn(), set: jest.fn(), del: jest.fn() }
}));
jest.mock("../../models/Company", () => ({ findByPk: jest.fn() }));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../models/ExternalBot", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Ticket", () => ({ update: jest.fn() }));
jest.mock("../../models/Whatsapp", () => ({}));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn() }
}));
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/UpdateTicketService", () => ({
  websocketUpdateTicket: jest.fn()
}));
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);

const lastOptions = [
  { id: "equipe", titulo: "Falar com a equipe" },
  { id: "duvida", titulo: "Tenho uma dúvida" },
  { id: "menu", titulo: "Ver menu" }
];

const received = async (body: string, selectedOptionId?: string) => {
  mockAdd.mockClear();
  await HandleExternalBotMessage({
    ticket: {
      id: 86,
      companyId: 1,
      whatsappId: 14,
      status: "pending",
      queueId: null,
      userId: null,
      externalBot: true,
      chatbot: false,
      generalTriageStartedAt: null,
      contact: { number: "5571900000000", name: "Maria" },
      update: jest.fn()
    } as never,
    contact: { disableBot: false } as never,
    whatsapp: { id: 14 } as never,
    isGroup: false,
    fromMe: false,
    messageId: "3EB0",
    msgType: "conversation",
    body,
    selectedOptionId
  });
  const [[job]] = mockAdd.mock.calls;
  return JSON.parse(job.body).mensagem;
};

describe("what the client typed reaches the robot", () => {
  beforeEach(() => {
    (ExternalBot.findOne as jest.Mock).mockResolvedValue({
      url: "https://robo.example.com/superchat/eventos",
      keyHash: "hash",
      keyEncrypted: "encrypted",
      scope: "new"
    });
    (ShowWhatsAppService as jest.Mock).mockResolvedValue({
      id: 14,
      channel: "whatsapp",
      queues: []
    });
    (Company.findByPk as jest.Mock).mockResolvedValue({
      id: 1,
      name: "Contábil Exemplo"
    });
    (cacheLayer.get as jest.Mock).mockResolvedValue(
      JSON.stringify(lastOptions)
    );
  });

  it("a number goes with the option it matches and as it was typed", async () => {
    await expect(received("2")).resolves.toEqual({
      id: "3EB0",
      tipo: "opcao",
      texto: "Tenho uma dúvida",
      opcaoId: "duvida",
      digitado: "2"
    });
  });

  it("the title of an option typed by hand goes the same way", async () => {
    await expect(received("ver MENU")).resolves.toMatchObject({
      tipo: "opcao",
      opcaoId: "menu",
      digitado: "ver MENU"
    });
  });

  it("a tap and a free text have nothing else to say", async () => {
    await expect(received("Ver menu", "menu")).resolves.toEqual({
      id: "3EB0",
      tipo: "opcao",
      texto: "Ver menu",
      opcaoId: "menu"
    });
    await expect(received("somos 2 sócios")).resolves.toEqual({
      id: "3EB0",
      tipo: "texto",
      texto: "somos 2 sócios",
      opcaoId: null
    });
  });
});
