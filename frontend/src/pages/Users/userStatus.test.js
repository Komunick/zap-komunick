import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Users from ".";
import { AuthContext } from "../../context/Auth/AuthContext";
import { SocketContext } from "../../context/Socket/SocketContext";
import { i18n } from "../../translate/i18n";
import api from "../../services/api";

// Zap Komunick: disable and enable accounts from the Users page (RF-035)

jest.mock("../../components/UserModal", () => () => null);
jest.mock("../../services/api", () => ({
  get: jest.fn(),
  put: jest.fn(),
  delete: jest.fn()
}));

const socketManager = {
  GetSocket: () => ({ on: jest.fn(), disconnect: jest.fn() })
};

const people = [
  { id: 10, name: "Admin", email: "admin@example.test", profile: "admin" },
  { id: 33, name: "Ana & Cia", email: "ana@example.test", profile: "user" },
  {
    id: 34,
    name: "Bruno",
    email: "bruno@example.test",
    profile: "user",
    disabledAt: "2026-11-30T15:00:00.000Z"
  }
];

const renderPage = () =>
  render(
    <AuthContext.Provider value={{ user: { id: 10, profile: "admin" } }}>
      <SocketContext.Provider value={socketManager}>
        <Users />
      </SocketContext.Provider>
    </AuthContext.Provider>
  );

beforeEach(async () => {
  await i18n.changeLanguage("pt");
  jest.clearAllMocks();
  api.get.mockResolvedValue({ data: { users: people, hasMore: false } });
});

test("asks for disabled accounts too and marks them", async () => {
  renderPage();
  await screen.findByText("Bruno");
  expect(api.get).toHaveBeenCalledWith("/users/", {
    params: expect.objectContaining({ includeDisabled: true })
  });
  const row = screen.getByText("Bruno").closest("tr");
  expect(within(row).getByText("Conta desativada")).toBeInTheDocument();
  expect(
    within(row).getByRole("button", { name: "Reativar Bruno" })
  ).toBeInTheDocument();
});

test("never offers to disable the signed-in admin", async () => {
  renderPage();
  const row = (await screen.findByText("admin@example.test")).closest("tr");
  expect(
    within(row).queryByRole("button", { name: /Desativar/ })
  ).not.toBeInTheDocument();
});

test("disables an account after the confirmation", async () => {
  api.put.mockResolvedValue({
    data: { ...people[1], disabledAt: "2026-11-30T16:00:00.000Z" }
  });
  renderPage();
  const row = (await screen.findByText("Ana & Cia")).closest("tr");
  fireEvent.click(
    within(row).getByRole("button", { name: "Desativar Ana & Cia" })
  );

  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Desativar Ana & Cia?")).toBeInTheDocument();
  expect(api.put).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Desativar" }));
  });

  expect(api.put).toHaveBeenCalledWith("/users/33/disabled", {
    disabled: true
  });
  // the dialog keeps the name while it fades out
  expect(screen.queryByText("Desativar ?")).not.toBeInTheDocument();
  expect(screen.queryByText(/^Reativar Ana/)).not.toBeInTheDocument();
  const updated = screen.getByText("Ana & Cia").closest("tr");
  expect(within(updated).getByText("Conta desativada")).toBeInTheDocument();
});

test("enables an account again", async () => {
  api.put.mockResolvedValue({ data: { ...people[2], disabledAt: null } });
  renderPage();
  const row = (await screen.findByText("Bruno")).closest("tr");
  fireEvent.click(within(row).getByRole("button", { name: "Reativar Bruno" }));
  const dialog = screen.getByRole("dialog");
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Reativar" }));
  });
  expect(api.put).toHaveBeenCalledWith("/users/34/disabled", {
    disabled: false
  });
});
