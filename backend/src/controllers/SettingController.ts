import { Request, Response } from "express";

import AppError from "../errors/AppError";

import UpdateSettingService from "../services/SettingServices/UpdateSettingService";
import ListSettingsService from "../services/SettingServices/ListSettingsService";
import GetPublicSettingService from "../services/SettingServices/GetPublicSettingService";
import { GetSettingService } from "../services/SettingServices/GetSettingService";
import { triggerGracefulShutdown } from "../utils/shutdown";
import { auditRequest } from "../services/AuditServices/RecordAuditService";
import { IP_ALLOWLIST_KEYS } from "../services/SecurityServices/IpAllowlistService";
import { loadTicketViewer } from "../services/TicketServices/AuthorizeTicketContextService";
import { FORCE_MESSAGE_SIGNATURE } from "../helpers/MessageSignature";
import { RECENT_HISTORY_DAYS } from "../helpers/HistoryVisibility";

type LogoRequest = {
  mode: string;
};

type PrivateFileRequest = {
  settingKey: string;
};

const publicFileValidators: Record<string, (mimetype: string) => boolean> = {
  loginSidePanelImage: (mimetype: string) => mimetype.startsWith("image/"),
  loginBackgroundContent: (mimetype: string) =>
    mimetype.startsWith("image/") || mimetype.startsWith("video/")
};

export const index = async (req: Request, res: Response): Promise<Response> => {
  const settings = await ListSettingsService(req.user);

  return res.status(200).json(settings);
};

export const update = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { settingKey: key } = req.params;
  const { value } = req.body;
  const { companyId } = req.user;

  if (key.startsWith("_") && !req.user.isSuper) {
    throw new AppError("ERR_NO_PERMISSION", 403);
  }

  // Zap Komunick: the IP allowlist only goes through its own route, which
  // checks that the administrator is not locking himself out (RF-016)
  if (IP_ALLOWLIST_KEYS.includes(key)) {
    throw new AppError("ERR_USE_SECURITY_ROUTE", 400);
  }

  // A still-valid JWT from a transferred or demoted administrator grants no flag write.
  if (
    [
      "sciEnabled",
      "integratedAssistantEnabled",
      "generalTriageQueueId",
      "generalTriageTimeoutMinutes",
      RECENT_HISTORY_DAYS,
      FORCE_MESSAGE_SIGNATURE
    ].includes(key)
  ) {
    const viewer = await loadTicketViewer({ userId: req.user.id, companyId });
    if (!viewer.isAdmin) throw new AppError("ERR_NO_PERMISSION", 403);
  }

  const setting = await UpdateSettingService({
    key,
    value,
    companyId
  });

  auditRequest(req, "setting.updated", "setting", key, {
    changed: true
  });

  return res.status(200).json(setting);
};

export const publicShow = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { settingKey: key } = req.params;

  const settingValue = await GetPublicSettingService({ key });

  return res.status(200).json(settingValue);
};

export const show = async (req: Request, res: Response): Promise<Response> => {
  const { settingKey: key } = req.params;

  const settingValue = await GetSettingService({ key, user: req.user });

  return res.status(200).json(settingValue);
};

export const storeLogo = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const file = req.file as Express.Multer.File;
  const { mode }: LogoRequest = req.body;
  const { companyId } = req.user;
  const validModes = ["Light", "Dark", "Favicon"];

  if (validModes.indexOf(mode) === -1) {
    return res.status(406);
  }

  if (file && file.mimetype.startsWith("image/")) {
    const setting = await UpdateSettingService({
      key: `appLogo${mode}`,
      value: file.filename,
      companyId
    });

    return res.status(200).json(setting.value);
  }

  return res.status(406);
};

export const restart = async (
  _req: Request,
  res: Response
): Promise<Response> => {
  res.status(200).json({ message: "Server restarting..." });

  // Delay shutdown so the response can be sent before the process exits.
  // The Docker container will restart the process automatically.
  setTimeout(() => {
    triggerGracefulShutdown();
  }, 500);

  return res;
};

export const storePrivateFile = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const file = req.file as Express.Multer.File;
  const { settingKey }: PrivateFileRequest = req.body;
  const { companyId } = req.user;

  const setting = await UpdateSettingService({
    key: `_${settingKey}`,
    value: file.filename,
    companyId
  });

  return res.status(200).json(setting.value);
};

export const storePublicFile = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const file = req.file as Express.Multer.File;
  const { settingKey }: PrivateFileRequest = req.body;
  const { companyId } = req.user;

  if (!file || !settingKey) {
    throw new AppError("ERR_INVALID_UPLOAD", 406);
  }

  const validateMimetype = publicFileValidators[settingKey];

  if (!validateMimetype) {
    throw new AppError("ERR_INVALID_SETTING", 406);
  }

  if (!validateMimetype(file.mimetype)) {
    throw new AppError("ERR_INVALID_UPLOAD", 406);
  }

  const setting = await UpdateSettingService({
    key: settingKey,
    value: file.filename,
    companyId
  });

  return res.status(200).json(setting.value);
};
