import React from "react";
import "@testing-library/jest-dom";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from "@testing-library/react";
import AnnouncementPopup, { READ_GUARD_MS, TYPING_PAUSE_MS } from ".";
import { SocketContext } from "../../context/Socket/SocketContext";
import api from "../../services/api";

jest.mock("../../services/api", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() }
}));
jest.mock("../../services/config", () => ({
  getBackendURL: () => "https://servidor.exemplo"
}));
jest.mock("../../context/Socket/SocketContext", () => ({
  SocketContext: jest.requireActual("react").createContext(null)
}));
jest.mock("../../translate/i18n", () => ({
  i18n: {
    t: (key, options) =>
      ({
        "announcementPopup.confirm": "Entendi",
        "announcementPopup.oneMore": "Há mais 1 aviso",
        "announcementPopup.more": `Há mais ${options?.total} avisos`
      })[key] || key
  }
}));

const first = { id: 1, title: "Busca nova", text: "Linha 1\nLinha 2" };
const second = { id: 2, title: "Manutenção", text: "Domingo às 8h" };

let listeners;
let socket;
const emit = (event, data) => act(async () => listeners[event](data));
const pass = ms => act(async () => jest.advanceTimersByTime(ms));
const answerWith = (...items) => api.get.mockResolvedValue({ data: items });

const renderPopup = async props => {
  const tree = extra => (
    <SocketContext.Provider value={{ GetSocket: () => socket }}>
      <input aria-label="Mensagem" />
      <AnnouncementPopup userId={7} {...props} {...extra} />
    </SocketContext.Provider>
  );
  const view = render(tree());
  await act(async () => {});
  return { ...view, update: extra => view.rerender(tree(extra)) };
};

const confirm = async () => {
  await pass(READ_GUARD_MS);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  listeners = {};
  socket = {
    on: jest.fn((event, callback) => {
      listeners[event] = callback;
    }),
    disconnect: jest.fn()
  };
  api.get.mockReset();
  api.post.mockReset().mockResolvedValue({});
});

afterEach(() => {
  jest.useRealTimers();
});

it("opens what is pending, one at a time, and records each reading", async () => {
  answerWith(first, second);
  const onSettled = jest.fn();
  await renderPopup({ onSettled });

  expect(api.get).toHaveBeenCalledWith("/announcements/popups");
  expect(screen.getByRole("dialog")).toHaveTextContent("Busca nova");
  expect(screen.getByRole("dialog")).toHaveTextContent("Há mais 1 aviso");

  await confirm();
  expect(api.post).toHaveBeenLastCalledWith("/announcements/1/read");
  expect(screen.getByRole("dialog")).toHaveTextContent("Manutenção");
  expect(onSettled).not.toHaveBeenCalled();

  await confirm();
  expect(api.post).toHaveBeenLastCalledWith("/announcements/2/read");
  await pass(1000);
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  );
  expect(onSettled).toHaveBeenCalledTimes(1);
});

it("closes only with the button, and not in the first instant", async () => {
  answerWith(first);
  await renderPopup();

  expect(screen.getByRole("button", { name: "Entendi" })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await pass(1000);
  expect(screen.getByRole("dialog")).toHaveTextContent("Busca nova");
  expect(api.post).not.toHaveBeenCalled();
});

it("shows at once an announcement published while the person is online", async () => {
  answerWith();
  await renderPopup();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  answerWith(second);
  await emit("company-announcement", { action: "create" });
  expect(screen.getByRole("dialog")).toHaveTextContent("Manutenção");
});

it("waits for a pause in the typing before taking the keyboard", async () => {
  answerWith();
  await renderPopup();
  const field = screen.getByLabelText("Mensagem");

  fireEvent.keyDown(field, { key: "a" });
  answerWith(first);
  await emit("company-announcement", { action: "create" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await pass(TYPING_PAUSE_MS - 100);
  fireEvent.keyDown(field, { key: "b" });
  await pass(200);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await pass(TYPING_PAUSE_MS);
  expect(screen.getByRole("dialog")).toHaveTextContent("Busca nova");
});

it("closes when it was read in another tab or removed by the administrator", async () => {
  answerWith(first, second);
  await renderPopup();

  await emit("announcement-read", { id: 1 });
  expect(screen.getByRole("dialog")).toHaveTextContent("Manutenção");

  answerWith();
  await emit("company-announcement", { action: "delete", id: 2 });
  await pass(1000);
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  );
});

it("does not bring back what was just read if the server answers late", async () => {
  answerWith(first);
  await renderPopup();
  await confirm();

  await emit("company-announcement", { action: "update" });
  await pass(1000);
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  );
});

it("stays out of the way until the layout allows it", async () => {
  answerWith(first);
  const { update } = await renderPopup({ enabled: false });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  update({ enabled: true });
  expect(screen.getByRole("dialog")).toHaveTextContent("Busca nova");
});

it("does not read announcements in the place of an impersonated user", async () => {
  localStorage.setItem("impersonated", "true");
  const onSettled = jest.fn();
  await renderPopup({ onSettled });

  expect(api.get).not.toHaveBeenCalled();
  expect(onSettled).toHaveBeenCalledTimes(1);
});

it("does not block the rest of the screen when the server fails", async () => {
  api.get.mockRejectedValue(new Error("offline"));
  const onSettled = jest.fn();
  await renderPopup({ onSettled });

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onSettled).toHaveBeenCalledTimes(1);
});
