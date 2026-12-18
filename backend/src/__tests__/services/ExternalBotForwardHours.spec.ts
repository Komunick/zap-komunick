import Message from "../../models/Message";
import Queue from "../../models/Queue";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import VerifyCurrentSchedule from "../../services/CompanyService/VerifyCurrentSchedule";
import { forwardFromExternalBot } from "../../services/ExternalBotServices/ExternalBotActions";
import ShowTicketService from "../../services/TicketServices/ShowTicketService";
import UpdateTicketService from "../../services/TicketServices/UpdateTicketService";
import {
  rememberOutOfHoursMessage,
  verifyMessage
} from "../../services/WbotServices/wbotMessageListener";
import ShowWhatsAppService from "../../services/WhatsappService/ShowWhatsAppService";

// Zap Komunick: with hours per sector the robot works at any hour, and a
// forward to a sector outside its hours gets that sector's out-of-hours
// message right away, as picking it in the menu (owner, 03/12/2026, RF-037).

jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn()
}));
jest.mock("../../helpers/GetTicketWbot", () => jest.fn());
jest.mock("../../helpers/Mustache", () => jest.fn(body => body));
jest.mock("../../services/CompanyService/VerifyCurrentSchedule", () =>
  jest.fn()
);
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
  _t: jest.fn(key => key)
}));
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: jest.fn(() => "000@s.whatsapp.net")
}));
jest.mock("../../services/WbotServices/wbotMessageListener", () => ({
  rememberOutOfHoursMessage: jest.fn(),
  verifyMessage: jest.fn()
}));
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);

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

const sent: { text: string; robot: boolean }[] = [];
let wbot: { sendMessage: jest.Mock; cacheMessage: jest.Mock };

const useSettings = (values: Record<string, string>) =>
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_companyId, key, fallback) => values[key] ?? fallback
  );

const forward = () =>
  forwardFromExternalBot(context, ticket.id, {
    setorId: 41,
    resumo: "Cliente fictício quer falar do boleto.",
    mensagem: "Vou te passar para o financeiro."
  });

beforeEach(() => {
  jest.clearAllMocks();
  sent.length = 0;
  wbot = {
    sendMessage: jest.fn(async (_jid, { text }) => ({
      key: { id: `out-${sent.length}`, fromMe: true },
      message: { conversation: text }
    })),
    cacheMessage: jest.fn()
  };
  (GetTicketWbot as jest.Mock).mockResolvedValue(wbot);
  (verifyMessage as jest.Mock).mockImplementation(async raw => {
    const entry = { text: raw.message.conversation, robot: false };
    sent.push(entry);
    return {
      id: raw.key.id,
      update: jest.fn(async ({ externalBot }) => {
        entry.robot = externalBot;
      })
    };
  });
  jest
    .spyOn(Ticket, "findOne")
    .mockResolvedValue({ id: ticket.id, externalBot: true } as Ticket);
  jest.spyOn(Ticket, "update").mockResolvedValue([1] as never);
  jest
    .spyOn(Whatsapp, "findByPk")
    .mockResolvedValue({ id: 501, status: "CONNECTED" } as Whatsapp);
  jest.spyOn(Queue, "findOne").mockResolvedValue({
    id: 41,
    outOfHoursMessage: "O financeiro (fictício) abre às 8h."
  } as Queue);
  jest.spyOn(Message, "create").mockResolvedValue({} as Message);
  jest.spyOn(Message, "findByPk").mockResolvedValue({} as Message);
  (ShowTicketService as jest.Mock).mockResolvedValue(ticket);
  (ShowWhatsAppService as jest.Mock).mockResolvedValue({
    id: 501,
    queues: [{ id: 41, name: "Financeiro fictício" }]
  });
  (UpdateTicketService as jest.Mock).mockResolvedValue({ ticket });
});

afterEach(() => {
  jest.restoreAllMocks();
});

it("sends the sector's out-of-hours message right away when the sector is closed", async () => {
  useSettings({ scheduleType: "queue", outOfHoursAction: "pending" });
  (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({ inActivity: false });

  await forward();

  expect(VerifyCurrentSchedule).toHaveBeenCalledWith(10, 41);
  expect(sent).toEqual([
    { text: "‎Vou te passar para o financeiro.", robot: true },
    { text: "‎O financeiro (fictício) abre às 8h.", robot: false }
  ]);
  expect(rememberOutOfHoursMessage).toHaveBeenCalledWith(ticket.id);
  expect(UpdateTicketService).toHaveBeenCalledWith(
    expect.objectContaining({
      ticketData: { queueId: 41, status: "pending" },
      dontRunChatbot: true
    })
  );
});

it("takes the ticket from the attendant who handed it to the robot (KOM-540)", async () => {
  useSettings({ scheduleType: "disabled" });
  const original = ticket.userId;
  ticket.userId = 6;
  try {
    await forward();
  } finally {
    ticket.userId = original;
  }

  expect(UpdateTicketService).toHaveBeenCalledWith(
    expect.objectContaining({
      ticketData: { queueId: 41, status: "pending", userId: null }
    })
  );
});

it("gives the ticket the out-of-hours status chosen by the company", async () => {
  useSettings({ scheduleType: "queue", outOfHoursAction: "closed" });
  (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({ inActivity: false });

  await forward();

  expect(UpdateTicketService).toHaveBeenCalledWith(
    expect.objectContaining({
      ticketData: { queueId: 41, status: "closed" }
    })
  );
});

it("uses the default text when the sector has no out-of-hours message", async () => {
  useSettings({ scheduleType: "queue", outOfHoursAction: "pending" });
  (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({ inActivity: false });
  (Queue.findOne as jest.Mock).mockResolvedValue({
    id: 41,
    outOfHoursMessage: "  "
  });

  await forward();

  expect(sent[1]).toEqual({
    text: "‎We are out of office hours right now",
    robot: false
  });
});

it("forwards as usual while the sector is open", async () => {
  useSettings({ scheduleType: "queue", outOfHoursAction: "closed" });
  (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({ inActivity: true });

  await forward();

  expect(sent).toEqual([
    { text: "‎Vou te passar para o financeiro.", robot: true }
  ]);
  expect(rememberOutOfHoursMessage).not.toHaveBeenCalled();
  expect(UpdateTicketService).toHaveBeenCalledWith(
    expect.objectContaining({
      ticketData: { queueId: 41, status: "pending" }
    })
  );
});

it("does not look at the sector hours with the company hours", async () => {
  useSettings({ scheduleType: "company", outOfHoursAction: "closed" });

  await forward();

  expect(VerifyCurrentSchedule).not.toHaveBeenCalled();
  expect(sent).toHaveLength(1);
  expect(UpdateTicketService).toHaveBeenCalledWith(
    expect.objectContaining({
      ticketData: { queueId: 41, status: "pending" }
    })
  );
});

it("forwards as usual when the sector hours cannot be read", async () => {
  useSettings({ scheduleType: "queue", outOfHoursAction: "closed" });
  (VerifyCurrentSchedule as jest.Mock).mockRejectedValue(
    new Error("fixture: no schedule")
  );

  await forward();

  expect(sent).toHaveLength(1);
  expect(UpdateTicketService).toHaveBeenCalledWith(
    expect.objectContaining({
      ticketData: { queueId: 41, status: "pending" }
    })
  );
});
