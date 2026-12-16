import { NextFunction, Request, Response } from "express";
import AppError from "../errors/AppError";
import {
  hashExternalBotKey,
  isExternalBotActive,
  readExternalBotKey
} from "../helpers/ExternalBotRules";
import ExternalBot from "../models/ExternalBot";

// Zap Komunick: calls of the external robot (docs/PRD.md, RF-037) carry the
// key of the robot. Only its hash is stored; the hash finds the connection.
const externalBotAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const key = readExternalBotKey(req.headers.authorization);
  const bot = key
    ? await ExternalBot.findOne({
        where: { keyHash: hashExternalBotKey(key) },
        attributes: [
          "companyId",
          "whatsappId",
          "url",
          "keyHash",
          "keyEncrypted"
        ]
      })
    : null;
  if (!isExternalBotActive(bot)) {
    throw new AppError("ERR_EXTERNAL_BOT_UNAUTHORIZED", 401);
  }
  res.locals.externalBot = {
    companyId: bot.companyId,
    whatsappId: bot.whatsappId
  };
  return next();
};

export default externalBotAuth;
