import ExternalBot from "../../models/ExternalBot";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import {
  clearExternalBotOptions,
  notifyExternalBot,
  notifyExternalBotLeave
} from "../../services/ExternalBotServices/ExternalBotEvents";
import {
  handOverToExternalBot,
  showExternalBotHandover,
  takeBackFromExternalBot
} from "../../services/ExternalBotServices/ExternalBotHandoverService";
import AuthorizeTicketContextService from "../../services/TicketServices/AuthorizeTicketContextService";
import ShowTicketService from "../../services/TicketServices/ShowTicketService";
import { websocketUpdateTicket } from "../../services/TicketServices/UpdateTicketService";

// Zap Komunick: the attendant hands an accepted ticket to the external robot
// and takes it back (KOM-540).

jest.mock("../../models/ExternalBot", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Message", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Ticket", () => ({ update: jest.fn() }));
jest.mock("../../utils/logger", () => ({ logger: { error: jest.fn() } }));
jest.mock("../../services/ExternalBotServices/ExternalBotEvents", () => ({
  clearExternalBotOptions: jest.fn(),
  notifyExternalBot: jest.fn(),
  notifyExternalBotLeave: jest.fn()
}));
jest.mock("../../services/TicketServices/AuthorizeTicketContextService", () =>
  jest.fn()
);
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/UpdateTicketService", () => ({
  websocketUpdateTicket: jest.fn()
}));

const attendant = { userId: 6, companyId: 1 };

const accepted = (changes: Record<string, unknown> = {}) => ({
  id: 87,
  companyId: 1,
  whatsappId: 13,
  status: "open",
  queueId: 34,
  userId: 6,
  isGroup: false,
  externalBot: false,
  contact: { disableBot: false },
  ...changes
});

const clientText = {
  id: "msg-9",
  fromMe: false,
  isDeleted: false,
  body: "quanto custa?",
  dataJson: JSON.stringify({ message: { conversation: "quanto custa?" } })
};

const useTicket = (changes: Record<string, unknown> = {}, isAdmin = false) => {
  (AuthorizeTicketContextService as jest.Mock).mockResolvedValue({
    viewer: { isAdmin, companyId: 1, queueIds: [34] }
  });
  (ShowTicketService as jest.Mock).mockResolvedValue(accepted(changes));
};

const refused = (message: string, statusCode: number) =>
  expect.objectContaining({ message, statusCode });

beforeEach(() => {
  useTicket();
  (Ticket.update as jest.Mock).mockResolvedValue([1]);
  (Message.findOne as jest.Mock).mockResolvedValue(clientText);
  (notifyExternalBot as jest.Mock).mockResolvedValue(undefined);
  (ExternalBot.findOne as jest.Mock).mockResolvedValue({
    url: "https://robo.example.com/superchat/eventos",
    keyHash: "hash",
    keyEncrypted: "encrypted"
  });
});

