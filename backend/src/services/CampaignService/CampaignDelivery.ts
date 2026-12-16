import { Op } from "sequelize";
import CampaignShipping from "../../models/CampaignShipping";
import Campaign from "../../models/Campaign";
import { getIO } from "../../libs/socket";
import ShowService from "./ShowService";

export type Part = "request" | "text" | "media";
export const messageIdColumn = {
  request: "requestMessageId",
  text: "textMessageId",
  media: "mediaMessageId"
} as const;
export const acceptedColumn = {
  request: "confirmationRequestedAt",
  text: "textAcceptedAt",
  media: "mediaAcceptedAt"
} as const;

export async function publishCampaignProgress(campaignId: number) {
  const data = await ShowService(campaignId);
  const { campaign } = data;
  if (
    campaign.status === "EM_ANDAMENTO" &&
    data.valids > 0 &&
    data.valids === data.delivered + data.declined &&
    !data.failed
  ) {
    const [closed] = await Campaign.update(
      { status: "FINALIZADA", completedAt: new Date() },
      { where: { id: campaign.id, status: "EM_ANDAMENTO" } }
    );
    if (closed) await campaign.reload();
  }
  getIO()
    .to(`company-${campaign.companyId}-mainchannel`)
    .emit(`company-${campaign.companyId}-campaign`, {
      ...data,
      action: "update",
      record: campaign
    });
}

export async function markPartFailed(
  shipping: CampaignShipping,
  part: Part,
  id: string
) {
  const key = messageIdColumn[part];
  const guard =
    part === "request"
      ? { confirmation: null }
      : { [part + "DeliveredAt"]: null };
  await CampaignShipping.update(
    {
      [key]: null,
      [acceptedColumn[part]]: null,
      failedAt: new Date(),
      failedPart: part
    },
    {
      where: {
        id: shipping.id,
        campaignId: shipping.campaignId,
        [key]: id,
        deliveredAt: null,
        ...guard
      }
    }
  );
}

// A server acknowledgement (2) is not delivery to the destination (3+).
export async function recordCampaignReceipt(
  id: string,
  whatsappId: number,
  status: number
) {
  if (!id || !whatsappId || ![0, 3, 4, 5].includes(status)) return;
  const row = await CampaignShipping.findOne({
    where: {
      deliveredAt: null,
      [Op.or]: [
        { textMessageId: id },
        { mediaMessageId: id },
        ...(status === 0 ? [{ requestMessageId: id }] : [])
      ]
    },
    include: [
      {
        model: Campaign,
        required: true,
        where: { whatsappId },
        attributes: ["id", "mediaPath"]
      }
    ]
  });
  if (!row) return;
  const part: Part =
    row.textMessageId === id
      ? "text"
      : row.mediaMessageId === id
        ? "media"
        : "request";
  if (status === 0) {
    await markPartFailed(row, part, id);
  } else if (part !== "request") {
    const field = part === "text" ? "textDeliveredAt" : "mediaDeliveredAt";
    const [changed] = await CampaignShipping.update(
      { [field]: new Date() },
      {
        where: {
          id: row.id,
          [messageIdColumn[part]]: id,
          [field]: null,
          deliveredAt: null
        }
      }
    );
    if (!changed) return;
    // Recheck both parts in SQL in case receipts overlap across workers.
    await CampaignShipping.update(
      { deliveredAt: new Date() },
      {
        where: {
          id: row.id,
          deliveredAt: null,
          textDeliveredAt: { [Op.ne]: null },
          ...(row.campaign.mediaPath
            ? { mediaDeliveredAt: { [Op.ne]: null } }
            : {})
        }
      }
    );
  }
  await publishCampaignProgress(row.campaignId);
}
