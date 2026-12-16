import { Boom } from "@hapi/boom";
import { initWASocket, getWbot, removeWbot } from "../../libs/wbot";
import Whatsapp from "../../models/Whatsapp";
import BaileysKeys from "../../models/BaileysKeys";
import DeleteBaileysService from "../../services/BaileysServices/DeleteBaileysService";
import { lookupWAVersion } from "../../helpers/WhatsAppVersion";
import { reconnectWithRetry } from "../../helpers/ReconnectRetry";
import { logger } from "../../utils/logger";

jest.mock("libzapitu-rf", () => ({
  __esModule: true,
  default: jest.fn(),
  jidNormalizedUser: (jid: string) => jid
}));
jest.mock("libzapitu-rf/worker", () => ({
  __esModule: true,
  default: jest.fn()
}));
jest.mock("../../libs/socket", () => ({ getIO: jest.fn() }));
jest.mock("../../models/Whatsapp", () => ({
  __esModule: true,
  default: class {
    static findOne = jest.fn();
  }
}));
jest.mock("../../helpers/authState", () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue({ state: {}, saveState: jest.fn() })
}));
jest.mock("../../services/BaileysServices/DeleteBaileysService", () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue(undefined)
}));
jest.mock("../../services/SettingServices/GetPublicSettingService", () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue("Ticketz")
}));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn().mockResolvedValue("disabled")
}));
jest.mock("../../utils/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  },
  loggerBaileys: {}
}));
jest.mock("../../services/WbotServices/StartWhatsAppSession", () => ({}));
jest.mock(
  "../../services/WhatsappService/SocketSendWhatsappUpdate",
  () => ({})
);
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../models/Ticket", () => ({}));
jest.mock("../../models/Message", () => ({}));
jest.mock("../../models/OutOfTicketMessages", () => ({}));
jest.mock("../../models/BaileysKeys", () => ({
  __esModule: true,
  default: { destroy: jest.fn().mockResolvedValue(0) }
}));
jest.mock("../../models/WhatsappLidMap", () => ({}));
jest.mock(
  "../../services/DecoupledDriverServices/DecoupledDriverServices",
  () => ({
    DecoupledDriverServices: {
      getInstance: () => ({ registerFunction: jest.fn() })
    }
  })
);
jest.mock("../../services/TicketServices/ShowTicketService", () => ({}));
jest.mock("../../helpers/GetTicketWbot", () => ({}));
jest.mock("../../services/WbotServices/getJidOf", () => ({}));
// Zap Komunick: no network in tests; the version lookup has its own spec
jest.mock("../../helpers/WhatsAppVersion", () => ({
  ...jest.requireActual("../../helpers/WhatsAppVersion"),
  lookupWAVersion: jest.fn()
}));
jest.mock("../../helpers/ReconnectRetry", () => ({
  reconnectWithRetry: jest.fn()
}));

beforeEach(() => {
  jest.mocked(lookupWAVersion).mockResolvedValue({
    version: [2, 3000, 1058113756],
    found: [
      { source: "web.whatsapp.com/sw.js", version: [2, 3000, 1058113756] }
    ],
    failed: []
  });
});

type ConnectionUpdate = (update: Record<string, unknown>) => Promise<void>;

// a WhatsApp record and a fake socket; resolves with the connection.update
// callback and the options the socket was created with
function startFakeSession(id: number) {
  const emit = jest.fn();
  const to = jest.fn();
  to.mockReturnValue({ emit, to });
  const socketModule: { getIO: jest.Mock } =
    jest.requireMock("../../libs/socket");
  socketModule.getIO.mockReturnValue({ to });

  const whatsapp = Object.assign(new Whatsapp(), {
    id,
    companyId: 7,
    name: "Test",
    reload: jest.fn().mockResolvedValue(undefined),
    provider: "stable",
    status: "",
    qrcode: "",
    update: jest.fn().mockImplementation(function (values) {
      Object.assign(whatsapp, values);
      return Promise.resolve(whatsapp);
    })
  });
  jest.mocked(Whatsapp.findOne).mockResolvedValue(whatsapp);

  let onConnectionUpdate: (callback: ConnectionUpdate) => void;
  const connectionUpdate = new Promise<ConnectionUpdate>(resolve => {
    onConnectionUpdate = resolve;
  });
  const baileysModule: { default: jest.Mock } =
    jest.requireMock("libzapitu-rf");
  baileysModule.default.mockReturnValue({
    sendMessage: jest.fn(),
    user: { id: id + "@s.whatsapp.net", lid: id + "@lid" },
    fetchAccountReachoutTimelock: jest.fn().mockResolvedValue(null),
    fetchNewChatMessageCap: jest.fn().mockResolvedValue(null),
    ev: {
      on: jest.fn((event: string, callback: ConnectionUpdate) => {
        if (event === "connection.update") onConnectionUpdate(callback);
      }),
      removeAllListeners: jest.fn()
    },
    ws: { on: jest.fn(), removeAllListeners: jest.fn(), close: jest.fn() },
    end: jest.fn()
  });

  const attempt = initWASocket(whatsapp);
  return { whatsapp, connectionUpdate, baileysModule, attempt };
}

