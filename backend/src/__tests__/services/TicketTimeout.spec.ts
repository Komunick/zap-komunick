import {
  MAX_TIMEOUT_MINUTES,
  TICKET_TIMEOUT_KEYS,
  readTicketTimeout
} from "../../helpers/TicketTimeout";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import { logger } from "../../utils/logger";
import UpdateSettingService from "../../services/SettingServices/UpdateSettingService";
import Setting from "../../models/Setting";

jest.mock("../../models/Setting", () => ({
  findOrCreate: jest.fn(),
  update: jest.fn()
}));
jest.mock("../../libs/socket", () => ({
  getIO: () => ({ to: () => ({ emit: jest.fn() }) })
}));
jest.mock("../../services/TranslationServices/i18nService", () => ({
  updateDefaultLanguage: jest.fn()
}));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: jest.fn()
}));
jest.mock("../../utils/logger", () => ({ logger: { warn: jest.fn() } }));

describe.each([...TICKET_TIMEOUT_KEYS])("%s (minutes)", key => {
  beforeEach(() => jest.clearAllMocks());
  it.each(["", "-1", "1.5", "1e5", "abc", String(MAX_TIMEOUT_MINUTES + 1)])(
    "rejects %s before saving and ignores stored copies",
    async value => {
      await expect(
        UpdateSettingService({ companyId: 10, key, value })
      ).rejects.toMatchObject({
        message: "ERR_INVALID_TICKET_TIMEOUT",
        statusCode: 400
      });
      expect(Setting.findOrCreate).not.toHaveBeenCalled();
      (GetCompanySetting as jest.Mock).mockResolvedValueOnce(value);
      await expect(readTicketTimeout(10, key)).resolves.toEqual(0);
      expect(logger.warn).toHaveBeenCalledWith(
        { companyId: 10, key },
        expect.any(String)
      );
    }
  );
  it.each(["0", "1", String(MAX_TIMEOUT_MINUTES)])(
    "round trips %s",
    async value => {
      const update = jest.fn();
      (Setting.findOrCreate as jest.Mock).mockResolvedValue([
        { companyId: 10, key, update }
      ]);
      await UpdateSettingService({ companyId: 10, key, value });
      expect(update).toHaveBeenCalledWith({ value });
      expect(Setting.update).toHaveBeenCalledWith(
        { value },
        { where: { companyId: 10, key } }
      );
      (GetCompanySetting as jest.Mock).mockResolvedValueOnce(value);
      await expect(readTicketTimeout(10, key)).resolves.toEqual(Number(value));
      expect(logger.warn).not.toHaveBeenCalled();
    }
  );
});
