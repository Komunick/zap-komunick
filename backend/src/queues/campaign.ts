import Queue from "bull";
import moment from "moment";
import { QueryTypes } from "sequelize";
import { isEmpty, isNil, isArray } from "lodash";
import path from "path";
import { AnyMessageContent, generateMessageIDV2 } from "libzapitu-rf";
import Campaign from "../models/Campaign";
import ContactList from "../models/ContactList";
import ContactListItem from "../models/ContactListItem";
import CampaignSetting from "../models/CampaignSetting";
import CampaignShipping from "../models/CampaignShipping";
import Whatsapp from "../models/Whatsapp";
import { getMessageFileOptions } from "../services/WbotServices/SendWhatsAppMedia";
import {
  acceptedColumn,
  messageIdColumn,
  markPartFailed,
  Part,
  publishCampaignProgress
} from "../services/CampaignService/CampaignDelivery";
import sequelize from "../database";
import { logger } from "../utils/logger";
import { randomValue } from "../helpers/randomValue";
import { parseToMilliseconds } from "../helpers/parseToMilliseconds";
import normalizePhone from "../helpers/NormalizePhone";
import GetWhatsappWbot from "../helpers/GetWhatsappWbot";
import OutOfTicketMessage from "../models/OutOfTicketMessages";
import { Session } from "../libs/wbot";
import { getJidOf } from "../services/WbotServices/getJidOf";
import { clearRepeatableJobsFromQueues } from "./repeatableJobs";

const connection = process.env.REDIS_URI || "";
export const campaignQueue = new Queue("CampaignQueue", connection);

type CampaignVariables = { key: string; value: string }[];
interface ProcessCampaignData {
  id: number;
  delay: number;
}

interface DispatchCampaignData {
  campaignId: number;
  campaignShippingId: number;
  contactListItemId: number;
}

async function handleVerifyCampaigns() {
  /**
   * @todo
   * Implementar filtro de campanhas
   */
  const campaigns: { id: number; scheduledAt: string }[] =
    await sequelize.query(
      `select id, "scheduledAt" from "Campaigns" c
    where "scheduledAt" between now() and now() + '1 hour'::interval and status = 'PROGRAMADA'`,
      { type: QueryTypes.SELECT }
    );

  if (campaigns.length) {
    logger.info(`Campanhas encontradas: ${campaigns.length}`);
  }
  campaigns.forEach(campaign => {
    try {
      const now = moment();
      const scheduledAt = moment(campaign.scheduledAt);
      const delay = scheduledAt.diff(now, "milliseconds");
      logger.info(
        `Campanha enviada para a fila de processamento: Campanha=${campaign.id}, Delay Inicial=${delay}`
      );
      campaignQueue.add(
        "ProcessCampaign",
        {
          id: campaign.id,
          delay
        },
        {
          removeOnComplete: true,
          removeOnFail: 100
        }
      );
    } catch (err) {
      logger.error({ message: err?.message }, "Error verifying campaigns");
    }
  });
}

async function getCampaign(id: number) {
  return Campaign.findByPk(id, {
    include: [
      {
        model: ContactList,
        as: "contactList",
        attributes: ["id", "name"],
        include: [
          {
            model: ContactListItem,
            as: "contacts",
            attributes: ["id", "name", "number", "email", "isWhatsappValid"],
            where: { isWhatsappValid: true }
          }
        ]
      },
      {
        model: Whatsapp,
        as: "whatsapp",
        attributes: ["id", "name"]
      },
      {
        model: CampaignShipping,
        as: "shipping",
        include: [{ model: ContactListItem, as: "contact" }]
      }
    ]
  });
}

async function getSettings(campaign) {
  const settings = await CampaignSetting.findAll({
    where: { companyId: campaign.companyId },
    attributes: ["key", "value"]
  });

  let messageInterval = 20;
  let longerIntervalAfter = 20;
  let greaterInterval = 60;
  let variables: CampaignVariables = [];

  settings.forEach(setting => {
    if (setting.key === "messageInterval") {
      messageInterval = JSON.parse(setting.value);
    }
    if (setting.key === "longerIntervalAfter") {
      longerIntervalAfter = JSON.parse(setting.value);
    }
    if (setting.key === "greaterInterval") {
      greaterInterval = JSON.parse(setting.value);
    }
    if (setting.key === "variables") {
      variables = JSON.parse(setting.value);
    }
  });

  return {
    messageInterval,
    longerIntervalAfter,
    greaterInterval,
    variables
  };
}

function getCampaignValidMessages(campaign) {
  const messages = [];

  if (!isEmpty(campaign.message1) && !isNil(campaign.message1)) {
    messages.push(campaign.message1);
  }

  if (!isEmpty(campaign.message2) && !isNil(campaign.message2)) {
    messages.push(campaign.message2);
  }

  if (!isEmpty(campaign.message3) && !isNil(campaign.message3)) {
    messages.push(campaign.message3);
  }

  if (!isEmpty(campaign.message4) && !isNil(campaign.message4)) {
    messages.push(campaign.message4);
  }

  if (!isEmpty(campaign.message5) && !isNil(campaign.message5)) {
    messages.push(campaign.message5);
  }

  return messages;
}

