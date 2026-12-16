import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import {
  decryptCredential,
  encryptCredential
} from "../../helpers/CredentialCipher";
import { parseOfficialCredentials } from "../../helpers/WhatsappOfficialRules";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import {
  OfficialGraphError,
  fetchOfficialPhoneNumber,
  subscribeOfficialApp
} from "./GraphClient";
import { startOfficialSession } from "./OfficialChannel";
import { officialTokenName } from "./OfficialSession";

// Zap Komunick: Meta account of an official channel, in Conexões (RF-036).
// The token goes in once and never comes back to the screen.

export interface OfficialAccountView {
  configured: boolean;
  phoneNumberId: string | null;
  wabaId: string | null;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
}

const loadOfficialWhatsapp = async (
  companyId: number,
  whatsappId: unknown
): Promise<Whatsapp> => {
  const id = Number(whatsappId);
  const whatsapp =
    Number.isSafeInteger(id) && id > 0
      ? await Whatsapp.findOne({ where: { id, companyId } })
      : null;
  if (!whatsapp) throw new AppError("ERR_NO_WAPP_FOUND", 404);
  if (!whatsapp.official) {
    throw new AppError("ERR_WHATSAPP_OFFICIAL_NOT_OFFICIAL", 400);
  }
  return whatsapp;
};

const view = (
  account: WhatsappOfficialAccount | null
): OfficialAccountView => ({
  configured: !!account,
  phoneNumberId: account?.phoneNumberId || null,
  wabaId: account?.wabaId || null,
  displayPhoneNumber: account?.displayPhoneNumber || null,
  verifiedName: account?.verifiedName || null
});

export const showOfficialAccount = async (
  companyId: number,
  whatsappId: unknown
): Promise<OfficialAccountView> => {
  const whatsapp = await loadOfficialWhatsapp(companyId, whatsappId);
  return view(
    await WhatsappOfficialAccount.findOne({
      where: { whatsappId: whatsapp.id, companyId }
    })
  );
};

/**
 * Checks the number on the Graph API with the token, subscribes the app to
 * the WhatsApp account (without it Meta sends no message here) and saves.
 * Without a new token, the saved one is used.
 */
export const saveOfficialAccount = async (
  companyId: number,
  whatsappId: unknown,
  body: unknown
): Promise<OfficialAccountView> => {
  const whatsapp = await loadOfficialWhatsapp(companyId, whatsappId);
  const existing = await WhatsappOfficialAccount.findOne({
    where: { whatsappId: whatsapp.id, companyId }
  });
  const credentials = parseOfficialCredentials(body, !existing);
  const name = officialTokenName(whatsapp.id);
  const token =
    credentials.token ||
    decryptCredential(companyId, name, existing.tokenEncrypted);

  const inUse = await WhatsappOfficialAccount.count({
    where: {
      phoneNumberId: credentials.phoneNumberId,
      whatsappId: { [Op.ne]: whatsapp.id }
    }
  });
  if (inUse) throw new AppError("ERR_WHATSAPP_OFFICIAL_NUMBER_IN_USE", 409);

  let number: { displayPhoneNumber: string; verifiedName: string };
  try {
    number = await fetchOfficialPhoneNumber(credentials.phoneNumberId, token);
    await subscribeOfficialApp(credentials.wabaId, token);
  } catch (err) {
    // Meta refused the ids or the token: the screen shows Meta's reason
    if (err instanceof OfficialGraphError) {
      throw new AppError("ERR_WHATSAPP_OFFICIAL_META_REFUSED", 400, "warn", {
        reason: err.failure.message
      });
    }
    throw err;
  }

  const data = {
    phoneNumberId: credentials.phoneNumberId,
    wabaId: credentials.wabaId,
    tokenEncrypted: credentials.token
      ? encryptCredential(companyId, name, credentials.token).encryptedValue
      : existing.tokenEncrypted,
    displayPhoneNumber: number.displayPhoneNumber || null,
    verifiedName: number.verifiedName || null
  };
  const account = existing
    ? await existing.update(data)
    : await WhatsappOfficialAccount.create({
        ...data,
        companyId,
        whatsappId: whatsapp.id
      } as WhatsappOfficialAccount);

  await startOfficialSession(whatsapp);
  return view(account);
};
