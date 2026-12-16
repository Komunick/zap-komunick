import React from "react";
import { act, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import openSocket from "socket.io-client";
import { decodeToken, isExpired } from "react-jwt";
import { SocketContext, socketManager } from "./SocketContext";
import Kanban from "../../pages/Kanban";
import TicketMessagesDialog from "../../components/TicketMessagesDialog";
import { readStoredToken } from "../../helpers/storedToken";
import api from "../../services/api";

jest.mock("socket.io-client", () => jest.fn());
jest.mock("react-jwt", () => ({
  decodeToken: jest.fn(),
  isExpired: jest.fn()
}));
jest.mock("../../helpers/storedToken", () => ({ readStoredToken: jest.fn() }));
jest.mock("../../services/config", () => ({
  getBackendSocketURL: () => "http://fixture.invalid"
}));
jest.mock("../../services/api", () => ({
  get: jest.fn(),
  post: jest.fn(),
  defaults: { headers: {} }
}));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../Auth/AuthContext", () => ({
  AuthContext: require("react").createContext({
    user: { profile: "admin", queues: [] }
  })
}));
jest.mock("../../components/MessagesList", () => () => null);
jest.mock("../../components/TicketInfo", () => () => null);
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));

let storedToken;
let payloads;
let sockets;
let debug;

const listeners = () => {
  const events = new Map();
  return {
    on: jest.fn((name, callback) => {
      const handlers = events.get(name) || new Set();
      handlers.add(callback);
      events.set(name, handlers);
    }),
    once: jest.fn((name, callback) => {
      const once = (...args) => {
        events.get(name)?.delete(once);
        return callback(...args);
      };
      const handlers = events.get(name) || new Set();
      handlers.add(once);
      events.set(name, handlers);
    }),
    off: jest.fn((name, callback) => events.get(name)?.delete(callback)),
    removeAllListeners: jest.fn(() => events.clear()),
    deliver: async (name, ...args) =>
      Promise.all(
        [...(events.get(name) || [])].map(handler => handler(...args))
      )
  };
};

const rawSocket = (_url, options) => {
  const events = listeners();
  const any = new Set();
  const manager = listeners();
  const raw = {
    ...events,
    io: { ...manager, opts: { query: { ...options.query } } },
    connected: true,
    emit: jest.fn(),
    onAny: jest.fn(callback => any.add(callback)),
    offAny: jest.fn(() => any.clear()),
    connect: jest.fn(() => {
      raw.connected = true;
    }),
    disconnect: jest.fn(() => {
      raw.connected = false;
    }),
    deliver: async (name, ...args) => {
      any.forEach(callback => callback(name, ...args));
      return events.deliver(name, ...args);
    }
  };
  sockets.push(raw);
  return raw;
};

const select = (token, claims) => {
  storedToken = token;
  if (token) {
    payloads.set(token, claims);
    localStorage.setItem("token", JSON.stringify(token));
    api.defaults.headers.Authorization = `Bearer ${token}`;
  } else {
    localStorage.removeItem("token");
    delete api.defaults.headers.Authorization;
  }
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  sockets = [];
  payloads = new Map();
  storedToken = null;
  localStorage.clear();
  api.defaults.headers = {};
  debug = jest.spyOn(console, "debug").mockImplementation(() => {});
  openSocket.mockImplementation(rawSocket);
  readStoredToken.mockImplementation(() => storedToken);
  decodeToken.mockImplementation(token => {
    if (token === "broken-decoder") throw new Error("fixture-decode-error");
    return payloads.get(token) || null;
  });
  isExpired.mockReturnValue(false);
  Object.assign(socketManager, {
    currentCompanyId: -1,
    currentUserId: -1,
    currentSocket: null,
    socketReady: false,
    tokenRefreshPromise: null,
    reconnectAttemptHandler: null,
    wsConnectionIssueActive: false,
    wsReconnectAttemptCount: 0,
    wsRefreshRequiredActive: false,
    wsConnectionIssueListeners: [],
    wsReconnectAttemptListeners: [],
    wsRefreshRequiredListeners: [],
    wsConnectionStableTimer: null
  });
});

afterEach(() => {
  debug.mockRestore();
  jest.clearAllTimers();
  jest.useRealTimers();
});

test("disposed views cannot subscribe again during reconnect or retain handlers", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const live = socketManager.GetSocket();
  const raw = sockets[0];
  await raw.deliver("ready");
  const baseline = (await raw.deliver("connect")).length;
  raw.io.opts.query.r = 1;
  for (let i = 0; i < 100; i += 1) {
    const view = socketManager.GetSocket();
    view.emit("joinChatBox", i);
    view.disconnect();
  }
  live.emit("joinChatBox", "active");
  const last = socketManager.GetSocket();
  last.emit("joinChatBox", "last");
  await raw.deliver("connect");
  last.disconnect();
  expect(await raw.deliver("connect")).toHaveLength(baseline);
  raw.emit.mockClear();
  expect(await raw.deliver("ready")).toHaveLength(1);
  expect(raw.emit).toHaveBeenCalledTimes(1);
  expect(raw.emit).toHaveBeenCalledWith("joinChatBox", "active");
  expect(await raw.deliver("ready")).toHaveLength(0);
});

