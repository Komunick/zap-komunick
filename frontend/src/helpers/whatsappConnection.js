// Zap Komunick: when the notice of a dropped WhatsApp connection is on the
// screen (docs/PRD.md, RF-045). The server answers the state of each
// connection: "connected", "connecting" (the SuperChat is trying by itself)
// or "disconnected" (it needs someone).
//
// A disconnected connection is out at once. One that is only connecting is
// usually back in seconds (a network blink, a restart of the server), so it is
// out only when it lasts. And once out, it stays out until it connects: "try
// again" on a connection that keeps failing must not take the notice away.

export const RECONNECT_GRACE_MS = 60 * 1000;

/**
 * What the page remembers of each connection that is not connected:
 * `{ [id]: { since, out } }`. Connected ones are forgotten.
 */
export const trackConnections = (tracking, channels, now) => {
  const next = {};
  channels.forEach(channel => {
    if (channel.state === "connected") return;
    const before = tracking[channel.id];
    const since = before ? before.since : now;
    next[channel.id] = {
      since,
      out:
        channel.state === "disconnected" ||
        Boolean(before && before.out) ||
        now - since >= RECONNECT_GRACE_MS
    };
  });
  return next;
};

export const outChannels = (channels, tracking) =>
  channels.filter(channel => tracking[channel.id]?.out);

/** Milliseconds until a connecting connection counts as out; null if none. */
export const nextCheckIn = (tracking, now) => {
  const waits = Object.values(tracking)
    .filter(entry => !entry.out)
    .map(entry => entry.since + RECONNECT_GRACE_MS - now);
  return waits.length ? Math.max(0, Math.min(...waits)) : null;
};

/**
 * "disconnected" when someone has to connect it again, "reconnecting" when the
 * SuperChat is still trying by itself, null when nothing is out.
 */
export const noticeKind = out => {
  if (!out.length) return null;
  return out.some(channel => channel.state === "disconnected")
    ? "disconnected"
    : "reconnecting";
};

/**
 * What the person closed, by connection: the state it had then. Closing the
 * notice of a connection that was reconnecting does not cover the moment it
 * is disconnected for good, when the administrator has something to do.
 */
export const acknowledge = (acknowledged, out) => {
  const next = { ...acknowledged };
  out.forEach(channel => {
    if (next[channel.id] !== "disconnected") next[channel.id] = channel.state;
  });
  return next;
};

/** Connections that are out and that the person was not told about yet. */
export const unseenChannels = (out, acknowledged) =>
  out.filter(channel => {
    const seen = acknowledged[channel.id];
    if (!seen) return true;
    return seen !== "disconnected" && channel.state === "disconnected";
  });

/** A connection that came back is forgotten: its next drop opens the notice. */
export const keepAcknowledged = (acknowledged, out) => {
  const next = {};
  out.forEach(channel => {
    if (acknowledged[channel.id]) next[channel.id] = acknowledged[channel.id];
  });
  return Object.keys(next).length === Object.keys(acknowledged).length
    ? acknowledged
    : next;
};
