import { changesConnectionNotice } from "../../helpers/WhatsappConnectionRules";
import { getIO } from "../../libs/socket";
import Whatsapp from "../../models/Whatsapp";
import { logger } from "../../utils/logger";

// Zap Komunick: tells every user of the company that the state of a WhatsApp
// connection changed (docs/PRD.md, RF-045). The status is saved in many places
// (the socket of each session, the official channel, the Connections screen),
// and each of them only tells the administrators. Listening to the model
// covers all of them, and the ones that come from the Ticketz later, without
// editing each place.
//
// The event carries nothing: whoever receives it asks
// GET /whatsapp-connection-status, which answers only what that person may
// see.

const HOOK_NAME = "whatsappConnectionNotice";

export const connectionEvent = (companyId: number): string =>
  `company-${companyId}-whatsappConnection`;

/** Never throws: a failure here must not undo the change that was saved. */
export const notifyConnectionChange = (companyId: unknown): void => {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) return;

  try {
    getIO().to(`company-${id}-mainchannel`).emit(connectionEvent(id));
  } catch (err) {
    logger.warn(
      { err: err?.message, companyId: id },
      "could not tell the users about the WhatsApp connection"
    );
  }
};

// Sequelize types the saved fields by attribute and the filter as any kind of
// condition; here only their names and the company of a plain filter matter.
type SavedOptions = { fields?: unknown; where?: unknown };

const savedFields = (options?: SavedOptions): string[] | undefined =>
  Array.isArray(options?.fields) ? options.fields.map(String) : undefined;

const filteredCompany = (options?: SavedOptions): unknown =>
  (options?.where as { companyId?: unknown } | undefined)?.companyId;

export const registerWhatsappConnectionNotifier = (
  model: typeof Whatsapp = Whatsapp
): void => {
  model.addHook("afterCreate", HOOK_NAME, (whatsapp: Whatsapp) => {
    notifyConnectionChange(whatsapp.companyId);
  });

  model.addHook(
    "afterUpdate",
    HOOK_NAME,
    (whatsapp: Whatsapp, options: SavedOptions) => {
      if (changesConnectionNotice(savedFields(options))) {
        notifyConnectionChange(whatsapp.companyId);
      }
    }
  );

  model.addHook("afterDestroy", HOOK_NAME, (whatsapp: Whatsapp) => {
    notifyConnectionChange(whatsapp.companyId);
  });

  // Whatsapp.update(..., { where }) changes rows without loading them. The
  // company is only known when the filter names it, as the Connections screen
  // does; otherwise the next change saved on the connection tells the users.
  model.addHook("afterBulkUpdate", HOOK_NAME, (options: SavedOptions) => {
    if (changesConnectionNotice(savedFields(options))) {
      notifyConnectionChange(filteredCompany(options));
    }
  });
};
