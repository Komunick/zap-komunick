import * as Yup from "yup";

import AppError from "../../errors/AppError";
import ShowUserService from "./ShowUserService";
import Company from "../../models/Company";
import User from "../../models/User";
import { AccessHours, normalizeAccessHours } from "../../helpers/AccessHours";
import { getIO } from "../../libs/socket";
import { refreshUserContextSockets } from "../SocketServices/TicketContextSocketService";

interface UserData {
  email?: string;
  password?: string;
  name?: string;
  profile?: string;
  companyId?: number;
  queueIds?: number[];
  accessHours?: AccessHours | null;
}

interface Request {
  userData: UserData;
  userId: string | number;
  requestUserId: number;
}

interface Response {
  id: number;
  name: string;
  email: string;
  profile: string;
}

const UpdateUserService = async ({
  userData,
  userId,
  requestUserId
}: Request): Promise<Response | undefined> => {
  const user = await ShowUserService(userId, requestUserId);

  const requestUser = await User.findByPk(requestUserId);

  if (
    !requestUser.super &&
    +userId !== requestUser.id &&
    (user.companyId !== requestUser.companyId ||
      requestUser.profile !== "admin")
  ) {
    throw new AppError("ERR_FORBIDDEN", 403);
  }

  const schema = Yup.object().shape({
    name: Yup.string().min(2),
    email: Yup.string().email(),
    profile: Yup.string(),
    password: Yup.string()
  });

  const { email, password, profile, name, queueIds = [] } = userData;

  try {
    await schema.validate({ email, password, profile, name });
  } catch (err: unknown) {
    throw new AppError((err as Error).message);
  }

  if (requestUser.profile === "admin") {
    let accessHours: AccessHours | null | undefined;
    if (userData.accessHours !== undefined) {
      try {
        accessHours = normalizeAccessHours(userData.accessHours);
      } catch {
        throw new AppError("ERR_INVALID_ACCESS_HOURS");
      }
    }

    await user.update({
      email,
      password,
      profile,
      name,
      accessHours
    });
    await user.$set("queues", queueIds);
  } else {
    await user.update({
      email,
      password,
      name
    });
  }

  await user.reload();
  await refreshUserContextSockets(getIO(), user.id);

  const company = await Company.findByPk(user.companyId);

  const serializedUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    profile: user.profile,
    companyId: user.companyId,
    company,
    queues: user.queues,
    twoFactorEnabled: user.twoFactorEnabled,
    disabledAt: user.disabledAt ?? null
  };

  return serializedUser;
};

export default UpdateUserService;
