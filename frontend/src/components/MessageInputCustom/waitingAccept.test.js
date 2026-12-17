import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { ThemeProvider } from "@material-ui/core/styles";
import MessageInput from "./index";
import { createKomunickTheme } from "../../theme/komunick";
import { ReplyMessageContext } from "../../context/ReplyingMessage/ReplyingMessageContext";
import api from "../../services/api";

// Zap Komunick: a waiting conversation can be read before it is accepted, but
// only who accepts it answers (docs/PRD.md, RF-039).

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
const view = ticket => (
  <ThemeProvider theme={theme}>
    <ReplyMessageContext.Provider
      value={{ replyingMessage: null, setReplyingMessage: jest.fn() }}
    >
      <MessageInput
        width="md"
        showTabGroups
        ticket={{
          id: 301,
          contactId: 401,
          queueId: 501,
          userId: null,
          whatsapp: { id: 601, name: "Fixture channel" },
          ...ticket
        }}
      />
    </ReplyMessageContext.Provider>
  </ThemeProvider>
);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem("signOption", "false");
  jest.clearAllMocks();
  api.get.mockResolvedValue({ data: "disabled" });
});

test("the reply field of a waiting conversation asks to accept it first", async () => {
  const { rerender } = render(view({ status: "pending" }));
  await waitFor(() =>
    expect(
      screen.getByPlaceholderText("ticketAccept.placeholder")
    ).toBeDisabled()
  );

  rerender(view({ status: "open", userId: 101 }));
  await waitFor(() =>
    expect(
      screen.getByPlaceholderText("messagesInput.placeholderOpen")
    ).toBeEnabled()
  );
});

test("a waiting group is still answered without accepting", async () => {
  render(view({ status: "pending", isGroup: true }));
  await waitFor(() =>
    expect(
      screen.getByPlaceholderText("messagesInput.placeholderOpen")
    ).toBeEnabled()
  );
});
