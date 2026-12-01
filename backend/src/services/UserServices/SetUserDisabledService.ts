import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import User from "../../models/User";
import Company from "../../models/Company";
import Plan from "../../models/Plan";
import Queue from "../../models/Queue";
import UserSocketSession from "../../models/UserSocketSession";
import {
  ACCESS_TOKEN_LIFETIME_MS,
  activeUserWhere,
  clearRevokedUserSessions,
  isUserDisabled,
  revokeUserSessions,
  userStatusChangeError
} from "../../helpers/UserDisable";
import { getIO } from "../../libs/socket";
import { logger } from "../../utils/logger";

// Zap Komunick: disable or re-enable a user account (docs/PRD.md, RF-035).

interface Request {
  userId: number | string;
  disabled: boolean;
  requestUserId: number | string;
}

export interface UserStatusResult {
  id: number;
  name: string;
  email: string;
  profile: string;
  super: boolean;
  companyId: number;
  disabledAt: Date | null;
  queues: Queue[];
  twoFactorEnabled: boolean;
  changed: boolean;
}

const serialize = (user: User, changed: boolean): UserStatusResult => ({
  id: user.id,
  name: user.name,
  email: user.email,
  profile: user.profile,
  super: !!user.super,
  companyId: user.companyId,
  disabledAt: user.disabledAt ?? null,
  queues: user.queues,
  twoFactorEnabled: user.twoFactorEnabled,
  changed
});

/** Ends every browser session of the account right away. */
const endOpenSessions = async (user: User): Promise<void> => {
  try {
    const io = getIO();
    // the user-<id> room receives the same update the company receives, so a
    // current frontend signs out with the right message before the cut
    io.to(`user-${user.id}`).emit(`company-${user.companyId}-user`, {
      action: "update",
      user: serialize(user, true)
    });
    io.in(`user-${user.id}`).disconnectSockets(true);
  } catch (err) {
    logger.warn({ err: err?.message }, "disable user: socket unavailable");
  }
  await UserSocketSession.update(
    { active: false },
    { where: { userId: user.id, active: true } }
  );
};

const SetUserDisabledService = async ({
  userId,
  disabled,
  requestUserId
}: Request): Promise<UserStatusResult> => {
  if (typeof disabled !== "boolean") {
    throw new AppError("ERR_INVALID_USER_STATUS", 400);
  }
  if (!Number.isSafeInteger(Number(userId)) || Number(userId) <= 0) {
    throw new AppError("ERR_NO_USER_FOUND", 404);
  }

  const [actor, user] = await Promise.all([
    User.findByPk(requestUserId, {
      attributes: ["id", "companyId", "profile", "super"]
    }),
    User.findByPk(userId, {
      attributes: [
        "id",
        "name",
        "email",
        "profile",
        "super",
        "companyId",
        "tokenVersion",
        "disabledAt",
        "twoFactorEnabled"
      ],
      include: [{ model: Queue, as: "queues", attributes: ["id", "name"] }]
    })
  ]);

  const refusal = userStatusChangeError(actor, user);
  if (refusal) {
    const status = refusal === "ERR_NO_USER_FOUND" ? 404 : 403;
    throw new AppError(refusal, status);
  }

  if (isUserDisabled(user) === disabled) {
    return serialize(user, false);
  }

  if (disabled) {
    const at = new Date();
    // the new token version also refuses the refresh cookies already issued
    await user.update({ disabledAt: at, tokenVersion: user.tokenVersion + 1 });
    revokeUserSessions(user.id, at.getTime());
    await endOpenSessions(user);
    return serialize(user, true);
  }

  // re-enabling counts again against the plan limit, like a new account
  const company = await Company.findByPk(user.companyId, {
    include: [{ model: Plan, as: "plan" }]
  });
  if (company?.plan) {
    const active = await User.count({
      where: {
        companyId: user.companyId,
        id: { [Op.ne]: user.id },
        ...activeUserWhere
      }
    });
    if (active >= company.plan.users) {
      throw new AppError("ERR_USER_LIMIT_REACHED", 400);
    }
  }

  await user.update({ disabledAt: null });
  clearRevokedUserSessions(user.id);
  return serialize(user, true);
};

/**
 * After a restart, accounts disabled in the last 15 minutes may still hold a
 * valid access token: put them back in the list that refuses those tokens.
 */
export const loadRecentlyDisabledUsers = async (
  now = Date.now()
): Promise<number> => {
  const users = await User.findAll({
    where: {
      disabledAt: { [Op.gte]: new Date(now - ACCESS_TOKEN_LIFETIME_MS) }
    },
    attributes: ["id", "disabledAt"]
  });
  users.forEach(user =>
    revokeUserSessions(user.id, new Date(user.disabledAt).getTime())
  );
  return users.length;
};

export default SetUserDisabledService;