test("QR expiration emits the disconnected session to its company admins", async () => {
  const emit = jest.fn();
  const to = jest.fn().mockReturnValue({ emit });
  const socketModule: { getIO: jest.Mock } =
    jest.requireMock("../../libs/socket");
  socketModule.getIO.mockReturnValue({ to });

  const whatsapp = Object.assign(new Whatsapp(), {
    id: 12,
    companyId: 7,
    name: "Test",
    provider: "stable",
    status: "",
    qrcode: "",
    update: jest.fn().mockImplementation(function (values) {
      Object.assign(whatsapp, values);
      return Promise.resolve(whatsapp);
    })
  });
  jest.mocked(Whatsapp.findOne).mockResolvedValue(whatsapp);

  let registerConnectionUpdate: (
    callback: (update: { qr: string }) => Promise<void>
  ) => void;
  const connectionUpdate = new Promise<
    (update: { qr: string }) => Promise<void>
  >(resolve => {
    registerConnectionUpdate = resolve;
  });
  const removeAllListeners = jest.fn();
  // Zap Komunick: the fork awaits the socket close (PR #46)
  const close = jest.fn().mockResolvedValue(undefined);
  const baileysModule: { default: jest.Mock } =
    jest.requireMock("libzapitu-rf");
  baileysModule.default.mockReturnValue({
    sendMessage: jest.fn(),
    ev: {
      on: jest.fn(
        (
          event: string,
          callback: (update: { qr: string }) => Promise<void>
        ) => {
          if (event === "connection.update") registerConnectionUpdate(callback);
        }
      ),
      removeAllListeners
    },
    ws: { on: jest.fn(), close }
  });

  void initWASocket(whatsapp);
  const onConnectionUpdate = await connectionUpdate;
  for (let i = 0; i < 4; i += 1) {
    await onConnectionUpdate({ qr: `qr-${i}` });
  }

  expect(whatsapp.status).toBe("DISCONNECTED");
  expect(whatsapp.qrcode).toBe("");
  expect(DeleteBaileysService).toHaveBeenCalledWith(12);
  expect(to).toHaveBeenLastCalledWith("company-7-admin");
  // Zap Komunick: only the fields the screen needs, not the whole model
  expect(emit).toHaveBeenLastCalledWith("company-7-whatsappSession", {
    action: "update",
    session: {
      id: 12,
      status: "DISCONNECTED",
      qrcode: "",
      updatedAt: whatsapp.updatedAt,
      retries: whatsapp.retries
    }
  });
  expect(removeAllListeners).toHaveBeenCalledWith("connection.update");
  expect(close).toHaveBeenCalled();
});

test("a 405 close is logged as a probable version problem and the version is looked up again", async () => {
  const first = startFakeSession(21);
  const onConnectionUpdate = await first.connectionUpdate;
  const callsBefore = jest.mocked(lookupWAVersion).mock.calls.length;

  // the socket is created with the version found, not only the file's
  expect(first.baileysModule.default).toHaveBeenLastCalledWith(
    expect.objectContaining({ version: [2, 3000, 1058113756] })
  );

  await onConnectionUpdate({
    connection: "close",
    lastDisconnect: {
      error: new Boom("Connection Failure", { statusCode: 405 })
    }
  });

  await expect(first.attempt).resolves.toBeNull();
  expect(logger.error).toHaveBeenCalledWith(
    { statusCode: 405, version: [2, 3000, 1058113756] },
    expect.stringContaining("probable cause")
  );
  // still reconnects with backoff (helpers/ReconnectPolicy)
  await new Promise(resolve => setImmediate(resolve));
  expect(reconnectWithRetry).toHaveBeenCalled();

  // the cached version was dropped: the next session asks the sources again
  jest.mocked(lookupWAVersion).mockResolvedValue({
    version: [2, 3000, 1058200000],
    found: [
      { source: "web.whatsapp.com/sw.js", version: [2, 3000, 1058200000] }
    ],
    failed: []
  });
  const second = startFakeSession(21);
  const open = await second.connectionUpdate;
  await open({ connection: "open" });
  await expect(second.attempt).resolves.toBe(getWbot(21));
  await removeWbot(21, false);
  expect(jest.mocked(lookupWAVersion).mock.calls.length).toBe(callsBefore + 1);
  expect(second.baileysModule.default).toHaveBeenLastCalledWith(
    expect.objectContaining({ version: [2, 3000, 1058200000] })
  );
});

