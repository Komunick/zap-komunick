// Zap Komunick: disabled user accounts (docs/PRD.md, RF-035). A disabled
// account keeps its history, tickets and messages, but cannot sign in, loses
// the sessions already open and leaves the lists of who can take a ticket.

export interface UserStatusActor {
  id: number;
  companyId: number;
  profile: string;
  super?: boolean;
}

export interface UserStatusTarget {
  id: number;
  companyId: number;
  super?: boolean;
}

/** Same lifetime as the access token (config/auth.ts, expiresIn). */
export const ACCESS_TOKEN_LIFETIME_MS = 15 * 60 * 1000;

export const isUserDisabled = (
  user: { disabledAt?: Date | string | null } | null | undefined
): boolean => !!user?.disabledAt;

/** Sequelize filter for the accounts that are not disabled. */
export const activeUserWhere = { disabledAt: null } as const;

/**
 * Who may disable or re-enable whom. Returns the error code that refuses the
 * change, or null when it is allowed.
 */
export function userStatusChangeError(
  actor: UserStatusActor | null | undefined,
  target: UserStatusTarget | null | undefined
): string | null {
  if (!target) return "ERR_NO_USER_FOUND";
  if (!actor) return "ERR_NO_PERMISSION";
  if (!actor.super) {
    if (actor.profile !== "admin") return "ERR_NO_PERMISSION";
    if (actor.companyId !== target.companyId) return "ERR_FORBIDDEN";
    if (target.super) return "ERR_FORBIDDEN";
  }
  // the first account is the system owner, like in user deletion
  if (target.id === 1) return "ERR_FORBIDDEN";
  // nobody locks themselves out
  if (target.id === actor.id) return "ERR_CANNOT_DISABLE_SELF";
  return null;
}

/** `?includeDisabled=true` on the user lists (filters of past work). */
export const wantsDisabledUsers = (value: unknown): boolean =>
  value === true || value === "true" || value === "1";

/**
 * Access tokens are checked without the database (middleware/isAuth.ts), so
 * a disabled account keeps a working token for up to 15 minutes. This list
 * refuses, in that window, every token issued before the account was
 * disabled. It is filled again at startup from the accounts disabled in the
 * last 15 minutes.
 */
const revokedAt = new Map<number, number>();

export function revokeUserSessions(userId: number, at = Date.now()): void {
  revokedAt.set(Number(userId), at);
}

export function clearRevokedUserSessions(userId: number): void {
  revokedAt.delete(Number(userId));
}

export function isAccessTokenRevoked(
  userId: number | string,
  issuedAtSeconds: number | undefined,
  now = Date.now()
): boolean {
  const id = Number(userId);
  const at = revokedAt.get(id);
  if (at === undefined) return false;
  if (now - at > ACCESS_TOKEN_LIFETIME_MS) {
    // every token issued before `at` has already expired
    revokedAt.delete(id);
    return false;
  }
  if (!Number.isFinite(issuedAtSeconds)) return true;
  // `iat` has one-second precision: a token of the same second is refused
  return issuedAtSeconds * 1000 <= at;
}

export function resetRevokedUserSessions(): void {
  revokedAt.clear();
}
