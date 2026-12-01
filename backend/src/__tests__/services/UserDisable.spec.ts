import "express-async-errors";
import express, { NextFunction, Request, Response } from "express";
import { sign } from "jsonwebtoken";
import request from "supertest";
import User from "../../models/User";
import Company from "../../models/Company";
import UserSocketSession from "../../models/UserSocketSession";
import isAuth from "../../middleware/isAuth";
import SetUserDisabledService, {
  loadRecentlyDisabledUsers
} from "../../services/UserServices/SetUserDisabledService";
import {
  isAccessTokenRevoked,
  resetRevokedUserSessions
} from "../../helpers/UserDisable";
import { getIO } from "../../libs/socket";

jest.mock("../../config/auth", () => ({ secret: "user-disable-test-secret" }));
jest.mock("../../models/User", () => ({
  findByPk: jest.fn(),
  count: jest.fn(),
  findAll: jest.fn()
}));
jest.mock("../../models/Company", () => ({ findByPk: jest.fn() }));
jest.mock("../../models/Plan", () => ({}));
jest.mock("../../models/Queue", () => ({}));
jest.mock("../../models/UserSocketSession", () => ({ update: jest.fn() }));
jest.mock("../../libs/socket", () => ({ getIO: jest.fn() }));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

const admin = { id: 10, companyId: 2, profile: "admin", super: false };

const target = (overrides: Record<string, unknown> = {}) => {
  const record = {
    id: 20,
    name: "Atendente",
    email: "atendente@example.test",
    profile: "user",
    super: false,
    companyId: 2,
    tokenVersion: 3,
    disabledAt: null,
    twoFactorEnabled: false,
    queues: [],
    ...overrides,
    update: jest.fn(async (values: Record<string, unknown>) => {
      Object.assign(record, values);
    })
  };
  return record;
};

const socket = () => {
  const emit = jest.fn();
  const disconnectSockets = jest.fn();
  const io = {
    to: jest.fn(() => ({ emit })),
    in: jest.fn(() => ({ disconnectSockets }))
  };
  (getIO as jest.Mock).mockReturnValue(io);
  return { io, emit, disconnectSockets };
};

const load = (actor: unknown, user: unknown) =>
  (User.findByPk as jest.Mock).mockImplementation(async (id: unknown) =>
    Number(id) === 10 ? actor : user
  );

describe("disabling an account", () => {
  beforeEach(() => resetRevokedUserSessions());

  it("disables, bumps the token version and ends the open sessions", async () => {
    const user = target();
    load(admin, user);
    const { io, emit, disconnectSockets } = socket();

    const result = await SetUserDisabledService({
      userId: 20,
      disabled: true,
      requestUserId: 10
    });

    expect(result.changed).toBe(true);
    expect(result.disabledAt).toBeInstanceOf(Date);
    expect(user.update).toHaveBeenCalledWith({
      disabledAt: expect.any(Date),
      tokenVersion: 4
    });
    expect(io.to).toHaveBeenCalledWith("user-20");
    expect(emit).toHaveBeenCalledWith(
      "company-2-user",
      expect.objectContaining({ action: "update" })
    );
    expect(io.in).toHaveBeenCalledWith("user-20");
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    expect(UserSocketSession.update).toHaveBeenCalledWith(
      { active: false },
      { where: { userId: 20, active: true } }
    );
    expect(isAccessTokenRevoked(20, Math.floor(Date.now() / 1000) - 60)).toBe(
      true
    );
  });

  it("does nothing when the account is already disabled", async () => {
    const user = target({ disabledAt: new Date("2026-11-01T00:00:00Z") });
    load(admin, user);
    const { io } = socket();

    const result = await SetUserDisabledService({
      userId: 20,
      disabled: true,
      requestUserId: 10
    });

    expect(result.changed).toBe(false);
    expect(user.update).not.toHaveBeenCalled();
    expect(io.in).not.toHaveBeenCalled();
  });

  it("refuses disabling yourself", async () => {
    load(admin, target({ id: 10 }));
    await expect(
      SetUserDisabledService({ userId: 10, disabled: true, requestUserId: 10 })
    ).rejects.toMatchObject({ message: "ERR_CANNOT_DISABLE_SELF" });
  });

  it("refuses an admin of another company", async () => {
    load(admin, target({ companyId: 3 }));
    await expect(
      SetUserDisabledService({ userId: 20, disabled: true, requestUserId: 10 })
    ).rejects.toMatchObject({ message: "ERR_FORBIDDEN", statusCode: 403 });
  });

  it("refuses anything but a boolean", async () => {
    await expect(
      SetUserDisabledService({
        userId: 20,
        disabled: "true" as unknown as boolean,
        requestUserId: 10
      })
    ).rejects.toMatchObject({ message: "ERR_INVALID_USER_STATUS" });
  });
});

