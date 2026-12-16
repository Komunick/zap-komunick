import { Op, QueryInterface } from "sequelize";
import migration from "../../database/migrations/20261216131000-add-campaign-delivery-receipts";
import { recordCampaignReceipt } from "../../services/CampaignService/CampaignDelivery";
import { getMessageFileOptions } from "../../services/WbotServices/SendWhatsAppMedia";
import { campaignQueue, startCampaignQueues } from "../../queues/campaign";
import Campaign from "../../models/Campaign";
import CampaignShipping from "../../models/CampaignShipping";
import GetWhatsappWbot from "../../helpers/GetWhatsappWbot";
jest.mock("libzapitu-rf", () => ({
  generateMessageIDV2: jest.fn(() => "external")
}));
jest.mock("bull", () =>
  jest.fn(() => ({ add: jest.fn(), process: jest.fn() }))
);
jest.mock("../../database", () => ({}));
jest.mock("../../libs/socket", () => ({
  getIO: () => ({ to: () => ({ emit: jest.fn() }) })
}));
jest.mock("../../models/Campaign", () => ({
  findByPk: jest.fn(),
  update: jest.fn()
}));
jest.mock("../../models/CampaignShipping", () => ({
  findByPk: jest.fn(),
  count: jest.fn(),
  update: jest.fn(),
  findOne: jest.fn()
}));
jest.mock("../../models/ContactListItem", () => ({
  count: () => 1
}));
jest.mock("../../models/ContactList", () => ({}));
jest.mock("../../models/Whatsapp", () => ({}));
jest.mock("../../models/OutOfTicketMessages", () => ({ create: jest.fn() }));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() }
}));
jest.mock("../../helpers/GetWhatsappWbot", () => jest.fn());
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: () => "000@s.whatsapp.net"
}));
jest.mock("../../services/WbotServices/SendWhatsAppMedia", () => ({
  getMessageFileOptions: jest.fn()
}));
jest.mock("../../queues/repeatableJobs", () => ({
  clearRepeatableJobsFromQueues: jest.fn()
}));

const send = jest.fn();
const start = async (mediaPath?: string, confirmation = false) => {
  const campaign = {
    id: 981,
    companyId: 11,
    whatsappId: 42,
    whatsapp: { id: 42 },
    contactListId: 555,
    confirmation,
    mediaPath,
    status: "EM_ANDAMENTO",
    reload: jest.fn()
  };
  const shipping: Record<string, unknown> = {
    id: 872,
    campaignId: 981,
    campaign,
    number: "000",
    message: "teste",
    confirmationMessage: "Sim ou não?",
    confirmation: null,
    deliveredAt: null
  };
  const matches = (where: Record<string, unknown>) =>
    Object.entries(where).every(([k, value]) => {
      if (value && typeof value === "object" && Op.ne in value)
        return !!shipping[k];
      return (shipping[k] ?? null) === value;
    });
  (Campaign.findByPk as jest.Mock).mockResolvedValue(campaign);
  (Campaign.update as jest.Mock).mockImplementation(async patch => {
    Object.assign(campaign, patch);
    return [1];
  });
  (CampaignShipping.findByPk as jest.Mock).mockImplementation(async () => ({
    ...shipping
  }));
  (CampaignShipping.findOne as jest.Mock).mockImplementation(
    async ({ where, include }) =>
      include[0].where.whatsappId === campaign.whatsappId &&
      where[Op.or].some(matches) &&
      matches(where)
        ? { ...shipping }
        : null
  );
  (CampaignShipping.update as jest.Mock).mockImplementation(
    async (patch, { where }) => {
      if (!matches(where)) return [0];
      Object.assign(shipping, patch);
      return [1];
    }
  );
  (CampaignShipping.count as jest.Mock).mockImplementation(async ({ where }) =>
    matches(where) ? 1 : 0
  );
  (getMessageFileOptions as jest.Mock).mockResolvedValue({
    image: "attachment"
  });
  const accept = async (_jid: string, content: { text?: string }) => ({
    key: { id: content.text ? "text" : "media" }
  });
  send.mockReset().mockImplementation(accept);
  (GetWhatsappWbot as jest.Mock).mockResolvedValue({
    sendMessage: send,
    cacheMessage: jest.fn()
  });
  await startCampaignQueues();
  const handler = (campaignQueue.process as jest.Mock).mock.calls.find(
    ([event]) => event === "DispatchCampaign"
  )[1];
  const dispatch = () =>
    handler({ data: { campaignId: 981, campaignShippingId: 872 } });
  return { shipping, campaign, dispatch, accept };
};
it("preserves the failure when the only recipient cannot be reached", async () => {
  const { dispatch, shipping, campaign } = await start();
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(dispatch()).rejects.toThrow("offline");
  expect(shipping).toMatchObject({
    textMessageId: null,
    failedPart: "text",
    deliveredAt: null
  });
  expect(campaign.status).toBe("EM_ANDAMENTO");
});
it("requires a matching connection and real delivery before completing", async () => {
  const { dispatch, shipping, campaign } = await start();
  await dispatch();
  await dispatch();
  expect(send).toHaveBeenCalledTimes(1);
  expect(shipping).toMatchObject({
    textMessageId: "text",
    textAcceptedAt: expect.any(Date),
    deliveredAt: null
  });
  await recordCampaignReceipt("text", 42, 2);
  await recordCampaignReceipt("text", 43, 3);
  expect(shipping.deliveredAt).toBeNull();
  expect(campaign.status).toBe("EM_ANDAMENTO");
  await recordCampaignReceipt("text", 42, 3);
  expect(shipping.deliveredAt).toBeInstanceOf(Date);
  expect(campaign.status).toBe("FINALIZADA");
});
it("retries the failing media only and waits for both receipts in either order", async () => {
  const { dispatch, shipping, campaign, accept } = await start("media.png");
  send
    .mockImplementationOnce(accept)
    .mockRejectedValueOnce(new Error("media failed"));
  await expect(dispatch()).rejects.toThrow("media failed");
  expect(shipping).toMatchObject({
    failedPart: "media",
    textMessageId: "text",
    mediaMessageId: null,
    deliveredAt: null
  });
  await dispatch();
  expect(send.mock.calls.map(([, content]) => content)).toEqual([
    { text: "teste" },
    { image: "attachment" },
    { image: "attachment" }
  ]);
  expect(shipping.failedAt).toBeNull();
  await recordCampaignReceipt("media", 42, 4);
  expect(shipping.deliveredAt).toBeNull();
  await recordCampaignReceipt("text", 42, 3);
  expect(shipping.deliveredAt).toBeInstanceOf(Date);
  expect(campaign.status).toBe("FINALIZADA");
});
it("keeps a rejected confirmation request retryable", async () => {
  const { dispatch, shipping } = await start(null, true);
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(dispatch()).rejects.toThrow("offline");
  expect(shipping).toMatchObject({
    confirmationRequestedAt: null,
    failedPart: "request"
  });
  await dispatch();
  expect(shipping.confirmationRequestedAt).toBeInstanceOf(Date);
  expect(shipping.deliveredAt).toBeNull();
});
it("never dispatches payload after an explicit refusal", async () => {
  const { dispatch, shipping } = await start(null, true);
  shipping.confirmation = false;
  await dispatch();
  expect(send).not.toHaveBeenCalled();
});
it("does not undo delivered text if a later receipt fails for media", async () => {
  const { dispatch, shipping } = await start("media.png");
  await dispatch();
  await recordCampaignReceipt("text", 42, 3);
  await recordCampaignReceipt("media", 42, 0);
  expect(shipping).toMatchObject({
    textDeliveredAt: expect.any(Date),
    mediaAcceptedAt: null,
    deliveredAt: null,
    failedPart: "media"
  });
  await dispatch();
  expect(send.mock.calls[2][1]).toEqual({ image: "attachment" });
  await recordCampaignReceipt("media", 42, 3);
  expect(shipping.deliveredAt).toBeInstanceOf(Date);
});

