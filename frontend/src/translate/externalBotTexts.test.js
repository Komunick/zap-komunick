import { komunickMessages } from "./languages/komunick";

// Zap Komunick: the external robot (RF-037) has its texts in every language
// the fork translates.
describe("external robot texts", () => {
  const languages = ["pt", "pt_PT", "en", "es"];
  const keys = Object.keys(komunickMessages.pt.translations.externalBot).sort();

  it("has the same texts in every language", () => {
    expect(keys.length).toBeGreaterThan(0);
    languages.forEach(language => {
      const texts = komunickMessages[language].translations.externalBot;
      expect(Object.keys(texts).sort()).toEqual(keys);
      Object.values(texts).forEach(text => expect(text.trim()).not.toBe(""));
    });
  });

  it("explains a refused robot address", () => {
    languages.forEach(language => {
      expect(
        komunickMessages[language].translations.backendErrors
          .ERR_EXTERNAL_BOT_URL
      ).toBeTruthy();
    });
  });

  it("explains a refused robot scope (KOM-539)", () => {
    languages.forEach(language => {
      expect(
        komunickMessages[language].translations.backendErrors
          .ERR_EXTERNAL_BOT_SCOPE
      ).toBeTruthy();
    });
  });
});
