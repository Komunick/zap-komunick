import Queue from "../../models/Queue";
import Ticket from "../../models/Ticket";
import { Session } from "../../libs/wbot";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import { readGeneralTriageQueueId } from "../../helpers/GeneralTriage";
import HandleExternalBotMessage from "../../services/ExternalBotServices/HandleExternalBotMessage";
import IsExternalBotOn from "../../services/ExternalBotServices/IsExternalBotOn";
import FindOrCreateTicketService from "../../services/TicketServices/FindOrCreateTicketService";
import UpdateTicketService from "../../services/TicketServices/UpdateTicketService";
import { verifyContact } from "../../services/WbotServices/verifyContact";
import { handleMessage } from "../../services/WbotServices/wbotMessageListener";
import ShowWhatsAppService from "../../services/WhatsappService/ShowWhatsAppService";

// Zap Komunick: on a connection with a single queue, the external robot gets
// the new ticket of the client instead of the queue (KOM-538). Before, the
// ticket was born in the queue and the robot never got a message there.

jest.mock("libzapitu-rf", () => ({
  getContentType: () => "conversation",
  extractMessageContent: value => value
}));
jest.mock("../../models/Whatsapp", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Queue", () => ({
  findByPk: jest.fn(async id => ({ id })),
  findOne: jest.fn(async () => null)
}));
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
jest.mock("../../services/ExternalBotServices/IsExternalBotOn", () =>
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

const onlyQueue = [{ id: 34, name: "Setor fictício" }] as Queue[];
const twoQueues = [
  ...onlyQueue,
  { id: 50, name: "Outro setor fictício" }
] as Queue[];

const ticket = (contact: Record<string, unknown> = {}) =>
  ({
    id: 801,
    companyId: 10,
    whatsappId: 501,
    queueId: null,
    queue: null,
    userId: null,
    status: "pending",
    channel: "whatsapp",
    chatbot: false,
    externalBot: false,
    contact: { id: 201, companyId: 10, disableBot: false, ...contact },
    update: jest.fn(),
    reload: jest.fn()
  }) as unknown as Ticket;

const receive = async (queues: Queue[], contact?: Record<string, unknown>) => {
  const current = ticket(contact);
  (ShowWhatsAppService as jest.Mock).mockResolvedValue({ id: 501, queues });
  (verifyContact as jest.Mock).mockResolvedValue(current.contact);
  (FindOrCreateTicketService as jest.Mock).mockResolvedValue({
    ticket: current
  });
  (UpdateTicketService as jest.Mock).mockImplementation(
    async ({ ticketData }) => ({ ticket: { ...current, ...ticketData } })
  );
  const wbot = {
    id: 501,
    sendMessage: jest.fn()
  } as unknown as Session;
  await handleMessage(
    {
      key: { id: "incoming-fixture", remoteJid: "000@s.whatsapp.net" },
      message: { conversation: "oi" }
    },
    wbot,
    10
  );
};

const options = () => (FindOrCreateTicketService as jest.Mock).mock.calls[0][3];

beforeEach(() => {
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_companyId, key, fallback) =>
      ({ scheduleType: "queue", outOfHoursAction: "pending" })[key] ??
      fallback ??
      "disabled"
  );
  (readGeneralTriageQueueId as jest.Mock).mockResolvedValue(null);
  (HandleExternalBotMessage as jest.Mock).mockResolvedValue(true);
  (IsExternalBotOn as jest.Mock).mockResolvedValue(true);
});

it("opens the ticket without the only queue when the robot is on", async () => {
  await receive(onlyQueue);

  expect(IsExternalBotOn).toHaveBeenCalledWith(10, 501);
  expect(options()).toMatchObject({
    inboundQueueIds: [34],
    skipSingleQueue: true
  });
  expect(HandleExternalBotMessage).toHaveBeenCalledTimes(1);
});

it("keeps the only queue when the robot is off", async () => {
  (IsExternalBotOn as jest.Mock).mockResolvedValue(false);

  await receive(onlyQueue);

  expect(options()).toMatchObject({ skipSingleQueue: false });
});

it("does not look for the robot on a connection with more queues", async () => {
  await receive(twoQueues);

  expect(IsExternalBotOn).not.toHaveBeenCalled();
  expect(options()).toMatchObject({ skipSingleQueue: false });
});

it("keeps the only queue for a contact with the robot turned off", async () => {
  await receive(onlyQueue, { disableBot: true });

  expect(IsExternalBotOn).not.toHaveBeenCalled();
  expect(options()).toMatchObject({ skipSingleQueue: false });
});
