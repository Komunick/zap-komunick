import { Readable } from "stream";
import UserRating from "../../models/UserRating";
import TicketTraking from "../../models/TicketTraking";
import { downloadContentFromMessage } from "libzapitu-rf";
import SendWhatsAppMessage from "../../services/WbotServices/SendWhatsAppMessage";
import { Op } from "sequelize";
import { getIO } from "../../libs/socket";
import { Session } from "../../libs/wbot";
import { checkCompanyCompliant } from "../../helpers/CheckCompanyCompliant";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import { readGeneralTriageQueueId } from "../../helpers/GeneralTriage";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import Contact from "../../models/Contact";
import Message from "../../models/Message";
import Queue from "../../models/Queue";
import Ticket from "../../models/Ticket";
import User from "../../models/User";
import Whatsapp from "../../models/Whatsapp";
import VerifyCurrentSchedule from "../../services/CompanyService/VerifyCurrentSchedule";
import { revokeTicketContextRooms } from "../../services/SocketServices/TicketContextSocketService";
import UpdateTicketService, {
  websocketUpdateTicket
} from "../../services/TicketServices/UpdateTicketService";
import Campaign from "../../models/Campaign";
import CampaignShipping from "../../models/CampaignShipping";
import { campaignQueue } from "../../queues/campaign";
import {
  handleMessage,
  wbotMessageListener
} from "../../services/WbotServices/wbotMessageListener";
import {
  assignGeneralTriageDestination,
  claimGeneralTriageMenu,
  startGeneralTriageWait
} from "../../services/WbotServices/GeneralTriageRouting";
import { verifyContact } from "../../services/WbotServices/verifyContact";
import ShowWhatsAppService from "../../services/WhatsappService/ShowWhatsAppService";

jest.mock("libzapitu-rf", () => ({
  downloadContentFromMessage: jest.fn(),
  WAMessageStatus: { ERROR: 0 },
  WAMessageStubType: {
    REVOKE: 1,
    E2E_DEVICE_CHANGED: 2,
    E2E_IDENTITY_CHANGED: 3,
    CIPHERTEXT: 4
  },
  getContentType: value => Object.keys(value)[0],
  extractMessageContent: value => value
}));
jest.mock("../../database", () => ({
  transaction: (callback: () => Promise<unknown>) => callback()
}));
jest.mock("../../libs/socket", () => ({ getIO: jest.fn() }));
jest.mock("../../models/Contact", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Message", () => ({
  findOne: jest.fn(),
  findAll: jest.fn(),
  update: jest.fn(),
  findOrCreate: jest.fn()
}));
jest.mock("../../models/Ticket", () => ({
  increment: jest.fn(),
  update: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn()
}));
jest.mock("../../models/User", () => ({
  findOne: jest.fn(),
  findByPk: jest.fn()
}));
jest.mock("../../models/Whatsapp", () => ({
  findOne: jest.fn(),
  findByPk: jest.fn()
}));
jest.mock("../../models/UserRating", () => ({ create: jest.fn() }));
jest.mock("../../models/TicketTraking", () => ({
  findOne: jest.fn(),
  update: jest.fn().mockResolvedValue([1])
}));
jest.mock("../../helpers/saveMediaFile", () =>
  jest.fn().mockResolvedValue("test/media")
);
jest.mock("../../helpers/Debounce", () => ({ debounce: () => jest.fn() }));
jest.mock("../../helpers/CheckSettings", () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue("15"),
  GetCompanySetting: jest.fn()
}));
jest.mock("../../helpers/GeneralTriage", () => ({
  readGeneralTriageQueueId: jest.fn()
}));
jest.mock("../../helpers/CheckCompanyCompliant", () => ({
  checkCompanyCompliant: jest.fn().mockResolvedValue(true)
}));
jest.mock("../../helpers/Mustache", () => (body: string) => body);
jest.mock("../../helpers/GetTicketWbot", () => jest.fn());
jest.mock("../../helpers/transcriber", () => ({}));
jest.mock("../../queues/campaign", () => ({
  campaignQueue: { add: jest.fn() }
}));
jest.mock("../../services/CampaignService/CampaignDelivery", () => ({
  publishCampaignProgress: jest.fn().mockResolvedValue(undefined),
  recordCampaignReceipt: jest.fn()
}));
jest.mock("../../models/Campaign", () => ({ findAll: jest.fn() }));
jest.mock("../../models/CampaignShipping", () => ({
  findAll: jest.fn(),
  update: jest.fn()
}));
jest.mock("../../services/CompanyService/VerifyCurrentSchedule", () =>
  jest.fn()
);
jest.mock("../../services/CounterServices/IncrementCounter", () => ({
  incrementCounter: jest.fn()
}));
jest.mock("../../services/CredentialServices/CredentialService", () => ({}));
jest.mock(
  "../../services/TicketServices/FindOrCreateATicketTrakingService",
  () => jest.fn()
);
jest.mock("../../services/TicketServices/UpdateTicketService", () => ({
  __esModule: true,
  default: jest.fn(),
  websocketUpdateTicket: jest.fn()
}));
jest.mock("../../services/TranslationServices/i18nService", () => ({
  _t: (key: string) => key
}));
jest.mock("../../services/WbotServices/SendWhatsAppMedia", () => ({}));
jest.mock("../../services/WbotServices/GeneralTriageRouting", () => ({
  assignGeneralTriageDestination: jest.fn(),
  claimGeneralTriageMenu: jest.fn(),
  startGeneralTriageWait: jest.fn()
}));
jest.mock("../../helpers/WhatsAppProxyAgent", () => ({
  getWhatsAppMediaDownloadOptions: () => ({})
}));
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: () => "000@s.whatsapp.net"
}));
jest.mock("../../services/WbotServices/verifyContact", () => ({
  verifyContact: jest.fn()
}));
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);

