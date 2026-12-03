import Queue from "../../models/Queue";
import Ticket from "../../models/Ticket";
import { Session } from "../../libs/wbot";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import { readGeneralTriageQueueId } from "../../helpers/GeneralTriage";
import VerifyCurrentSchedule from "../../services/CompanyService/VerifyCurrentSchedule";
import HandleExternalBotMessage from "../../services/ExternalBotServices/HandleExternalBotMessage";
import FindOrCreateTicketService from "../../services/TicketServices/FindOrCreateTicketService";
import UpdateTicketService from "../../services/TicketServices/UpdateTicketService";
import { startGeneralTriageWait } from "../../services/WbotServices/GeneralTriageRouting";
import { verifyContact } from "../../services/WbotServices/verifyContact";
import { handleMessage } from "../../services/WbotServices/wbotMessageListener";
import ShowWhatsAppService from "../../services/WhatsappService/ShowWhatsAppService";

// Zap Komunick: the external robot and the business hours (docs/PRD.md,
// RF-037). Decided by the owner on 03/12/2026: outside the company hours the
// robot gets nothing; with hours per sector it works at any hour.

jest.mock("libzapitu-rf", () => ({
  getContentType: () => "conversation",
  extractMessageContent: value => value
}));
jest.mock("../../models/Whatsapp", () => ({ findOne: jest.fn() }));
jest.mock("../../libs/socket", () => ({ getIO: jest.fn() }));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn().mockResolvedValue("disabled")
}));
jest.mock("../../helpers/CheckCompanyCompliant", () => ({
  checkCompanyCompliant: jest.fn().mockResolvedValue(true)
}));
jest.mock("../../helpers/GeneralTriage", () => ({
  ...jest.requireActual("../../helpers/GeneralTriage"),
  readGeneralTriageQueueId: jest.fn()
}));
jest.mock("../../helpers/Mustache", () => jest.fn(body => body));
jest.mock("../../helpers/GetTicketWbot", () => jest.fn());
jest.mock("../../helpers/transcriber", () => ({}));
jest.mock("../../queues/campaign", () => ({}));
jest.mock("../../services/CompanyService/VerifyCurrentSchedule", () =>
  jest.fn()
);
jest.mock("../../services/CredentialServices/CredentialService", () => ({}));
jest.mock("../../services/ExternalBotServices/ExternalBotEvents", () => ({
  setExternalBotFallback: jest.fn()
}));
jest.mock("../../services/ExternalBotServices/HandleExternalBotMessage", () =>
  jest.fn()
);
jest.mock("../../services/MessageServices/CreateMessageService", () =>
  jest.fn()
);
jest.mock("../../services/TicketServices/FindOrCreateTicketService", () =>
  jest.fn()
);
jest.mock("../../services/TicketServices/UpdateTicketService", () => jest.fn());
jest.mock("../../services/TranslationServices/i18nService", () => ({
  _t: jest.fn(key => key)
}));
jest.mock("../../services/WbotServices/GeneralTriageRouting", () => ({
  ...jest.requireActual("../../services/WbotServices/GeneralTriageRouting"),
  startGeneralTriageWait: jest.fn()
}));
jest.mock("../../services/WbotServices/SendWhatsAppMedia", () => ({}));
jest.mock("../../services/WbotServices/SendWhatsAppMessage", () => jest.fn());
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: jest.fn()
}));
jest.mock("../../services/WbotServices/verifyContact", () => ({
  verifyContact: jest.fn()
}));
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);

const sectors = [
  { id: 41, name: "Setor fictício A" },
  { id: 42, name: "Setor fictício B" }
] as Queue[];

let nextTicketId = 700;

const makeTicket = (changes: Partial<Ticket> = {}) =>
  ({
    id: (nextTicketId += 1),
    companyId: 10,
    whatsappId: 501,
    queueId: null,
    queue: null,
    userId: null,
    status: "pending",
    channel: "whatsapp",
    chatbot: false,
    externalBot: false,
    contact: { id: 201, companyId: 10 },
    update: jest.fn(),
    reload: jest.fn(),
    ...changes
  }) as unknown as Ticket;

