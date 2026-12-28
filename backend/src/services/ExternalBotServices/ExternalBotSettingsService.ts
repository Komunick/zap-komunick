import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import { encryptCredential } from "../../helpers/CredentialCipher";
import {
  generateExternalBotKey,
  hashExternalBotKey,
  ExternalBotScope,
  isExternalBotActive,
  normalizeExternalBotScope,
  normalizeExternalBotUrl,
  readExternalBotScope
} from "../../helpers/ExternalBotRules";
import ExternalBot from "../../models/ExternalBot";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import { externalBotKeyName } from "./ExternalBotEvents";

// Zap Komunick: the administrator sets the external robot of a connection
// (docs/PRD.md, RF-037). The key is shown once, when it is generated; the
// screens only learn whether there is one.

export interface ExternalBotView {
  url: string | null;
  hasKey: boolean;
  active: boolean;
  scope: ExternalBotScope;
}

const production = process.env.NODE_ENV === "production";

const requireConnection = async (
  companyId: number,
  whatsappId: unknown
): Promise<Whatsapp> => {
  const id = Number(whatsappId);
  const whatsapp =
    Number.isSafeInteger(id) && id > 0
      ? await Whatsapp.findOne({
          where: { id, companyId },
          attributes: ["id", "companyId"]
        })
      : null;
  if (!whatsapp) throw new AppError("ERR_NO_WAPP_FOUND", 404);
  return whatsapp;
};

const view = (bot: ExternalBot | null): ExternalBotView => ({
  url: bot?.url || null,
  hasKey: !!bot?.keyHash,
  active: isExternalBotActive(bot),
  scope: readExternalBotScope(bot?.scope)
});

const findOrBuild = async (
  companyId: number,
  whatsappId: number
): Promise<ExternalBot> =>
  (await ExternalBot.findOne({ where: { companyId, whatsappId } })) ||
  ExternalBot.build({ companyId, whatsappId } as ExternalBot);

/** Tickets that were with the robot go back to the flow of today. */
const releaseTickets = async (
  companyId: number,
  whatsappId: number
): Promise<void> => {
  await Ticket.update(
    { externalBot: false },
    { where: { companyId, whatsappId, externalBot: true } }
  );
};

/**
 * With a narrower scope, the tickets the robot holds that the new scope does
 * not take go back to the flow of today: with "new", the ones that have a
 * sector, an attendant or are open; with "waiting", the ones an attendant
 * already accepted (KOM-622). The ones an attendant handed to the robot stay
 * with it (KOM-540).
 */
const releaseOutOfScope = async (
  companyId: number,
  whatsappId: number,
  scope: ExternalBotScope
): Promise<void> => {
  if (scope === "all") return;
  const outOfScope =
    scope === "waiting"
      ? { status: { [Op.ne]: "pending" } }
      : {
          [Op.or]: [
            { status: { [Op.ne]: "pending" } },
            { queueId: { [Op.ne]: null } },
            { userId: { [Op.ne]: null } }
          ]
        };
  await Ticket.update(
    { externalBot: false },
    {
      where: {
        companyId,
        whatsappId,
        externalBot: true,
        externalBotHandover: false,
        ...outOfScope
      }
    }
  );
};

export const showExternalBot = async (
  companyId: number,
  whatsappId: unknown
): Promise<ExternalBotView> => {
  const whatsapp = await requireConnection(companyId, whatsappId);
  return view(
    await ExternalBot.findOne({
      where: { companyId, whatsappId: whatsapp.id }
    })
  );
};

/** Saves the address; an empty address turns the robot off. */
export const updateExternalBotUrl = async (
  companyId: number,
  whatsappId: unknown,
  url: unknown
): Promise<ExternalBotView> => {
  const whatsapp = await requireConnection(companyId, whatsappId);
  const normalized = normalizeExternalBotUrl(url, production);
  const bot = await findOrBuild(companyId, whatsapp.id);
  bot.url = normalized;
  await bot.save();
  if (!normalized) await releaseTickets(companyId, whatsapp.id);
  return view(bot);
};

/** Which tickets the robot takes (KOM-539, KOM-622). */
export const updateExternalBotScope = async (
  companyId: number,
  whatsappId: unknown,
  scope: unknown
): Promise<ExternalBotView> => {
  const whatsapp = await requireConnection(companyId, whatsappId);
  const normalized = normalizeExternalBotScope(scope);
  const bot = await findOrBuild(companyId, whatsapp.id);
  bot.scope = normalized;
  await bot.save();
  await releaseOutOfScope(companyId, whatsapp.id, normalized);
  return view(bot);
};

/** A new key replaces the old one, which stops working at once. */
export const regenerateExternalBotKey = async (
  companyId: number,
  whatsappId: unknown
): Promise<ExternalBotView & { key: string }> => {
  const whatsapp = await requireConnection(companyId, whatsappId);
  const key = generateExternalBotKey();
  const { encryptedValue } = encryptCredential(
    companyId,
    externalBotKeyName(whatsapp.id),
    key
  );
  const bot = await findOrBuild(companyId, whatsapp.id);
  bot.keyHash = hashExternalBotKey(key);
  bot.keyEncrypted = encryptedValue;
  await bot.save();
  return { ...view(bot), key };
};

export const removeExternalBot = async (
  companyId: number,
  whatsappId: unknown
): Promise<ExternalBotView> => {
  const whatsapp = await requireConnection(companyId, whatsappId);
  await ExternalBot.destroy({ where: { companyId, whatsappId: whatsapp.id } });
  await releaseTickets(companyId, whatsapp.id);
  return view(null);
};