const companyId = 10;
const contactId = 201;
const oldQueueId = 41;
const incomingQueueId = 42;
const whatsappId = 501;
const otherWhatsappId = 502;
const oldOwnerId = 101;
const newOwnerId = 102;
const queue = {
  id: incomingQueueId,
  companyId,
  name: "Fila ficticia",
  greetingMessage: "Saudacao ficticia do canal recebido",
  mediaPath: null,
  options: []
};
const socket = {
  id: whatsappId,
  sendMessage: jest.fn().mockResolvedValue({
    key: { id: "greeting-fixture", fromMe: true },
    message: { conversation: queue.greetingMessage }
  })
} as unknown as Session;

type FixtureRow = Record<string, unknown> & {
  update: jest.Mock;
  reload: jest.Mock;
  increment: jest.Mock;
};

const row = (fields: Record<string, unknown>): FixtureRow => {
  const record = {
    ...fields,
    update: jest.fn(async patch => Object.assign(record, patch)),
    reload: jest.fn(async () => record),
    increment: jest.fn(async name => {
      record[name] = Number(record[name] || 0) + 1;
      return record;
    })
  };
  return record;
};

const subscriber = (userId: number, queueId: number) => {
  const rooms = new Set(["301", `queue-${queueId}-notification`]);
  return {
    rooms,
    data: { contextActor: { userId, companyId } },
    emit: jest.fn(),
    leave: jest.fn(async room => rooms.delete(room))
  };
};

const receive = (quotedId?: string, text = "Mensagem ficticia") =>
  handleMessage(
    {
      key: { id: "inbound-fixture", remoteJid: "000@s.whatsapp.net" },
      message: quotedId
        ? {
            extendedTextMessage: {
              text: "Mensagem ficticia",
              contextInfo: {
                stanzaId: quotedId,
                participant: "000@s.whatsapp.net",
                quotedMessage: { conversation: "Citacao ficticia" }
              }
            }
          }
        : { conversation: text }
    },
    socket,
    companyId
  );

let tickets: FixtureRow[];
let messages: Map<string, FixtureRow>;
let contact: FixtureRow;
let oldSubscriber: ReturnType<typeof subscriber>;
let newSubscriber: ReturnType<typeof subscriber>;

const expectInboundPublishedAfterTicketUpdate = () => {
  const inboundPublish = newSubscriber.emit.mock.calls.findIndex(
    ([, payload]) => payload.message?.id === "inbound-fixture"
  );
  expect(inboundPublish).toBeGreaterThanOrEqual(0);
  expect(
    newSubscriber.emit.mock.invocationCallOrder[inboundPublish]
  ).toBeGreaterThan(
    (UpdateTicketService as jest.Mock).mock.invocationCallOrder[0]
  );
};

const ticketFixture = (fields: Record<string, unknown> = {}) =>
  row({
    id: 301,
    contactId,
    companyId,
    queueId: oldQueueId,
    status: "open",
    channel: "whatsapp",
    userId: oldOwnerId,
    whatsappId,
    chatbot: true,
    queueOptionId: 99,
    ...fields
  });

