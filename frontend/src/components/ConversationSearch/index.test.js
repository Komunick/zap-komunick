import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@material-ui/core/styles";
import ConversationSearch from ".";
import api from "../../services/api";
import { komunickThemeOptions } from "../../theme/komunick";

// Zap Komunick: search inside the conversation (docs/PRD.md, RF-041)

jest.mock("../../services/api", () => ({ get: jest.fn() }));
jest.mock("../../translate/i18n", () => ({
  i18n: {
    t: (key, options) =>
      key.endsWith(".position")
        ? `${options.position}/${options.total}`
        : key.endsWith(".total")
          ? `total ${options.total}`
          : key
  }
}));

const result = (id, ticketId = 301) => ({
  id,
  ticketId,
  createdAt: "2026-12-01T12:00:00.000Z",
  fromMe: false,
  senderName: "Cliente Fictício",
  isNote: false,
  excerpt: { before: "segue ", match: "Boleto", after: ` ${id}-${ticketId}` }
});
const page = (results, total = results.length, hasMore = false) => ({
  data: { results, total, hasMore }
});
const field = () => screen.getByRole("textbox");
const type = value => fireEvent.change(field(), { target: { value } });
const pause = () =>
  act(async () => {
    jest.advanceTimersByTime(400);
  });
const onSelect = jest.fn();
const onClose = jest.fn();
const open = () =>
  render(
    <ThemeProvider theme={createTheme(komunickThemeOptions("dark"))}>
      <ConversationSearch
        ticketId={301}
        onSelect={onSelect}
        onClose={onClose}
      />
    </ThemeProvider>
  );

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
});
afterEach(() => jest.useRealTimers());

test("waits for the typing to pause and needs two characters", async () => {
  api.get.mockResolvedValue(page([result("a")]));
  open();
  type("b");
  await pause();
  expect(api.get).not.toHaveBeenCalled();
  type("bol");
  type("  boleto   novo ");
  await pause();
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith(
    "/messages/301/search",
    expect.objectContaining({
      params: { searchParam: "boleto novo", offset: 0 }
    })
  );
  expect(screen.getByText("Boleto").tagName).toBe("MARK");
  expect(screen.getByRole("status").textContent).toBe("total 1");
});

test("goes to a result, then to the older and newer ones", async () => {
  // the same message ID in two tickets of the client
  api.get.mockResolvedValue(page([result("a"), result("a", 200)]));
  open();
  type("boleto");
  await pause();
  fireEvent.click(screen.getByText(/a-301/));
  expect(onSelect).toHaveBeenLastCalledWith({ id: "a", ticketId: 301 });
  expect(screen.queryByText(/a-301/)).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("1/2");

  fireEvent.keyDown(field(), { key: "Enter" });
  expect(onSelect).toHaveBeenLastCalledWith({ id: "a", ticketId: 200 });
  expect(
    screen.getByRole("button", { name: "conversationSearch.older" }).disabled
  ).toBe(true);
  fireEvent.click(
    screen.getByRole("button", { name: "conversationSearch.newer" })
  );
  expect(onSelect).toHaveBeenLastCalledWith({ id: "a", ticketId: 301 });
});

test("the arrow brings the next page when the loaded ones end", async () => {
  api.get
    .mockResolvedValueOnce(page([result("a")], 2, true))
    .mockResolvedValueOnce(page([result("b")], 2));
  open();
  type("boleto");
  await pause();
  fireEvent.click(screen.getByText(/a-301/));
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "conversationSearch.older" })
    );
  });
  expect(api.get.mock.calls[1][1].params).toEqual({
    searchParam: "boleto",
    offset: 1
  });
  expect(onSelect).toHaveBeenLastCalledWith({ id: "b", ticketId: 301 });
});

test("drops the answer of an earlier term", async () => {
  let answerFirst;
  api.get
    .mockReturnValueOnce(new Promise(resolve => (answerFirst = resolve)))
    .mockResolvedValueOnce(page([result("new")]));
  open();
  type("boleto");
  await pause();
  type("boleto novo");
  await pause();
  await act(async () => answerFirst(page([result("old")])));
  expect(screen.getByText(/new-301/)).toBeTruthy();
  expect(screen.queryByText(/old-301/)).toBeNull();
});

test("says when nothing was found and when the search failed", async () => {
  api.get
    .mockResolvedValueOnce(page([]))
    .mockRejectedValueOnce(new Error("Fixture failure"))
    .mockResolvedValueOnce(page([result("a")]));
  open();
  type("xyz");
  await pause();
  expect(screen.getByText("conversationSearch.empty")).toBeTruthy();
  type("boleto");
  await pause();
  expect(screen.getByRole("alert")).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByText("conversationSearch.retry"));
  });
  expect(screen.getByText(/a-301/)).toBeTruthy();
});

test("Enter on a button belongs to the button", async () => {
  api.get.mockResolvedValue(page([result("a")]));
  open();
  type("boleto");
  await pause();
  const close = screen.getByRole("button", {
    name: "conversationSearch.close"
  });
  // not prevented: the browser turns it into a click
  expect(fireEvent.keyDown(close, { key: "Enter" })).toBe(true);
  expect(onSelect).not.toHaveBeenCalled();
});

test("closes with Esc", () => {
  open();
  fireEvent.keyDown(field(), { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
});
