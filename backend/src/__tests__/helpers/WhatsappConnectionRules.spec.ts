import {
  changesConnectionNotice,
  connectionState,
  summarizeConnections
} from "../../helpers/WhatsappConnectionRules";

describe("state of a WhatsApp connection for the notice (RF-045)", () => {
  it("is connected only with the CONNECTED status", () => {
    expect(connectionState("CONNECTED")).toBe("connected");
  });

  it.each(["OPENING", "PENDING", "IMPORTING"])(
    "is connecting while the system works on it by itself (%s)",
    status => {
      expect(connectionState(status)).toBe("connecting");
    }
  );

  it.each(["DISCONNECTED", "qrcode", "passkey_required", "TIMEOUT"])(
    "is disconnected when it needs someone (%s)",
    status => {
      expect(connectionState(status)).toBe("disconnected");
    }
  );

  it.each([undefined, null, "", "SOMETHING_NEW", "connected"])(
    "does not take an unknown status for a working connection (%p)",
    status => {
      expect(connectionState(status)).toBe("disconnected");
    }
  );
});

describe("what every user may know about the connections (RF-045)", () => {
  it("keeps the name and the state, and nothing of the session", () => {
    const summary = summarizeConnections([
      {
        id: 4,
        name: "Comercial",
        status: "DISCONNECTED",
        channel: "whatsapp",
        official: false,
        session: "credenciais",
        qrcode: "2@abc",
        token: "segredo"
      } as never
    ]);

    expect(summary).toEqual([
      { id: 4, name: "Comercial", official: false, state: "disconnected" }
    ]);
  });

  it("tells the official channel apart, because it has no QR code", () => {
    const [summary] = summarizeConnections([
      {
        id: 9,
        name: "Oficial",
        status: "CONNECTED",
        channel: "whatsapp",
        official: true
      }
    ]);

    expect(summary).toEqual({
      id: 9,
      name: "Oficial",
      official: true,
      state: "connected"
    });
  });

  it("leaves out channels that are not WhatsApp", () => {
    const summary = summarizeConnections([
      { id: 1, name: "Zap", status: "CONNECTED", channel: "whatsapp" },
      { id: 2, name: "Antigo", status: "CONNECTED", channel: null },
      { id: 3, name: "Insta", status: "DISCONNECTED", channel: "instagram" }
    ]);

    expect(summary.map(item => item.id)).toEqual([1, 2]);
  });
});

describe("which saved changes reach the notice (RF-045)", () => {
  it("counts the status and the name", () => {
    expect(changesConnectionNotice(["status", "updatedAt"])).toBe(true);
    expect(changesConnectionNotice(["name"])).toBe(true);
  });

  it("ignores a change that the notice does not show", () => {
    expect(changesConnectionNotice(["greetingMessage", "updatedAt"])).toBe(
      false
    );
    expect(changesConnectionNotice([])).toBe(false);
  });

  it("counts a change it cannot inspect", () => {
    expect(changesConnectionNotice(undefined)).toBe(true);
  });
});