beforeEach(() => {
  (readGeneralTriageQueueId as jest.Mock).mockResolvedValue(null);
  (checkCompanyCompliant as jest.Mock).mockResolvedValue(true);
  contact = row({ id: contactId, companyId, disableBot: false });
  const otherChannel = ticketFixture({ id: 302, whatsappId: otherWhatsappId });
  tickets = [ticketFixture(), otherChannel];
  messages = new Map([
    ["historical-fixture", row({ ticketId: 301, queueId: oldQueueId })]
  ]);
  oldSubscriber = subscriber(oldOwnerId, oldQueueId);
  newSubscriber = subscriber(newOwnerId, incomingQueueId);

  const viewers = [oldSubscriber, newSubscriber];
  const io = {
    in: (rooms: string | string[]) => ({
      fetchSockets: async () =>
        viewers.filter(viewer =>
          [rooms].flat().some(room => viewer.rooms.has(room))
        )
    }),
    to: () => ({ emit: jest.fn() })
  };
  (getIO as jest.Mock).mockReturnValue(io);
  (GetTicketWbot as jest.Mock).mockResolvedValue(socket);
  (websocketUpdateTicket as jest.Mock).mockImplementation(async ticket => {
    await revokeTicketContextRooms(getIO(), ticket.id);
  });
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_, key, fallback) => (key === "autoReopenTimeout" ? "10" : fallback)
  );
  (verifyContact as jest.Mock).mockResolvedValue(contact);
  (Contact.findOne as jest.Mock).mockResolvedValue(contact);
  (ShowWhatsAppService as jest.Mock).mockResolvedValue({
    id: whatsappId,
    companyId,
    queues: [queue]
  });
  (Whatsapp.findOne as jest.Mock).mockResolvedValue({ id: whatsappId });
  (User.findOne as jest.Mock).mockImplementation(async ({ where }) =>
    where.companyId === companyId
      ? {
          id: where.id,
          companyId,
          profile: "user",
          queues: [
            {
              id: where.id === oldOwnerId ? oldQueueId : incomingQueueId,
              companyId
            }
          ]
        }
      : null
  );
  (Ticket.findOne as jest.Mock).mockImplementation(
    async ({ where, include }) => {
      const ticket = tickets.find(candidate =>
        Object.entries(where).every(([name, value]) =>
          name === "status" && value?.[Op.or]
            ? value[Op.or].includes(candidate.status)
            : name === "updatedAt" || candidate[name] === value
        )
      );
      if (ticket && include) {
        Object.assign(ticket, {
          contact,
          queue: ticket.queueId ? { id: ticket.queueId } : null,
          user: ticket.userId ? { id: ticket.userId, socketSessions: [] } : null
        });
      }
      return ticket;
    }
  );
  (Ticket.create as jest.Mock).mockImplementation(async data => {
    const ticket = ticketFixture({ id: 303, ...data });
    tickets.push(ticket);
    return ticket;
  });
  (Ticket.increment as jest.Mock).mockImplementation(async (name, { where }) =>
    tickets
      .find(t => t.id === where.id && t.companyId === where.companyId)
      .increment(name)
  );
  (Ticket.update as jest.Mock).mockImplementation(async (patch, { where }) =>
    tickets
      .find(t => t.id === where.id && t.companyId === where.companyId)
      .update(patch)
  );
  (Message.findOrCreate as jest.Mock).mockImplementation(
    async ({ defaults: data }) => {
      if (messages.has(data.id)) return [messages.get(data.id), false];
      const ticket = tickets.find(candidate => candidate.id === data.ticketId);
      messages.set(data.id, row({ queueId: null, ...data, ticket }));
      return [messages.get(data.id), true];
    }
  );
  (Message.findOne as jest.Mock).mockImplementation(async ({ where }) => {
    const ids =
      typeof where.id === "string" ? [where.id] : where.id?.[Op.or] || [];
    return ids
      .map(id => messages.get(id))
      .find(
        message =>
          message &&
          (where.companyId === undefined ||
            where.companyId === message.companyId) &&
          (where.ticketId === undefined || where.ticketId === message.ticketId)
      );
  });
  (Message.findAll as jest.Mock).mockImplementation(async ({ where }) => {
    const message = messages.get(where.id);
    return message && message.companyId === where.companyId ? [message] : [];
  });
  (UpdateTicketService as jest.Mock).mockImplementation(
    async ({ ticketId, ticketData }) => {
      const ticket = tickets.find(candidate => candidate.id === ticketId);
      await ticket.update(ticketData);
      ticket.queue = ticket.queueId ? { id: ticket.queueId } : null;
      return { ticket };
    }
  );
});

