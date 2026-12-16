import React from "react";
import { act, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@material-ui/core/styles";
import { createKomunickTheme } from "../../theme/komunick";
import api from "../../services/api";
import toastError from "../../errors/toastError";
import MessagesList from "./index";

jest.mock("../../services/api", () => ({ get: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("react-whatsmarked", () => ({ children }) => <span>{children}</span>);
jest.mock("../MessageOptionsMenu", () => () => null);
jest.mock("../MessageAttachment", () => () => null);
jest.mock("../AttachmentViewer", () => () => null);

let mockRefresh;
jest.mock("../../context/Socket/SocketContext", () => ({
  SocketContext: require("react").createContext({
    onConnect: jest.fn(),
    GetSocket: () => ({
      disconnect: jest.fn(),
      on: (event, callback) => {
        if (event === "wsRefreshRequired") mockRefresh = callback;
      }
    })
  })
}));

const theme = createKomunickTheme({ mode: "light" });
theme.palette.textCommon = theme.palette.text.primary;
const view = id => (
  <ThemeProvider theme={theme}>
    <MessagesList ticket={{ id }} ticketId={id} markAsRead readOnly />
  </ThemeProvider>
);
const response = (ticketId, body) => ({
  data: {
    messages: [
      {
        ticketId,
        id: body,
        body,
        dataJson: "{}",
        createdAt: "2026-12-01T12:00:00Z",
        updatedAt: "2026-12-01T12:00:00Z"
      }
    ]
  }
});
const advance = async ms => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  api.get.mockReset();
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test("switching or leaving before the timer expires never marks the old ticket as read", async () => {
  api.get.mockResolvedValue({ data: { messages: [] } });
  const { rerender, unmount } = render(view(11));
  await advance(100);
  rerender(view(22));
  await advance(500);
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith(
    "/messages/22",
    expect.objectContaining({
      params: expect.objectContaining({ markAsRead: true })
    })
  );
  rerender(view(33));
  await advance(100);
  unmount();
  await advance(500);
  expect(api.get).toHaveBeenCalledTimes(1);
});

test("a pending refresh and queued refreshes never follow the user to another ticket", async () => {
  let finish;
  api.get
    .mockResolvedValueOnce(response(11, "old"))
    .mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(response(22, "current"))
    .mockResolvedValueOnce(response(22, "updated"));
  const { rerender } = render(view(11));
  await advance(500);
  expect(screen.getByText("old")).toBeTruthy();
  const oldRefresh = mockRefresh;
  await act(async () => {
    oldRefresh(true);
    oldRefresh(true);
  });
  expect(api.get).toHaveBeenCalledTimes(2);
  const oldRequest = api.get.mock.calls[1][1];
  expect(oldRequest.params.minUpdatedAt).toBe("2026-12-01T12:00:00Z");
  rerender(view(22));
  await advance(500);
  expect(screen.getByText("current")).toBeTruthy();
  expect(oldRequest.signal.aborted).toBe(true);
  await act(async () => {
    finish(response(11, "late"));
    oldRefresh(true);
  });
  expect(api.get).toHaveBeenCalledTimes(3);
  expect(screen.queryByText("late")).toBeNull();
  await act(async () => {
    mockRefresh(true);
  });
  expect(api.get).toHaveBeenCalledTimes(4);
  expect(screen.getByText("updated")).toBeTruthy();
  expect(toastError).not.toHaveBeenCalled();
});

test("returning to the same ticket ignores the first visit's late page", async () => {
  let finish;
  api.get
    .mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(response(11, "new visit"));
  const { rerender } = render(view(11));
  await advance(500);
  rerender(view(22));
  rerender(view(11));
  await advance(500);
  await act(async () => {
    finish(response(11, "first visit"));
  });
  expect(screen.getByText("new visit")).toBeTruthy();
  expect(screen.queryByText("first visit")).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(2);
});
