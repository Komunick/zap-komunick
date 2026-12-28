import { Op } from "sequelize";
import ExternalBot from "../../models/ExternalBot";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import HandleExternalBotMessage from "../../services/ExternalBotServices/HandleExternalBotMessage";
import { updateExternalBotScope } from "../../services/ExternalBotServices/ExternalBotSettingsService";
import { notifyExternalBot } from "../../services/ExternalBotServices/ExternalBotEvents";

// Zap Komunick: which tickets the external robot takes (KOM-539, KOM-622).

jest.mock("../../models/ExternalBot", () => ({
  findOne: jest.fn(),
  build: jest.fn()
}));
jest.mock("../../models/Ticket", () => ({ update: jest.fn() }));
jest.mock("../../models/Whatsapp", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../helpers/CredentialCipher", () => ({
  encryptCredential: jest.fn()
}));
jest.mock("../../services/TicketServices/UpdateTicketService", () => ({
  websocketUpdateTicket: jest.fn()
}));
jest.mock("../../services/ExternalBotServices/ExternalBotEvents", () => ({
  clearExternalBotOptions: jest.fn(),
  externalBotKeyName: (id: number) => `externalBot:${id}`,
  notifyExternalBot: jest.fn(),
  readExternalBotOptions: jest.fn()
}));

const findBot = ExternalBot.findOne as jest.Mock;

const activeBot = (scope: string) => ({
  url: "https://robo.example.com/superchat/eventos",
  keyHash: "hash",
  keyEncrypted: "encrypted",
  scope
});

const inService = () => ({
  id: 79,
  companyId: 1,
  status: "open",
  queueId: 34,
  userId: 6,
  externalBot: false,
  chatbot: false,
  generalTriageStartedAt: null,
  update: jest.fn()
});

const waitingInQueue = () => ({
  ...inService(),
  status: "pending",
  userId: null
});

const message = (ticket: ReturnType<typeof inService>, isGroup = false) =>
  HandleExternalBotMessage({
    ticket: ticket as never,
    contact: { disableBot: false } as never,
    whatsapp: { id: 13 } as never,
    isGroup,
    fromMe: false,
    messageId: "msg-1",
    msgType: "conversation",
    body: "oi"
  });

describe("robot scope on a client message", () => {
  beforeEach(() => {
    (notifyExternalBot as jest.Mock).mockResolvedValue(undefined);
  });

  it("with the scope all, takes a ticket in service with sector and attendant", async () => {
    findBot.mockResolvedValue(activeBot("all"));
    const ticket = inService();

    await expect(message(ticket)).resolves.toBe(true);

    expect(findBot).toHaveBeenCalledWith(
      expect.objectContaining({
        attributes: expect.arrayContaining(["scope"])
      })
    );
    expect(ticket.update).toHaveBeenCalledWith(
      expect.objectContaining({ externalBot: true })
    );
    expect(notifyExternalBot).toHaveBeenCalledWith(
      ticket,
      "mensagem",
      expect.objectContaining({ id: "msg-1" })
    );
  });

  it("with the scope new, leaves the same ticket to the attendant", async () => {
    findBot.mockResolvedValue(activeBot("new"));
    const ticket = inService();

    await expect(message(ticket)).resolves.toBe(false);

    expect(notifyExternalBot).not.toHaveBeenCalled();
    expect(ticket.update).not.toHaveBeenCalled();
  });

  it("with the scope waiting, takes a ticket that waits in a sector (KOM-622)", async () => {
    findBot.mockResolvedValue(activeBot("waiting"));
    const ticket = waitingInQueue();

    await expect(message(ticket as never)).resolves.toBe(true);

    expect(ticket.update).toHaveBeenCalledWith(
      expect.objectContaining({ externalBot: true })
    );
    expect(notifyExternalBot).toHaveBeenCalledWith(
      ticket,
      "mensagem",
      expect.objectContaining({ id: "msg-1" })
    );
  });

  it("with the scope new, leaves the ticket that waits in a sector alone", async () => {
    findBot.mockResolvedValue(activeBot("new"));
    const ticket = waitingInQueue();

    await expect(message(ticket as never)).resolves.toBe(false);

    expect(notifyExternalBot).not.toHaveBeenCalled();
  });

  it("with the scope waiting, leaves an accepted ticket to the attendant (KOM-622)", async () => {
    findBot.mockResolvedValue(activeBot("waiting"));
    const ticket = inService();

    await expect(message(ticket)).resolves.toBe(false);

    expect(notifyExternalBot).not.toHaveBeenCalled();
    expect(ticket.update).not.toHaveBeenCalled();
  });

  it("with the scope waiting, lets go of a ticket the attendant accepted while it was with the robot", async () => {
    findBot.mockResolvedValue(activeBot("waiting"));
    const ticket = { ...inService(), externalBot: true };

    await expect(message(ticket)).resolves.toBe(false);

    expect(notifyExternalBot).not.toHaveBeenCalled();
    expect(ticket.update).toHaveBeenCalledWith({ externalBot: false });
  });

  it("with the scope waiting, answers a ticket the attendant handed over (KOM-540)", async () => {
    findBot.mockResolvedValue(activeBot("waiting"));
    const ticket = {
      ...inService(),
      externalBot: true,
      externalBotHandover: true
    };

    await expect(message(ticket)).resolves.toBe(true);

    expect(notifyExternalBot).toHaveBeenCalledTimes(1);
  });

  it("with the scope new, answers a ticket the attendant handed over (KOM-540)", async () => {
    findBot.mockResolvedValue(activeBot("new"));
    const ticket = {
      ...inService(),
      externalBot: true,
      externalBotHandover: true
    };

    await expect(message(ticket)).resolves.toBe(true);

    expect(notifyExternalBot).toHaveBeenCalledTimes(1);
    expect(ticket.update).not.toHaveBeenCalled();
  });

  it("an old hand-over does not count when the robot takes the ticket by itself", async () => {
    findBot.mockResolvedValue(activeBot("all"));
    const ticket = { ...inService(), externalBotHandover: true };

    await expect(message(ticket)).resolves.toBe(true);

    expect(ticket.update).toHaveBeenCalledWith(
      expect.objectContaining({ externalBot: true, externalBotHandover: false })
    );
  });

  it("does not look for the robot of a group", async () => {
    await expect(message(inService(), true)).resolves.toBe(false);

    expect(findBot).not.toHaveBeenCalled();
  });
});

