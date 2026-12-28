import React from "react";
import "@testing-library/jest-dom";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from "@testing-library/react";
import { toast } from "react-toastify";
import WhatsappConnectionNotice, { SAFETY_CHECK_MS, TYPING_PAUSE_MS } from ".";
import { SocketContext } from "../../context/Socket/SocketContext";
import { RECONNECT_GRACE_MS } from "../../helpers/whatsappConnection";
import api from "../../services/api";

const mockPush = jest.fn();

jest.mock("../../services/api", () => ({
  __esModule: true,
  default: { get: jest.fn() }
}));
jest.mock("../../context/Socket/SocketContext", () => ({
  SocketContext: jest.requireActual("react").createContext(null)
}));
jest.mock("react-router-dom", () => ({
  useHistory: () => ({ push: mockPush })
}));
jest.mock("react-toastify", () => ({ toast: { success: jest.fn() } }));
jest.mock("../../translate/i18n", () => ({
  i18n: {
    t: (key, options = {}) => {
      const texts = {
        "mainDrawer.listItems.connections": "Conexões",
        "connections.toolTips.retry": "Tentar novamente",
        "connections.toolTips.newQr": "Gerar novo QR Code",
        "connections.toolTips.scan": "Ler QR Code",
        "whatsappNotice.buttonLabel": "Há uma conexão fora do ar",
        "whatsappNotice.titleDisconnected": "WhatsApp desconectado",
        "whatsappNotice.titleReconnecting": "WhatsApp sem conexão",
        "whatsappNotice.oneDisconnected": `A conexão ${options.name} foi desconectada.`,
        "whatsappNotice.oneReconnecting": `A conexão ${options.name} caiu.`,
        "whatsappNotice.several": "Estas conexões estão fora do ar:",
        "whatsappNotice.stateDisconnected": "desconectada",
        "whatsappNotice.stateReconnecting": "tentando conectar de novo",
        "whatsappNotice.impactOne": "As mensagens não chegam nem saem.",
        "whatsappNotice.impactSeveral": "As mensagens não chegam nem saem.",
        "whatsappNotice.askAdmin": "Avise um administrador.",
        "whatsappNotice.waitUser": "Não é preciso fazer nada agora.",
        "whatsappNotice.waitAdmin": "Não é preciso fazer nada agora, admin.",
        "whatsappNotice.howTitle": "Como conectar de novo",
        "whatsappNotice.stepOpen": `Abra a tela ${options.connections}.`,
        "whatsappNotice.stepRetry": `Clique em ${options.retry}.`,
        "whatsappNotice.stepNewQr": `Clique em ${options.newQr} ou em ${options.scan}.`,
        "whatsappNotice.stepPhone":
          "No celular, toque em Conectar dispositivo.",
        "whatsappNotice.stepOfficial": "Confira a conta da Meta.",
        "whatsappNotice.openConnections": `Abrir ${options.connections}`,
        "whatsappNotice.confirm": "Entendi",
        "whatsappNotice.restored": "O WhatsApp voltou a conectar."
      };
      return texts[key] || key;
    }
  }
}));

const EVENT = "company-2-whatsappConnection";
const attendant = { id: 7, profile: "user", companyId: 2 };
const admin = { id: 1, profile: "admin", companyId: 2 };
const connection = (id, name, state, official = false) => ({
  id,
  name,
  state,
  official
});

let listeners;
let socket;
const emit = (event, data) => act(async () => listeners[event](data));
// What a timer asks the server comes back a few turns later; the wait stays
// inside act so React takes the answer as part of the same step.
const pass = ms =>
  act(async () => {
    jest.advanceTimersByTime(ms);
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });
const answerWith = (...items) => api.get.mockResolvedValue({ data: items });

const renderNotice = async (props = {}) => {
  // the same manager on every render, as in the app
  const socketManager = { GetSocket: () => socket };
  const tree = extra => (
    <SocketContext.Provider value={socketManager}>
      <input aria-label="Mensagem" />
      <WhatsappConnectionNotice user={attendant} {...props} {...extra} />
    </SocketContext.Provider>
  );
  const view = render(tree());
  await act(async () => {});
  return { ...view, update: extra => view.rerender(tree(extra)) };
};

