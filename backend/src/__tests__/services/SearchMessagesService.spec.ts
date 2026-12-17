import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import ListMessagesService from "../../services/MessageServices/ListMessagesService";
import SearchMessagesService from "../../services/MessageServices/SearchMessagesService";
import AuthorizeTicketContextService from "../../services/TicketServices/AuthorizeTicketContextService";
import { GetCompanySetting } from "../../helpers/CheckSettings";

jest.mock("../../database", () => ({
  escape: (value: string) => `'${value}'`
}));
jest.mock("../../models/Message", () => ({
  findAll: jest.fn(),
  findOne: jest.fn(),
  count: jest.fn()
}));
jest.mock("../../models/Ticket", () => ({ findAll: jest.fn() }));
jest.mock("../../models/Queue", () => ({}));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../services/TicketServices/ShowTicketService", () =>
  jest.fn(async () => ({ id: 301, contactId: 77, companyId: 10 }))
);
jest.mock("../../services/TicketServices/AuthorizeTicketContextService", () =>
  jest.fn()
);
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn()
}));

const findAll = Message.findAll as jest.Mock;
const count = Message.count as jest.Mock;
const authorize = AuthorizeTicketContextService as jest.Mock;
const request = { ticketId: "301", companyId: 10, userId: 5 };

beforeEach(() => {
  jest.clearAllMocks();
  authorize.mockResolvedValue({ viewer: { isAdmin: false, queueIds: [20] } });
  (GetCompanySetting as jest.Mock).mockResolvedValue("message");
  (Ticket.findAll as jest.Mock).mockResolvedValue([
    { id: 301, queueId: 20 },
    { id: 200, queueId: 99 }
  ]);
  findAll.mockResolvedValue([]);
  count.mockResolvedValue(0);
});

it("does not search a ticket the attendant may not open", async () => {
  authorize.mockRejectedValue(new AppError("ERR_NO_PERMISSION", 403));
  await expect(
    SearchMessagesService({ ...request, term: "boleto" })
  ).rejects.toMatchObject({ message: "ERR_NO_PERMISSION" });
  expect(findAll).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
});

it("refuses a term that would match everything", async () => {
  await expect(
    SearchMessagesService({ ...request, term: " a " })
  ).rejects.toMatchObject({
    message: "ERR_SEARCH_TERM_TOO_SHORT",
    statusCode: 400
  });
  expect(findAll).not.toHaveBeenCalled();
});

it("searches exactly the messages the conversation shows", async () => {
  await ListMessagesService(request);
  const listed = findAll.mock.calls
    .map(([query]) => query)
    .find(query => query.include).where[Op.and];
  findAll.mockClear();
  count.mockClear();

  await SearchMessagesService({ ...request, term: "boleto" });
  const query = findAll.mock.calls
    .map(([options]) => options)
    .find(options => options.include);
  const searched = query.where[Op.and];
  // every filter of the conversation, plus the text
  expect(searched.slice(0, -1)).toEqual(listed);
  expect(searched).toHaveLength(listed.length + 1);
  expect(count.mock.calls[0][0].where).toBe(query.where);
  // what people write stays out of the log
  expect(query.logging).toBe(false);
  expect(count.mock.calls[0][0].logging).toBe(false);
});

it("returns the excerpt and who wrote it, not the whole message", async () => {
  const createdAt = new Date("2026-12-01T12:00:00.000Z");
  count.mockResolvedValue(3);
  findAll.mockImplementation(async query =>
    query.include
      ? [
          {
            id: "a",
            ticketId: 200,
            body: "Segue o Boleto",
            fromMe: false,
            mediaType: "conversation",
            createdAt,
            contact: { name: "Cliente Fictício" }
          },
          {
            id: "b",
            ticketId: 301,
            body: "boleto visto",
            fromMe: true,
            mediaType: "transferNote",
            createdAt,
            contact: { name: "Cliente Fictício" }
          }
        ]
      : []
  );
  await expect(
    SearchMessagesService({ ...request, term: "boleto" })
  ).resolves.toEqual({
    total: 3,
    hasMore: true,
    results: [
      {
        id: "a",
        ticketId: 200,
        createdAt,
        fromMe: false,
        senderName: "Cliente Fictício",
        isNote: false,
        excerpt: { before: "Segue o ", match: "Boleto", after: "" }
      },
      {
        id: "b",
        ticketId: 301,
        createdAt,
        fromMe: true,
        senderName: null,
        isNote: true,
        excerpt: { before: "", match: "boleto", after: " visto" }
      }
    ]
  });
});

describe("the page around a message", () => {
  it("looks for the message inside what the attendant may read", async () => {
    (Message.findOne as jest.Mock).mockResolvedValue(null);
    await expect(
      ListMessagesService({ ...request, around: { id: "x", ticketId: 200 } })
    ).rejects.toMatchObject({ message: "ERR_MESSAGE_NOT_FOUND" });
    const conditions = (Message.findOne as jest.Mock).mock.calls
      .map(([query]) => query.where)
      .find(where => where[Op.and])[Op.and];
    expect(conditions).toContainEqual({ id: "x", ticketId: 200 });
    expect(conditions).toContainEqual({ companyId: 10 });
    expect(conditions).toContainEqual({ ticketId: { [Op.in]: [301, 200] } });
  });
});