test("leaving before the initial handshake cancels the view's ready callback", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const view = socketManager.GetSocket();
  const callback = jest.fn();
  view.on("ready", callback);
  view.disconnect();
  await sockets[0].deliver("ready");
  expect(callback).not.toHaveBeenCalled();
  expect(socketManager.socketReady).toBe(true);
});

const renderView = view =>
  render(
    <MemoryRouter>
      <SocketContext.Provider value={socketManager}>
        {view}
      </SocketContext.Provider>
    </MemoryRouter>
  );

test.each([false, true])(
  "ticket dialog only joins while open, after loading its ticket (connected: %s)",
  async connected => {
    select("fixture-A", { id: 101, companyId: 10 });
    api.get.mockResolvedValueOnce({ data: { id: 42, contact: {} } });
    const view = renderView(
      <TicketMessagesDialog open ticketId={42} handleClose={jest.fn()} />
    );
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(api.get).toHaveBeenCalledWith("/tickets/42");
    if (connected) await sockets[0].deliver("ready");
    view.unmount();
    expect(await sockets[0].deliver("ready")).toHaveLength(connected ? 0 : 1);
    expect(sockets[0].emit.mock.calls).toEqual(
      connected
        ? [
            ["joinChatBox", "42"],
            ["leaveChatBox", "42"]
          ]
        : []
    );
  }
);

test.each([false, true])(
  "Kanban leaves only rooms it joined, once each (connected: %s)",
  async connected => {
    select("fixture-A", { id: 101, companyId: 10 });
    api.get.mockResolvedValueOnce({ data: { lanes: [], truncated: false } });
    const view = renderView(<Kanban />);
    await act(async () => {
      if (connected) await sockets[0].deliver("ready");
    });
    view.unmount();
    expect(await sockets[0].deliver("ready")).toHaveLength(connected ? 0 : 1);
    expect(sockets[0].emit.mock.calls).toEqual(
      connected
        ? [
            ["joinTickets", "open"],
            ["joinTickets", "pending"],
            ["leaveTickets", "open"],
            ["leaveTickets", "pending"]
          ]
        : []
    );
  }
);

test("the handshake tells the server which frontend is running", () => {
  select("fixture-A", { id: 101, companyId: 10 });
  socketManager.GetSocket();

  const [, options] = openSocket.mock.calls[0];
  expect(options.query.token).toBe("fixture-A");
  // any non-empty value: without it the server takes the page for a frontend
  // from before RF-032 and asks it for F5
  expect(typeof options.query.fv).toBe("string");
  expect(options.query.fv.trim()).not.toBe("");
});

test("changing actors in the same company closes the old transport and its receivers", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const a = socketManager.GetSocket();
  const receivedA = jest.fn();
  a.on("fixture-private-chat", receivedA);
  select("fixture-B", { id: 102, companyId: 10 });
  const b = socketManager.GetSocket();
  const receivedB = jest.fn();
  b.on("fixture-private-chat", receivedB);
  expect(openSocket).toHaveBeenCalledTimes(2);
  expect(sockets[0].disconnect).toHaveBeenCalledTimes(1);
  expect(socketManager.currentUserId).toBe(102);
  await sockets[0].deliver("fixture-private-chat", { nonce: "old-A" });
  expect(receivedA).not.toHaveBeenCalled();
  await sockets[1].deliver("fixture-private-chat", { nonce: "current-B" });
  expect(receivedB).toHaveBeenCalledWith({ nonce: "current-B" });
});

test("refreshing a token for the same actor preserves the connection and legitimate listeners", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const a = socketManager.GetSocket();
  const received = jest.fn();
  a.on("fixture-private-chat", received);
  select("fixture-A-refreshed", { id: 101, companyId: 10 });
  socketManager.syncCurrentSocketToken("fixture-A-refreshed");
  socketManager.GetSocket();
  expect(openSocket).toHaveBeenCalledTimes(1);
  expect(sockets[0].disconnect).not.toHaveBeenCalled();
  expect(sockets[0].io.opts.query.token).toBe("fixture-A-refreshed");
  await sockets[0].deliver("fixture-private-chat", { nonce: "same-actor" });
  expect(received).toHaveBeenCalledTimes(1);
});