it("adds nullable attributes and reverses the CampaignShipping migration", async () => {
  const transaction = {};
  const db = {
    sequelize: { transaction: jest.fn(cb => cb(transaction)) },
    addColumn: jest.fn(),
    removeColumn: jest.fn(),
    addIndex: jest.fn()
  };
  await migration.up(db as unknown as QueryInterface);
  expect(db.addColumn).toHaveBeenCalledTimes(9);
  expect(db.addIndex).toHaveBeenCalledTimes(3);
  db.addColumn.mock.calls.forEach(([table, , spec, options]) => {
    expect(table).toBe("CampaignShipping");
    expect(spec.allowNull).toBe(true);
    expect(options).toEqual({ transaction });
  });
  await migration.down(db as unknown as QueryInterface);
  expect(db.removeColumn.mock.calls.map(([, name]) => name)).toEqual(
    db.addColumn.mock.calls.map(([, name]) => name)
  );
});

it("reports failure even when the connection is unavailable before sending", async () => {
  const { dispatch, shipping, campaign } = await start();
  (GetWhatsappWbot as jest.Mock).mockRejectedValueOnce(new Error("offline"));
  await expect(dispatch()).rejects.toThrow("offline");
  expect(shipping).toMatchObject({ failedPart: "text", deliveredAt: null });
  expect(campaign.status).toBe("EM_ANDAMENTO");
});
it("claims a single delivery when duplicate jobs race", async () => {
  const { dispatch, shipping } = await start();
  await Promise.all([dispatch(), dispatch()]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(shipping.textAcceptedAt).toBeInstanceOf(Date);
});
it("accepts a receipt before the send promise completes", async () => {
  const { dispatch, shipping, campaign } = await start();
  send.mockImplementationOnce(async (_jid, _content, { messageId }) => {
    await recordCampaignReceipt(messageId, 42, 3);
    return { key: { id: messageId } };
  });
  await dispatch();
  expect(shipping.deliveredAt).toBeInstanceOf(Date);
  expect(campaign.status).toBe("FINALIZADA");
});
