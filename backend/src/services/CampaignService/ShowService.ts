import { Op } from "sequelize";
import Campaign from "../../models/Campaign";
import AppError from "../../errors/AppError";
import CampaignShipping from "../../models/CampaignShipping";
import ContactList from "../../models/ContactList";
import ContactListItem from "../../models/ContactListItem";
import Whatsapp from "../../models/Whatsapp";

const ShowService = async (
  id: string | number
): Promise<{
  campaign: Campaign;
  valids: number;
  delivered: number;
  accepted: number;
  failed: number;
  declined: number;
  confirmationRequested: number;
  confirmed: number;
}> => {
  const campaign = await Campaign.findByPk(id, {
    include: [
      { model: ContactList },
      { model: Whatsapp, attributes: ["id", "name"] }
    ]
  });

  if (!campaign) {
    throw new AppError("ERR_NO_TICKETNOTE_FOUND", 404);
  }

  const valids = await ContactListItem.count({
    where: {
      contactListId: campaign.contactListId,
      isWhatsappValid: true
    }
  });

  const delivered = await CampaignShipping.count({
    where: {
      campaignId: campaign.id,
      deliveredAt: {
        [Op.ne]: null
      }
    }
  });

  const confirmationRequested = await CampaignShipping.count({
    where: {
      campaignId: campaign.id,
      confirmationRequestedAt: {
        [Op.ne]: null
      }
    }
  });

  const confirmed = await CampaignShipping.count({
    where: {
      campaignId: campaign.id,
      confirmedAt: {
        [Op.ne]: null
      }
    }
  });

  const [accepted, failed, declined] = await Promise.all([
    CampaignShipping.count({
      where: {
        campaignId: campaign.id,
        textAcceptedAt: { [Op.ne]: null },
        ...(campaign.mediaPath ? { mediaAcceptedAt: { [Op.ne]: null } } : {})
      }
    }),
    CampaignShipping.count({
      where: { campaignId: campaign.id, failedAt: { [Op.ne]: null } }
    }),
    CampaignShipping.count({
      where: { campaignId: campaign.id, confirmation: false, deliveredAt: null }
    })
  ]);
  return {
    campaign,
    valids,
    delivered,
    confirmationRequested,
    confirmed,
    accepted,
    failed,
    declined
  };
};

export default ShowService;
