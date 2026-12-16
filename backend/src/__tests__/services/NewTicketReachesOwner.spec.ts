import { Request, Response } from "express";
import * as TicketController from "../../controllers/TicketController";
import { getIO } from "../../libs/socket";
import Contact from "../../models/Contact";
import Queue from "../../models/Queue";
import User from "../../models/User";
import { refreshSocketContextRooms } from "../../services/SocketServices/TicketContextSocketService";
import AuthorizeTicketContextService, {
  loadTicketViewer
} from "../../services/TicketServices/AuthorizeTicketContextService";
import CreateTicketService from "../../services/TicketServices/CreateTicketService";

// Starting a conversation must put it in the list of who started it at once.
// The rooms are the real ones (refreshSocketContextRooms): an attendant is not
// in the "open" room of a queue, so an event sent only there is lost and the
// conversation is missing from "Meus" until the list is loaded again.
jest.mock("../../libs/socket", () => ({ getIO: jest.fn() }));
jest.mock("../../utils/logger", () => ({ logger: { warn: jest.fn() } }));
jest.mock("../../models/Ticket", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Contact", () => ({ findOne: jest.fn() }));
jest.mock("../../models/User", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Queue", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Tag", () => ({}));
jest.mock("../../services/TicketServices/CreateTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/DeleteTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/ListTicketsService", () => jest.fn());
jest.mock("../../services/TicketServices/ShowTicketFromUUIDService", () =>
  jest.fn()
);
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/UpdateTicketService", () => jest.fn());
jest.mock("../../services/TicketServices/ListTicketsServiceKanban", () =>
  jest.fn()
);
jest.mock("../../services/MessageServices/CreateTransferNoteService", () =>
  jest.fn()
);
jest.mock("../../services/MessageServices/AuthorizeMessageContextService", () =>
  jest.fn()
);
jest.mock("../../services/TagServices/SyncTagsService", () => jest.fn());
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn()
}));
jest.mock(
  "../../services/TicketServices/AuthorizeTicketContextService",
  () => ({ __esModule: true, default: jest.fn(), loadTicketViewer: jest.fn() })
);

const companyId = 10;
const queueId = 401;
const ownerId = 101;
const colleagueId = 102;
const adminId = 103;
const event = `company-${companyId}-ticket`;

// A browser with the list of open tickets on screen.
const browser = async (userId: number) => {
  const rooms = new Set([`user-${userId}`]);
  const socket = {
    data: {
      contextActor: { userId, companyId },
      ticketStatuses: ["open", "pending"]
    },
    rooms,
    join: jest.fn(async (room: string) => rooms.add(room)),
    leave: jest.fn(async (room: string) => rooms.delete(room)),
    emit: jest.fn()
  };
  await refreshSocketContextRooms(socket);
  return socket;
};

describe("a conversation started by an attendant", () => {
  const ticket = {
    id: 301,
    companyId,
    queueId,
    userId: ownerId,
    status: "open"
  };
  let sockets: Awaited<ReturnType<typeof browser>>[];
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn()
  } as unknown as Response;

  const start = (userId: number, requesterId = userId) =>
    TicketController.store(
      {
        user: { id: String(requesterId), companyId },
        body: { contactId: 201, userId, queueId }
      } as unknown as Request,
      res
    );

  beforeEach(async () => {
    jest.clearAllMocks();
    (loadTicketViewer as jest.Mock).mockImplementation(async ({ userId }) => ({
      companyId,
      isAdmin: Number(userId) === adminId,
      queueIds: [queueId]
    }));
    (AuthorizeTicketContextService as jest.Mock).mockResolvedValue({});
    (Contact.findOne as jest.Mock).mockResolvedValue({ id: 201 });
    (User.findOne as jest.Mock).mockResolvedValue({ id: ownerId });
    (Queue.findOne as jest.Mock).mockResolvedValue({ id: queueId });
    (CreateTicketService as jest.Mock).mockResolvedValue(ticket);
    sockets = await Promise.all([ownerId, colleagueId, adminId].map(browser));
    (getIO as jest.Mock).mockReturnValue({
      in: (wanted: string | string[]) => ({
        fetchSockets: async () =>
          sockets.filter(socket =>
            [wanted].flat().some(room => socket.rooms.has(room))
          )
      })
    });
  });

  it("enters the open list of the owner without a message or a reload", async () => {
    await start(ownerId);

    const [owner, colleague, admin] = sockets;
    expect(owner.emit).toHaveBeenCalledTimes(1);
    expect(owner.emit).toHaveBeenCalledWith(event, {
      action: "update",
      ticket
    });
    expect(admin.emit).toHaveBeenCalledTimes(1);
    expect(colleague.emit).not.toHaveBeenCalled();
  });

  it("enters the list of the owner when an administrator starts it", async () => {
    await start(ownerId, adminId);

    expect(sockets[0].emit).toHaveBeenCalledWith(event, {
      action: "update",
      ticket
    });
  });

  it("is withheld from an owner who cannot open the conversation", async () => {
    (AuthorizeTicketContextService as jest.Mock).mockImplementation(
      async (_ticketId, actor) => {
        if (Number(actor.userId) === ownerId) throw new Error("denied");
        return {};
      }
    );
    await start(ownerId, adminId);

    expect(sockets[0].emit).not.toHaveBeenCalled();
  });
});