test("logout closes every receiver and onAny log on the old transport", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const auth = socketManager.GetSocket();
  const page = socketManager.GetSocket();
  const received = jest.fn();
  page.on("fixture-private-chat", received);
  await sockets[0].deliver("fixture-private-chat", {
    nonce: "legitimate-before-logout"
  });
  expect(received).toHaveBeenCalledTimes(1);
  received.mockClear();
  auth.logout();
  debug.mockClear();
  await sockets[0].deliver("fixture-private-chat", {
    nonce: "private-after-logout"
  });
  expect(received).not.toHaveBeenCalled();
  expect(debug).not.toHaveBeenCalled();
  expect(sockets[0].connected).toBe(false);
  expect(socketManager.currentSocket).toBeNull();
  await sockets[0].io.deliver("reconnect_attempt");
  expect(api.post).not.toHaveBeenCalled();
});

test("a late logout from managed A never closes or resets the newer B connection", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const a = socketManager.GetSocket();
  select("fixture-B", { id: 102, companyId: 20 });
  const b = socketManager.GetSocket();
  const received = jest.fn();
  b.on("fixture-private-chat", received);
  a.logout();
  expect(socketManager.currentSocket).toBe(sockets[1]);
  expect(sockets[1].disconnect).not.toHaveBeenCalled();
  await sockets[1].deliver("fixture-private-chat", { nonce: "current-B" });
  expect(received).toHaveBeenCalledTimes(1);
});

test.each([
  ["missing token", null, null],
  ["null decoded token", "invalid", null],
  ["decoder failure", "broken-decoder", null],
  ["missing actor id", "invalid", { userId: 101, companyId: 10 }],
  ["missing company", "invalid", { id: 101 }],
  ["nonpositive actor", "invalid", { id: 0, companyId: 10 }]
])(
  "%s removes the old connection and returns an inert socket",
  async (_name, token, claims) => {
    select("fixture-A", { id: 101, companyId: 10 });
    const a = socketManager.GetSocket();
    const received = jest.fn();
    a.on("fixture-private-chat", received);
    select(token, claims);
    let inert;
    expect(() => {
      inert = socketManager.GetSocket();
    }).not.toThrow();
    expect(() => inert.emit("fixture-private-chat", {})).not.toThrow();
    expect(sockets[0].disconnect).toHaveBeenCalledTimes(1);
    expect(socketManager.currentSocket).toBeNull();
    expect(openSocket).toHaveBeenCalledTimes(1);
    await sockets[0].deliver("fixture-private-chat", {
      nonce: "after-invalid-identity"
    });
    expect(received).not.toHaveBeenCalled();
  }
);

test("a refresh pending at logout cannot restore credentials or reconnect", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  const a = socketManager.GetSocket();
  let finish;
  api.post.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const pending = socketManager.reconnectWithFreshToken();
  a.logout();
  select(null);
  payloads.set("fixture-A-refreshed", { id: 101, companyId: 10 });
  finish({ data: { token: "fixture-A-refreshed" } });
  await pending;
  expect(localStorage.getItem("token")).toBeNull();
  expect(api.defaults.headers.Authorization).toBeUndefined();
  expect(sockets[0].connect).not.toHaveBeenCalled();
});

test("a late refresh for A cannot overwrite or reconnect a newer B identity", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  socketManager.GetSocket();
  let finish;
  api.post.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const pending = socketManager.reconnectWithFreshToken();
  select("fixture-B", { id: 102, companyId: 20 });
  socketManager.GetSocket();
  payloads.set("fixture-A-refreshed", { id: 101, companyId: 10 });
  finish({ data: { token: "fixture-A-refreshed" } });
  await pending;
  expect(localStorage.getItem("token")).toBe(JSON.stringify("fixture-B"));
  expect(api.defaults.headers.Authorization).toBe("Bearer fixture-B");
  expect(socketManager.currentSocket).toBe(sockets[1]);
  expect(sockets[1].io.opts.query.token).toBe("fixture-B");
  expect(sockets[1].connect).not.toHaveBeenCalled();
});

test("old A finally never clears a new B refresh promise", async () => {
  select("fixture-A", { id: 101, companyId: 10 });
  socketManager.GetSocket();
  const finish = [];
  api.post.mockImplementation(
    () =>
      new Promise(resolve => {
        finish.push(resolve);
      })
  );
  const pendingA = socketManager.reconnectWithFreshToken();
  select("fixture-B", { id: 102, companyId: 20 });
  socketManager.GetSocket();
  const pendingB = socketManager.reconnectWithFreshToken();
  const promiseB = socketManager.tokenRefreshPromise;
  payloads.set("fixture-A-refreshed", { id: 101, companyId: 10 });
  finish[0]({ data: { token: "fixture-A-refreshed" } });
  await pendingA;
  expect(socketManager.tokenRefreshPromise).toBe(promiseB);
  payloads.set("fixture-B-refreshed", { id: 102, companyId: 20 });
  finish[1]({ data: { token: "fixture-B-refreshed" } });
  await pendingB;
  expect(socketManager.tokenRefreshPromise).toBeNull();
  expect(sockets[1].io.opts.query.token).toBe("fixture-B-refreshed");
  expect(sockets[1].connect).toHaveBeenCalledTimes(1);
});
