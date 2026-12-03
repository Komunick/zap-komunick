import AppError from "../../errors/AppError";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import { OFFICIAL_WINDOW_CLOSED } from "../../helpers/WhatsappOfficialRules";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import { replyAsExternalBot } from "../../services/ExternalBotServices/ExternalBotActions";
import ShowTicketService from "../../services/TicketServices/ShowTicketService";
import { verifyMessage } from "../../services/WbotServices/wbotMessageListener";

// Zap Komunick: the external robot on the official channel (RF-036 + RF-037).
// Its options go as buttons or a list; the history keeps the numbered text;
// after 24 hours the robot gets 423.

jest.mock("../../helpers/GetTicketWbot", () => jest.fn());
jest.mock("../../services/ExternalBotServices/ExternalBotEvents", () => ({
  clearExternalBotOptions: jest.fn(),
  saveExternalBotOptions: jest.fn()
}));
jest.mock("../../services/MessageServices/CreateMessageService", () => ({
  websocketCreateMessage: jest.fn()
}));
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/UpdateTicketService", () => jest.fn());
jest.mock("../../services/TranslationServices/i18nService", () => ({
  _t: jest.fn(key => `t:${key}`)
}));
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: jest.fn(() => "15550001111@s.whatsapp.net")
}));
jest.mock("../../services/WbotServices/wbotMessageListener", () => ({
  rememberOutOfHoursMessage: jest.fn(),
  verifyMessage: jest.fn()
}));

const context = { companyId: 10, whatsappId: 501 };
const ticket = {
  id: 301,
  companyId: 10,
  whatsappId: 501,
  contactId: 201,
  contact: { id: 201 },
  channel: "whatsapp",
  externalBot: true
} as unknown as Ticket;

let wbot: { sendMessage: jest.Mock; cacheMessage: jest.Mock };

const useChannel = (official: boolean) =>
  jest
    .spyOn(Whatsapp, "findByPk")
    .mockResolvedValue({ id: 501, status: "CONNECTED", official } as Whatsapp);

const reply = (body: Record<string, unknown>) =>
  replyAsExternalBot(context, ticket.id, body);

beforeEach(() => {
  jest.clearAllMocks();
  wbot = {
    sendMessage: jest.fn(async (_jid, content) => ({
      key: { id: "wamid.out", fromMe: true },
      message: { extendedTextMessage: { text: content.text } }
    })),
    cacheMessage: jest.fn()
  };
  (GetTicketWbot as jest.Mock).mockResolvedValue(wbot);
  (verifyMessage as jest.Mock).mockImplementation(async raw => ({
    id: raw.key.id,
    update: jest.fn()
  }));
  jest
    .spyOn(Ticket, "findOne")
    .mockResolvedValue({ id: ticket.id, externalBot: true } as Ticket);
  jest.spyOn(Message, "findByPk").mockResolvedValue({} as Message);
  (ShowTicketService as jest.Mock).mockResolvedValue(ticket);
});

afterEach(() => {
  jest.restoreAllMocks();
});

it("shows the options as buttons on the official channel, keeping the numbered text", async () => {
  useChannel(true);

  await reply({
    texto: "Sobre qual assunto?",
    opcoes: [
      { id: "area:advocacia", titulo: "Advocacia" },
      { id: "area:contabilidade", titulo: "Contabilidade" }
    ]
  });

  const [, content] = wbot.sendMessage.mock.calls[0];
  expect(content.text).toContain("*[ 1 ]* - Advocacia");
  expect(content.officialInteractive).toEqual(
    expect.objectContaining({
      type: "button",
      action: {
        buttons: [
          {
            type: "reply",
            reply: { id: "area:advocacia", title: "Advocacia" }
          },
          {
            type: "reply",
            reply: { id: "area:contabilidade", title: "Contabilidade" }
          }
        ]
      }
    })
  );
});

it("uses the robot's list label, or a translated one", async () => {
  useChannel(true);
  const options = [
    { id: "a", titulo: "Boleto" },
    { id: "b", titulo: "Imposto de renda" },
    { id: "c", titulo: "Abrir empresa" },
    { id: "d", titulo: "Outro assunto" }
  ];

  await reply({ texto: "Escolha", opcoes: options, rotuloLista: "Assuntos" });
  await reply({ texto: "Escolha", opcoes: options });

  expect(
    wbot.sendMessage.mock.calls[0][1].officialInteractive.action.button
  ).toBe("Assuntos");
  expect(
    wbot.sendMessage.mock.calls[1][1].officialInteractive.action.button
  ).toBe("t:See options");
});

it("sends only numbered text on QR code channels", async () => {
  useChannel(false);

  await reply({
    texto: "Sobre qual assunto?",
    opcoes: [{ id: "a", titulo: "Advocacia" }]
  });

  expect(wbot.sendMessage.mock.calls[0][1]).not.toHaveProperty(
    "officialInteractive"
  );
});

it("answers 423 to the robot after the 24-hour window", async () => {
  useChannel(true);
  wbot.sendMessage.mockRejectedValue(new AppError(OFFICIAL_WINDOW_CLOSED, 400));

  await expect(reply({ texto: "Ainda está aí?" })).rejects.toMatchObject({
    message: "ERR_EXTERNAL_BOT_WINDOW_CLOSED",
    statusCode: 423
  });
  expect(verifyMessage).not.toHaveBeenCalled();
});
