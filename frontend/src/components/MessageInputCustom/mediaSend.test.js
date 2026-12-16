import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { ThemeProvider } from "@material-ui/core/styles";
import Compressor from "compressorjs";
import MicRecorder from "mic-recorder-to-mp3";
import { toast } from "react-toastify";
import MessageInput from "./index";
import { createKomunickTheme } from "../../theme/komunick";
import { ReplyMessageContext } from "../../context/ReplyingMessage/ReplyingMessageContext";
import api from "../../services/api";
import toastError from "../../errors/toastError";

// Zap Komunick: sending several files at once from a ticket. The composer
// used to post after a fixed 2 seconds, with whatever was compressed by then.

jest.mock("../IntegratedAssistant", () => () => null);
jest.mock("../TicketAssistant", () => () => null);
jest.mock("../../services/api", () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../translate/i18n", () => ({
  i18n: {
    t: (key, options) => {
      if (key === "messagesInput.sendStopped")
        return `${key} ${options.sent}/${options.total} ${options.name}`;
      if (key === "messagesInput.sendStoppedElsewhere")
        return `${key} ${options.sent}/${options.total} ${options.name} ${options.contact}`;
      return key;
    }
  }
}));
jest.mock("react-toastify", () => ({ toast: { warn: jest.fn() } }));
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
const photo = name => new File(["foto ficticia"], name, { type: "image/jpeg" });
const pdf = name =>
  new File(["%PDF-1.4 ficticio"], name, { type: "application/pdf" });

const { createObjectURL, revokeObjectURL } = URL;

// Every photo takes this long to compress: more than the 2 seconds the
// composer used to wait.
const COMPRESSION_MS = 3000;