function getCampaignValidConfirmationMessages(campaign) {
  const messages = [];

  if (
    !isEmpty(campaign.confirmationMessage1) &&
    !isNil(campaign.confirmationMessage1)
  ) {
    messages.push(campaign.confirmationMessage1);
  }

  if (
    !isEmpty(campaign.confirmationMessage2) &&
    !isNil(campaign.confirmationMessage2)
  ) {
    messages.push(campaign.confirmationMessage2);
  }

  if (
    !isEmpty(campaign.confirmationMessage3) &&
    !isNil(campaign.confirmationMessage3)
  ) {
    messages.push(campaign.confirmationMessage3);
  }

  if (
    !isEmpty(campaign.confirmationMessage4) &&
    !isNil(campaign.confirmationMessage4)
  ) {
    messages.push(campaign.confirmationMessage4);
  }

  if (
    !isEmpty(campaign.confirmationMessage5) &&
    !isNil(campaign.confirmationMessage5)
  ) {
    messages.push(campaign.confirmationMessage5);
  }

  return messages;
}

function getProcessedMessage(
  msg: string,
  variables: CampaignVariables,
  contact: ContactListItem
) {
  let finalMessage = msg;

  if (finalMessage.includes("{nome}")) {
    finalMessage = finalMessage.replace(/{nome}/g, contact.name);
  }

  if (finalMessage.includes("{email}")) {
    finalMessage = finalMessage.replace(/{email}/g, contact.email);
  }

  if (finalMessage.includes("{numero}")) {
    finalMessage = finalMessage.replace(/{numero}/g, contact.number);
  }

  variables.forEach(variable => {
    if (finalMessage.includes(`{${variable.key}}`)) {
      const regex = new RegExp(`{${variable.key}}`, "g");
      finalMessage = finalMessage.replace(regex, variable.value);
    }
  });

  return finalMessage;
}

async function prepareContact(
  campaign: Campaign,
  variables: CampaignVariables,
  contact: ContactListItem,
  delay: number,
  messages: string[],
  confirmationMessages: string[]
) {
  const campaignShipping: Partial<CampaignShipping> = {};
  campaignShipping.number = contact.number.endsWith("@lid")
    ? contact.number
    : normalizePhone(contact.number).phone;
  campaignShipping.contactId = contact.id;
  campaignShipping.campaignId = campaign.id;

  if (messages.length) {
    const radomIndex = randomValue(0, messages.length);
    const message = getProcessedMessage(
      messages[radomIndex],
      variables,
      contact
    );
    campaignShipping.message = `${message}`;
  }

  if (campaign.confirmation) {
    if (confirmationMessages.length) {
      const radomIndex = randomValue(0, confirmationMessages.length);
      const message = getProcessedMessage(
        confirmationMessages[radomIndex],
        variables,
        contact
      );
      campaignShipping.confirmationMessage = `${message}`;
    }
  }

  const [record, created] = await CampaignShipping.findOrCreate({
    where: {
      campaignId: campaignShipping.campaignId,
      contactId: campaignShipping.contactId
    },
    defaults: campaignShipping
  });

  if (
    !created &&
    record.deliveredAt === null &&
    record.confirmationRequestedAt === null &&
    !record.textMessageId
  ) {
    record.set(campaignShipping);
    await record.save();
  }

  if (
    !record.deliveredAt &&
    record.confirmation !== false &&
    (!record.confirmationRequestedAt || record.confirmation)
  ) {
    const nextJob = await campaignQueue.add(
      "DispatchCampaign",
      {
        campaignId: campaign.id,
        campaignShippingId: record.id,
        contactListItemId: contact.id
      },
      {
        delay,
        removeOnComplete: true,
        removeOnFail: 100
      }
    );

    await record.update({ jobId: `${nextJob.id}` });
  }
}

async function handleProcessCampaign(job) {
  try {
    const { id }: ProcessCampaignData = job.data;
    let { delay }: ProcessCampaignData = job.data;
    const campaign = await getCampaign(id);
    const settings = await getSettings(campaign);
    if (campaign) {
      const { contacts } = campaign.contactList;
      const messages = getCampaignValidMessages(campaign);
      const confirmationMessages = campaign.confirmation
        ? getCampaignValidConfirmationMessages(campaign)
        : null;
      if (isArray(contacts)) {
        await campaign.update({ status: "EM_ANDAMENTO" });
        let index = 0;
        contacts.forEach(contact => {
          prepareContact(
            campaign,
            settings.variables,
            contact,
            delay,
            messages,
            confirmationMessages
          ).then(() => {
            logger.info(
              `Registro enviado pra fila de disparo: Campanha=${campaign.id};Contato=${contact.name};Delay=${delay}`
            );
          });

          index += 1;
          if (index % settings.longerIntervalAfter === 0) {
            // intervalo maior após intervalo configurado de mensagens
            delay += parseToMilliseconds(settings.greaterInterval);
          } else {
            delay += parseToMilliseconds(
              randomValue(0, settings.messageInterval)
            );
          }
        });
      }
    }
  } catch (err) {
    logger.error({ message: err?.message }, "Error processing campaign");
  }
}

