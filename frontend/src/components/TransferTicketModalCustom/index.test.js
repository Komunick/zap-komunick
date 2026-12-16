import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TransferTicketModalCustom from "./index";
import api from "../../services/api";

jest.mock("react-router-dom", () => ({
  useHistory: () => ({ push: jest.fn() })
}));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../services/api", () => ({ get: jest.fn(), put: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../hooks/useQueues", () => () => ({
  findAll: async () => [
    { id: 12, name: "Fiscal" },
    { id: 16, name: "RH" }
  ]
}));

it("clears a previously selected sector when the new recipient cannot access it", async () => {
  api.get.mockImplementation(async url => ({
    data:
      url === "/users/"
        ? { users: [{ id: 2, name: "Bia", queues: [{ id: 16, name: "RH" }] }] }
        : { messages: [] }
  }));
  render(
    <TransferTicketModalCustom modalOpen onClose={() => {}} ticketid={50} />
  );
  const pickQueue = async name => {
    fireEvent.mouseDown(document.querySelector(".MuiSelect-root"));
    fireEvent.click(await screen.findByText(name));
    await waitFor(() =>
      expect(document.querySelector('[role="listbox"]')).toBeNull()
    );
  };
  await pickQueue("Fiscal");
  const input = document.querySelector(".MuiAutocomplete-input");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Bia" } });
  fireEvent.click(await screen.findByText("Bia"));
  const submit = screen
    .getByText("transferTicketModal.buttons.ok")
    .closest("button");
  expect(submit.disabled).toBe(true);
  fireEvent.submit(submit.closest("form"));
  expect(api.put).not.toHaveBeenCalled();
  await pickQueue("RH");
  fireEvent.click(submit);
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith("/tickets/50", {
      userId: 2,
      queueId: 16
    })
  );
});
