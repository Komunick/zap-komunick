import { isExternalBotActive } from "../../helpers/ExternalBotRules";
import ExternalBot from "../../models/ExternalBot";

// Zap Komunick: whether the connection has its external robot on
// (docs/PRD.md, RF-037).
const IsExternalBotOn = async (
  companyId: number,
  whatsappId: number
): Promise<boolean> =>
  isExternalBotActive(
    await ExternalBot.findOne({
      where: { companyId, whatsappId },
      attributes: ["url", "keyHash", "keyEncrypted"]
    })
  );

export default IsExternalBotOn;
