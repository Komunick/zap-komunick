import { Request, Response } from "express";
import {
  closeFromExternalBot,
  ExternalBotContext,
  forwardFromExternalBot,
  replyAsExternalBot
} from "../services/ExternalBotServices/ExternalBotActions";
import { ROBOT_AI_KEYS, robotAiKeys } from "../helpers/AiKeyProvider";
import { resolveCredential } from "../services/CredentialServices/CredentialService";
import {
  handOverToExternalBot,
  showExternalBotHandover,
  takeBackFromExternalBot
} from "../services/ExternalBotServices/ExternalBotHandoverService";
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

// the robot reads the AI keys its company saved (KOM-639) and the provider each
// one is of (KOM-653), in the order it tries them. The company comes from the
// key of the robot, never from the request. "chave" and "provedor" repeat the
// first key for a robot of a revision before the list.
export const aiKey = async (
  _req: Request,
  res: Response
): Promise<Response> => {
  const { companyId } = robot(res);
  const chaves = robotAiKeys(
    await Promise.all(
      ROBOT_AI_KEYS.map(key => resolveCredential(companyId, key))
    )
  );
  return res.set("Cache-Control", "no-store").json({
    empresaId: companyId,
    chave: chaves[0]?.chave || null,
    provedor: chaves[0]?.provedor || null,
    chaves
  });
};

// the attendant hands an accepted ticket to the robot (KOM-540)
const actor = (req: Request) => ({
  userId: req.user.id,
  companyId: req.user.companyId
});

export const showHandover = async (
  req: Request,
  res: Response
): Promise<Response> =>
  res.json(await showExternalBotHandover(req.params.ticketId, actor(req)));

export const handOver = async (
  req: Request,
  res: Response
): Promise<Response> =>
  res.json(await handOverToExternalBot(req.params.ticketId, actor(req)));

export const takeBack = async (
  req: Request,
  res: Response
): Promise<Response> =>
  res.json(await takeBackFromExternalBot(req.params.ticketId, actor(req)));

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