describe("saving the robot scope", () => {
  const bot = { scope: "new", save: jest.fn() };

  beforeEach(() => {
    bot.scope = "new";
    (Whatsapp.findOne as jest.Mock).mockResolvedValue({
      id: 13,
      companyId: 1
    });
    findBot.mockResolvedValue(bot);
  });

  it("saves the scope all and keeps the tickets with the robot", async () => {
    await expect(updateExternalBotScope(1, "13", "all")).resolves.toEqual(
      expect.objectContaining({ scope: "all" })
    );

    expect(bot.save).toHaveBeenCalled();
    expect(Ticket.update).not.toHaveBeenCalled();
  });

  it("back to new, releases the tickets that are out of that scope", async () => {
    bot.scope = "all";

    await expect(updateExternalBotScope(1, "13", "new")).resolves.toEqual(
      expect.objectContaining({ scope: "new" })
    );

    expect(Ticket.update).toHaveBeenCalledWith(
      { externalBot: false },
      {
        where: expect.objectContaining({
          companyId: 1,
          whatsappId: 13,
          externalBot: true,
          // the ones an attendant handed over stay with the robot (KOM-540)
          externalBotHandover: false,
          [Op.or]: [
            { status: { [Op.ne]: "pending" } },
            { queueId: { [Op.ne]: null } },
            { userId: { [Op.ne]: null } }
          ]
        })
      }
    );
  });

  it("with waiting, releases only the tickets an attendant already accepted (KOM-622)", async () => {
    bot.scope = "all";

    await expect(updateExternalBotScope(1, "13", "waiting")).resolves.toEqual(
      expect.objectContaining({ scope: "waiting" })
    );

    expect(bot.save).toHaveBeenCalled();
    expect(Ticket.update).toHaveBeenCalledTimes(1);
    const { where } = (Ticket.update as jest.Mock).mock.calls[0][1];
    expect(where).toEqual({
      companyId: 1,
      whatsappId: 13,
      externalBot: true,
      // the ones an attendant handed over stay with the robot (KOM-540)
      externalBotHandover: false,
      status: { [Op.ne]: "pending" }
    });
    // a ticket that waits in a sector stays with the robot
    expect(Object.getOwnPropertySymbols(where)).toHaveLength(0);
  });

  it("refuses a scope it does not know", async () => {
    await expect(updateExternalBotScope(1, "13", "everyone")).rejects.toEqual(
      expect.objectContaining({
        message: "ERR_EXTERNAL_BOT_SCOPE",
        statusCode: 400
      })
    );

    expect(bot.save).not.toHaveBeenCalled();
  });
});
