import express from "express";
import isAdmin from "../middleware/isAdmin";
import isAuth from "../middleware/isAuth";
import * as WhatsappOfficialController from "../controllers/WhatsappOfficialController";

// Zap Komunick: WhatsApp channel through the official Meta API (docs/PRD.md,
// RF-036). The webhook is one address for the whole installation; app.ts
// keeps its body raw, for the signature.
const whatsappOfficialRoutes = express.Router();

whatsappOfficialRoutes.get(
  "/webhooks/whatsapp-oficial",
  WhatsappOfficialController.verify
);
whatsappOfficialRoutes.post(
  "/webhooks/whatsapp-oficial",
  WhatsappOfficialController.receive
);

whatsappOfficialRoutes.get(
  "/whatsapp/:whatsappId/official",
  isAuth,
  isAdmin,
  WhatsappOfficialController.show
);
whatsappOfficialRoutes.put(
  "/whatsapp/:whatsappId/official",
  isAuth,
  isAdmin,
  WhatsappOfficialController.update
);
whatsappOfficialRoutes.get(
  "/tickets/:ticketId/official-window",
  isAuth,
  WhatsappOfficialController.window
);

export default whatsappOfficialRoutes;
