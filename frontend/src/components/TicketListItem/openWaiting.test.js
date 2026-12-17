import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "react-router-dom";
import { createMemoryHistory } from "history";
import { ThemeProvider } from "@material-ui/core/styles";
import { AuthContext } from "../../context/Auth/AuthContext";
import { TicketsContextProvider } from "../../context/Tickets/TicketsContext";
import { createKomunickTheme } from "../../theme/komunick";
import api from "../../services/api";
import toastError from "../../errors/toastError";
import TicketListItem from ".";
import TicketListItemCustom from "../TicketListItemCustom";

jest.mock("../../services/api", () => ({
  get: jest.fn(),
  put: jest.fn()
}));
jest.mock("../../context/Auth/AuthContext", () => ({
  AuthContext: jest.requireActual("react").createContext({})
}));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../TicketMessagesDialog", () => () => null);
jest.mock("../CloseTicketModal", () => () => null);
jest.mock("../TagPicker", () => ({ TagPickerPopover: () => null }));
jest.mock("../TicketsBulk", () => ({
  BulkSelectionContext: jest.requireActual("react").createContext(null)
}));
jest.mock(
  "react-whatsmarked",
  () =>
    ({ children }) =>
      children
);

const ticket = {
  id: 301,
  uuid: "fixture-ticket",
  status: "pending",
  unreadMessages: 2,
  contact: { name: "Contato fictício" },
  queue: { name: "Fila fictícia" }
};

function renderWaitingTicket(Component, mode = "light") {
  const history = createMemoryHistory({ initialEntries: ["/tickets"] });
  render(
    <ThemeProvider theme={createKomunickTheme({ mode })}>
      <AuthContext.Provider value={{ user: { id: 101, profile: "user" } }}>
        <Router history={history}>
          <TicketsContextProvider>
            <Component ticket={ticket} setTabOpen={jest.fn()} />
          </TicketsContextProvider>
        </Router>
      </AuthContext.Provider>
    </ThemeProvider>
  );
  return history;
}

beforeEach(() => {
  jest.resetAllMocks();
});

// Zap Komunick: docs/PRD.md, RF-039.
describe.each([
  ["legacy list", TicketListItem, "light"],
  ["ticket list", TicketListItemCustom, "dark"]
])("%s", (_, Component, mode) => {
  test("a click opens the waiting conversation without accepting it", () => {
    const history = renderWaitingTicket(Component, mode);

    fireEvent.click(screen.getByText(/Contato fictício/));

    expect(history.location.pathname).toBe("/tickets/fixture-ticket");
    expect(api.put).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("the accept button takes it, only if it is still waiting", async () => {
    const history = renderWaitingTicket(Component, mode);
    api.put.mockResolvedValue({});

    fireEvent.click(
      screen.getByRole("button", { name: "ticketsList.buttons.accept" })
    );

    await waitFor(() =>
      expect(history.location.pathname).toBe("/tickets/fixture-ticket")
    );
    expect(api.put).toHaveBeenCalledWith("/tickets/301", {
      status: "open",
      onlyIfPending: true,
      userId: 101
    });
  });

  test("a refused accept leaves the ticket where it was", async () => {
    const history = renderWaitingTicket(Component, mode);
    api.put.mockRejectedValue(new Error("Fixture rejection"));

    fireEvent.click(
      screen.getByRole("button", { name: "ticketsList.buttons.accept" })
    );

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(history.location.pathname).toBe("/tickets");
  });
});
