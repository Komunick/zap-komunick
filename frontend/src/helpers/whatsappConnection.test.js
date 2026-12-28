import {
  RECONNECT_GRACE_MS,
  acknowledge,
  keepAcknowledged,
  nextCheckIn,
  noticeKind,
  outChannels,
  trackConnections,
  unseenChannels
} from "./whatsappConnection";

const channel = (id, state) => ({ id, name: `Conexão ${id}`, state });
const START = 1_000_000;

const follow = steps => {
  let tracking = {};
  let out = [];
  steps.forEach(([channels, at]) => {
    tracking = trackConnections(tracking, channels, at);
    out = outChannels(channels, tracking);
  });
  return { tracking, out };
};

describe("which connections are out (RF-045)", () => {
  it("counts a disconnected connection at once", () => {
    const { out } = follow([
      [[channel(1, "disconnected"), channel(2, "connected")], START]
    ]);

    expect(out.map(item => item.id)).toEqual([1]);
  });

  it("does not count a connection that is back in a few seconds", () => {
    const { out, tracking } = follow([
      [[channel(1, "connecting")], START],
      [[channel(1, "connecting")], START + RECONNECT_GRACE_MS - 1],
      [[channel(1, "connected")], START + RECONNECT_GRACE_MS]
    ]);

    expect(out).toEqual([]);
    expect(tracking).toEqual({});
  });

  it("counts a connection that keeps trying past the wait", () => {
    const before = follow([
      [[channel(1, "connecting")], START],
      [[channel(1, "connecting")], START + RECONNECT_GRACE_MS - 1]
    ]);
    expect(before.out).toEqual([]);

    const after = follow([
      [[channel(1, "connecting")], START],
      [[channel(1, "connecting")], START + RECONNECT_GRACE_MS]
    ]);
    expect(after.out.map(item => item.id)).toEqual([1]);
  });

  it("keeps out a disconnected connection while someone tries again", () => {
    const { out } = follow([
      [[channel(1, "disconnected")], START],
      [[channel(1, "connecting")], START + 2000]
    ]);

    expect(out.map(item => item.id)).toEqual([1]);
  });

  it("forgets a connection that came back, so a blink later does not count", () => {
    const { out } = follow([
      [[channel(1, "disconnected")], START],
      [[channel(1, "connected")], START + 5000],
      [[channel(1, "connecting")], START + 6000]
    ]);

    expect(out).toEqual([]);
  });

  it("forgets a connection that was removed", () => {
    const { tracking } = follow([
      [[channel(1, "disconnected")], START],
      [[], START + 1000]
    ]);

    expect(tracking).toEqual({});
  });
});

describe("when to look again at a connection that is trying (RF-045)", () => {
  it("is the moment the wait ends", () => {
    const tracking = trackConnections({}, [channel(1, "connecting")], START);

    expect(nextCheckIn(tracking, START + 10_000)).toBe(
      RECONNECT_GRACE_MS - 10_000
    );
    expect(nextCheckIn(tracking, START + RECONNECT_GRACE_MS + 5)).toBe(0);
  });

  it("is never, when nothing is waiting", () => {
    const tracking = trackConnections({}, [channel(1, "disconnected")], START);

    expect(nextCheckIn(tracking, START)).toBeNull();
    expect(nextCheckIn({}, START)).toBeNull();
  });
});

describe("which notice the person sees (RF-045)", () => {
  it("is the one with the steps when a connection needs someone", () => {
    expect(
      noticeKind([channel(1, "connecting"), channel(2, "disconnected")])
    ).toBe("disconnected");
  });

  it("is the waiting one when the SuperChat is still trying by itself", () => {
    expect(noticeKind([channel(1, "connecting")])).toBe("reconnecting");
  });

  it("is none when nothing is out", () => {
    expect(noticeKind([])).toBeNull();
  });
});

describe("what the person already closed (RF-045)", () => {
  it("does not open again for the same drop", () => {
    const out = [channel(1, "disconnected")];
    const acknowledged = acknowledge({}, out);

    expect(unseenChannels(out, acknowledged)).toEqual([]);
    // "try again" that fails: connecting, then disconnected again
    expect(unseenChannels([channel(1, "connecting")], acknowledged)).toEqual(
      []
    );
    expect(unseenChannels(out, acknowledged)).toEqual([]);
  });

  it("opens for another connection that dropped later", () => {
    const acknowledged = acknowledge({}, [channel(1, "disconnected")]);
    const out = [channel(1, "disconnected"), channel(2, "disconnected")];

    expect(unseenChannels(out, acknowledged).map(item => item.id)).toEqual([2]);
  });

  it("opens again when a connection that was trying is disconnected for good", () => {
    const acknowledged = acknowledge({}, [channel(1, "connecting")]);

    expect(unseenChannels([channel(1, "connecting")], acknowledged)).toEqual(
      []
    );
    expect(
      unseenChannels([channel(1, "disconnected")], acknowledged)
    ).toHaveLength(1);
  });

  it("does not forget a disconnection because the notice was closed while it tried again", () => {
    let acknowledged = acknowledge({}, [channel(1, "disconnected")]);
    acknowledged = acknowledge(acknowledged, [channel(1, "connecting")]);

    expect(unseenChannels([channel(1, "disconnected")], acknowledged)).toEqual(
      []
    );
  });

  it("opens for the next drop of a connection that came back", () => {
    const acknowledged = acknowledge({}, [channel(1, "disconnected")]);
    const kept = keepAcknowledged(acknowledged, []);

    expect(kept).toEqual({});
    expect(unseenChannels([channel(1, "disconnected")], kept)).toHaveLength(1);
  });

  it("keeps the same record while nothing came back", () => {
    const out = [channel(1, "disconnected")];
    const acknowledged = acknowledge({}, out);

    expect(keepAcknowledged(acknowledged, out)).toBe(acknowledged);
  });
});