it.each(["open", "closed"])(
  "routes a new inbound message on a legacy %s ticket before persistence",
  async status => {
    tickets[0].status = status;
    await receive();

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 301,
      queueId: incomingQueueId
    });
    expect(messages.get("historical-fixture")).toMatchObject({
      queueId: oldQueueId
    });
    expect(tickets[0]).toMatchObject({
      id: 301,
      whatsappId,
      queueId: incomingQueueId,
      userId: null,
      status: "pending",
      queueOptionId: null
    });
    expect(tickets[1]).toMatchObject({
      id: 302,
      whatsappId: otherWhatsappId,
      queueId: oldQueueId
    });
    expect(Ticket.create).not.toHaveBeenCalled();
    expect(oldSubscriber.leave).toHaveBeenCalledWith("301");
    expect(oldSubscriber.emit.mock.calls).toEqual([
      [
        `company-${companyId}-ticket`,
        { action: "removeFromList", ticketId: 301 }
      ]
    ]);
    expect(newSubscriber.emit).toHaveBeenCalledWith(
      `company-${companyId}-appMessage`,
      expect.objectContaining({
        message: expect.objectContaining({ id: "inbound-fixture" })
      })
    );
  }
);

it("keeps a correctly routed active ticket and its authorized owner", async () => {
  Object.assign(tickets[0], {
    queueId: incomingQueueId,
    userId: newOwnerId,
    chatbot: false,
    queueOptionId: null
  });
  await receive();

  expect(messages.get("inbound-fixture")).toMatchObject({
    ticketId: 301,
    queueId: incomingQueueId
  });
  expect(tickets[0]).toMatchObject({
    status: "open",
    userId: newOwnerId,
    whatsappId
  });
  expect(websocketUpdateTicket).not.toHaveBeenCalled();
  expect(socket.sendMessage).not.toHaveBeenCalled();
});

it("keeps an authorized owner and active status when repairing the legacy queue", async () => {
  tickets[0].userId = newOwnerId;
  await receive();

  expect(tickets[0]).toMatchObject({
    status: "open",
    userId: newOwnerId,
    queueId: incomingQueueId,
    queueOptionId: null,
    chatbot: false,
    whatsappId
  });
  expect(socket.sendMessage).not.toHaveBeenCalled();
});

it.each([
  { queues: [], menus: 0 },
  { queues: [queue, { ...queue, id: 43, name: "Outra fila" }], menus: 1 }
])(
  "clears an invalid route without guessing when there is no unique linked queue",
  async ({ queues, menus }) => {
    (ShowWhatsAppService as jest.Mock).mockResolvedValue({
      id: whatsappId,
      companyId,
      greetingMessage: "Escolha uma fila",
      queues
    });
    await receive();

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 301,
      queueId: null
    });
    expect(tickets[0]).toMatchObject({
      status: "pending",
      queueId: null,
      userId: null,
      queueOptionId: null,
      whatsappId
    });
    expect(socket.sendMessage).toHaveBeenCalledTimes(menus);
    expect(oldSubscriber.leave).toHaveBeenCalledWith("301");
  }
);

it("stores the first inbound message in the only linked queue and starts its greeting", async () => {
  tickets = [tickets[1]];
  await receive();

  expect(messages.get("inbound-fixture")).toMatchObject({
    ticketId: 303,
    queueId: incomingQueueId
  });
  expect(tickets[1]).toMatchObject({
    id: 303,
    queueId: incomingQueueId,
    whatsappId
  });
  expect(socket.sendMessage).toHaveBeenCalledTimes(1);
  expect(socket.sendMessage).toHaveBeenCalledWith("000@s.whatsapp.net", {
    text: queue.greetingMessage
  });
  expectInboundPublishedAfterTicketUpdate();
});

it("stores the first inbound message without sending an hours reply for an unpaid company", async () => {
  tickets = [tickets[1]];
  (checkCompanyCompliant as jest.Mock).mockResolvedValue(false);
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_, key, fallback) => (key === "scheduleType" ? "queue" : fallback)
  );
  (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({ inActivity: false });
  const findQueue = jest.spyOn(Queue, "findOne").mockResolvedValue({
    ...queue,
    outOfHoursMessage: "Fora do expediente ficticio"
  } as unknown as Queue);

  jest.useFakeTimers();
  try {
    await receive();

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 303,
      queueId: incomingQueueId
    });
    expect(socket.sendMessage).not.toHaveBeenCalled();
    expect(VerifyCurrentSchedule).not.toHaveBeenCalled();
  } finally {
    findQueue.mockRestore();
    jest.useRealTimers();
  }
});

it("publishes the assigned first inbound message after handling company hours", async () => {
  tickets = [tickets[1]];
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_, key, fallback) => (key === "scheduleType" ? "company" : fallback)
  );
  (VerifyCurrentSchedule as jest.Mock).mockResolvedValue({ inActivity: false });
  (ShowWhatsAppService as jest.Mock).mockResolvedValue({
    id: whatsappId,
    companyId,
    queues: [queue],
    outOfHoursMessage: "Fora do expediente ficticio"
  });
  const findQueue = jest
    .spyOn(Queue, "findByPk")
    .mockResolvedValue(queue as unknown as Queue);

  jest.useFakeTimers();
  try {
    await receive();

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 303,
      queueId: incomingQueueId
    });
    expect(socket.sendMessage).toHaveBeenCalledTimes(1);
    expect(socket.sendMessage).toHaveBeenCalledWith("000@s.whatsapp.net", {
      text: "Fora do expediente ficticio"
    });
    expectInboundPublishedAfterTicketUpdate();
  } finally {
    findQueue.mockRestore();
    jest.useRealTimers();
  }
});

