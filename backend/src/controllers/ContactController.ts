import * as Yup from "yup";
import { Request, Response } from "express";
import { stringify } from "csv";
import fs from "fs";
import { getIO } from "../libs/socket";

import ListContactsService from "../services/ContactServices/ListContactsService";
import CreateContactService from "../services/ContactServices/CreateContactService";
import ShowContactService from "../services/ContactServices/ShowContactService";
import UpdateContactService from "../services/ContactServices/UpdateContactService";
import DeleteContactService from "../services/ContactServices/DeleteContactService";
import FindOrCreateContactService from "../services/ContactServices/FindOrCreateContactService";
import SetContactWalletService from "../services/ContactServices/SetContactWalletService";

import CheckContactNumber, {
  CheckNumberAndCreateContact,
  IOnWhatsapp
} from "../services/WbotServices/CheckNumber";
import AppError from "../errors/AppError";
import SimpleListService, {
  SearchContactParams
} from "../services/ContactServices/SimpleListService";
import ContactCustomField from "../models/ContactCustomField";

import Contact from "../models/Contact";
import { GetCompanySetting } from "../helpers/CheckSettings";
import WhatsappLidMap from "../models/WhatsappLidMap";
import { verifyContact } from "../services/WbotServices/verifyContact";
import { getWbot } from "../libs/wbot";
import GetDefaultWhatsApp from "../helpers/GetDefaultWhatsApp";
import { csvDetectDelimiter } from "../helpers/csvDetectDelimiter";
import { parseWalletBulk } from "../helpers/WalletBulk";
import SetWalletBulkService from "../services/ContactServices/SetWalletBulkService";
import ImportContactsSpreadsheetService from "../services/ContactServices/ImportContactsSpreadsheetService";

type IndexQuery = {
  searchParam: string;
  pageNumber: string;
  walletUserId?: string;
  tagIds?: string;
};

type IndexGetContactQuery = {
  name: string;
  number: string;
};

interface ExtraInfo extends ContactCustomField {
  name: string;
  value: string;
}
interface ContactData {
  name: string;
  number: string;
  email?: string;
  isGroup?: boolean;
  extraInfo?: ExtraInfo[];
}

export const index = async (req: Request, res: Response): Promise<Response> => {
  const {
    searchParam,
    pageNumber,
    walletUserId,
    tagIds: tagIdsText
  } = req.query as IndexQuery;

  // Zap Komunick: filter by tags (RF-019); only whole positive ids
  let tagIds: number[] = [];
  try {
    tagIds = (JSON.parse(tagIdsText || "[]") as unknown[])
      .map(Number)
      .filter(n => Number.isInteger(n) && n > 0)
      .slice(0, 20);
  } catch {
    throw new AppError("ERR_INVALID_TAG_FILTER", 400);
  }
  const { companyId } = req.user;

  const { contacts, count, hasMore } = await ListContactsService({
    searchParam,
    pageNumber,
    companyId,
    walletUserId:
      walletUserId === "me"
        ? Number(req.user.id)
        : Number(walletUserId) || undefined,
    withoutWallet: walletUserId === "none",
    tagIds
  });

  return res.json({ contacts, count, hasMore });
};

export const findOrInsertContact = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { name, number } = req.body as IndexGetContactQuery;
  const { companyId } = req.user;

  const contact = await FindOrCreateContactService({
    name,
    number,
    companyId
  });

  return res.status(200).json(contact);
};

export const store = async (req: Request, res: Response): Promise<Response> => {
  const { companyId } = req.user;
  const newContact: ContactData = req.body;
  newContact.number = newContact.number.replace("-", "").replace(" ", "");

  const schema = Yup.object().shape({
    name: Yup.string().required(),
    number: Yup.string()
      .required()
      .matches(/^\d+$/, "Invalid number format. Only numbers is allowed.")
  });

  try {
    await schema.validate(newContact);
  } catch (err: any) {
    throw new AppError(err.message);
  }

  let contact: Contact;
  if (!newContact.isGroup) {
    contact = await CheckNumberAndCreateContact(
      newContact.number,
      newContact.name,
      companyId
    );
  } else {
    contact = await CreateContactService({
      ...newContact,
      companyId
    });
  }

  const io = getIO();
  io.to(`company-${companyId}-mainchannel`).emit(
    `company-${companyId}-contact`,
    {
      action: "create",
      contact
    }
  );

  return res.status(200).json(contact);
};

export const show = async (req: Request, res: Response): Promise<Response> => {
  const { contactId } = req.params;
  const { companyId } = req.user;

  const contact = await ShowContactService(contactId, companyId);

  return res.status(200).json(contact);
};

