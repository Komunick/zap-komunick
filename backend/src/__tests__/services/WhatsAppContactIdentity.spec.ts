import type { Session } from "../../libs/wbot";
import { Op } from "sequelize";
import { verifyContact } from "../../services/WbotServices/verifyContact";
import Contact from "../../models/Contact";
import WhatsappLidMap from "../../models/WhatsappLidMap";
jest.mock("../../models/Contact", () => ({
  sequelize: {
    transaction: jest.fn(async callback => callback({ token: "tx" }))
  },
  create: jest.fn(),
  findAll: jest.fn()
}));
jest.mock("../../models/WhatsappLidMap", () => ({
  findOne: jest.fn(),
  create: jest.fn(),
  findAll: jest.fn(),
  destroy: jest.fn()
}));
jest.mock(
  "../../services/ContactServices/MergeContactsService",
  () => async contacts => contacts[0]
);
jest.mock("../../services/WbotServices/GetProfilePicUrl", () => jest.fn());
jest.mock("../../libs/socket", () => ({
  getIO: () => ({ to: () => ({ emit: jest.fn() }) })
}));
const wbot = {
  onWhatsApp: jest.fn().mockResolvedValue([])
} as unknown as Session;
const number = "5541999991111",
  lid = "432109876543210@lid",
  pn = number + "@s.whatsapp.net";
const customers = [],
  links = [];
beforeEach(() => {
  customers.length = 0;
  links.length = 0;
  (Contact.create as jest.Mock).mockImplementation(async data => {
    const contact = {
      id: customers.length + 1,
      ...data,
      update: jest.fn(async patch => Object.assign(contact, patch)),
      reload: jest.fn(async () => contact)
    };
    customers.push(contact);
    return contact;
  });
  (Contact.findAll as jest.Mock).mockImplementation(async ({ where }) =>
    customers.filter(
      c =>
        c.companyId === where.companyId &&
        where.number[Op.in].includes(c.number)
    )
  );
  (WhatsappLidMap.findOne as jest.Mock).mockImplementation(async ({ where }) =>
    links.find(l => l.companyId === where.companyId && l.lid === where.lid)
  );
  (WhatsappLidMap.findAll as jest.Mock).mockImplementation(async ({ where }) =>
    links.filter(l => l.companyId === where.companyId && l.lid === where.lid)
  );
  (WhatsappLidMap.create as jest.Mock).mockImplementation(async data =>
    links.push({
      ...data,
      contact: customers.find(c => c.id === data.contactId)
    })
  );
});
it("keeps one contact when alternating phone, LID and phone", async () => {
  const byPhone = await verifyContact({ id: pn, name: "Teste", lid }, wbot, 11);
  expect(links).toHaveLength(1);
  expect(WhatsappLidMap.create).toHaveBeenCalledWith(
    { companyId: 11, contactId: byPhone.id, lid },
    { transaction: { token: "tx" } }
  );
  const byLid = await verifyContact({ id: lid, name: "Teste" }, wbot, 11);
  expect(byPhone.id).toBe(byLid.id);
  const again = await verifyContact({ id: pn, name: "Teste" }, wbot, 11);
  expect(again.id).toBe(byPhone.id);
  expect(customers.map(c => c.number)).toEqual([number]);
});
it("retains the known mapping when a lookup is inconclusive", async () => {
  const c = await Contact.create({ companyId: 11, number });
  c.whatsappLidMap = {
    id: 14,
    companyId: 11,
    lid,
    contactId: c.id
  } as WhatsappLidMap;
  await verifyContact({ id: pn, name: "Teste" }, wbot, 11);
  expect(WhatsappLidMap.destroy).not.toHaveBeenCalled();
  expect(c.whatsappLidMap.lid).toBe(lid);
});
it("does not merge a bare number matching the numeric portion of a LID", async () => {
  const other = await Contact.create({
    companyId: 11,
    number: lid.split("@")[0]
  });
  const byPhone = await verifyContact({ id: pn, name: "Teste", lid }, wbot, 11);
  const byLid = await verifyContact({ id: lid, name: "Teste" }, wbot, 11);
  expect(byLid.id).toBe(byPhone.id);
  expect(byLid.id).not.toBe(other.id);
  expect(other.number).toBe(lid.split("@")[0]);
});
it("resolves the same LID separately for each company", async () => {
  const a = await verifyContact({ id: pn, name: "Teste", lid }, wbot, 11);
  const b = await verifyContact({ id: pn, name: "Teste", lid }, wbot, 12);
  expect((await verifyContact({ id: lid, name: "Teste" }, wbot, 12)).id).toBe(
    b.id
  );
  expect(a.id).not.toBe(b.id);
});
