import { komunickMessages } from "./languages/komunick";

// Zap Komunick: the official channel (RF-036) has its texts in every language
// the fork translates, and every error code of the backend reaches the
// screen translated.
const BACKEND_CODES = [
  "ERR_WHATSAPP_OFFICIAL_WINDOW_CLOSED",
  "ERR_WHATSAPP_OFFICIAL_NO_SESSION",
  "ERR_WHATSAPP_OFFICIAL_UNSUPPORTED",
  "ERR_WHATSAPP_OFFICIAL_INVALID_NUMBER",
  "ERR_WHATSAPP_OFFICIAL_EMPTY_MESSAGE",
  "ERR_WHATSAPP_OFFICIAL_INVALID_ID",
  "ERR_WHATSAPP_OFFICIAL_INVALID_TOKEN",
  "ERR_WHATSAPP_OFFICIAL_NUMBER_IN_USE",
  "ERR_WHATSAPP_OFFICIAL_META_REFUSED",
  "ERR_WHATSAPP_OFFICIAL_NOT_OFFICIAL"
];

describe("official channel texts", () => {
  const languages = ["pt", "pt_PT", "en", "es"];
  const keys = Object.keys(
    komunickMessages.pt.translations.officialChannel
  ).sort();

  it("has the same texts in every language", () => {
    expect(keys.length).toBeGreaterThan(0);
    languages.forEach(language => {
      const texts = komunickMessages[language].translations.officialChannel;
      expect(Object.keys(texts).sort()).toEqual(keys);
      Object.values(texts).forEach(text => expect(text.trim()).not.toBe(""));
    });
  });

  it("keeps Meta's reason in the refusal message", () => {
    languages.forEach(language => {
      expect(
        komunickMessages[language].translations.officialChannel.metaRefused
      ).toContain("{{reason}}");
    });
  });

  it("explains every error of the official channel", () => {
    languages.forEach(language => {
      const errors = komunickMessages[language].translations.backendErrors;
      BACKEND_CODES.forEach(code => expect(errors[code]).toBeTruthy());
    });
  });
});
