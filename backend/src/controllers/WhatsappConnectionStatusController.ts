import { Request, Response } from "express";
import { summarizeConnections } from "../helpers/WhatsappConnectionRules";
import Whatsapp from "../models/Whatsapp";

// Zap Komunick: the state of the WhatsApp connections of the company, for
// every user (docs/PRD.md, RF-045). GET /whatsapp answers an empty list to
// whoever is not an administrator, on purpose: it carries the session. This
// one reads and answers only the name and the state.
export const index = async (req: Request, res: Response): Promise<Response> => {
  const { companyId } = req.user;

  const whatsapps = await Whatsapp.findAll({
    attributes: ["id", "name", "status", "channel", "official"],
    where: { companyId },
    order: [["name", "ASC"]]
  });

  res.setHeader("Cache-Control", "private, no-store");
  return res.status(200).json(summarizeConnections(whatsapps));
};