beforeEach(() => {
  sessionStorage.clear();
  jest.clearAllMocks();
  jest.useFakeTimers();
  localStorage.setItem("signOption", "false");
  api.get.mockResolvedValue({ data: "disabled" });
  api.post.mockResolvedValue({});
  URL.createObjectURL = jest.fn(file => `blob:${file.name}`);
  URL.revokeObjectURL = jest.fn();
  Compressor.mockImplementation((file, options) => {
    setTimeout(
      () =>
        options.success(new File(["menor"], file.name, { type: "image/jpeg" })),
      COMPRESSION_MS
    );
  });
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(() => {
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const view = (ticket, props = {}) => (
  <ThemeProvider theme={theme}>
    <ReplyMessageContext.Provider
      value={{ replyingMessage: null, setReplyingMessage: jest.fn() }}
    >
      <MessageInput
        width="md"
        ticket={{ id: 301, status: "open", contactId: 401, ...ticket }}
        {...props}
      />
    </ReplyMessageContext.Provider>
  </ThemeProvider>
);

const attach = (files, ticket, props) => {
  const rendered = render(view(ticket, props));
  fireEvent.change(rendered.container.querySelector("#upload-button"), {
    target: { files }
  });
  return rendered;
};

// Lets time pass, one second at a time, with the promises in between.
const wait = async ms => {
  for (let passed = 0; passed < ms; passed += 1000) {
    await act(async () => {
      jest.advanceTimersByTime(1000);
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    });
  }
};

const requests = () =>
  api.post.mock.calls.map(([url, formData]) => ({
    url,
    medias: formData.getAll("medias").map(file => file.name)
  }));

test("photos that take longer than 2 seconds to compress are all sent, in the order chosen", async () => {
  attach([
    photo("um.jpg"),
    photo("dois.jpg"),
    pdf("guia.pdf"),
    photo("tres.jpg")
  ]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(15000);

  expect(requests()).toEqual([
    { url: "/messages/301", medias: ["um.jpg"] },
    { url: "/messages/301", medias: ["dois.jpg"] },
    { url: "/messages/301", medias: ["guia.pdf"] },
    { url: "/messages/301", medias: ["tres.jpg"] }
  ]);
  // everything went: the composer is back to the text field
  expect(screen.queryByLabelText("send-upload")).not.toBeInTheDocument();
  expect(
    screen.getByPlaceholderText("messagesInput.placeholderOpen")
  ).toBeInTheDocument();
  expect(toastError).not.toHaveBeenCalled();
});

test("nothing is posted before the first photo is ready", async () => {
  attach([photo("um.jpg"), photo("dois.jpg")]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(2000);

  expect(api.post).not.toHaveBeenCalled();
});

test("a second click while the files are on their way does not send them twice", async () => {
  attach([photo("um.jpg"), photo("dois.jpg")]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(1000);
  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(10000);

  expect(requests().map(request => request.medias)).toEqual([
    ["um.jpg"],
    ["dois.jpg"]
  ]);
});

test("when a file fails, it and the ones after it stay selected and the attendant is told which", async () => {
  const failure = { response: { data: { error: "ERR_SENDING_WAPP_MSG" } } };
  api.post.mockResolvedValueOnce({}).mockRejectedValueOnce(failure);
  attach([photo("um.jpg"), photo("dois.jpg"), photo("tres.jpg")]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(15000);

  expect(requests().map(request => request.medias)).toEqual([
    ["um.jpg"],
    ["dois.jpg"]
  ]);
  expect(toastError).toHaveBeenCalledWith(failure);
  expect(toast.warn).toHaveBeenCalledWith(
    "messagesInput.sendStopped 1/3 dois.jpg",
    { autoClose: 12000 }
  );
  expect(
    screen.queryByRole("button", { name: "um.jpg" })
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "dois.jpg" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "tres.jpg" })).toBeInTheDocument();

  // trying again sends only what was left
  api.post.mockResolvedValue({});
  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(10000);

  expect(requests().map(request => request.medias)).toEqual([
    ["um.jpg"],
    ["dois.jpg"],
    ["dois.jpg"],
    ["tres.jpg"]
  ]);
  expect(screen.queryByLabelText("send-upload")).not.toBeInTheDocument();
});

test("a single file that fails stays selected, without the list notice", async () => {
  const failure = new Error("Network Error");
  api.post.mockRejectedValueOnce(failure);
  attach([pdf("guia.pdf")]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(1000);

  expect(toastError).toHaveBeenCalledWith(failure);
  expect(toast.warn).not.toHaveBeenCalled();
  expect(screen.getByText("guia.pdf")).toBeInTheDocument();
  expect(screen.getByLabelText("send-upload")).toBeInTheDocument();
});

test("files left from one ticket do not show up when the composer moves to another", async () => {
  api.post.mockRejectedValue(new Error("Network Error"));
  const rendered = attach([pdf("contrato-do-cliente-a.pdf"), pdf("b.pdf")]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  rendered.rerender(view({ id: 302, contactId: 402 }));
  await wait(2000);

  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post.mock.calls[0][0]).toBe("/messages/301");
  expect(screen.queryByText(/contrato-do-cliente-a/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText("send-upload")).not.toBeInTheDocument();
});

// The notice used to say "what is left is still here" after the attendant had
// moved to another ticket, where nothing was kept.
test.each([
  [
    "moves to another ticket",
    rendered => rendered.rerender(view({ id: 302, contactId: 402 }))
  ],
  ["closes the ticket screen", rendered => rendered.unmount()]
])(
  "when the attendant %s during a failed send, the notice says what was not sent and where",
  async (_case, leave) => {
    api.post.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("x"));
    const rendered = attach([pdf("um.pdf"), pdf("dois.pdf"), pdf("tres.pdf")], {
      contact: { name: "Cliente Ficticio" }
    });

    fireEvent.click(screen.getByLabelText("send-upload"));
    leave(rendered);
    await wait(2000);

    expect(toast.warn).toHaveBeenCalledTimes(1);
    expect(toast.warn).toHaveBeenCalledWith(
      "messagesInput.sendStoppedElsewhere 1/3 dois.pdf Cliente Ficticio",
      { autoClose: 12000 }
    );
  }
);

test("a single file that fails after the attendant left is not lost without a word", async () => {
  api.post.mockRejectedValueOnce(new Error("x"));
  const rendered = attach([pdf("guia.pdf")]);

  fireEvent.click(screen.getByLabelText("send-upload"));
  rendered.rerender(view({ id: 302, contactId: 402 }));
  await wait(1000);

  expect(toast.warn).toHaveBeenCalledWith(
    "messagesInput.sendStoppedElsewhere 0/1 guia.pdf #301",
    { autoClose: 12000 }
  );
});

// A group ticket keeps the composer enabled while files are sent; a drop used
// to replace the list on screen and vanish when the send ended.
test("files dropped on a group while others are being sent are refused with a notice", async () => {
  const group = { isGroup: true };
  const rendered = attach([photo("um.jpg"), photo("dois.jpg")], group, {
    showTabGroups: true
  });

  fireEvent.click(screen.getByLabelText("send-upload"));
  await wait(1000);
  rendered.rerender(
    view(group, {
      showTabGroups: true,
      dropRequest: { id: 1, files: [pdf("solto-no-meio.pdf")] }
    })
  );

  expect(toast.warn).toHaveBeenCalledWith("messagesInput.dropWhileSending");
  expect(
    screen.queryByRole("button", { name: "solto-no-meio.pdf" })
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "um.jpg" })).toBeInTheDocument();

  await wait(10000);

  expect(requests().map(request => request.medias)).toEqual([
    ["um.jpg"],
    ["dois.jpg"]
  ]);
  expect(screen.queryByLabelText("send-upload")).not.toBeInTheDocument();
});

test("files dropped on a group when nothing is being sent are attached", async () => {
  const group = { isGroup: true };
  const rendered = render(view(group, { showTabGroups: true }));

  rendered.rerender(
    view(group, {
      showTabGroups: true,
      dropRequest: { id: 1, files: [pdf("guia.pdf")] }
    })
  );

  expect(toast.warn).not.toHaveBeenCalled();
  expect(screen.getByLabelText("send-upload")).toBeInTheDocument();
  expect(screen.getAllByText("guia.pdf").length).toBeGreaterThan(0);
});

test.each([true, false])(
  "successive drops keep both files before sending (group=%s)",
  async isGroup => {
    const ticket = { isGroup };
    const r = render(view(ticket, { showTabGroups: true }));
    ["primeiro.pdf", "segundo.pdf"].forEach((name, i) => {
      r.rerender(
        view(ticket, {
          showTabGroups: true,
          dropRequest: { id: i + 1, files: [pdf(name)] }
        })
      );
    });
    fireEvent.click(screen.getByLabelText("send-upload"));
    await wait(1000);
    expect(requests().map(request => request.medias)).toEqual([
      ["primeiro.pdf"],
      ["segundo.pdf"]
    ]);
  }
);

describe("a recording belongs to the current ticket", () => {
  let recorder;
  const record = async () => {
    await act(async () => {
      fireEvent.click(screen.getByLabelText("showRecorder"));
    });
  };
  const send = async () => {
    await act(async () => {
      fireEvent.click(screen.getByLabelText("sendRecordedAudio"));
    });
  };
  beforeEach(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({}) }
    });
    recorder = {
      start: jest.fn().mockResolvedValue({}),
      stop: jest.fn().mockReturnThis(),
      getMp3: jest.fn().mockResolvedValue([null, new Blob(["x".repeat(12000)])])
    };
    MicRecorder.mockImplementation(() => recorder);
  });
  afterEach(() => {
    delete navigator.mediaDevices;
  });
  test.each(["cancel", "unmount", "switch", "pause"])(
    "releases the only stream on %s",
    async action => {
      const r = render(view());
      await record();
      expect(recorder.start).toHaveBeenCalledTimes(1);
      expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
      if (action === "unmount") r.unmount();
      if (action === "cancel")
        fireEvent.click(screen.getByLabelText("cancelRecording"));
      if (action === "switch") r.rerender(view({ id: 302 }));
      if (action === "pause") r.rerender(view({ status: "paused" }));
      expect(recorder.stop).toHaveBeenCalledTimes(1);
      expect(screen.queryByLabelText("sendRecordedAudio")).toBeNull();
      expect(api.post).not.toHaveBeenCalled();
    }
  );
  test("releases late permission after leaving", async () => {
    let grant;
    recorder.start.mockReturnValueOnce(
      new Promise(resolve => {
        grant = resolve;
      })
    );
    const r = render(view());
    await record();
    r.unmount();
    await act(async () => {
      grant({});
    });
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  });
  test("short audio reports why it did not go and can be recorded again", async () => {
    recorder.getMp3.mockResolvedValueOnce([null, new Blob(["x"])]);
    render(view());
    await record();
    await send();
    expect(api.post).not.toHaveBeenCalled();
    expect(toast.warn).toHaveBeenCalledWith("messagesInput.audioTooShort");
    await record();
    await send();
    expect(api.post).toHaveBeenCalledTimes(1);
  });
  test("pausing during audio upload never leaves the recorder stuck after resuming", async () => {
    let finish;
    api.post.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      })
    );
    const r = render(view());
    await record();
    await send();
    expect(api.post).toHaveBeenCalledTimes(1);
    r.rerender(view({ status: "paused" }));
    await act(async () => {
      finish({});
    });
    r.rerender(view());
    expect(screen.queryByLabelText("sendRecordedAudio")).toBeNull();
    await record();
    expect(recorder.start).toHaveBeenCalledTimes(2);
  });
  test("a failed recording after leaving does not ask to attach a nonexistent file", async () => {
    let fail;
    api.post.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      })
    );
    const r = render(view());
    await record();
    await send();
    r.unmount();
    await act(async () => {
      fail(new Error("offline"));
    });
    expect(toast.warn).toHaveBeenCalledWith(
      "messagesInput.recordingFailedElsewhere",
      expect.anything()
    );
  });

  test("failed audio can be sent again without opening the mic", async () => {
    api.post.mockRejectedValueOnce(new Error("offline"));
    render(view());
    await record();
    await send();
    expect(toastError).toHaveBeenCalled();
    expect(screen.getByLabelText("send-upload")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("send-upload"));
    });
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[1][1].get("medias").size).toBe(12000);
    expect(recorder.start).toHaveBeenCalledTimes(1);
  });
});

test("pasting several files attaches all of them", async () => {
  render(view());

  fireEvent.paste(
    screen.getByPlaceholderText("messagesInput.placeholderOpen"),
    {
      clipboardData: {
        files: [photo("um.jpg"), photo("dois.jpg"), pdf("guia.pdf")]
      }
    }
  );

  expect(screen.getByRole("button", { name: "um.jpg" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "dois.jpg" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "guia.pdf" })).toBeInTheDocument();
});
