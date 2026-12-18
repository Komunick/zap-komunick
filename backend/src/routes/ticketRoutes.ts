import express from "express";
import isAuth from "../middleware/isAuth";

import * as ExternalBotController from "../controllers/ExternalBotController";
import * as TicketController from "../controllers/TicketController";
import isCompliant from "../middleware/isCompliant";

const ticketRoutes = express.Router();

ticketRoutes.get("/tickets", isAuth, isCompliant, TicketController.index);

ticketRoutes.get(
  "/tickets/:ticketId",
  isAuth,
  isCompliant,
  TicketController.show
);

ticketRoutes.get(
  "/tickets/u/:uuid",
  isAuth,
  isCompliant,
  TicketController.showFromUUID
);

ticketRoutes.post("/tickets", isAuth, isCompliant, TicketController.store);

ticketRoutes.post("/tickets/bulk", isAuth, isCompliant, TicketController.bulk);

ticketRoutes.put(
  "/tickets/:ticketId",
  isAuth,
  isCompliant,
  TicketController.update
);

ticketRoutes.delete(
  "/tickets/:ticketId",
  isAuth,
  isCompliant,
  TicketController.remove
);

// Zap Komunick: hand an accepted ticket to the external robot (KOM-540)
ticketRoutes.get(
  "/tickets/:ticketId/external-bot",
  isAuth,
  isCompliant,
  ExternalBotController.showHandover
);

ticketRoutes.post(
  "/tickets/:ticketId/external-bot",
  isAuth,
  isCompliant,
  ExternalBotController.handOver
);

ticketRoutes.delete(
  "/tickets/:ticketId/external-bot",
  isAuth,
  isCompliant,
  ExternalBotController.takeBack
);

export default ticketRoutes;
