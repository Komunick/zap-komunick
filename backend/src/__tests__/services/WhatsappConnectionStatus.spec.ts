import "express-async-errors";
import express, { NextFunction, Request, Response } from "express";
import request from "supertest";
import { DataTypes, Model, Sequelize } from "sequelize";
import Whatsapp from "../../models/Whatsapp";
import whatsappConnectionStatusRoutes from "../../routes/whatsappConnectionStatusRoutes";
import {
  connectionEvent,
  notifyConnectionChange,
  registerWhatsappConnectionNotifier
} from "../../services/WhatsappService/WhatsappConnectionNotifier";

const mockRoomEmit = jest.fn();
const mockTo = jest.fn((_room: string) => ({ emit: mockRoomEmit }));
const mockGetIO = jest.fn(() => ({ to: mockTo }));

jest.mock("../../libs/socket", () => ({
  getIO: () => mockGetIO()
}));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() }
}));
jest.mock("../../middleware/isAuth", () => ({
  __esModule: true,
  default: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: "7",
      companyId: 2,
      profile: String(req.headers["x-profile"] || "user"),
      isSuper: false
    };
    return next();
  }
}));
jest.mock("../../models/Whatsapp", () => ({
  __esModule: true,
  default: { findAll: jest.fn(), addHook: jest.fn() }
}));

const findAll = Whatsapp.findAll as jest.Mock;

const app = express();
app.use(whatsappConnectionStatusRoutes);

beforeEach(() => {
  jest.clearAllMocks();
  mockGetIO.mockImplementation(() => ({ to: mockTo }));
});

