import Ticket from "../../models/Ticket";
import Contact from "../../models/Contact";
import Queue from "../../models/Queue";
import ShowTicketService from "../../services/TicketServices/ShowTicketService";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import { resolveWalletAssignment } from "../../helpers/WalletRules";
import FindOrCreateTicketService from "../../services/TicketServices/FindOrCreateTicketService";

// Zap Komunick: on a single-queue connection with the external robot on, a
// new ticket of the client starts without the queue, so the robot can take it
// (KOM-538). Without the option, the single queue is set as before.
jest.mock("../../database", () => ({
  __esModule: true,
  default: { transaction: (callback: () => Promise<unknown>) => callback() }
}));
jest.mock("../../models/Ticket", () => ({
  findOne: jest.fn(),
  create: jest.fn()
}));
jest.mock("../../models/User", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Whatsapp", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Queue", () => ({}));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock(
  "../../services/TicketServices/FindOrCreateATicketTrakingService",
  () => jest.fn()
);
jest.mock("../../services/CounterServices/IncrementCounter", () => ({
  incrementCounter: jest.fn()
}));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn()
}));
jest.mock("../../helpers/WalletRules", () => ({
  resolveWalletAssignment: jest.fn()
}));

const findOne = Ticket.findOne as jest.Mock;
const create = Ticket.create as jest.Mock;
const show = ShowTicketService as jest.Mock;

const contact = { id: 77, companyId: 2, walletUserId: null } as Contact;
const onlyQueue = 34;
let stored: Record<number, Record<string, unknown>>;

const stale = () => {
  const ticket = {
    id: 55,
    status: "pending",
    queueId: 99,
    userId: null,
    companyId: 2,
    update: jest.fn(async patch => Object.assign(ticket, patch))
  };
  stored[55] = ticket;
  return ticket;
};

beforeEach(() => {
  stored = {};
  (GetCompanySetting as jest.Mock).mockResolvedValue("0");
  (resolveWalletAssignment as jest.Mock).mockReturnValue(null);
  show.mockImplementation(async id => ({ ...stored[id] }));
  create.mockImplementation(async data => {
    stored[900] = { id: 900, ...data };
    return stored[900];
  });
});

describe("new ticket of a client on a single-queue connection", () => {
  it("gets the only queue and starts it, as before, without the option", async () => {
    findOne.mockResolvedValue(null);

    const result = await FindOrCreateTicketService(contact, 13, 2, {
      incrementUnread: true,
      inboundQueueIds: [onlyQueue]
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending", queueId: onlyQueue })
    );
    expect(result.startInboundQueue).toBe(true);
  });

  it("starts without a queue when the robot takes it", async () => {
    findOne.mockResolvedValue(null);

    const result = await FindOrCreateTicketService(contact, 13, 2, {
      incrementUnread: true,
      inboundQueueIds: [onlyQueue],
      skipSingleQueue: true
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "pending",
        queueId: null,
        userId: null
      })
    );
    expect(result).toMatchObject({
      justCreated: true,
      startInboundQueue: false
    });
  });

  it("keeps a queue given by the channel, such as the out-of-hours one", async () => {
    findOne.mockResolvedValue(null);

    await FindOrCreateTicketService(contact, 13, 2, {
      incrementUnread: true,
      inboundQueueIds: [onlyQueue],
      skipSingleQueue: true,
      queue: { id: onlyQueue } as Queue
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ queueId: onlyQueue })
    );
  });
});

describe("active ticket left in a queue the connection no longer has", () => {
  it("moves to the only queue without the option, as before", async () => {
    const ticket = stale();
    findOne.mockResolvedValueOnce(ticket);

    const result = await FindOrCreateTicketService(contact, 13, 2, {
      inboundQueueIds: [onlyQueue]
    });

    expect(ticket.queueId).toBe(onlyQueue);
    expect(result).toMatchObject({
      queueRepaired: true,
      startInboundQueue: true
    });
  });

  it("loses the stale queue and waits for the robot when the robot takes it", async () => {
    const ticket = stale();
    findOne.mockResolvedValueOnce(ticket);

    const result = await FindOrCreateTicketService(contact, 13, 2, {
      inboundQueueIds: [onlyQueue],
      skipSingleQueue: true
    });

    expect(ticket).toMatchObject({ queueId: null, status: "pending" });
    expect(result).toMatchObject({
      queueRepaired: true,
      startInboundQueue: false
    });
  });
});
