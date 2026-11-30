import { Request, Response } from "express";
import { getIO } from "../libs/socket";

import AppError from "../errors/AppError";

import CreateUserService from "../services/UserServices/CreateUserService";
import ListUsersService from "../services/UserServices/ListUsersService";
import UpdateUserService from "../services/UserServices/UpdateUserService";
import ShowUserService from "../services/UserServices/ShowUserService";
import DeleteUserService from "../services/UserServices/DeleteUserService";
import SimpleListService from "../services/UserServices/SimpleListService";
import OnlineUsersService from "../services/UserServices/OnlineUsersService";
import SetUserDisabledService from "../services/UserServices/SetUserDisabledService";
import { wantsDisabledUsers } from "../helpers/UserDisable";
import User from "../models/User";
import { auditRequest } from "../services/AuditServices/RecordAuditService";

type IndexQuery = {
  searchParam: string;
  pageNumber: string;
  includeDisabled?: string;
};

export const index = async (req: Request, res: Response): Promise<Response> => {
  const { searchParam, pageNumber, includeDisabled } = req.query as IndexQuery;
  const { companyId, profile } = req.user;

  const { users, count, hasMore } = await ListUsersService({
    searchParam,
    pageNumber,
    companyId,
    profile,
    includeDisabled: wantsDisabledUsers(includeDisabled)
  });

  return res.json({ users, count, hasMore });
};

export const store = async (req: Request, res: Response): Promise<Response> => {
  const {
    email,
    password,
    name,
    profile,
    companyId: bodyCompanyId,
    queueIds,
    accessHours
  } = req.body;
  let userCompanyId: number | null = null;

  let requestUser: User = null;

  if (req.user !== undefined) {
    const { companyId: cId } = req.user;
    userCompanyId = cId;
    requestUser = await User.findByPk(req.user.id);
  }

  const newUserCompanyId = bodyCompanyId || userCompanyId;

  if (req.user?.profile !== "admin") {
    throw new AppError("ERR_NO_PERMISSION", 403);
  } else if (newUserCompanyId !== req.user?.companyId && !requestUser?.super) {
    throw new AppError("ERR_NO_SUPER", 403);
  }

  const user = await CreateUserService({
    email,
    password,
    name,
    profile,
    companyId: newUserCompanyId,
    queueIds,
    accessHours
  });
  auditRequest(req, "user.created", "user", user.id);

  const io = getIO();
  io.to(`company-${userCompanyId}-mainchannel`).emit(
    `company-${userCompanyId}-user`,
    {
      action: "create",
      user
    }
  );

  return res.status(200).json(user);
};

export const show = async (req: Request, res: Response): Promise<Response> => {
  const { userId } = req.params;

  const user = await ShowUserService(userId, req.user.id);

  return res.status(200).json(user);
};

export const update = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { id: requestUserId, companyId } = req.user;
  const { userId } = req.params;
  const userData = req.body;

  const user = await UpdateUserService({
    userData,
    userId,
    requestUserId: +requestUserId
  });
  auditRequest(req, "user.updated", "user", userId, {
    fields: Object.keys(userData).filter(key =>
      [
        "name",
        "email",
        "password",
        "profile",
        "queueIds",
        "accessHours"
      ].includes(key)
    )
  });

  const io = getIO();
  io.to(`company-${companyId}-mainchannel`).emit(`company-${companyId}-user`, {
    action: "update",
    user
  });

  return res.status(200).json(user);
};

export const remove = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { userId } = req.params;
  const { companyId } = req.user;

  if (req.user.profile !== "admin") {
    throw new AppError("ERR_NO_PERMISSION", 403);
  }

  if (Number(userId) === 1) {
    throw new AppError("ERR_FORBIDDEN", 403);
  }

  await DeleteUserService(userId, req.user.id);
  auditRequest(req, "user.deleted", "user", userId);

  const io = getIO();
  io.to(`company-${companyId}-mainchannel`).emit(`company-${companyId}-user`, {
    action: "delete",
    userId
  });

  return res.status(200).json({ message: "User deleted" });
};

// Zap Komunick: who of the team is online and how busy (RF-013)
export const online = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { companyId } = req.user;
  return res.status(200).json(await OnlineUsersService(companyId));
};

export const list = async (req: Request, res: Response): Promise<Response> => {
  const { companyId } = req.query;
  const { companyId: userCompanyId } = req.user;

  if (!req.user.isSuper && companyId && +companyId !== userCompanyId) {
    throw new AppError("ERR_FORBIDDEN", 403);
  }

  const users = await SimpleListService({
    companyId: companyId ? +companyId : userCompanyId,
    includeDisabled: wantsDisabledUsers(req.query.includeDisabled)
  });

  return res.status(200).json(users);
};

// Zap Komunick: disable or re-enable an account (RF-035)
export const setDisabled = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { userId } = req.params;
  const { companyId } = req.user;
  const disabled = req.body?.disabled;

  const { changed, ...user } = await SetUserDisabledService({
    userId,
    disabled,
    requestUserId: req.user.id
  });

  if (changed) {
    auditRequest(
      req,
      disabled ? "user.disabled" : "user.enabled",
      "user",
      user.id
    );
    const io = getIO();
    io.to(`company-${companyId}-mainchannel`).emit(
      `company-${companyId}-user`,
      { action: "update", user }
    );
  }

  return res.status(200).json(user);
};
