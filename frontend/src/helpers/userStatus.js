// Zap Komunick: disabled user accounts on screen (docs/PRD.md, RF-035). The
// rule itself lives in the backend (helpers/UserDisable.ts); here it only
// decides what to show.
import { format, parseISO } from "date-fns";
import { i18n } from "../translate/i18n";

const noEscape = { interpolation: { escapeValue: false } };

export const isUserDisabled = user => !!user?.disabledAt;

/** Who sees the disable/enable button for `user`. */
export function canChangeUserStatus(currentUser, user) {
  if (!currentUser || !user) return false;
  if (currentUser.profile !== "admin" && !currentUser.super) return false;
  if (user.id === currentUser.id || user.id === 1) return false;
  if (user.super && !currentUser.super) return false;
  return true;
}

export function userStatusLabel(user) {
  if (!isUserDisabled(user)) return "";
  const date =
    typeof user.disabledAt === "string"
      ? parseISO(user.disabledAt)
      : new Date(user.disabledAt);
  if (Number.isNaN(date.getTime())) return i18n.t("userStatus.chip");
  return i18n.t("userStatus.chipSince", {
    date: format(date, "dd/MM/yyyy HH:mm"),
    ...noEscape
  });
}

/** Name in a filter of past work, marked when the account is disabled. */
export function userOptionLabel(user) {
  if (!user) return "";
  return isUserDisabled(user)
    ? `${user.name} ${i18n.t("userStatus.listSuffix")}`
    : user.name;
}
