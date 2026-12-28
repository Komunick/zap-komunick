import express from "express";
import isAuth from "../middleware/isAuth";
import * as WhatsappConnectionStatusController from "../controllers/WhatsappConnectionStatusController";

// Zap Komunick: state of the WhatsApp connections for every user (RF-045).
// Its own address, so it never meets /whatsapp/:whatsappId.
const whatsappConnectionStatusRoutes = express.Router();

whatsappConnectionStatusRoutes.get(
  "/whatsapp-connection-status",
  isAuth,
  WhatsappConnectionStatusController.index
);

export default whatsappConnectionStatusRoutes;