const barButton = () => screen.queryByRole("button", { name: /fora do ar/ });
const message = () => screen.queryByRole("dialog");
const closeMessage = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
  });
  await pass(1000);
  await waitFor(() => expect(message()).not.toBeInTheDocument());
};

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  localStorage.setItem("companyId", "2");
  listeners = {};
  socket = {
    on: jest.fn((event, callback) => {
      listeners[event] = callback;
    }),
    disconnect: jest.fn()
  };
  api.get.mockReset();
  mockPush.mockReset();
  toast.success.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

it("shows nothing while every connection is working", async () => {
  answerWith(connection(1, "Comercial", "connected"));
  const onShownChange = jest.fn();
  await renderNotice({ onShownChange });

  expect(api.get).toHaveBeenCalledWith("/whatsapp-connection-status");
  expect(barButton()).not.toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();
  expect(onShownChange).not.toHaveBeenCalledWith(true);
});

it("tells an attendant that the WhatsApp was disconnected and whom to call", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  await renderNotice();

  expect(message()).toHaveTextContent("WhatsApp desconectado");
  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
  expect(message()).toHaveTextContent("As mensagens não chegam nem saem.");
  expect(message()).toHaveTextContent("Avise um administrador.");
  // the steps are for whoever can open the Connections screen
  expect(message()).not.toHaveTextContent("Como conectar de novo");
  expect(
    screen.queryByRole("button", { name: "Abrir Conexões" })
  ).not.toBeInTheDocument();
});

it("teaches the administrator how to connect again, and takes them there", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  await renderNotice({ user: admin });

  const steps = within(
    screen.getByRole("list", { name: "Como conectar de novo" })
  ).getAllByRole("listitem");
  expect(steps.map(step => step.textContent)).toEqual([
    "Abra a tela Conexões.",
    "Clique em Tentar novamente.",
    "Clique em Gerar novo QR Code ou em Ler QR Code.",
    "No celular, toque em Conectar dispositivo."
  ]);
  expect(message()).not.toHaveTextContent("Avise um administrador.");

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Abrir Conexões" }));
  });
  expect(mockPush).toHaveBeenCalledWith("/connections");
});

it("does not send the administrator after a QR code on the official channel", async () => {
  answerWith(connection(3, "Oficial", "disconnected", true));
  await renderNotice({ user: admin });

  expect(message()).toHaveTextContent("Confira a conta da Meta.");
  expect(message()).not.toHaveTextContent("Gerar novo QR Code");
  expect(message()).not.toHaveTextContent("Conectar dispositivo");
});

it("opens when the connection drops while the person is online", async () => {
  answerWith(connection(1, "Comercial", "connected"));
  await renderNotice();
  expect(message()).not.toBeInTheDocument();

  answerWith(connection(1, "Comercial", "disconnected"));
  await emit(EVENT);

  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
  // behind the open message, where a screen reader does not look for it
  expect(screen.getByTestId("whatsapp-notice")).toBeInTheDocument();
});

it("keeps the button in the bar after the message is closed, and opens it again", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  const onShownChange = jest.fn();
  await renderNotice({ onShownChange });
  expect(onShownChange).toHaveBeenLastCalledWith(true);

  await closeMessage();
  expect(barButton()).toBeInTheDocument();

  // the same drop does not open the message again by itself
  await emit(EVENT);
  await pass(TYPING_PAUSE_MS);
  expect(message()).not.toBeInTheDocument();

  await act(async () => {
    fireEvent.click(barButton());
  });
  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
});

it("goes away and says so when the connection is back", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  const onShownChange = jest.fn();
  await renderNotice({ onShownChange });
  expect(message()).toBeInTheDocument();

  answerWith(connection(1, "Comercial", "connected"));
  await emit(EVENT);
  await pass(1000);

  await waitFor(() => expect(message()).not.toBeInTheDocument());
  expect(barButton()).not.toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledWith("O WhatsApp voltou a conectar.");
  expect(onShownChange).toHaveBeenLastCalledWith(false);
});

it("opens again for the next drop of a connection that had come back", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  await renderNotice();
  await closeMessage();

  answerWith(connection(1, "Comercial", "connected"));
  await emit(EVENT);
  answerWith(connection(1, "Comercial", "disconnected"));
  await emit(EVENT);

  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
});

