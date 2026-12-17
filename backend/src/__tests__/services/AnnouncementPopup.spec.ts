import "express-async-errors";
import express, { NextFunction, Request, Response } from "express";
import request from "supertest";
import AppError from "../../errors/AppError";
import announcementRoutes from "../../routes/announcementRoutes";
import ListService from "../../services/AnnouncementService/ListService";
import CreateService from "../../services/AnnouncementService/CreateService";
import DeleteService from "../../services/AnnouncementService/DeleteService";
import * as popupService from "../../services/AnnouncementService/PopupService";

const mockEmit = jest.fn();
const mockRoomEmit = jest.fn();
const mockTo = jest.fn(() => ({ emit: mockRoomEmit }));

jest.mock("../../libs/socket", () => ({
  getIO: () => ({ emit: mockEmit, to: mockTo })
}));
jest.mock("../../middleware/isAuth", () => ({
  __esModule: true,
  default: (req: Request, _res: Response, next: NextFunction) => {
    const isSuper = req.headers.authorization === "Bearer super";
    req.user = {
      id: isSuper ? "1" : "7",
      companyId: isSuper ? 1 : 2,
      profile: "admin",
      isSuper
    };
    return next();
  }
}));
jest.mock("../../middleware/isSuper", () => ({
  __esModule: true,
  default: (req: Request, _res: Response, next: NextFunction) =>
    next(req.user.isSuper ? undefined : new AppError("ERR_NO_PERMISSION", 401))
}));
jest.mock("../../models/Announcement", () => ({
  __esModule: true,
  default: {}
}));
jest.mock("../../services/AnnouncementService/ListService");
jest.mock("../../services/AnnouncementService/CreateService");
jest.mock("../../services/AnnouncementService/DeleteService");
jest.mock("../../services/AnnouncementService/ShowService");
jest.mock("../../services/AnnouncementService/UpdateService");
jest.mock("../../services/AnnouncementService/FindService");
jest.mock("../../services/AnnouncementService/PopupService", () => ({
  listPendingPopups: jest.fn(),
  markPopupRead: jest.fn()
}));

const popups = popupService as jest.Mocked<typeof popupService>;
const list = ListService as jest.Mock;
const create = CreateService as jest.Mock;

const app = express();
app.use(express.json());
app.use(announcementRoutes);
app.use((error: AppError, _req: Request, res: Response, _next: NextFunction) =>
  res.status(error.statusCode || 500).json({ error: error.message })
);

const asSuper = { authorization: "Bearer super" };

beforeEach(() => {
  jest.clearAllMocks();
  list.mockResolvedValue({ records: [], count: 0, hasMore: false });
});

describe("announcements in a pop-up (RF-042)", () => {
  it("lists what the signed-in person still has to read", async () => {
    popups.listPendingPopups.mockResolvedValue([{ id: 3 }] as never);

    const response = await request(app).get("/announcements/popups");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ id: 3 }]);
    expect(popups.listPendingPopups).toHaveBeenCalledWith(7);
  });

  it("records the reading for that person only and tells their other tabs", async () => {
    const response = await request(app)
      .post("/announcements/3/read")
      .send({ userId: 99 });

    expect(response.status).toBe(204);
    expect(popups.markPopupRead).toHaveBeenCalledWith(3, 7);
    expect(mockTo).toHaveBeenCalledWith("user-7");
    expect(mockRoomEmit).toHaveBeenCalledWith("announcement-read", { id: 3 });
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it("answers 404 for an announcement that does not exist", async () => {
    popups.markPopupRead.mockRejectedValueOnce(
      new AppError("ERR_NO_ANNOUNCEMENT_FOUND", 404)
    );

    const response = await request(app).post("/announcements/999/read");

    expect(response.status).toBe(404);
    expect(mockTo).not.toHaveBeenCalled();
  });

  it("only the super administrator publishes, and everyone online is told", async () => {
    const data = { title: "Novidade", text: "Texto", popup: true };
    create.mockResolvedValue({ id: 4, ...data });

    const refused = await request(app).post("/announcements").send(data);
    expect(refused.status).toBe(401);
    expect(create).not.toHaveBeenCalled();

    const accepted = await request(app)
      .post("/announcements")
      .set(asSuper)
      .send(data);
    expect(accepted.status).toBe(200);
    expect(create).toHaveBeenCalledWith(expect.objectContaining(data));
    expect(mockEmit).toHaveBeenCalledWith(
      "company-announcement",
      expect.objectContaining({ action: "create" })
    );
  });

  it("removing it reaches every company, so an open pop-up closes", async () => {
    await request(app).delete("/announcements/4").set(asSuper);

    expect(DeleteService).toHaveBeenCalledWith("4");
    expect(mockEmit).toHaveBeenCalledWith("company-announcement", {
      action: "delete",
      id: "4"
    });
  });

  it("shows inactive announcements only to who manages them", async () => {
    await request(app).get("/announcements?includeInactive=true");
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeInactive: false })
    );

    await request(app).get("/announcements?includeInactive=true").set(asSuper);
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeInactive: true })
    );
  });
});
