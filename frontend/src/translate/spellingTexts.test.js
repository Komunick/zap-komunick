import { komunickMessages } from "./languages/komunick";

// Zap Komunick: the spelling suggestions (RF-043) have their texts in every
// language
test.each(Object.keys(komunickMessages))("texts in %s", language => {
  const { spelling } = komunickMessages[language].translations;
  expect(Object.keys(spelling)).toEqual(
    Object.keys(komunickMessages.pt.translations.spelling)
  );
  Object.values(spelling).forEach(text => expect(text).toBeTruthy());
});
