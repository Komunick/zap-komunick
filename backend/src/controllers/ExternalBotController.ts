import { Request, Response } from "express";
import {
  closeFromExternalBot,
  ExternalBotContext,
  forwardFromExternalBot,
  replyAsExternalBot
} from "../services/ExternalBotServices/ExternalBotActions";
import {
  regenerateExternalBotKey,
  removeExternalBot,
  showExternalBot,
  updateExternalBotScope,
  updateExternalBotUrl
} from "../services/ExternalBotServices/ExternalBotSettingsService";

// Zap Komunick: external robot of a connection (docs/PRD.md, RF-037).

const robot = (res: Response): ExternalBotContext =>
  res.locals.externalBot as ExternalBotContext;

export const reply = async (req: Request, res: Response): Promise<Response> =>
  res
    .status(201)
    .json(await replyAsExternalBot(robot(res), req.params.ticketId, req.body));

export const forward = async (
  req: Request,
  res: Response
): Promise<Response> => {
  await forwardFromExternalBot(robot(res), req.params.ticketId, req.body);
  return res.json({ ok: true });
};

export const close = async (req: Request, res: Response): Promise<Response> => {
  await closeFromExternalBot(robot(res), req.params.ticketId, req.body);
  return res.json({ ok: true });
};

export const show = async (req: Request, res: Response): Promise<Response> =>
  res.json(await showExternalBot(req.user.companyId, req.params.whatsappId));

export const update = async (req: Request, res: Response): Promise<Response> =>
  res.json(
    await updateExternalBotUrl(
      req.user.companyId,
      req.params.whatsappId,
      req.body?.url
    )
  );

export const updateScope = async (
  req: Request,
  res: Response
): Promise<Response> =>
  res.json(
    await updateExternalBotScope(
      req.user.companyId,
      req.params.whatsappId,
      req.body?.scope
    )
  );

export const regenerateKey = async (
  req: Request,
  res: Response
): Promise<Response> =>
  res.json(
    await regenerateExternalBotKey(req.user.companyId, req.params.whatsappId)
  );

export const remove = async (req: Request, res: Response): Promise<Response> =>
  res.json(await removeExternalBot(req.user.companyId, req.params.whatsappId));
