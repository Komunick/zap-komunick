import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from "@testing-library/react";
import "@testing-library/jest-dom";
import { ThemeProvider } from "@material-ui/core/styles";
import MessageInput from "./index";
import { createKomunickTheme } from "../../theme/komunick";
import { ReplyMessageContext } from "../../context/ReplyingMessage/ReplyingMessageContext";
import api from "../../services/api";
import { checkWord } from "../../services/spellchecker";

// Zap Komunick: spelling suggestions for the selected word (docs/PRD.md,
// RF-042).

jest.mock("../IntegratedAssistant", () => () => null);
jest.mock("../TicketAssistant", () => () => null);
jest.mock("../../services/api", () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("mic-recorder-to-mp3", () =>
  jest.fn().mockImplementation(() => ({}))
);
jest.mock("emoji-mart", () => ({ Picker: () => null }));
jest.mock("compressorjs", () => jest.fn());
jest.mock("react-whatsmarked", () => ({ children }) => <span>{children}</span>);
jest.mock("../../hooks/useQuickMessages", () => () => ({
  list: async () => []
}));
jest.mock("../../context/Auth/AuthContext", () => ({
  AuthContext: require("react").createContext({
    user: { id: 101, name: "Fixture User" }
  })
}));
jest.mock("../../context/EditingMessage/EditingMessageContext", () => ({
  EditMessageContext: require("react").createContext({
    editingMessage: null,
    setEditingMessage: jest.fn()
  })
}));
jest.mock("../../context/Socket/SocketContext", () => ({
  SocketContext: require("react").createContext({
    GetSocket: () => ({ disconnect: jest.fn(), emit: jest.fn() })
  })
}));

jest.mock("../../services/spellchecker", () => ({ checkWord: jest.fn() }));

const theme = createKomunickTheme({ mode: "light" });
const ticket = {
  id: 301,
  status: "open",
  contactId: 401,
  queueId: 501,
  userId: 101,
  whatsapp: { id: 601, name: "Fixture channel" }
};
const field = () =>
  screen.getByPlaceholderText("messagesInput.placeholderOpen");
const write = text => fireEvent.change(field(), { target: { value: text } });
const box = () => screen.queryByTestId("spell-suggestions");

// jsdom leaves the text of a field out of window.getSelection()
const select = part => {
  const start = field().value.indexOf(part);
  field().setSelectionRange(start, start + part.length);
  jest.spyOn(window, "getSelection").mockReturnValue({
    toString: () => part,
    anchorNode: field().parentNode
  });
  fireEvent.mouseUp(field());
};

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem("signOption", "false");
  jest.clearAllMocks();
  api.get.mockResolvedValue({ data: "disabled" });
  api.post.mockResolvedValue({ data: {} });
  render(
    <ThemeProvider theme={theme}>
      <ReplyMessageContext.Provider
        value={{ replyingMessage: null, setReplyingMessage: jest.fn() }}
      >
        <MessageInput width="md" ticket={ticket} />
      </ReplyMessageContext.Provider>
    </ThemeProvider>
  );
  await waitFor(() => expect(field()).toBeEnabled());
});
afterEach(() => {
  jest.restoreAllMocks();
  delete document.execCommand;
});

test("replaces only the misspelled word and does not send", async () => {
  checkWord.mockResolvedValue({ correct: false, suggestions: ["feijoadas"] });
  write("duas feijoadasd, por favor: feijoadasd");
  select("feijoadasd");

  fireEvent.click(await screen.findByRole("button", { name: "feijoadas" }));

  expect(checkWord).toHaveBeenCalledWith("feijoadasd");
  expect(field().value).toBe("duas feijoadas, por favor: feijoadasd");
  expect(box()).toBeNull();
  expect(document.getElementById("format-menu").style.display).toBe("none");
  expect(api.post).not.toHaveBeenCalled();
  await waitFor(() => expect(field().selectionStart).toBe(14));
});

test("uses the browser's own typing when it can, for Ctrl+Z", async () => {
  checkWord.mockResolvedValue({ correct: false, suggestions: ["não"] });
  document.execCommand = jest.fn(() => true);
  write("eu nao vi");
  select("nao");
  fireEvent.click(await screen.findByRole("button", { name: "não" }));
  expect(document.execCommand).toHaveBeenCalledWith("insertText", false, "não");
  expect(field().selectionStart).toBe(3);
  expect(field().selectionEnd).toBe(6);
});

test("Enter on a suggestion does not send the message", async () => {
  checkWord.mockResolvedValue({ correct: false, suggestions: ["não"] });
  write("eu nao vi");
  select("nao");
  const suggestion = await screen.findByRole("button", { name: "não" });
  // not prevented: the browser turns it into a click
  expect(fireEvent.keyPress(suggestion, { key: "Enter", charCode: 13 })).toBe(
    true
  );
  expect(api.post).not.toHaveBeenCalled();
  expect(field().value).toBe("eu nao vi");

  fireEvent.keyPress(field(), { key: "Enter", charCode: 13 });
  expect(api.post).toHaveBeenCalledTimes(1);
});

test("shows only the formatting bar for a right word", async () => {
  checkWord.mockResolvedValue({ correct: true, suggestions: [] });
  write("segue o boleto");
  select("boleto");
  await act(async () => {});
  expect(box()).toBeNull();
  expect(document.getElementById("format-menu").style.display).toBe("flex");
});

test("does not check several words", async () => {
  write("segue o boleto");
  select("segue o");
  await act(async () => {});
  expect(checkWord).not.toHaveBeenCalled();
});

test("says when there is no suggestion and when the checker fails", async () => {
  checkWord.mockResolvedValueOnce({ correct: false, suggestions: [] });
  write("xpto blorgh");
  select("blorgh");
  expect(await screen.findByText("spelling.none")).toBeInTheDocument();

  checkWord.mockRejectedValueOnce(new Error("offline"));
  select("xpto");
  expect(await screen.findByText("spelling.unavailable")).toBeInTheDocument();
});

test("a late answer does not replace the one of the word selected now", async () => {
  let answerFirst;
  checkWord
    .mockReturnValueOnce(new Promise(resolve => (answerFirst = resolve)))
    .mockResolvedValueOnce({ correct: false, suggestions: ["você"] });
  write("nao voce");
  select("nao");
  select("voce");
  await screen.findByRole("button", { name: "você" });
  await act(async () => answerFirst({ correct: false, suggestions: ["não"] }));
  expect(screen.queryByRole("button", { name: "não" })).toBeNull();
});
