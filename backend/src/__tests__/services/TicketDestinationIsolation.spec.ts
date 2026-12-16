import CreateTransferNoteService from "../../services/MessageServices/CreateTransferNoteService";
import { websocketCreateMessage } from "../../services/MessageServices/CreateMessageService";
import UserQueue from "../../models/UserQueue";
import Ticket from "../../models/Ticket";
import { emitTicketContext } from "../../services/SocketServices/TicketContextSocketService";
import UpdateTicketService from "../../services/TicketServices/UpdateTicketService";
import ShowTicketService from "../../services/TicketServices/ShowTicketService";
import User from "../../models/User";
import Queue from "../../models/Queue";
import Whatsapp from "../../models/Whatsapp";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import SetTicketMessagesAsRead from "../../helpers/SetTicketMessagesAsRead";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import FindOrCreateATicketTrakingService from "../../services/TicketServices/FindOrCreateATicketTrakingService";
import SendWhatsAppMessage from "../../services/WbotServices/SendWhatsAppMessage";
import { startQueue } from "../../services/WbotServices/wbotMessageListener";

jest.mock("../../services/MessageServices/CreateTransferNoteService", () =>
  jest.fn()
);
jest.mock("../../services/MessageServices/CreateMessageService", () => ({
  websocketCreateMessage: jest.fn()
}));
jest.mock("../../helpers/CheckContactOpenTickets", () => jest.fn());
jest.mock("../../helpers/SetTicketMessagesAsRead", () => jest.fn());
jest.mock("../../libs/socket", () => ({
  getIO: () => ({ to: jest.fn().mockReturnThis(), emit: jest.fn() })
}));
jest.mock("../../models/Ticket", () => ({
  sequelize: {
    transaction: async run =>
      run({ LOCK: { UPDATE: "UPDATE", SHARE: "SHARE" } })
  },
  findOne: jest.fn().mockResolvedValue({ id: 301 })
}));
jest.mock("../../models/UserQueue", () => ({ findOne: jest.fn() }));
jest.mock("../../models/User", () => ({
  findByPk: jest.fn(),
  findOne: jest.fn()
}));
jest.mock("../../models/Queue", () => ({ findByPk: jest.fn() }));
jest.mock("../../models/Whatsapp", () => ({ findOne: jest.fn() }));
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/WbotServices/SendWhatsAppMessage", () => jest.fn());
jest.mock(
  "../../services/TicketServices/FindOrCreateATicketTrakingService",
  () => jest.fn()
);
jest.mock("../../helpers/GetTicketWbot", () => jest.fn());
jest.mock("../../services/WbotServices/wbotMessageListener", () => ({
  startQueue: jest.fn(),
  verifyMessage: jest.fn()
}));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn().mockResolvedValue("disabled")
}));
jest.mock("../../helpers/Mustache", () => jest.fn());
jest.mock("../../utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn() }
}));
jest.mock("../../services/SocketServices/TicketContextSocketService", () => ({
  emitTicketContext: jest.fn(),
  revokeTicketContextRooms: jest.fn()
}));
jest.mock("../../services/CounterServices/IncrementCounter", () => ({
  incrementCounter: jest.fn()
}));
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: jest.fn()
}));
jest.mock("../../services/TranslationServices/i18nService", () => ({
  _t: jest.fn()
}));
jest.mock("../../services/CloseReasonServices/CloseReasonService", () => ({
  ActiveCloseReasonIds: jest.fn()
}));

