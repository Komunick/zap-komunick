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

// Zap Komunick (RF-027): the window of the recent conversations from other
// sectors only takes the values the settings screen offers.
describe("historyRecentDays", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(["0", "1", "3", "7", "15", "30"])("saves %p", async value => {
    const setting = { companyId: 10, key: "historyRecentDays", value: "7" };
    const update = jest.fn(async change => {
      setting.value = change.value;
    });
    (Setting.findOrCreate as jest.Mock).mockResolvedValue([
      { ...setting, update },
      false
    ]);
    await UpdateSettingService({
      key: "historyRecentDays",
      companyId: 10,
      value
    });
    expect(update).toHaveBeenCalledWith({ value });
  });

  it.each(["", "2", "365", "-1", "7 days", "abc"])(
    "refuses %p without writing",
    async value => {
      await expect(
        UpdateSettingService({ key: "historyRecentDays", companyId: 10, value })
      ).rejects.toMatchObject({ message: "ERR_SYNTAX", statusCode: 400 });
      expect(Setting.findOrCreate).not.toHaveBeenCalled();
    }
  );
});
