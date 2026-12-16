import { Op } from "sequelize";
import Ticket from "../../models/Ticket";
import TicketTraking from "../../models/TicketTraking";
import {
  recordIncomingWait,
  recordHumanResponse
} from "../../services/MessageServices/FirstHumanResponse";

jest.mock("../../models/Ticket", () => ({
  sequelize: { transaction: fn => fn({}) },
  update: jest.fn().mockResolvedValue([1])
}));
jest.mock("../../models/TicketTraking", () => ({ update: jest.fn() }));
jest.mock("../../utils/logger", () => ({ logger: { warn: jest.fn() } }));

const received = new Date("2026-12-16T10:00:00Z");
const accepted = new Date("2026-12-16T10:01:00Z");
const reply = new Date("2026-12-16T10:10:00Z");
const row = () =>
  ({
    id: 301,
    companyId: 10,
    status: "pending",
    isGroup: false,
    unansweredSince: null,
    update: jest.fn(async function (changes) {
      Object.assign(this, changes);
    })
  }) as unknown as Ticket;

beforeEach(() => jest.clearAllMocks());

it("an automatic welcome after acceptance cannot end the wait; only a manual response does", async () => {
  const ticket = row();
  await recordIncomingWait({
    ticket,
    createdAt: received,
    fromMe: false
  } as never);
  expect(TicketTraking.update).toHaveBeenCalledWith(
    { firstInboundAt: received },
    expect.objectContaining({
      where: expect.objectContaining({
        ticketId: 301,
        companyId: 10,
        firstInboundAt: null
      })
    })
  );
  ticket.status = "open";
  await recordIncomingWait({
    ticket,
    createdAt: accepted,
    fromMe: true
  } as never);
  expect(ticket.unansweredSince).toEqual(received);
  expect(TicketTraking.update).toHaveBeenCalledTimes(1);
  await expect(recordHumanResponse(ticket, reply)).resolves.toBe(true);
  expect(TicketTraking.update).toHaveBeenLastCalledWith(
    { firstHumanResponseAt: reply },
    expect.objectContaining({
      where: expect.objectContaining({
        companyId: 10,
        ticketId: 301,
        firstInboundAt: { [Op.lte]: reply },
        firstHumanResponseAt: null,
        finishedAt: null
      })
    })
  );
  expect(Ticket.update).toHaveBeenCalledWith(
    { unansweredSince: null },
    expect.objectContaining({
      where: expect.objectContaining({
        id: 301,
        companyId: 10,
        unansweredSince: { [Op.lte]: reply }
      })
    })
  );
});

it("excludes reactions, internal notes, pending tickets and groups from first replies", async () => {
  const ticket = row();
  await recordIncomingWait({ ticket, mediaType: "reactionMessage" } as never);
  await recordIncomingWait({ ticket, mediaType: "transferNote" } as never);
  await expect(recordHumanResponse(ticket)).resolves.toBe(false);
  ticket.isGroup = true;
  ticket.status = "open";
  await expect(recordHumanResponse(ticket)).resolves.toBe(false);
  expect(ticket.update).not.toHaveBeenCalled();
  expect(TicketTraking.update).not.toHaveBeenCalled();
});

it("does not turn a sent reply into a send failure if metrics are unavailable", async () => {
  const ticket = row();
  ticket.status = "open";
  (TicketTraking.update as jest.Mock).mockRejectedValueOnce(
    new Error("db failure")
  );
  await expect(recordHumanResponse(ticket, reply)).resolves.toBe(false);
});