describe("handing the ticket to the robot", () => {
  it("keeps the attendant and the sector and sends the unanswered message", async () => {
    await handOverToExternalBot(87, attendant);

    expect(AuthorizeTicketContextService).toHaveBeenCalledWith(87, attendant);
    expect(Ticket.update).toHaveBeenCalledTimes(1);
    expect(Ticket.update).toHaveBeenCalledWith(
      { externalBot: true, externalBotHandover: true },
      { where: { id: 87, companyId: 1, status: "open", userId: 6 } }
    );
    expect(clearExternalBotOptions).toHaveBeenCalledWith(87);
    expect(notifyExternalBot).toHaveBeenCalledWith(
      expect.objectContaining({ id: 87 }),
      "mensagem",
      { id: "msg-9", type: "texto", text: "quanto custa?", optionId: null }
    );
    expect(websocketUpdateTicket).toHaveBeenCalledTimes(1);
  });

  it("waits for the next message when the last one was already answered", async () => {
    (Message.findOne as jest.Mock).mockResolvedValue({
      ...clientText,
      fromMe: true
    });

    await handOverToExternalBot(87, attendant);

    expect(Ticket.update).toHaveBeenCalledTimes(1);
    expect(notifyExternalBot).not.toHaveBeenCalled();
  });

  it("does not send the message again when the robot already has the ticket", async () => {
    useTicket({ externalBot: true });

    await handOverToExternalBot(87, attendant);

    expect(Ticket.update).toHaveBeenCalledTimes(1);
    expect(notifyExternalBot).not.toHaveBeenCalled();
  });

  it("gives the ticket back when the message cannot be queued", async () => {
    (notifyExternalBot as jest.Mock).mockRejectedValue(new Error("redis"));

    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      refused("ERR_EXTERNAL_BOT_HANDOVER_FAILED", 503)
    );

    expect(Ticket.update).toHaveBeenLastCalledWith(
      { externalBot: false, externalBotHandover: false },
      { where: { id: 87, externalBot: true } }
    );
  });

  it("refuses the ticket of another attendant, but not for an administrator", async () => {
    useTicket({ userId: 9 });
    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      refused("ERR_FORBIDDEN", 403)
    );
    expect(Ticket.update).not.toHaveBeenCalled();

    useTicket({ userId: 9 }, true);
    await handOverToExternalBot(87, attendant);
    expect(Ticket.update).toHaveBeenCalledTimes(1);
  });

  it("refuses a ticket that was not accepted or that changed meanwhile", async () => {
    useTicket({ status: "pending" });
    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      refused("ERR_EXTERNAL_BOT_TICKET_NOT_OPEN", 409)
    );
    expect(Ticket.update).not.toHaveBeenCalled();

    useTicket();
    (Ticket.update as jest.Mock).mockResolvedValue([0]);
    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      refused("ERR_EXTERNAL_BOT_TICKET_NOT_OPEN", 409)
    );
    expect(notifyExternalBot).not.toHaveBeenCalled();
  });

  it("refuses a group, a contact with the robot off and a channel without robot", async () => {
    const notAvailable = refused("ERR_EXTERNAL_BOT_NOT_AVAILABLE", 409);

    useTicket({ isGroup: true });
    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      notAvailable
    );
    useTicket({ contact: { disableBot: true } });
    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      notAvailable
    );
    useTicket();
    (ExternalBot.findOne as jest.Mock).mockResolvedValue(null);
    await expect(handOverToExternalBot(87, attendant)).rejects.toEqual(
      notAvailable
    );
    expect(Ticket.update).not.toHaveBeenCalled();
  });
});

describe("taking the ticket back", () => {
  it("stops the robot and tells it that the attendant took over", async () => {
    useTicket({ externalBot: true });

    await takeBackFromExternalBot(87, attendant);

    expect(Ticket.update).toHaveBeenCalledWith(
      { externalBot: false, externalBotHandover: false },
      { where: { id: 87, companyId: 1, externalBot: true } }
    );
    expect(notifyExternalBotLeave).toHaveBeenCalledWith(
      expect.objectContaining({ id: 87 }),
      "atendimento_assumido"
    );
    expect(websocketUpdateTicket).toHaveBeenCalledTimes(1);
  });

  it("does not tell the robot when it had already left", async () => {
    (Ticket.update as jest.Mock).mockResolvedValue([0]);

    await takeBackFromExternalBot(87, attendant);

    expect(notifyExternalBotLeave).not.toHaveBeenCalled();
  });

  it("refuses the ticket of another attendant", async () => {
    useTicket({ externalBot: true, userId: 9 });

    await expect(takeBackFromExternalBot(87, attendant)).rejects.toEqual(
      refused("ERR_FORBIDDEN", 403)
    );
    expect(Ticket.update).not.toHaveBeenCalled();
  });
});

describe("offering the button", () => {
  it("shows it to who has the ticket on a channel with robot", async () => {
    await expect(showExternalBotHandover(87, attendant)).resolves.toEqual({
      available: true
    });
  });

  it("hides it from other attendants and on a channel without robot", async () => {
    useTicket({ userId: 9 });
    await expect(showExternalBotHandover(87, attendant)).resolves.toEqual({
      available: false
    });

    useTicket();
    (ExternalBot.findOne as jest.Mock).mockResolvedValue({ url: null });
    await expect(showExternalBotHandover(87, attendant)).resolves.toEqual({
      available: false
    });
  });
});