export const update = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const contactData: ContactData = req.body;
  const { companyId } = req.user;

  const schema = Yup.object().shape({
    name: Yup.string(),
    number: Yup.string().matches(/^\d+(@lid)?$/, "ERR_CHECK_NUMBER")
  });

  try {
    await schema.validate(contactData);
  } catch (err: any) {
    throw new AppError(err.message);
  }

  let checked: IOnWhatsapp;
  if (!contactData.isGroup && contactData.number.match(/^\d+$/)) {
    checked = await CheckContactNumber(contactData.number, companyId);
    const number = checked.jid.replace(/\D/g, "");
    contactData.number = number;
  }

  const { contactId } = req.params;

  const contact = await UpdateContactService({
    contactData,
    contactId,
    companyId
  });

  if (checked) {
    await WhatsappLidMap.destroy({
      where: { contactId: contact.id }
    });
    const defaultWhatsapp = await GetDefaultWhatsApp(companyId);
    const wbot = getWbot(defaultWhatsapp.id);
    await verifyContact(
      { id: checked.jid, lid: checked.lid, name: contact.name },
      wbot,
      companyId
    );
  }

  const io = getIO();
  io.to(`company-${companyId}-mainchannel`).emit(
    `company-${companyId}-contact`,
    {
      action: "update",
      contact
    }
  );

  return res.status(200).json(contact);
};

export const remove = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { contactId } = req.params;
  const { companyId } = req.user;

  await ShowContactService(contactId, companyId);

  await DeleteContactService(contactId);

  const io = getIO();
  io.to(`company-${companyId}-mainchannel`).emit(
    `company-${companyId}-contact`,
    {
      action: "delete",
      contactId
    }
  );

  return res.status(200).json({ message: "Contact deleted" });
};

export const list = async (req: Request, res: Response): Promise<Response> => {
  const { name } = req.query as unknown as SearchContactParams;
  const { companyId } = req.user;

  const contacts = await SimpleListService({ name, companyId });

  return res.json(contacts);
};

export const storeTag = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { contactId } = req.params;
  const { tagId } = req.body;
  const { companyId } = req.user;

  const tagsMode = await GetCompanySetting(companyId, "tagsMode", "ticket");

  if (!["contact", "both"].includes(tagsMode)) {
    throw new AppError("ERR_INVALID_TAGMODE", 400);
  }

  const contact = await ShowContactService(contactId, companyId);

  await contact.$add("tags", tagId);

  return res.status(200).json({ message: "Tag added to contact" });
};

export const removeTag = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { contactId, tagId } = req.params;
  const { companyId } = req.user;

  const tagsMode = await GetCompanySetting(companyId, "tagsMode", "ticket");

  if (!["contact", "both"].includes(tagsMode)) {
    throw new AppError("ERR_INVALID_TAGMODE", 400);
  }

  const contact = await ShowContactService(contactId, companyId);

  await contact.$remove("tags", tagId);

  return res.status(200).json({ message: "Tag removed from contact" });
};

export const importCsv = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { companyId } = req.user;
  const { file } = req;

  if (!file) {
    throw new AppError("ERR_NO_FILE", 400);
  }

  // Zap Komunick: the upload sits in the public folder; never leave it there
  try {
    const result = await ImportContactsSpreadsheetService({
      companyId,
      fileName: file.originalname,
      content: fs.readFileSync(file.path)
    });
    return res.status(200).json(result);
  } finally {
    fs.rmSync(file.path, { force: true });
  }
};

export const exportCsv = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { companyId } = req.user;

  const contacts = await Contact.findAll({
    where: {
      companyId,
      channel: "whatsapp",
      isGroup: false
    },
    include: [
      {
        model: ContactCustomField,
        as: "extraInfo"
      }
    ]
  });

  const records = contacts.map((contact: any) => {
    const extraInfo = contact.extraInfo.map((info: any) => ({
      name: info.name,
      value: info.value
    }));

    return {
      Name: contact.name,
      Number: contact.number,
      Email: contact.email || "",
      ExtraInfo: JSON.stringify(extraInfo)
    };
  });

  stringify(
    records,
    { header: true, delimiter: csvDetectDelimiter(req) },
    (err, output) => {
      if (err) {
        throw new AppError("ERR_GENERATING_CSV", 500);
      }

      res.setHeader("Content-disposition", "attachment; filename=contacts.csv");
      res.set("Content-Type", "text/csv");
      res.status(200).send(output);
    }
  );

  return res;
};

// Zap Komunick: wallet in bulk, by selection or moving a whole wallet (RF-014)
export const updateWalletBulk = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { companyId } = req.user;
  const { request, error } = parseWalletBulk(req.body);
  if (error) {
    throw new AppError(error, 400);
  }

  const { updated, skippedGroups } = await SetWalletBulkService(
    request,
    companyId
  );

  const io = getIO();
  updated.forEach(contact => {
    io.to(`company-${companyId}-mainchannel`).emit(
      `company-${companyId}-contact`,
      { action: "update", contact }
    );
  });

  return res.status(200).json({ updated: updated.length, skippedGroups });
};

export const updateWallet = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { contactId } = req.params;
  const { companyId } = req.user;
  const walletUserId = Number(req.body?.walletUserId) || null;

  const contact = await SetContactWalletService({
    contactId,
    walletUserId,
    companyId
  });

  const io = getIO();
  io.to(`company-${companyId}-mainchannel`).emit(
    `company-${companyId}-contact`,
    {
      action: "update",
      contact
    }
  );

  return res.status(200).json(contact);
};