it("does not hand a routed inbound ticket to a wallet owner without a matching queue", async () => {
  tickets = [tickets[1]];
  contact.walletUserId = oldOwnerId;
  (GetCompanySetting as jest.Mock).mockImplementation(
    async (_, key, fallback) =>
      key === "walletAutoAssign" ? "enabled" : fallback
  );
  (User.findByPk as jest.Mock).mockResolvedValue({
    id: oldOwnerId,
    companyId,
    queues: []
  });
  (Whatsapp.findOne as jest.Mock).mockResolvedValue({
    id: whatsappId,
    queues: [queue]
  });
  await receive();

  expect(tickets[1]).toMatchObject({
    id: 303,
    queueId: incomingQueueId,
    whatsappId,
    userId: null
  });
  expect(messages.get("inbound-fixture")).toMatchObject({
    ticketId: 303,
    queueId: incomingQueueId
  });
});

describe("shared general triage", () => {
  const generalQueue = {
    ...queue,
    id: 43,
    name: "Atendimento geral"
  };

  beforeEach(() => {
    Object.assign(tickets[0], {
      status: "pending",
      isGroup: false,
      queueId: null,
      userId: null,
      chatbot: false,
      queueOptionId: null
    });
    (ShowWhatsAppService as jest.Mock).mockResolvedValue({
      id: whatsappId,
      companyId,
      greetingMessage: "Escolha uma fila",
      queues: [queue, generalQueue]
    });
    (readGeneralTriageQueueId as jest.Mock).mockResolvedValue(generalQueue.id);
    (startGeneralTriageWait as jest.Mock).mockResolvedValue(true);
    (claimGeneralTriageMenu as jest.Mock).mockResolvedValue(true);
    (assignGeneralTriageDestination as jest.Mock).mockImplementation(
      async (ticket, destination) => {
        await ticket.update({
          queueId: destination.id,
          chatbot: destination.chatbot
        });
        ticket.queue = { id: destination.id };
        return ticket;
      }
    );
  });

  it("shows the general queue in the menu and starts the timeout for free text", async () => {
    await receive();

    expect(startGeneralTriageWait).toHaveBeenCalledWith(tickets[0], true);
    expect(socket.sendMessage).toHaveBeenCalledTimes(1);
    expect(socket.sendMessage).toHaveBeenCalledWith("000@s.whatsapp.net", {
      text: expect.stringContaining("*[ 2 ]* - Atendimento geral")
    });
    expect(assignGeneralTriageDestination).not.toHaveBeenCalled();
  });

  it("does not repeat the menu for more free text while the customer still has not chosen", async () => {
    (claimGeneralTriageMenu as jest.Mock).mockResolvedValue(false);

    await receive();

    expect(startGeneralTriageWait).toHaveBeenCalledWith(tickets[0], true);
    expect(claimGeneralTriageMenu).toHaveBeenCalledWith(tickets[0]);
    expect(socket.sendMessage).not.toHaveBeenCalled();
    expect(assignGeneralTriageDestination).not.toHaveBeenCalled();
  });

  it.each(["geral", "2"])(
    "routes the explicit %s option without another WhatsApp message",
    async choice => {
      await receive(undefined, choice);

      expect(assignGeneralTriageDestination).toHaveBeenCalledWith(tickets[0], {
        id: generalQueue.id,
        chatbot: false,
        isGeneral: true
      });
      expect(socket.sendMessage).not.toHaveBeenCalled();
      expect(startGeneralTriageWait).not.toHaveBeenCalled();
    }
  );

  it("retains numbered sector selection and the existing sector greeting", async () => {
    await receive(undefined, "1");

    expect(assignGeneralTriageDestination).toHaveBeenCalledWith(tickets[0], {
      id: queue.id,
      chatbot: false,
      isGeneral: false
    });
    expect(socket.sendMessage).toHaveBeenCalledWith("000@s.whatsapp.net", {
      text: queue.greetingMessage
    });
    expect(startGeneralTriageWait).not.toHaveBeenCalled();
  });
});

