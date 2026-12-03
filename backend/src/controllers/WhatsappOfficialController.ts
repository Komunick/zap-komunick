import { Request, Response } from "express";
import {
  officialWebhookChallenge,
  verifyMetaSignature
} from "../helpers/WhatsappOfficialRules";
import { logger } from "../utils/logger";
import { enqueueOfficialWebhook } from "../services/WhatsappOfficialServices/OfficialEvents";
import {
  saveOfficialAccount,
  showOfficialAccount
} from "../services/WhatsappOfficialServices/OfficialSettingsService";
import { officialWindowOfTicket } from "../services/WhatsappOfficialServices/OfficialWindow";

// Zap Komunick: WhatsApp channel through the official Meta API (docs/PRD.md,
// RF-036; docs/specs/api-oficial-meta-e-robo-externo.md, part A).

/** GET /webhooks/whatsapp-oficial: subscription check by Meta. */
export const verify = (req: Request, res: Response): Response => {
  const challenge = officialWebhookChallenge(
    req.query as Record<string, unknown>,
    process.env.META_WEBHOOK_VERIFY_TOKEN
  );
  if (!challenge) return res.sendStatus(403);
  return res.type("text/plain").send(challenge);
};

/**
 * POST /webhooks/whatsapp-oficial: nothing is accepted without Meta's
 * signature; the work happens in the queue, after the 200.
 */
export const receive = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return res.sendStatus(503);
  if (!verifyMetaSignature(req.body, req.get("X-Hub-Signature-256"), secret)) {
    logger.warn("Official channel: webhook without a valid signature");
    return res.sendStatus(401);
  }
  let payload: unknown;
  try {
    payload = JSON.parse((req.body as Buffer).toString("utf8"));
  } catch {
    return res.sendStatus(400);
  }
  await enqueueOfficialWebhook(payload);
  return res.sendStatus(200);
};

export const show = async (req: Request, res: Response): Promise<Response> =>
  res.json(
    await showOfficialAccount(req.user.companyId, req.params.whatsappId)
  );

export const update = async (req: Request, res: Response): Promise<Response> =>
  res.json(
    await saveOfficialAccount(
      req.user.companyId,
      req.params.whatsappId,
      req.body
    )
  );

export const window = async (req: Request, res: Response): Promise<Response> =>
  res.json(
    await officialWindowOfTicket(
      req.user.companyId,
      Number(req.params.ticketId)
    )
  );
