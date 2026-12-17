import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { ThemeProvider } from "@material-ui/core/styles";
import MessageInput from "./index";
import { createKomunickTheme } from "../../theme/komunick";
import { ReplyMessageContext } from "../../context/ReplyingMessage/ReplyingMessageContext";
import api from "../../services/api";

// Zap Komunick: on the official channel the reply field closes 24 hours after
// the client's last message (docs/PRD.md, RF-036).

jest.mock("../IntegratedAssistant", () => () => null);
jest.mock("../TicketAssistant", () => () => null);
jest.mock("../../services/api", () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("mic-recorder-to-mp3", () =>
  jest.fn().mockImplementation(() => ({}))
);
jest.mock("emoji-mart", () => ({ Picker: () => null }));
jest.mock("compressorjs", () => jest.fn());
jest.mock("react-whatsmarked", () => ({ children }) => <span>{children}</span>);
jest.mock("../../hooks/useQuickMessages", () => () => ({
  list: async () => []
}));
jest.mock("../../context/Auth/AuthContext", () => ({
  AuthContext: require("react").createContext({
    user: { id: 101, name: "Fixture User" }
  })
}));
jest.mock("../../context/EditingMessage/EditingMessageContext", () => ({
  EditMessageContext: require("react").createContext({
    editingMessage: null,
    setEditingMessage: jest.fn()
  })
}));
jest.mock("../../context/Socket/SocketContext", () => ({
  SocketContext: require("react").createContext({
    GetSocket: () => ({ disconnect: jest.fn(), emit: jest.fn() })
  })
}));

const theme = createKomunickTheme({ mode: "light" });
const ticket = official => ({
  id: 301,
  status: "open",
  contactId: 401,
  queueId: 501,
  userId: 101,
  whatsapp: { id: 601, name: "Fixture channel", official }
});
const view = official => (
  <ThemeProvider theme={theme}>
    <ReplyMessageContext.Provider
      value={{ replyingMessage: null, setReplyingMessage: jest.fn() }}
    >
      <MessageInput width="md" ticket={ticket(official)} />
    </ReplyMessageContext.Provider>
  </ThemeProvider>
);
const field = () =>
  screen.getByPlaceholderText("messagesInput.placeholderOpen");
const windowCalls = () =>
  api.get.mock.calls.filter(([url]) => url === "/tickets/301/official-window");

let windowAnswer;
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem("signOption", "false");
  jest.clearAllMocks();
  windowAnswer = { official: true, open: false, closesAt: null };
  api.get.mockImplementation(url =>
    Promise.resolve({
      data: url.endsWith("/official-window") ? windowAnswer : "disabled"
    })
  );
  api.post.mockResolvedValue({ data: {} });
});

test("closes the reply field and explains why after the 24 hours", async () => {
  render(view(true));
  await waitFor(() => expect(field()).toBeDisabled());
  expect(screen.getByRole("status")).toHaveTextContent(
    "officialChannel.windowClosed"
  );
  expect(windowCalls()).toHaveLength(1);
});

test("keeps the reply field open inside the window", async () => {
  windowAnswer = {
    official: true,
    open: true,
    // within the 24 hours: a timer of centuries overflows and fires at once
    closesAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
  };
  render(view(true));
  await waitFor(() => expect(windowCalls()).toHaveLength(1));
  expect(field()).toBeEnabled();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test("does not ask about the window on QR code channels", async () => {
  render(view(false));
  await waitFor(() => expect(field()).toBeEnabled());
  expect(windowCalls()).toHaveLength(0);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
