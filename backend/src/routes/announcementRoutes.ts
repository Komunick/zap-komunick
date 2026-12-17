import express from "express";
import isAuth from "../middleware/isAuth";
import isSuper from "../middleware/isSuper";

import * as AnnouncementController from "../controllers/AnnouncementController";
import multer from "multer";
import uploadConfig from "../config/upload";

const upload = multer(uploadConfig);

const routes = express.Router();

routes.get("/announcements/list", isAuth, AnnouncementController.findList);

routes.get("/announcements", isAuth, AnnouncementController.index);

// Zap Komunick: announcements shown as a pop-up (RF-042)
routes.get("/announcements/popups", isAuth, AnnouncementController.popups);

routes.post("/announcements/:id/read", isAuth, AnnouncementController.markRead);

routes.get("/announcements/:id", isAuth, AnnouncementController.show);

routes.post("/announcements", isAuth, isSuper, AnnouncementController.store);

routes.put(
  "/announcements/:id",
  isAuth,
  isSuper,
  AnnouncementController.update
);

routes.delete(
  "/announcements/:id",
  isAuth,
  isSuper,
  AnnouncementController.remove
);

routes.post(
  "/announcements/:id/media-upload",
  isAuth,
  isSuper,
  upload.array("file"),
  AnnouncementController.mediaUpload
);

routes.delete(
  "/announcements/:id/media-upload",
  isAuth,
  isSuper,
  AnnouncementController.deleteMedia
);

export default routes;
