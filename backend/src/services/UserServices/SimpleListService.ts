import User from "../../models/User";
import AppError from "../../errors/AppError";
import Queue from "../../models/Queue";
import { activeUserWhere } from "../../helpers/UserDisable";

interface Params {
  companyId: string | number;
  // Zap Komunick: disabled accounts only in filters of past work (RF-035)
  includeDisabled?: boolean;
}

const SimpleListService = async ({
  companyId,
  includeDisabled = false
}: Params): Promise<User[]> => {
  const users = await User.findAll({
    where: {
      companyId,
      ...(includeDisabled ? {} : activeUserWhere)
    },
    attributes: ["name", "id", "email", "disabledAt"],
    include: [{ model: Queue, as: "queues" }],
    order: [["id", "ASC"]]
  });

  if (!users) {
    throw new AppError("ERR_NO_USER_FOUND", 404);
  }

  return users;
};

export default SimpleListService;