const makeSocket = () =>
  ({
    id: 501,
    sendMessage: jest.fn().mockResolvedValue({
      key: { id: "fictitious-out", fromMe: true },
      message: { conversation: "fixture" }
    })
  }) as unknown as Session;

const inbound = {
  key: { id: "incoming-fixture", remoteJid: "000@s.whatsapp.net" },
  message: { conversation: "Bom dia" }
};

const useSettings = (values: Record<string, string>) =>
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_companyId, key, fallback) => values[key] ?? fallback ?? "disabled"
  );

const receive = async (
  ticket: Ticket,
  msg: Parameters<typeof handleMessage>[0] = inbound
) => {
  (verifyContact as jest.Mock).mockResolvedValue(ticket.contact);
  (FindOrCreateTicketService as jest.Mock).mockResolvedValue({ ticket });
  (UpdateTicketService as jest.Mock).mockImplementation(
    async ({ ticketData }) => ({ ticket: { ...ticket, ...ticketData } })
  );
  const wbot = makeSocket();
  await handleMessage(msg, wbot, 10);
  return wbot;
};

beforeEach(() => {
  jest.clearAllMocks();
  (HandleExternalBotMessage as jest.Mock).mockResolvedValue(true);
  (readGeneralTriageQueueId as jest.Mock).mockResolvedValue(42);
  (ShowWhatsAppService as jest.Mock).mockResolvedValue({
    id: 501,
    queues: sectors,
    outOfHoursMessage: "Fechados agora (fictício)"
  });
});

describe("company hours", () => {
  beforeEach(() => {
    useSettings({ scheduleType: "company", outOfHoursAction: "pending" });
  });

  it("answers with the out-of-hours message and sends nothing to the robot", async () => {
    (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({
      inActivity: false
    });

    const wbot = await receive(makeTicket());

    expect(wbot.sendMessage).toHaveBeenCalledWith(undefined, {
      text: "Fechados agora (fictício)"
    });
    expect(HandleExternalBotMessage).not.toHaveBeenCalled();
  });

  it("keeps a ticket that is with the robot out of the general triage overnight", async () => {
    (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({
      inActivity: false
    });

    await receive(makeTicket({ externalBot: true }));

    expect(HandleExternalBotMessage).not.toHaveBeenCalled();
    expect(UpdateTicketService).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketData: { chatbot: false, status: "pending" }
      })
    );
    expect(startGeneralTriageWait).not.toHaveBeenCalled();
  });

  it("still starts the general triage for a ticket that is not with the robot", async () => {
    (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({
      inActivity: false
    });

    await receive(makeTicket());

    expect(startGeneralTriageWait).toHaveBeenCalledTimes(1);
  });

  it("hands the message to the robot within the company hours", async () => {
    (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({
      inActivity: true
    });

    const wbot = await receive(makeTicket());

    expect(HandleExternalBotMessage).toHaveBeenCalledTimes(1);
    expect(wbot.sendMessage).not.toHaveBeenCalled();
  });
});

describe("hours per sector", () => {
  it("hands a message without a sector to the robot at any hour", async () => {
    useSettings({ scheduleType: "queue", outOfHoursAction: "pending" });
    (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({
      inActivity: false
    });

    const wbot = await receive(makeTicket());

    expect(HandleExternalBotMessage).toHaveBeenCalledTimes(1);
    expect(wbot.sendMessage).not.toHaveBeenCalled();
  });
});

describe("official channel (RF-036)", () => {
  it("tells the robot which button or list row the client picked", async () => {
    useSettings({ scheduleType: "queue", outOfHoursAction: "pending" });
    (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({
      inActivity: true
    });
    const picked = {
      key: { id: "wamid.fixture", remoteJid: "000@s.whatsapp.net" },
      // the library is a fake that only reads plain text here
      message: { conversation: "Advocacia" },
      officialSelectedId: "area:advocacia"
    };

    await receive(
      makeTicket(),
      picked as unknown as Parameters<typeof handleMessage>[0]
    );
    await receive(makeTicket());

    expect(HandleExternalBotMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        body: "Advocacia",
        selectedOptionId: "area:advocacia"
      })
    );
    expect(HandleExternalBotMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ selectedOptionId: null })
    );
  });
});