test("a business name lookup failure after a 503 keeps the session and retries", async () => {
  const first = startFakeSession(23);
  const close = await first.connectionUpdate;
  await close({
    connection: "close",
    lastDisconnect: { error: new Boom("Stream Errored", { statusCode: 503 }) }
  });
  await new Promise(resolve => setImmediate(resolve));
  expect(reconnectWithRetry).toHaveBeenCalledTimes(1);

  const retry = startFakeSession(23);
  retry.whatsapp.session = "saved-session";
  const closeRetry = await retry.connectionUpdate;
  await closeRetry({
    connection: "close",
    lastDisconnect: {
      error: new Boom("Connection Failure", {
        statusCode: 500,
        data: {
          reason: "500",
          message: "biz vname fetch error",
          location: "atn"
        }
      })
    }
  });
  await new Promise(resolve => setImmediate(resolve));

  expect(retry.whatsapp.session).toBe("saved-session");
  expect(BaileysKeys.destroy).not.toHaveBeenCalled();
  expect(DeleteBaileysService).not.toHaveBeenCalled();
  expect(retry.whatsapp.status).toBe("PENDING");
  expect(reconnectWithRetry).toHaveBeenCalledTimes(2);
});

test("another close code does not blame the version", async () => {
  const session = startFakeSession(22);
  const onConnectionUpdate = await session.connectionUpdate;

  await onConnectionUpdate({
    connection: "close",
    lastDisconnect: { error: new Boom("Timed Out", { statusCode: 408 }) }
  });

  expect(logger.error).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.stringContaining("probable cause")
  );
});

it.each([
  [51, 52],
  [62, 61]
])(
  "closes concurrent channels %i and %i without displacing another",
  async (first, second) => {
    const third = Math.max(first, second) + 1;
    const updates = new Map<number, ConnectionUpdate>();
    const ids = [Math.min(first, second), Math.max(first, second), third];
    await ids.reduce(async (prev, id) => {
      await prev;
      const session = startFakeSession(id);
      const onConnectionUpdate = await session.connectionUpdate;
      updates.set(id, onConnectionUpdate);
      await onConnectionUpdate({ connection: "open" });
      await session.attempt;
      expect(session.whatsapp.status).toBe("CONNECTED");
    }, Promise.resolve());
    const a = getWbot(first),
      b = getWbot(second),
      c = getWbot(third);
    const drop = {
      connection: "close",
      lastDisconnect: {
        error: new Boom("connection lost", { statusCode: 408 })
      }
    };
    await Promise.all([updates.get(first)(drop), updates.get(second)(drop)]);
    await new Promise(resolve => setImmediate(resolve));
    expect(reconnectWithRetry).toHaveBeenCalledTimes(2);
    expect(a.end).toHaveBeenCalled();
    expect(b.end).toHaveBeenCalled();
    expect(c.end).not.toHaveBeenCalled();
    expect(() => getWbot(first)).toThrow();
    expect(() => getWbot(second)).toThrow();
    expect(getWbot(third)).toBe(c);
    await removeWbot(third, false);
  }
);
it("settles a cancelled QR and leaves an early replacement intact", async () => {
  const first = startFakeSession(71);
  const notify = await first.connectionUpdate;
  await notify({ qr: "qr-test" });
  const old = getWbot(71);
  let finish: () => void;
  jest.mocked(old.ws.close).mockReturnValueOnce(
    new Promise<void>(resolve => {
      finish = resolve;
    })
  );
  const removal = removeWbot(71, false);
  await expect(first.attempt).resolves.toBeNull();
  const replacement = startFakeSession(71);
  const open = await replacement.connectionUpdate;
  await open({ connection: "open" });
  const current = await replacement.attempt;
  finish();
  await removal;
  await notify({ connection: "close" });
  expect(getWbot(71)).toBe(current);
  expect(current.end).not.toHaveBeenCalled();
  await removeWbot(71, false);
});
