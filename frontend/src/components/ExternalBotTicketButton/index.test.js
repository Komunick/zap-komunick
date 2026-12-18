import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ExternalBotTicketButton from ".";
import api from "../../services/api";
import toastError from "../../errors/toastError";

// Zap Komunick: hand an accepted ticket to the external robot (KOM-540).

jest.mock("../../services/api", () => ({
  get: jest.fn(),
  post: jest.fn(),
  delete: jest.fn()
}));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("react-toastify", () => ({ toast: { success: jest.fn() } }));

beforeEach(() => {
  jest.clearAllMocks();
  api.get.mockResolvedValue({ data: { available: true } });
  api.post.mockResolvedValue({});
  api.delete.mockResolvedValue({});
});

test("hands the ticket to the robot", async () => {
  render(<ExternalBotTicketButton ticket={{ id: 301, externalBot: false }} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "externalBot.handOver" })
  );

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith("/tickets/301/external-bot")
  );
  expect(api.delete).not.toHaveBeenCalled();
});

test("takes the ticket back from the robot", async () => {
  render(<ExternalBotTicketButton ticket={{ id: 301, externalBot: true }} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "externalBot.takeBack" })
  );

  await waitFor(() =>
    expect(api.delete).toHaveBeenCalledWith("/tickets/301/external-bot")
  );
  expect(api.post).not.toHaveBeenCalled();
});

test("does not show on a channel without a robot", async () => {
  api.get.mockResolvedValue({ data: { available: false } });
  render(<ExternalBotTicketButton ticket={{ id: 301 }} />);

  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("/tickets/301/external-bot")
  );
  expect(screen.queryByRole("button")).toBeNull();
});

test("shows the error and frees the button when it fails", async () => {
  const error = new Error("refused");
  api.post.mockRejectedValue(error);
  render(<ExternalBotTicketButton ticket={{ id: 301 }} />);
  const button = await screen.findByRole("button");
  fireEvent.click(button);

  await waitFor(() => expect(toastError).toHaveBeenCalledWith(error));
  await waitFor(() => expect(button.disabled).toBe(false));
});
