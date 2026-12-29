import express, { NextFunction, Request, Response } from "express";
import AppError from "../errors/AppError";
import isAdmin from "../middleware/isAdmin";
import isAuth from "../middleware/isAuth";
import externalBotAuth from "../middleware/externalBotAuth";
import { logger } from "../utils/logger";
import * as ExternalBotController from "../controllers/ExternalBotController";

// Zap Komunick: external robot of a connection (docs/PRD.md, RF-037;
// contract in docs/specs/api-oficial-meta-e-robo-externo.md).
const externalBotRoutes = express.Router();

// called by the robot, with its key
externalBotRoutes.post(
  "/api/robo/atendimentos/:ticketId/mensagens",
  externalBotAuth,
  ExternalBotController.reply
);
externalBotRoutes.post(
  "/api/robo/atendimentos/:ticketId/encaminhar",
  externalBotAuth,
  ExternalBotController.forward
);
externalBotRoutes.post(
  "/api/robo/atendimentos/:ticketId/encerrar",
  externalBotAuth,
  ExternalBotController.close
);

externalBotRoutes.get(
  "/api/robo/ia",
  externalBotAuth,
  ExternalBotController.aiKey
);

// the contract answers errors as {"erro": "<code>"}
externalBotRoutes.use(
  "/api/robo",
  (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ erro: err.message });
    }
    logger.error(
      { message: err?.message },
      "External robot: unexpected error in the robot API"
    );
    return res.status(500).json({ erro: "ERR_INTERNAL" });
  }
);

// set by the administrator of the company
externalBotRoutes.get(
  "/whatsapp/:whatsappId/external-bot",
  isAuth,
  isAdmin,
  ExternalBotController.show
);
externalBotRoutes.put(
  "/whatsapp/:whatsappId/external-bot",
  isAuth,
  isAdmin,
  ExternalBotController.update
);
externalBotRoutes.put(
  "/whatsapp/:whatsappId/external-bot/scope",
  isAuth,
  isAdmin,
  ExternalBotController.updateScope
);
externalBotRoutes.post(
  "/whatsapp/:whatsappId/external-bot/key",
  isAuth,
  isAdmin,
  ExternalBotController.regenerateKey
);
externalBotRoutes.delete(
  "/whatsapp/:whatsappId/external-bot",
  isAuth,
  isAdmin,
  ExternalBotController.remove
);

export default externalBotRoutes;