describe("enabling an account again", () => {
  beforeEach(() => resetRevokedUserSessions());

  it("enables when the plan still has room", async () => {
    const user = target({ disabledAt: new Date() });
    load(admin, user);
    (Company.findByPk as jest.Mock).mockResolvedValue({ plan: { users: 5 } });
    (User.count as jest.Mock).mockResolvedValue(4);

    const result = await SetUserDisabledService({
      userId: 20,
      disabled: false,
      requestUserId: 10
    });

    expect(result).toMatchObject({ changed: true, disabledAt: null });
    expect(user.update).toHaveBeenCalledWith({ disabledAt: null });
  });

  it("refuses when the active accounts already fill the plan", async () => {
    const user = target({ disabledAt: new Date() });
    load(admin, user);
    (Company.findByPk as jest.Mock).mockResolvedValue({ plan: { users: 5 } });
    (User.count as jest.Mock).mockResolvedValue(5);

    await expect(
      SetUserDisabledService({ userId: 20, disabled: false, requestUserId: 10 })
    ).rejects.toMatchObject({ message: "ERR_USER_LIMIT_REACHED" });
    expect(user.update).not.toHaveBeenCalled();
  });
});

describe("access token of a disabled account", () => {
  const app = express();
  app.get("/private", isAuth, (_req: Request, res: Response) =>
    res.sendStatus(200)
  );
  app.use(
    (
      error: { statusCode?: number; message: string },
      _req: Request,
      res: Response,
      _next: NextFunction
    ) => res.status(error.statusCode ?? 500).json({ error: error.message })
  );

  const tokenAt = (iat: number) =>
    sign(
      { id: 20, companyId: 2, profile: "user", super: false, iat },
      "user-disable-test-secret"
    );

  beforeEach(() => resetRevokedUserSessions());

  it("is refused right after the account is disabled", async () => {
    const issued = Math.floor(Date.now() / 1000) - 120;
    await request(app)
      .get("/private")
      .set("Authorization", `Bearer ${tokenAt(issued)}`)
      .expect(200);

    load(admin, target());
    socket();
    await SetUserDisabledService({
      userId: 20,
      disabled: true,
      requestUserId: 10
    });

    const response = await request(app)
      .get("/private")
      .set("Authorization", `Bearer ${tokenAt(issued)}`)
      .expect(401);
    expect(response.body.error).toBe("ERR_USER_DISABLED");
  });

  it("is refused after a restart when the account was disabled minutes ago", async () => {
    const now = Date.now();
    (User.findAll as jest.Mock).mockResolvedValue([
      { id: 20, disabledAt: new Date(now - 5 * 60 * 1000) }
    ]);

    await expect(loadRecentlyDisabledUsers(now)).resolves.toBe(1);
    await request(app)
      .get("/private")
      .set(
        "Authorization",
        `Bearer ${tokenAt(Math.floor((now - 10 * 60 * 1000) / 1000))}`
      )
      .expect(401);
  });
});