describe("destination user belongs to the ticket office", () => {
  const update = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    (Ticket.findOne as jest.Mock).mockResolvedValue({ id: 301 });
    (GetCompanySetting as jest.Mock).mockResolvedValue("disabled");
    (User.findByPk as jest.Mock).mockResolvedValue({
      id: 101,
      companyId: 10,
      profile: "admin"
    });
    (ShowTicketService as jest.Mock).mockResolvedValue({
      id: 301,
      companyId: 10,
      userId: 101,
      queueId: 401,
      status: "open",
      channel: "email",
      contact: { disableBot: true },
      update,
      reload: jest.fn()
    });
    (FindOrCreateATicketTrakingService as jest.Mock).mockResolvedValue({
      startedAt: new Date(),
      save: jest.fn()
    });
    (User.findOne as jest.Mock).mockResolvedValue(null);
    (UserQueue.findOne as jest.Mock).mockResolvedValue({ queueId: 401 });
  });

  it.each([
    ["accepted", { status: "open", userId: 202 }],
    ["moved", { queueId: 402 }],
    ["new message", { updatedAt: new Date("2026-12-16T10:09:00Z") }],
    ["reassigned", { userId: 202 }],
    ["bot changed", { chatbot: false }]
  ])(
    "a pending timeout cannot close a ticket changed after scanning (%s)",
    async (_, changes) => {
      const ticket = await ShowTicketService(301, 10);
      Object.assign(ticket, {
        status: "pending",
        userId: null,
        channel: "whatsapp",
        whatsappId: 501,
        chatbot: true,
        isGroup: false,
        generalTriageStartedAt: null,
        updatedAt: new Date("2026-12-16T10:00:00Z"),
        contact: { disableBot: false },
        whatsapp: { status: "CONNECTED", complationMessage: "Bye" }
      });
      const current = { ...ticket, ...changes };
      (Ticket.findOne as jest.Mock).mockImplementationOnce(
        async ({ where, lock, transaction }) => {
          expect(lock).toBe(transaction.LOCK.UPDATE);
          return Object.keys(where).every(key => current[key] === where[key])
            ? current
            : null;
        }
      );
      await expect(
        UpdateTicketService({
          ticketId: 301,
          companyId: 10,
          timeoutCandidate: ticket,
          ticketData: { status: "closed" }
        })
      ).rejects.toMatchObject({
        message: "ERR_STALE_TICKET_TIMEOUT",
        statusCode: 409
      });
      expect(Ticket.findOne).toHaveBeenCalledTimes(1);
      expect(update).not.toHaveBeenCalled();
      expect(FindOrCreateATicketTrakingService).not.toHaveBeenCalled();
      expect(emitTicketContext).not.toHaveBeenCalled();
      expect(SendWhatsAppMessage).not.toHaveBeenCalled();
    }
  );

  it("does not notify when the tracking write rolls back a timeout", async () => {
    const ticket = await ShowTicketService(301, 10);
    Object.assign(ticket, {
      channel: "whatsapp",
      whatsappId: 501,
      updatedAt: new Date(),
      contact: { disableBot: false },
      whatsapp: { status: "CONNECTED", complationMessage: "Bye" }
    });
    (Whatsapp.findOne as jest.Mock).mockResolvedValue({ id: 501 });
    (FindOrCreateATicketTrakingService as jest.Mock).mockResolvedValueOnce({
      save: jest.fn().mockRejectedValue(new Error("database failure"))
    });
    await expect(
      UpdateTicketService({
        ticketId: 301,
        companyId: 10,
        timeoutCandidate: ticket,
        ticketData: { status: "closed" }
      })
    ).rejects.toMatchObject({ statusCode: 500 });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "closed" }),
      { transaction: expect.anything() }
    );
    expect(SendWhatsAppMessage).not.toHaveBeenCalled();
    expect(emitTicketContext).not.toHaveBeenCalled();
  });

  it("does not claim an already accepted ticket from a stale preview, even as an admin", async () => {
    const ticket = await ShowTicketService(301, 10);
    ticket.channel = "whatsapp";
    ticket.userId = 102;

    await expect(
      UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { status: "open", userId: 101, onlyIfPending: true }
      })
    ).rejects.toMatchObject({
      message: "ERR_TICKET_NOT_PENDING",
      statusCode: 409
    });
    expect(update).not.toHaveBeenCalled();
    expect(FindOrCreateATicketTrakingService).not.toHaveBeenCalled();
    expect(SetTicketMessagesAsRead).not.toHaveBeenCalled();
  });

  it("rejects another office's destination user before changing ticket or tracking", async () => {
    await expect(
      UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { userId: 201 }
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(update).not.toHaveBeenCalled();
    expect(FindOrCreateATicketTrakingService).not.toHaveBeenCalled();
  });

  it("preserves an allowed destination in the same office", async () => {
    (User.findOne as jest.Mock).mockResolvedValue({ id: 102 });
    await UpdateTicketService({
      ticketId: 301,
      reqUserId: 101,
      ticketData: { userId: 102 }
    });
    expect(User.findOne).toHaveBeenCalledWith({
      where: { id: 102, companyId: 10 },
      attributes: ["id", "disabledAt", "profile"],
      transaction: expect.anything(),
      lock: "SHARE"
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 102 }),
      { transaction: expect.anything() }
    );
  });

  it.each([{ userId: 102 }, { userId: 102, queueId: 401 }, { queueId: 402 }])(
    "rejects a missing destination membership, including a queue-only transfer %p",
    async ticketData => {
      (User.findOne as jest.Mock).mockResolvedValue({
        id: ticketData.userId || 101,
        profile: "user"
      });
      (Queue.findByPk as jest.Mock).mockResolvedValue({
        id: 402,
        companyId: 10
      });
      (UserQueue.findOne as jest.Mock).mockResolvedValue(null);
      await expect(
        UpdateTicketService({ ticketId: 301, reqUserId: 101, ticketData })
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(UserQueue.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            queueId: ticketData.queueId || 401,
            userId: ticketData.userId || 101
          },
          lock: "SHARE",
          transaction: expect.anything()
        })
      );
      expect(update).not.toHaveBeenCalled();
      expect(FindOrCreateATicketTrakingService).not.toHaveBeenCalled();
    }
  );

  it.each(["unavailable", "stalled", "reassigned"])(
    "publishes a transfer and note even with the greeting %s, once",
    async scenario => {
      const ticket = await ShowTicketService(301, 10);
      Object.assign(ticket, {
        status: "pending",
        userId: null,
        channel: "whatsapp",
        whatsappId: 501,
        contact: { disableBot: false },
        whatsapp: { status: "CONNECTED" }
      });
      const tracking = { startedAt: null, userId: null, save: jest.fn() };
      (FindOrCreateATicketTrakingService as jest.Mock).mockResolvedValue(
        tracking
      );
      (User.findOne as jest.Mock).mockResolvedValue({
        id: 102,
        profile: "user"
      });
      (Whatsapp.findOne as jest.Mock).mockResolvedValue({ id: 501 });
      (GetCompanySetting as jest.Mock).mockImplementation(async (_, key) =>
        key === "ticketAcceptedMessage" ? "Welcome" : "disabled"
      );
      const sendMessage = jest.fn();
      if (scenario === "stalled")
        sendMessage.mockReturnValue(new Promise(() => {}));
      else sendMessage.mockRejectedValue(new Error("WhatsApp unavailable"));
      if (scenario === "reassigned")
        (Ticket.findOne as jest.Mock)
          .mockResolvedValueOnce({ id: 301 })
          .mockResolvedValueOnce(null);
      (GetTicketWbot as jest.Mock).mockResolvedValue({ sendMessage });
      update.mockImplementationOnce(async changes =>
        Object.assign(ticket, changes)
      );
      const note = { id: "note" };
      (CreateTransferNoteService as jest.Mock).mockResolvedValueOnce(note);
      const request = {
        ticketId: 301,
        reqUserId: 101,
        ticketData: {
          queueId: 401,
          userId: 102,
          status: "open",
          onlyIfPending: true
        },
        transferNote: { note: "context", messageIds: [] }
      };
      await expect(UpdateTicketService(request)).resolves.toMatchObject({
        ticket: { status: "open", userId: 102 }
      });
      const { transaction } = update.mock.calls[0][1];
      expect(tracking.save).toHaveBeenCalledWith({ transaction });
      expect(tracking.startedAt).toEqual(expect.any(Date));
      expect(tracking.userId).toBe(102);
      expect(CreateTransferNoteService).toHaveBeenCalledWith(
        expect.objectContaining({
          transaction,
          fromQueueId: 401,
          fromUserId: null
        })
      );
      expect(websocketCreateMessage).toHaveBeenCalledWith(note);
      await new Promise(resolve => setImmediate(resolve));
      if (scenario === "reassigned") {
        expect(sendMessage).not.toHaveBeenCalled();
        return;
      }
      expect(
        (emitTicketContext as jest.Mock).mock.invocationCallOrder[0]
      ).toBeLessThan(sendMessage.mock.invocationCallOrder[0]);
      expect(
        (websocketCreateMessage as jest.Mock).mock.invocationCallOrder[0]
      ).toBeLessThan(sendMessage.mock.invocationCallOrder[0]);
      await expect(UpdateTicketService(request)).rejects.toMatchObject({
        statusCode: 409
      });
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(CreateTransferNoteService).toHaveBeenCalledTimes(1);
    }
  );

  it("rejects a failed note inside the write transaction, before publication", async () => {
    (User.findOne as jest.Mock).mockResolvedValue({ id: 102, profile: "user" });
    (CreateTransferNoteService as jest.Mock).mockRejectedValueOnce(
      new Error("note failed")
    );
    await expect(
      UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { userId: 102 },
        transferNote: { note: "context", messageIds: [] }
      })
    ).rejects.toMatchObject({ statusCode: 500 });
    expect(CreateTransferNoteService).toHaveBeenCalledWith(
      expect.objectContaining({
        transaction: update.mock.calls[0][1].transaction
      })
    );
    expect(emitTicketContext).not.toHaveBeenCalled();
    expect(websocketCreateMessage).not.toHaveBeenCalled();
    expect(GetTicketWbot).not.toHaveBeenCalled();
  });

  // Zap Komunick: RF-035
  it("refuses a disabled destination user before updating", async () => {
    (User.findOne as jest.Mock).mockResolvedValue({
      id: 102,
      disabledAt: new Date("2026-11-30T12:00:00Z")
    });
    await expect(
      UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { userId: 102 }
      })
    ).rejects.toMatchObject({ message: "ERR_USER_DISABLED" });
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects a destination queue without a link to the ticket's WhatsApp before updating", async () => {
    const ticket = await ShowTicketService(301, 10);
    ticket.channel = "whatsapp";
    ticket.whatsappId = 501;
    (Queue.findByPk as jest.Mock).mockResolvedValue({ id: 402, companyId: 10 });
    (Whatsapp.findOne as jest.Mock).mockResolvedValue(null);

    await expect(
      UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { queueId: 402 }
      })
    ).rejects.toMatchObject({ message: "ERR_QUEUE_NOT_LINKED_TO_WHATSAPP" });

    expect(update).not.toHaveBeenCalled();
    expect(FindOrCreateATicketTrakingService).not.toHaveBeenCalled();
    expect(startQueue).not.toHaveBeenCalled();
  });

  it("keeps the original WhatsApp when transferring to another queue linked to it", async () => {
    const ticket = await ShowTicketService(301, 10);
    ticket.channel = "whatsapp";
    ticket.whatsappId = 501;
    (Queue.findByPk as jest.Mock).mockResolvedValue({ id: 402, companyId: 10 });
    (Whatsapp.findOne as jest.Mock).mockResolvedValue({ id: 501 });
    (User.findOne as jest.Mock).mockResolvedValue({
      id: 101,
      profile: "admin"
    });

    await UpdateTicketService({
      ticketId: 301,
      reqUserId: 101,
      ticketData: { queueId: 402 }
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ queueId: 402, whatsappId: 501 }),
      { transaction: expect.anything() }
    );
  });

  it.each(["enabled", "disabled"])(
    "closes a legacy mismatched ticket without sending rating or closure text (rating=%s)",
    async rating => {
      const ticket = await ShowTicketService(301, 10);
      ticket.channel = "whatsapp";
      ticket.whatsappId = 501;
      ticket.whatsapp = {
        status: "CONNECTED",
        complationMessage: "Encerrado"
      } as Whatsapp;
      ticket.user = { id: 101 } as User;
      ticket.contact.disableBot = false;
      (GetCompanySetting as jest.Mock).mockImplementation(async (_, key) =>
        key === "userRating" ? rating : "disabled"
      );
      (Whatsapp.findOne as jest.Mock).mockResolvedValue(null);

      await UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { status: "closed" }
      });

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "closed" }),
        { transaction: expect.anything() }
      );
      expect(SendWhatsAppMessage).not.toHaveBeenCalled();
    }
  );

  it.each([401, null])(
    "sends the closure message for a compatible or queue-less ticket (%s)",
    async queueId => {
      const ticket = await ShowTicketService(301, 10);
      ticket.channel = "whatsapp";
      ticket.whatsappId = 501;
      ticket.queueId = queueId;
      ticket.whatsapp = {
        status: "CONNECTED",
        complationMessage: "Encerrado"
      } as Whatsapp;
      ticket.user = { id: 101 } as User;
      ticket.contact.disableBot = false;
      (Whatsapp.findOne as jest.Mock).mockResolvedValue({ id: 501 });

      await UpdateTicketService({
        ticketId: 301,
        reqUserId: 101,
        ticketData: { status: "closed" }
      });

      expect(SendWhatsAppMessage).toHaveBeenCalledTimes(1);
      if (queueId === null) expect(Whatsapp.findOne).not.toHaveBeenCalled();
    }
  );

  it("accepts a legacy mismatched ticket without sending its acceptance text", async () => {
    const ticket = await ShowTicketService(301, 10);
    ticket.channel = "whatsapp";
    ticket.whatsappId = 501;
    ticket.whatsapp = { status: "CONNECTED" } as Whatsapp;
    ticket.contact.disableBot = false;
    (User.findOne as jest.Mock).mockResolvedValue({ id: 101 });
    (GetCompanySetting as jest.Mock).mockImplementation(async (_, key) =>
      key === "ticketAcceptedMessage" ? "Aceito" : "disabled"
    );
    (Whatsapp.findOne as jest.Mock).mockResolvedValue(null);
    const sendMessage = jest.fn();
    (GetTicketWbot as jest.Mock).mockResolvedValue({ sendMessage });

    await UpdateTicketService({
      ticketId: 301,
      reqUserId: 101,
      ticketData: { status: "open", userId: 101 }
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "open", userId: 101 }),
      { transaction: expect.anything() }
    );
    await new Promise(resolve => setImmediate(resolve));
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