describe("quoted inbound context", () => {
  const quoteId = "original-quote-fixture";

  beforeEach(() => {
    Object.assign(tickets[0], {
      queueId: incomingQueueId,
      userId: newOwnerId,
      chatbot: false,
      queueOptionId: null
    });
  });

  const storeOriginalQuote = (channelId: number, ticketId: number) => {
    const originalTicket = ticketFixture({
      id: ticketId,
      whatsappId: channelId,
      status: "closed"
    });
    tickets.push(originalTicket);
    const original = row({
      id: quoteId,
      ticketId,
      companyId,
      queueId: oldQueueId,
      ticket: originalTicket
    });
    messages.set(quoteId, original);
    return original;
  };

  it("references the original quote without copying its other queue's text into the current ticket", async () => {
    storeOriginalQuote(whatsappId, 304);
    await receive(quoteId);

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 301,
      quotedMsgId: quoteId
    });
    expect(messages.get(quoteId)).toMatchObject({
      ticketId: 304,
      queueId: oldQueueId
    });
    expect(messages.has(`${quoteId}-301`)).toBe(false);
  });

  it("omits a known quote from a different WhatsApp without copying it", async () => {
    storeOriginalQuote(otherWhatsappId, 304);
    await receive(quoteId);

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 301,
      quotedMsgId: undefined
    });
    expect(messages.has(`${quoteId}-301`)).toBe(false);
  });

  it("omits an ambiguous known original rather than selecting an arbitrary ticket", async () => {
    const original = storeOriginalQuote(whatsappId, 304);
    const duplicate = storeOriginalQuote(whatsappId, 305);
    (Message.findAll as jest.Mock).mockResolvedValueOnce([original, duplicate]);
    await receive(quoteId);

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 301,
      quotedMsgId: undefined
    });
    expect(messages.has(`${quoteId}-301`)).toBe(false);
  });

  it("keeps the quoted context for an original genuinely unknown to the company", async () => {
    await receive(quoteId);

    expect(messages.get("inbound-fixture")).toMatchObject({
      ticketId: 301,
      quotedMsgId: `${quoteId}-301`
    });
    expect(messages.get(`${quoteId}-301`)).toMatchObject({
      ticketId: 301,
      queueId: incomingQueueId
    });
  });
});

const listeners: Record<string, (event: unknown) => Promise<void>> = {};
const deliver = (message: object, timestamp?: number) =>
  listeners["messages.upsert"]({
    type: "notify",
    messages: [
      {
        key: {
          id: "inbound-fixture",
          remoteJid: "000@s.whatsapp.net",
          fromMe: false
        },
        message,
        messageTimestamp: timestamp
      }
    ]
  });
describe("campaign replies", () => {
  const request = {
    id: 123,
    campaignId: 98,
    number: "000",
    confirmationRequestedAt: new Date(200000),
    confirmation: null
  };
  beforeEach(async () => {
    Object.assign(tickets[0], {
      queueId: incomingQueueId,
      userId: newOwnerId,
      chatbot: false,
      queueOptionId: null,
      unreadMessages: 0
    });
    Object.assign(socket, {
      ev: {
        on: (type: string, cb: (e: unknown) => Promise<void>) => {
          listeners[type] = cb;
        }
      },
      sendReceipts: jest.fn(),
      readMessages: jest.fn()
    });
    await wbotMessageListener(socket, companyId);
    (Campaign.findAll as jest.Mock).mockResolvedValue([{ id: 98 }]);
    (CampaignShipping.findAll as jest.Mock).mockResolvedValue([request]);
    (CampaignShipping.update as jest.Mock).mockResolvedValue([1]);
  });
  it.each([
    "sim",
    "não",
    "ajuda",
    "preciso de suporte, não me enviem mensagens"
  ])("keeps %s on a different channel", async text => {
    (Campaign.findAll as jest.Mock).mockImplementation(async ({ where }) =>
      where.whatsappId === otherWhatsappId || !where.whatsappId
        ? [{ id: 98 }]
        : []
    );
    await deliver({ conversation: text });
    expect(messages.get("inbound-fixture")).toMatchObject({ body: text });
    expect(CampaignShipping.update).not.toHaveBeenCalled();
    expect(campaignQueue.add).not.toHaveBeenCalled();
  });
  it("claims an explicit reply once and only for this channel and destination", async () => {
    await deliver({ extendedTextMessage: { text: " Sim " } }, 210);
    expect(Campaign.findAll).toHaveBeenCalledWith({
      where: {
        companyId,
        whatsappId,
        status: "EM_ANDAMENTO",
        confirmation: true
      }
    });
    expect(CampaignShipping.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          campaignId: { [Op.in]: [98] },
          number: { [Op.in]: ["000"] },
          confirmation: null,
          deliveredAt: null
        })
      })
    );
    expect(CampaignShipping.update).toHaveBeenCalledWith(
      expect.objectContaining({ confirmation: true }),
      { where: expect.objectContaining({ id: 123, confirmation: null }) }
    );
    expect(campaignQueue.add).toHaveBeenCalledTimes(1);
    expect(messages.has("inbound-fixture")).toBe(false);
  });
  it("keeps a reply to an unrelated message in the conversation", async () => {
    await deliver(
      {
        extendedTextMessage: {
          text: "sim",
          contextInfo: { stanzaId: "other-message" }
        }
      },
      210
    );
    expect(messages.get("inbound-fixture")).toMatchObject({ body: "sim" });
    expect(campaignQueue.add).not.toHaveBeenCalled();
  });
  it("records a refusal without dispatching", async () => {
    await deliver({ conversation: "Não" }, 210);
    expect(CampaignShipping.update).toHaveBeenCalledWith(
      { confirmation: false, confirmedAt: null },
      expect.anything()
    );
    expect(campaignQueue.add).not.toHaveBeenCalled();
  });
  it.each([
    ["sim", 190, 1],
    ["SIM", 211, 2],
    ["ajuda", 211, 1],
    ["não enviar", 211, 1]
  ])("keeps %s when old, ambiguous or unrelated", async (text, at, count) => {
    (CampaignShipping.findAll as jest.Mock).mockResolvedValue(
      new Array(count).fill(request)
    );
    await deliver({ conversation: text }, at);
    expect(messages.get("inbound-fixture")).toMatchObject({ body: text });
    expect(campaignQueue.add).not.toHaveBeenCalled();
  });
});

