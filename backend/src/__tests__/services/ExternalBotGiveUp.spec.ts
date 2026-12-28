import axios from "axios";
import BullQueue from "bull";
import ExternalBot from "../../models/ExternalBot";
import Ticket from "../../models/Ticket";
import ShowTicketService from "../../services/TicketServices/ShowTicketService";
import {
  setExternalBotFallback,
  startExternalBotQueue
} from "../../services/ExternalBotServices/ExternalBotEvents";

// Zap Komunick: the robot did not answer the last try (KOM-539). Only a ticket
// without sector and without attendant gets the sector menu.

jest.mock("bull", () => jest.fn());
jest.mock("axios", () => ({ post: jest.fn() }));
jest.mock("../../helpers/CredentialCipher", () => ({
  decryptCredential: jest.fn(() => "chave")
}));
jest.mock("../../libs/cache", () => ({ cacheLayer: { del: jest.fn() } }));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../models/ExternalBot", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Ticket", () => ({ update: jest.fn() }));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn() }
}));
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);

const lastTry = {
  data: {
    companyId: 1,
    whatsappId: 13,
    ticketId: 79,
    evento: "mensagem",
    body: "{}"
  },
  attemptsMade: 2,
  opts: { attempts: 3 }
};

const fallback = jest.fn();

let processor: (job: typeof lastTry) => Promise<void>;

const runLastTry = async (): Promise<void> => {
  await expect(processor(lastTry)).rejects.toThrow("EAI_AGAIN");
};

describe("robot gives no answer", () => {
  beforeAll(() => {
    // the queue is created once per module: keep its job handler
    const process = jest.fn();
    (BullQueue as unknown as jest.Mock).mockImplementation(() => ({ process }));
    startExternalBotQueue();
    [[, processor]] = process.mock.calls;
  });

  beforeEach(() => {
    setExternalBotFallback(fallback);
    (ExternalBot.findOne as jest.Mock).mockResolvedValue({
      url: "https://robo.example.com/superchat/eventos",
      keyHash: "hash",
      keyEncrypted: "encrypted"
    });
    (axios.post as jest.Mock).mockRejectedValue(new Error("EAI_AGAIN"));
    (Ticket.update as jest.Mock).mockResolvedValue([1]);
  });

  it("sends the sector menu to a ticket without sector and attendant", async () => {
    const ticket = { id: 79, status: "pending", queueId: null, userId: null };
    (ShowTicketService as jest.Mock).mockResolvedValue(ticket);

    await runLastTry();

    expect(Ticket.update).toHaveBeenCalledWith(
      { externalBot: false },
      { where: { id: 79, companyId: 1, externalBot: true } }
    );
    expect(fallback).toHaveBeenCalledWith(ticket, true);
  });

  it("only takes a ticket in service away from the robot", async () => {
    const ticket = { id: 79, status: "open", queueId: 34, userId: 6 };
    (ShowTicketService as jest.Mock).mockResolvedValue(ticket);

    await runLastTry();

    expect(Ticket.update).toHaveBeenCalled();
    // the screens hear that the robot left, and the client gets no menu
    expect(fallback).toHaveBeenCalledWith(ticket, false);
  });

  it("does nothing when the ticket already left the robot", async () => {
    (Ticket.update as jest.Mock).mockResolvedValue([0]);

    await runLastTry();

    expect(ShowTicketService).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });
});
