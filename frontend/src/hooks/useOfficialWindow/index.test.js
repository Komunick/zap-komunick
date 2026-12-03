import React from "react";
import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import api from "../../services/api";
import useOfficialWindow from "./index";

// Zap Komunick: the reply field of the official channel follows the 24-hour
// window (RF-036).

jest.mock("../../services/api", () => ({ get: jest.fn() }));

function Field({ ticketId, official = true, refreshKey }) {
  const window = useOfficialWindow(ticketId, official, refreshKey);
  return (
    <span data-testid="state">
      {window.official && !window.open ? "closed" : "open"}
    </span>
  );
}

const state = () => screen.getByTestId("state").textContent;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-12-04T12:00:00Z"));
  api.get.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

test("closes the field when the window is closed", async () => {
  api.get.mockResolvedValue({
    data: { official: true, open: false, closesAt: "2026-12-04T10:00:00Z" }
  });
  render(<Field ticketId={301} />);
  await act(async () => {});

  expect(api.get).toHaveBeenCalledWith("/tickets/301/official-window");
  expect(state()).toBe("closed");
});

test("closes the field by itself when the 24 hours end", async () => {
  api.get.mockResolvedValue({
    data: { official: true, open: true, closesAt: "2026-12-04T12:30:00Z" }
  });
  render(<Field ticketId={301} />);
  await act(async () => {});
  expect(state()).toBe("open");

  act(() => jest.advanceTimersByTime(29 * 60 * 1000));
  expect(state()).toBe("open");
  act(() => jest.advanceTimersByTime(60 * 1000));
  expect(state()).toBe("closed");
});

test("opens again when the client writes and the ticket changes", async () => {
  api.get.mockResolvedValueOnce({
    data: { official: true, open: false, closesAt: "2026-12-04T10:00:00Z" }
  });
  const view = render(<Field ticketId={301} refreshKey="a" />);
  await act(async () => {});
  expect(state()).toBe("closed");

  api.get.mockResolvedValueOnce({
    data: { official: true, open: true, closesAt: "2026-12-05T12:00:00Z" }
  });
  view.rerender(<Field ticketId={301} refreshKey="b" />);
  await act(async () => {});
  expect(state()).toBe("open");
});

test("does not ask about QR code channels", async () => {
  render(<Field ticketId={301} official={false} />);
  await act(async () => {});
  expect(api.get).not.toHaveBeenCalled();
  expect(state()).toBe("open");
});

test("leaves the field open when the check fails", async () => {
  api.get.mockRejectedValueOnce(new Error("offline"));
  render(<Field ticketId={302} />);
  await act(async () => {});
  expect(state()).toBe("open");
});