it.each([true, false])(
  "counts and emits a WhatsApp id once, concurrent=%s",
  async concurrent => {
    Object.assign(tickets[0], {
      queueId: incomingQueueId,
      userId: newOwnerId,
      chatbot: false,
      queueOptionId: null,
      unreadMessages: 0
    });
    if (concurrent) await Promise.all([receive(), receive()]);
    else {
      await receive();
      Object.assign(messages.get("inbound-fixture"), {
        ack: 4,
        read: true,
        body: "edited"
      });
      await receive();
      expect(messages.get("inbound-fixture")).toMatchObject({
        ack: 4,
        read: true,
        body: "edited"
      });
    }
    expect(tickets[0].unreadMessages).toBe(1);
    expect(Ticket.increment).toHaveBeenCalledTimes(1);
    expect(
      newSubscriber.emit.mock.calls.filter(
        ([, payload]) =>
          payload.message?.id === "inbound-fixture" &&
          payload.action === "create"
      )
    ).toHaveLength(1);
  }
);

describe("optional link previews", () => {
  const text = "Pedido https://example.invalid";
  const content = {
    extendedTextMessage: {
      text,
      thumbnailDirectPath: "/preview",
      mediaKey: new Uint8Array(32)
    }
  };
  beforeEach(() => {
    Object.assign(tickets[0], {
      queueId: incomingQueueId,
      userId: newOwnerId,
      chatbot: false,
      queueOptionId: null,
      unreadMessages: 0,
      contact
    });
    (downloadContentFromMessage as jest.Mock).mockRejectedValue(
      new Error("preview failed")
    );
  });
  it("keeps inbound text and one unread even if the preview fails and the id repeats", async () => {
    const message = {
      key: {
        id: "test-preview",
        remoteJid: "000@s.whatsapp.net",
        fromMe: false
      },
      message: content
    };
    await handleMessage(message, socket, companyId);
    await handleMessage(message, socket, companyId);
    expect(messages.get("test-preview")).toMatchObject({
      body: text,
      fromMe: false
    });
    expect(tickets[0].unreadMessages).toBe(1);
    expect(downloadContentFromMessage).toHaveBeenCalledTimes(1);
  });
  it("accepts one successful send and saves the external id before trying the preview", async () => {
    (Whatsapp.findByPk as jest.Mock).mockResolvedValue({
      id: whatsappId,
      status: "CONNECTED"
    });
    Object.assign(socket, { cacheMessage: jest.fn() });
    const outgoing = {
      key: { id: "external", remoteJid: "000@s.whatsapp.net", fromMe: true },
      message: content
    };
    (socket.sendMessage as jest.Mock).mockResolvedValueOnce(outgoing);
    await expect(
      SendWhatsAppMessage({
        body: text,
        ticket: tickets[0] as unknown as Ticket
      })
    ).resolves.toEqual(outgoing);
    expect(socket.sendMessage).toHaveBeenCalledTimes(1);
    expect(socket.cacheMessage).toHaveBeenCalledWith(outgoing);
    expect(messages.get("external")).toMatchObject({
      body: text,
      fromMe: true
    });
    expect(downloadContentFromMessage).toHaveBeenCalledTimes(1);
    expect(
      (downloadContentFromMessage as jest.Mock).mock.invocationCallOrder[0]
    ).toBeGreaterThan(
      (Message.findOrCreate as jest.Mock).mock.invocationCallOrder[0]
    );
  });
});

