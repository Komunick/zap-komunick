import { getIO } from "../../libs/socket";
import WhatsappLidMap from "../../models/WhatsappLidMap";
import Contact from "../../models/Contact";
import ContactCustomField from "../../models/ContactCustomField";

interface ExtraInfo extends ContactCustomField {
  name: string;
  value: string;
}

interface ContactData {
  lid?: string;
  name?: string;
  number?: string;
  isGroup?: boolean;
  email?: string;
  profilePicUrl?: string;
  profileHiresPictureUrl?: string;
  companyId?: number;
  extraInfo?: ExtraInfo[];
  channel?: string;
  disableBot?: boolean;
  language?: string;
}

export const updateContact = async (
  contact: Contact,
  contactData: ContactData
) => {
  await contact.update(contactData);

  const io = getIO();
  io.to(`company-${contact.companyId}-mainchannel`).emit(
    `company-${contact.companyId}-contact`,
    {
      action: "update",
      contact
    }
  );
  return contact;
};

const CreateOrUpdateContactService = async ({
  lid,
  name,
  number,
  profilePicUrl,
  profileHiresPictureUrl,
  isGroup,
  email = "",
  companyId,
  extraInfo = [],
  channel = "whatsapp",
  disableBot = false,
  language
}: ContactData): Promise<Contact> => {
  const io = getIO();
  let contact: Contact | null;

  try {
    const fields = {
      name,
      number,
      profilePicUrl,
      profileHiresPictureUrl,
      email,
      isGroup,
      extraInfo,
      companyId,
      channel,
      disableBot,
      language
    };
    contact = lid
      ? await Contact.sequelize.transaction(async transaction => {
          const created = await Contact.create(fields, { transaction });
          await WhatsappLidMap.create(
            { companyId, lid, contactId: created.id },
            { transaction }
          );
          return created;
        })
      : await Contact.create(fields);

    await contact.reload({
      include: ["tags", "extraInfo"]
    });

    io.to(`company-${companyId}-mainchannel`).emit(
      `company-${companyId}-contact`,
      {
        action: "create",
        contact
      }
    );
  } catch (createError) {
    if (createError.name === "SequelizeUniqueConstraintError") {
      contact = await Contact.findOne({
        where: {
          number,
          companyId
        },
        include: ["tags", "extraInfo"]
      });

      if (contact) {
        await updateContact(contact, { profilePicUrl, profileHiresPictureUrl });
      } else {
        throw createError;
      }
    } else {
      console.error("Error creating contact:", createError);
      throw createError;
    }
  }

  return contact;
};

export default CreateOrUpdateContactService;
