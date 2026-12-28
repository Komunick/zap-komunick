import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TicketActionButtons from ".";
import api from "../../services/api";
import toastError from "../../errors/toastError";
import { AuthContext } from "../../context/Auth/AuthContext";
import { TicketsContext } from "../../context/Tickets/TicketsContext";

// Zap Komunick: the accept button of the open conversation (docs/PRD.md,
// RF-039).

jest.mock("../../services/api", () => ({ put: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../context/Auth/AuthContext", () => ({
  AuthContext: require("react").createContext({})
}));
jest.mock("../../context/PhoneCall/PhoneCallContext", () => ({
  PhoneCallContext: require("react").createContext(null)
}));
jest.mock("../../helpers/wavoipCallManager", () => ({
  wavoipAvailable: () => false,
  wavoipCall: jest.fn()
}));
jest.mock("../../hooks/useSettings", () => () => ({
  getSetting: async () => "disabled"
}));
jest.mock("../TicketOptionsMenu", () => () => null);
jest.mock("../CloseTicketModal", () => () => null);
jest.mock("../ExternalBotTicketButton", () => () => null);
jest.mock("../TransferTicketModalCustom", () => () => null);

const setCurrentTicket = jest.fn();
const renderButtons = (status, props = {}) =>
  render(
    <MemoryRouter>
      <AuthContext.Provider value={{ user: { id: 101, profile: "user" } }}>
        <TicketsContext.Provider value={{ setCurrentTicket }}>
          <TicketActionButtons
            ticket={{ id: 301, uuid: "fixture", status, contact: {} }}
            {...props}
          />
        </TicketsContext.Provider>
      </AuthContext.Provider>
    </MemoryRouter>
  );

beforeEach(() => jest.clearAllMocks());

test("accepts the open waiting conversation and stays on it", async () => {
  api.put.mockResolvedValue({});
  renderButtons("pending");
  fireEvent.click(screen.getByRole("button", { name: "ticketAccept.button" }));

  await waitFor(() =>
    expect(setCurrentTicket).toHaveBeenCalledWith(
      expect.objectContaining({ id: 301, uuid: "fixture", code: "#open" })
    )
  );
  expect(api.put).toHaveBeenCalledWith("/tickets/301", {
    status: "open",
    userId: 101,
    onlyIfPending: true
  });
});

test("says so when someone accepted it first", async () => {
  const error = new Error("Fixture conflict");
  api.put.mockRejectedValue(error);
  renderButtons("pending");
  fireEvent.click(screen.getByRole("button", { name: "ticketAccept.button" }));

  await waitFor(() => expect(toastError).toHaveBeenCalledWith(error));
  expect(setCurrentTicket).not.toHaveBeenCalled();
});

test("is not offered on a conversation already in progress", () => {
  renderButtons("open");
  expect(
    screen.queryByRole("button", { name: "ticketAccept.button" })
  ).toBeNull();
});

// Zap Komunick: search inside the conversation (docs/PRD.md, RF-041)
test.each(["open", "paused", "pending", "closed"])(
  "offers the search on a conversation that is %s",
  status => {
    const onToggleSearch = jest.fn();
    renderButtons(status, { onToggleSearch });
    const button = screen.getByRole("button", {
      name: "conversationSearch.open"
    });
    // the first of the row: on an open one, beside the arrow that returns it
    expect(screen.getAllByRole("button")[0]).toBe(button);
    fireEvent.click(button);
    expect(onToggleSearch).toHaveBeenCalledTimes(1);
    expect(api.put).not.toHaveBeenCalled();
  }
);