describe("pending rating", () => {
  let tracking: FixtureRow;
  beforeEach(() => {
    Object.assign(tickets[0], {
      queueId: incomingQueueId,
      userId: newOwnerId,
      chatbot: false,
      queueOptionId: null,
      unreadMessages: 0,
      status: "closed",
      contact
    });
    tracking = row({
      ticket: tickets[0],
      companyId,
      ticketId: 301,
      userId: newOwnerId,
      ratingAt: new Date()
    });
    (TicketTraking.findOne as jest.Mock).mockResolvedValue(tracking);
    (GetCompanySetting as jest.Mock).mockImplementation(
      async (_, key, fallback) =>
        key === "userRating"
          ? "enabled"
          : key === "autoReopenTimeout"
            ? "10"
            : fallback
    );
    (downloadContentFromMessage as jest.Mock).mockImplementation(async () =>
      Readable.from([Buffer.from("test")])
    );
  });
  const respond = (message: object) =>
    handleMessage(
      {
        key: { id: "reply", remoteJid: "000@s.whatsapp.net", fromMe: false },
        message
      },
      socket,
      companyId
    );
  it.each([
    { imageMessage: { mimetype: "image/jpeg" } },
    { imageMessage: { mimetype: "image/jpeg", caption: "1" } },
    { audioMessage: { mimetype: "audio/ogg" } },
    { conversation: "ajuda" },
    { conversation: "0" },
    { conversation: "8" },
    { conversation: "1.5" }
  ])("saves %j as a normal inbound message", async message => {
    await respond(message);
    expect(UserRating.create).not.toHaveBeenCalled();
    expect(tracking.expired).toBe(true);
    expect(messages.get("reply")).toMatchObject({
      ticketId: 301,
      fromMe: false
    });
  });
  it.each([1, 2, 3, 4, 5])("accepts a single %i as rating", async rate => {
    await respond({ extendedTextMessage: { text: " " + rate + " " } });
    expect(UserRating.create).toHaveBeenCalledWith(
      expect.objectContaining({ rate })
    );
    expect(tracking.rated).toBe(true);
    expect(messages.has("reply")).toBe(false);
  });
  it("reopens with !", async () => {
    await respond({ conversation: "!" });
    expect(tracking.ratingAt).toBeNull();
    expect(tickets[0].status).toBe("open");
    expect(UserRating.create).not.toHaveBeenCalled();
  });
});

describe("delivery progress", () => {
  const receipt = (status: number) =>
    listeners["messages.update"]([
      { key: { id: "outbound", fromMe: true }, update: { status } }
    ]);
  let persisted: number;
  beforeEach(async () => {
    persisted = 1;
    Object.assign(socket, {
      ev: {
        on: (type: string, cb: (e: unknown) => Promise<void>) => {
          listeners[type] = cb;
        }
      }
    });
    await wbotMessageListener(socket, companyId);
    (Message.findOne as jest.Mock).mockImplementation(async () =>
      row({ id: "outbound", ticketId: 301, companyId, ack: persisted })
    );
    (Message.update as jest.Mock).mockImplementation(
      async ({ ack }, { where }) => {
        const matches =
          where.ack[Op.in]?.includes(persisted) ?? persisted < where.ack[Op.lt];
        if (matches) persisted = ack;
        return [matches ? 1 : 0];
      }
    );
  });
  it("waits for the first write before handling the next receipt", async () => {
    let release: () => void;
    const waiting = new Promise<void>(resolve => {
      release = resolve;
    });
    (Message.update as jest.Mock).mockImplementationOnce(async () => {
      await waiting;
      persisted = 2;
      return [1];
    });
    const both = Promise.all([receipt(2), receipt(4)]);
    await new Promise(resolve => setImmediate(resolve));
    expect(Message.update).toHaveBeenCalledTimes(1);
    release();
    await both;
    expect(persisted).toBe(4);
  });
  it("does not overwrite a higher database value read by another worker", async () => {
    persisted = 4;
    (Message.findOne as jest.Mock).mockResolvedValueOnce(
      row({ id: "outbound", ticketId: 301, companyId, ack: 1 })
    );
    await receipt(2);
    expect(persisted).toBe(4);
    await receipt(0);
    expect(persisted).toBe(4);
  });
  it("records a send error and clears it on a later positive receipt", async () => {
    await receipt(0);
    expect(persisted).toBe(-1);
    await receipt(3);
    expect(persisted).toBe(3);
    expect(Message.update).toHaveBeenLastCalledWith(
      { ack: 3, error: null },
      expect.objectContaining({
        where: expect.objectContaining({ ticketId: 301, companyId })
      })
    );
  });
});