describe("GET /whatsapp-connection-status (RF-045)", () => {
  it("answers a user who is not an administrator, within the company", async () => {
    findAll.mockResolvedValue([
      { id: 4, name: "Comercial", status: "DISCONNECTED", channel: "whatsapp" },
      { id: 5, name: "Suporte", status: "CONNECTED", channel: "whatsapp" }
    ]);

    const response = await request(app)
      .get("/whatsapp-connection-status")
      .set("x-profile", "user");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { id: 4, name: "Comercial", official: false, state: "disconnected" },
      { id: 5, name: "Suporte", official: false, state: "connected" }
    ]);
    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 2 } })
    );
  });

  it("never reads nor answers the session, the token or the QR code", async () => {
    findAll.mockResolvedValue([
      {
        id: 4,
        name: "Comercial",
        status: "qrcode",
        channel: "whatsapp",
        official: false,
        session: "credenciais",
        qrcode: "2@abc",
        token: "segredo"
      }
    ]);

    const response = await request(app).get("/whatsapp-connection-status");

    expect(findAll.mock.calls[0][0].attributes).toEqual([
      "id",
      "name",
      "status",
      "channel",
      "official"
    ]);
    expect(Object.keys(response.body[0]).sort()).toEqual([
      "id",
      "name",
      "official",
      "state"
    ]);
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("telling every user that a connection changed (RF-045)", () => {
  type Hook = (...args: unknown[]) => void;
  const hooks: Record<string, Hook> = {};
  const model = {
    addHook: jest.fn((name: string, _hookName: string, fn: Hook) => {
      hooks[name] = fn;
    })
  };

  beforeEach(() => {
    registerWhatsappConnectionNotifier(model as never);
  });

  const expectToldCompany = (companyId: number) => {
    expect(mockTo).toHaveBeenCalledWith(`company-${companyId}-mainchannel`);
    expect(mockRoomEmit).toHaveBeenCalledWith(connectionEvent(companyId));
  };

  it("reaches all the users of that company, with nothing about the session", () => {
    hooks.afterUpdate({ companyId: 2 }, { fields: ["status", "updatedAt"] });

    expectToldCompany(2);
    expect(mockTo).toHaveBeenCalledTimes(1);
    expect(mockRoomEmit).toHaveBeenCalledTimes(1);
    // the event name alone: the screen asks the server what it may see
    expect(mockRoomEmit.mock.calls[0]).toHaveLength(1);
  });

  it("stays quiet when the change is not about the state or the name", () => {
    hooks.afterUpdate(
      { companyId: 2 },
      { fields: ["greetingMessage", "updatedAt"] }
    );

    expect(mockRoomEmit).not.toHaveBeenCalled();
  });

  it("tells when a connection is created, renamed or removed", () => {
    hooks.afterCreate({ companyId: 3 });
    hooks.afterUpdate({ companyId: 3 }, { fields: ["name"] });
    hooks.afterDestroy({ companyId: 3 });

    expect(mockRoomEmit).toHaveBeenCalledTimes(3);
    expectToldCompany(3);
  });

  it("tells after a change made without loading the connection, when the company is known", () => {
    hooks.afterBulkUpdate({
      fields: ["status", "session", "qrcode", "updatedAt"],
      where: { id: 4, companyId: 2, status: "DISCONNECTED" }
    });
    expectToldCompany(2);

    mockRoomEmit.mockClear();
    hooks.afterBulkUpdate({ fields: ["status"], where: { id: 4 } });
    expect(mockRoomEmit).not.toHaveBeenCalled();
  });

  it("does not break the change that was saved when the socket fails", () => {
    mockGetIO.mockImplementation(() => {
      throw new Error("Socket IO not initialized");
    });

    expect(() => notifyConnectionChange(2)).not.toThrow();
    expect(() =>
      hooks.afterUpdate({ companyId: 2 }, { fields: ["status"] })
    ).not.toThrow();
  });
});

// The blocks above call the hooks by hand. This one lets Sequelize call them,
// with the writes to the database answered here: it is what proves that the
// places that save the status (whatsapp.update, Whatsapp.update, destroy)
// reach the users without being edited.
describe("the notifier under the real Sequelize (RF-045)", () => {
  class Connection extends Model {
    declare companyId: number;
  }

  beforeAll(() => {
    const sequelize = new Sequelize("postgres://u:p@127.0.0.1:1/none", {
      logging: false
    });
    Connection.init(
      {
        name: DataTypes.STRING,
        status: DataTypes.STRING,
        greetingMessage: DataTypes.TEXT,
        companyId: DataTypes.INTEGER
      },
      { sequelize, tableName: "Whatsapps" }
    );
    const queryInterface = sequelize.getQueryInterface();
    Object.assign(queryInterface, {
      update: async (instance: Model) => [instance, 1],
      insert: async (instance: Model) => [instance, 1],
      delete: async () => 1,
      bulkUpdate: async () => [[], 1]
    });
    registerWhatsappConnectionNotifier(Connection as never);
  });

  // as a row read from the database: nothing in it is waiting to be saved
  const saved = () =>
    Connection.build(
      { id: 4, name: "Comercial", status: "CONNECTED", companyId: 2 },
      { isNewRecord: false, raw: true }
    );

  it("tells the company when the status of a connection is saved", async () => {
    await saved().update({ status: "DISCONNECTED", qrcode: "" });

    expect(mockTo).toHaveBeenCalledWith("company-2-mainchannel");
    expect(mockRoomEmit).toHaveBeenCalledWith(connectionEvent(2));
    expect(mockRoomEmit).toHaveBeenCalledTimes(1);
  });

  it("stays quiet for another field and for a status that did not change", async () => {
    const connection = saved();
    await connection.update({ greetingMessage: "Olá" });
    await connection.update({ status: "CONNECTED" });

    expect(mockRoomEmit).not.toHaveBeenCalled();
  });

  it("tells after Whatsapp.update with the company in the filter", async () => {
    await Connection.update(
      { status: "OPENING" },
      { where: { id: 4, companyId: 2, status: "DISCONNECTED" } }
    );

    expect(mockTo).toHaveBeenCalledWith("company-2-mainchannel");
    expect(mockRoomEmit).toHaveBeenCalledTimes(1);
  });

  it("tells when a connection is created or removed", async () => {
    await Connection.create({ name: "Nova", status: "OPENING", companyId: 3 });
    expect(mockTo).toHaveBeenLastCalledWith("company-3-mainchannel");

    await saved().destroy();
    expect(mockTo).toHaveBeenLastCalledWith("company-2-mainchannel");
    expect(mockRoomEmit).toHaveBeenCalledTimes(2);
  });
});