it("does not alarm anyone for a reconnection of a few seconds", async () => {
  answerWith(connection(1, "Comercial", "connecting"));
  await renderNotice();
  await pass(RECONNECT_GRACE_MS - 1000);
  expect(barButton()).not.toBeInTheDocument();

  answerWith(connection(1, "Comercial", "connected"));
  await emit(EVENT);
  await pass(RECONNECT_GRACE_MS);

  expect(barButton()).not.toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
});

it("tells when the reconnection lasts, without steps nobody can follow", async () => {
  answerWith(connection(1, "Comercial", "connecting"));
  await renderNotice({ user: admin });
  expect(message()).not.toBeInTheDocument();

  await pass(RECONNECT_GRACE_MS);

  expect(message()).toHaveTextContent("WhatsApp sem conexão");
  expect(message()).toHaveTextContent("A conexão Comercial caiu.");
  expect(message()).toHaveTextContent("Não é preciso fazer nada agora, admin.");
  expect(message()).not.toHaveTextContent("Como conectar de novo");
  expect(
    screen.queryByRole("button", { name: "Abrir Conexões" })
  ).not.toBeInTheDocument();
});

it("stays while a disconnected connection is being tried again", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  await renderNotice();
  await closeMessage();

  answerWith(connection(1, "Comercial", "connecting"));
  await emit(EVENT);

  expect(barButton()).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
});

it("names each connection when more than one is out", async () => {
  answerWith(
    connection(1, "Comercial", "disconnected"),
    connection(2, "Suporte", "connected"),
    connection(3, "Financeiro", "disconnected")
  );
  await renderNotice();

  expect(message()).toHaveTextContent("Estas conexões estão fora do ar:");
  expect(message()).toHaveTextContent("Comercial: desconectada");
  expect(message()).toHaveTextContent("Financeiro: desconectada");
  expect(message()).not.toHaveTextContent("Suporte");
});

it("waits for a pause in the typing before taking the keyboard", async () => {
  answerWith(connection(1, "Comercial", "connected"));
  await renderNotice();
  const field = screen.getByLabelText("Mensagem");

  fireEvent.keyDown(field, { key: "a" });
  answerWith(connection(1, "Comercial", "disconnected"));
  await emit(EVENT);
  // the button is there at once; the message waits
  expect(barButton()).toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();

  await pass(TYPING_PAUSE_MS - 100);
  fireEvent.keyDown(field, { key: "b" });
  await pass(200);
  expect(message()).not.toBeInTheDocument();

  await pass(TYPING_PAUSE_MS);
  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
});

it("leaves the screen to the announcements and to the tour", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  const { update } = await renderNotice({ enabled: false });
  expect(barButton()).toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();

  update({ enabled: true, hidden: true });
  expect(barButton()).not.toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();

  update({ enabled: true, hidden: false });
  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
});

it("looks again by itself, for the page that missed the change", async () => {
  answerWith(connection(1, "Comercial", "connected"));
  await renderNotice();
  expect(api.get).toHaveBeenCalledTimes(1);

  answerWith(connection(1, "Comercial", "disconnected"));
  await pass(SAFETY_CHECK_MS);

  expect(api.get).toHaveBeenCalledTimes(2);
  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
});

it("looks again when the page gets its own connection back", async () => {
  answerWith(connection(1, "Comercial", "connected"));
  await renderNotice();

  answerWith(connection(1, "Comercial", "disconnected"));
  await emit("wsRefreshRequired", false);
  expect(api.get).toHaveBeenCalledTimes(1);
  await emit("wsRefreshRequired", true);

  expect(message()).toHaveTextContent("A conexão Comercial foi desconectada.");
});

it("keeps what is on the screen when the server does not answer", async () => {
  answerWith(connection(1, "Comercial", "disconnected"));
  await renderNotice();
  await closeMessage();

  api.get.mockRejectedValue(new Error("offline"));
  await emit(EVENT);

  expect(barButton()).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
});

it("does not ask anything before someone is signed in", async () => {
  await renderNotice({ user: null });

  expect(api.get).not.toHaveBeenCalled();
  expect(socket.on).not.toHaveBeenCalled();
});
