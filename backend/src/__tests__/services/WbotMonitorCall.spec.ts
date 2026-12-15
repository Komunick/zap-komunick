import { GetCompanySetting } from "../../helpers/CheckSettings";
import Contact from "../../models/Contact";
import Ticket from "../../models/Ticket";
import CreateMessageService from "../../services/MessageServices/CreateMessageService";
import wbotMonitor from "../../services/WbotServices/wbotMonitor";

jest.mock("libzapitu-rf", () => ({}));
jest.mock("@sentry/node", () => ({ captureException: jest.fn() }));
jest.mock("../../models/Contact", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Ticket", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Whatsapp", () => ({}));
jest.mock("../../utils/logger", () => ({
  logger: { debug: jest.fn(), error: jest.fn() }
}));
jest.mock("../../libs/wbot", () => ({}));
jest.mock("../../libs/cache", () => ({ cacheLayer: {} }));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn()
}));
jest.mock("../../services/BaileysServices/CreateOrUpdateBaileysService", () =>
  jest.fn()
);
jest.mock("../../services/ContactServices/SyncAgendaContactsService", () =>
  jest.fn()
);
jest.mock("../../services/MessageServices/CreateMessageService", () =>
  jest.fn()
);
jest.mock("../../services/TranslationServices/i18nService", () => ({
  _t: (key: string) => key
}));

const COMPANY = 10;

const callEnds = async () => {
  let onCall: (node: unknown) => Promise<void>;
  const wbot = {
    id: 5,
    sendMessage: jest.fn(),
    ev: { on: jest.fn() },
    ws: {
      on: jest.fn((event, handler) => {
        if (event === "CB:call") onCall = handler;
      })
    }
  };
  await wbotMonitor(wbot as never, { id: 5 } as never, COMPANY);
  await onCall({
    tag: "call",
    attrs: { from: "5520900000001@s.whatsapp.net" },
    content: [{ tag: "terminate", attrs: { "call-id": "CALL1" } }]
  });
  return wbot;
};

describe("a client calls the company's number", () => {
  it.each(["disabled", "enabled"])(
    "sends nothing to who called (setting %s)",
    async value => {
      (GetCompanySetting as jest.Mock).mockResolvedValue(value);
      (Contact.findOne as jest.Mock).mockResolvedValue(null);

      const wbot = await callEnds();

      expect(wbot.sendMessage).not.toHaveBeenCalled();
      expect(CreateMessageService).not.toHaveBeenCalled();
    }
  );

  it("still notes the missed call in the open ticket", async () => {
    const ticket = { id: 7, status: "open", update: jest.fn() };
    (GetCompanySetting as jest.Mock).mockResolvedValue("disabled");
    (Contact.findOne as jest.Mock).mockResolvedValue({ id: 3 });
    (Ticket.findOne as jest.Mock).mockResolvedValue(ticket);

    const wbot = await callEnds();

    expect(wbot.sendMessage).not.toHaveBeenCalled();
    expect(CreateMessageService).toHaveBeenCalledWith({
      companyId: COMPANY,
      messageData: expect.objectContaining({
        id: "CALL1",
        ticketId: 7,
        mediaType: "call_log",
        fromMe: false
      })
    });
  });
});