async function sendPart(
  campaign: Campaign,
  shipping: CampaignShipping,
  part: Part,
  wbot: Session,
  jid: string,
  prepare: () => Promise<AnyMessageContent>
): Promise<boolean> {
  const key = messageIdColumn[part],
    accepted = acceptedColumn[part];
  if (shipping[accepted]) return true;
  // Reserve the same id passed to the WhatsApp driver so an early receipt
  // can be recorded even before sendMessage has returned.
  const id = generateMessageIDV2(wbot.user?.id);
  const where = { id: shipping.id, campaignId: campaign.id, deliveredAt: null };
  const [claimed] = await CampaignShipping.update(
    { [key]: id },
    {
      where: { ...where, [key]: null, [accepted]: null }
    }
  );
  if (!claimed) return false;
  let result: Awaited<ReturnType<Session["sendMessage"]>>;
  try {
    const content = await prepare();
    if (!content || !Object.keys(content).length)
      throw new Error("ERR_CAMPAIGN_MEDIA");
    result = await wbot.sendMessage(jid, content, { messageId: id });
    if (!result?.key?.id) throw new Error("ERR_SENDING_WAPP_MSG");
  } catch (err) {
    await markPartFailed(shipping, part, id);
    throw err;
  }
  const [saved] = await CampaignShipping.update(
    {
      [key]: result.key.id,
      [accepted]: new Date()
    },
    { where: { id: shipping.id, [key]: id } }
  );
  if (!saved) return false;
  await CampaignShipping.update(
    { failedAt: null, failedPart: null },
    { where: { id: shipping.id, failedPart: part } }
  );
  try {
    wbot.cacheMessage(result);
    await OutOfTicketMessage.create({
      id: result.key.id,
      dataJson: JSON.stringify(result),
      whatsappId: campaign.whatsappId
    });
  } catch {
    logger.warn(
      { campaignId: campaign.id },
      "Campaign message accepted, cache unavailable"
    );
  }
  return true;
}

async function handleDispatchCampaign(job: { data: DispatchCampaignData }) {
  const { campaignShippingId, campaignId } = job.data;
  const campaign = await Campaign.findByPk(campaignId, {
    include: [{ model: Whatsapp, as: "whatsapp" }]
  });
  if (!campaign || campaign.status !== "EM_ANDAMENTO") return;
  const shipping = await CampaignShipping.findByPk(campaignShippingId);
  if (
    !shipping ||
    shipping.campaignId !== campaignId ||
    shipping.deliveredAt ||
    shipping.confirmation === false ||
    (shipping.confirmationRequestedAt && !shipping.confirmation)
  )
    return;
  const number = String(shipping.number);
  const jid = number.endsWith("@lid")
    ? number
    : getJidOf(number.replace(/\D/g, ""));
  let wbot: Session;
  try {
    try {
      wbot = await GetWhatsappWbot(campaign.whatsapp);
    } catch (error) {
      const part: Part =
        campaign.confirmation && shipping.confirmation === null
          ? "request"
          : shipping.textAcceptedAt
            ? "media"
            : "text";
      if (part !== "media" || campaign.mediaPath) {
        await markPartFailed(shipping, part, null);
      }
      throw error;
    }
    if (campaign.confirmation && shipping.confirmation === null) {
      await sendPart(campaign, shipping, "request", wbot, jid, async () => ({
        text: shipping.confirmationMessage
      }));
    } else {
      const ready = await sendPart(
        campaign,
        shipping,
        "text",
        wbot,
        jid,
        async () => ({ text: shipping.message })
      );
      if (ready && campaign.mediaPath) {
        await sendPart(campaign, shipping, "media", wbot, jid, () =>
          getMessageFileOptions(
            campaign.mediaName,
            path.resolve("public", campaign.mediaPath)
          )
        );
      }
    }
  } finally {
    await publishCampaignProgress(campaign.id).catch(() =>
      logger.warn({ campaignId }, "Could not publish campaign progress")
    );
  }
}

export async function startCampaignQueues() {
  await clearRepeatableJobsFromQueues([
    { name: "CampaignQueue", queue: campaignQueue }
  ]);

  campaignQueue.process("VerifyCampaignsDatabase", handleVerifyCampaigns);
  campaignQueue.process("ProcessCampaign", handleProcessCampaign);
  campaignQueue.process("DispatchCampaign", handleDispatchCampaign);
  campaignQueue.process("DispatchConfirmedCampaign", handleDispatchCampaign);

  campaignQueue.add(
    "VerifyCampaignsDatabase",
    {},
    {
      repeat: { cron: "*/20 * * * * *" },
      removeOnComplete: true,
      removeOnFail: 100
    }
  );
}
