import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@material-ui/core/styles";
import MessagesList from ".";
import api from "../../services/api";
import toastError from "../../errors/toastError";
import { SocketContext } from "../../context/Socket/SocketContext";
import { komunickThemeOptions } from "../../theme/komunick";

// Zap Komunick: showing a message found by the search (docs/PRD.md, RF-041)

jest.mock("../../services/api", () => ({ get: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../context/Socket/SocketContext", () => ({
  SocketContext: require("react").createContext(null)
}));
jest.mock("../MessageOptionsMenu", () => () => null);
jest.mock("../AttachmentViewer", () => () => null);
jest.mock("../MessageAttachment", () => () => null);
jest.mock("react-whatsmarked", () => ({ children }) => <span>{children}</span>);

const row = (id, minute, overrides = {}) => ({
  id,
  ticketId: 301,
  body: `text ${id}`,
  dataJson: "{}",
  fromMe: false,
  mediaType: "conversation",
  createdAt: `2026-12-01T12:${String(minute).padStart(2, "0")}:00.000Z`,
  updatedAt: `2026-12-01T12:${String(minute).padStart(2, "0")}:00.000Z`,
  ...overrides
});
const page = (messages, extra = {}) => ({
  data: { messages, hasMore: false, nextId: null, ...extra }
});
const handlers = {};
const socket = {
  on: (event, handler) => (handlers[event] = handler),
  emit: jest.fn(),
  disconnect: jest.fn()
};
const manager = { GetSocket: () => socket, onConnect: callback => callback() };
const ticket = { id: 301, channel: "whatsapp", contactId: 77 };
// colours the upstream theme adds in App.js
const base = komunickThemeOptions("dark");
const theme = createTheme({
  ...base,
  palette: { textCommon: { main: "#fff" }, ...base.palette }
});
const view = focusTarget => (
  <ThemeProvider theme={theme}>
    <SocketContext.Provider value={manager}>
      <MessagesList
        ticket={ticket}
        ticketId={301}
        markAsRead
        focusTarget={focusTarget}
      />
    </SocketContext.Provider>
  </ThemeProvider>
);
const texts = () =>
  screen.queryAllByText(/^text /).map(element => element.textContent);
const settle = () =>
  act(async () => {
    // the first load starts behind a mutex, some promises after the render
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    jest.advanceTimersByTime(500);
  });
const receive = message =>
  act(async () =>
    handlers["company-10-appMessage"]({ action: "create", message })
  );
const shown = [];

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  shown.length = 0;
  localStorage.setItem("companyId", "10");
  Element.prototype.scrollIntoView = function scrollIntoView() {
    shown.push(this.dataset.messageKey);
  };
});
afterEach(() => jest.useRealTimers());

const openAtOldMessage = async newerCursor => {
  api.get.mockResolvedValueOnce(page([row("last", 50)]));
  const { rerender } = render(view(null));
  await settle();
  api.get.mockResolvedValueOnce(
    page([row("old", 1), row("next", 2)], { newerCursor })
  );
  await act(async () => {
    rerender(view({ id: "old", ticketId: 301 }));
  });
  return rerender;
};

test("a message already on screen is shown without asking the server", async () => {
  api.get.mockResolvedValueOnce(
    page([row("same", 1, { ticketId: 200 }), row("same", 2)])
  );
  const { rerender } = render(view(null));
  await settle();
  await act(async () => {
    rerender(view({ id: "same", ticketId: 301 }));
  });
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(shown).toEqual(["301:same"]);
});

test("an old message is shown with the ones around it, up to the present", async () => {
  await openAtOldMessage({ id: "next", ticketId: 301 });
  expect(api.get.mock.calls[1][1].params).toEqual({
    aroundId: "old",
    aroundTicketId: 301
  });
  expect(texts()).toEqual(["text old", "text next"]);
  expect(shown).toEqual(["301:old"]);
  const found = document.querySelector('[data-message-key="301:old"]');
  expect(found.className).toMatch(/messageHighlighted/);
  act(() => jest.advanceTimersByTime(2500));
  expect(found.className).not.toMatch(/messageHighlighted/);

  // a new message does not land beside the old ones
  await receive(row("arrived", 55));
  expect(texts()).toEqual(["text old", "text next"]);

  // reaching the bottom brings the next page; what arrives meanwhile is kept
  let answer;
  api.get.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await act(async () => {
    fireEvent.scroll(document.getElementById("messagesList"));
  });
  expect(api.get.mock.calls[2][1].params).toEqual({
    afterId: "next",
    afterTicketId: 301,
    markAsRead: true
  });
  await receive(row("meanwhile", 56));
  await act(async () =>
    answer(page([row("next", 2), row("last", 50), row("arrived", 55)]))
  );
  expect(texts()).toEqual([
    "text old",
    "text next",
    "text last",
    "text arrived",
    "text meanwhile"
  ]);
  expect(screen.queryByText("conversationSearch.backToPresent")).toBeNull();

  // and the conversation is live again
  await receive(row("live", 57, { fromMe: true }));
  expect(texts()).toContain("text live");
});

test("the button goes back to the recent messages", async () => {
  await openAtOldMessage({ id: "next", ticketId: 301 });
  api.get.mockResolvedValueOnce(page([row("last", 50)]));
  fireEvent.click(screen.getByText("conversationSearch.backToPresent"));
  await settle();
  expect(texts()).toEqual(["text last"]);
  expect(screen.queryByText("conversationSearch.backToPresent")).toBeNull();
});

test("what the team sends brings the conversation back to the present", async () => {
  await openAtOldMessage({ id: "next", ticketId: 301 });
  api.get.mockResolvedValueOnce(page([row("last", 50), row("sent", 51)]));
  await receive(row("sent", 51, { fromMe: true }));
  await settle();
  expect(texts()).toEqual(["text last", "text sent"]);
});

test("a failure keeps the conversation as it was", async () => {
  api.get.mockResolvedValueOnce(page([row("last", 50)]));
  const { rerender } = render(view(null));
  await settle();
  const error = new Error("Fixture failure");
  api.get.mockRejectedValueOnce(error);
  await act(async () => {
    rerender(view({ id: "old", ticketId: 301 }));
  });
  expect(toastError).toHaveBeenCalledWith(error);
  expect(texts()).toEqual(["text last"]);
});
