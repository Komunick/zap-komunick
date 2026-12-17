import { komunickMessages } from "./languages/komunick";

// Zap Komunick: the search inside a conversation (RF-041) has its texts in
// every language

test.each(Object.keys(komunickMessages))("texts in %s", language => {
  const { conversationSearch, backendErrors } =
    komunickMessages[language].translations;
  expect(Object.keys(conversationSearch)).toEqual(
    Object.keys(komunickMessages.pt.translations.conversationSearch)
  );
  Object.values(conversationSearch).forEach(text => expect(text).toBeTruthy());
  expect(backendErrors.ERR_SEARCH_TERM_TOO_SHORT).toBeTruthy();
});
