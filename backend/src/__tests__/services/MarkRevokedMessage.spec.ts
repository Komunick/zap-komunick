import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import markRevokedMessage from "../../services/WbotServices/MarkRevokedMessage";
import { emitTicketContext } from "../../services/SocketServices/TicketContextSocketService";

const mockIo = { name: "io-fixture" };

jest.mock("../../libs/socket", () => ({ getIO: () => mockIo }));
jest.mock("../../models/Message", () => ({ findAll: jest.fn() }));
jest.mock("../../models/Ticket", () => ({}));
jest.mock("../../services/SocketServices/TicketContextSocketService", () => ({
  emitTicketContext: jest.fn()
}));

const findAll = Message.findAll as jest.Mock;
const emit = emitTicketContext as jest.Mock;

const stored = (ticketId: number) => {
  const record = {
    id: "revoked-fixture",
    ticketId,
    isDeleted: false,
    update: jest.fn(async patch => Object.assign(record, patch))
  };
  return record;
};

const revoke = (fields = {}) =>
  markRevokedMessage({
    messageId: "revoked-fixture",
    companyId: 10,
    whatsappId: 501,
    contactId: 201,
    fromMe: true,
    ...fields
  });

beforeEach(() => {
  jest.clearAllMocks();
  findAll.mockResolvedValue([]);
});

describe("message deleted on the phone with no active ticket (CH-000010)", () => {
  it("marks the stored message and tells only who has the conversation open", async () => {
    const message = stored(301);
    findAll.mockResolvedValue([message]);

    expect(await revoke()).toBe(1);

    expect(message.isDeleted).toBe(true);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      mockIo,
      301,
      "company-10-appMessage",
      { action: "update", message },
      ["301"]
    );
  });

  it("reaches only that conversation: company, connection, contact and author", async () => {
    await revoke({ fromMe: false });

    expect(findAll).toHaveBeenCalledWith({
      where: {
        id: "revoked-fixture",
        companyId: 10,
        fromMe: false,
        isDeleted: false
      },
      include: [
        {
          model: Ticket,
          as: "ticket",
          required: true,
          where: { companyId: 10, whatsappId: 501, contactId: 201 },
          include: ["contact"]
        }
      ]
    });
  });

  it("changes nothing when the message is unknown or was already deleted", async () => {
    expect(await revoke()).toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });

  it("does not search without the id of the deleted message", async () => {
    expect(await revoke({ messageId: undefined })).toBe(0);
    expect(findAll).not.toHaveBeenCalled();
  });
});
