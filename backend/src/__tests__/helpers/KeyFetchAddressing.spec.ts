import path from "path";
import {
  DIRECT_TARGET_TTL_MS,
  DirectTargets,
  describeJids,
  installKeyFetchAddressing,
  keyFetchUsers,
  parseJid,
  scopeKeyFetch,
  rewriteKeyFetchToLid
} from "../../helpers/KeyFetchAddressing";

const CONTACT = "5571999990001";
const CONTACT_LID = "111111111111111";
const OTHER = "5571999990002";
const ME = "5571999990009";
const ME_LID = "222222222222222";

const keyFetch = (jids: string[], id = "iq-1") => ({
  tag: "iq",
  attrs: { id, xmlns: "encrypt", type: "get", to: "s.whatsapp.net" },
  content: [
    {
      tag: "key",
      attrs: {},
      content: jids.map(jid => ({ tag: "user", attrs: { jid } }))
    }
  ]
});

const jidsOf = (node: ReturnType<typeof keyFetch>) =>
  node.content[0].content.map(user => user.attrs.jid);

const silentLogger = () => {
  const lines: { obj: object; msg: string }[] = [];
  return {
    lines,
    info: () => undefined,
    error: (obj: object, msg: string) => lines.push({ obj, msg })
  };
};

describe("parseJid", () => {
  it("reads user, device and server", () => {
    expect(parseJid(`${CONTACT}:3@s.whatsapp.net`)).toEqual({
      user: CONTACT,
      device: 3,
      server: "s.whatsapp.net"
    });
    expect(parseJid(`${CONTACT_LID}@lid`)).toEqual({
      user: CONTACT_LID,
      device: 0,
      server: "lid"
    });
    expect(parseJid("nonsense")).toBeNull();
    expect(parseJid(undefined)).toBeNull();
  });
});

describe("keyFetchUsers", () => {
  it("only recognizes the encrypt key fetch", () => {
    expect(keyFetchUsers(keyFetch(["a@s.whatsapp.net"]))).toHaveLength(1);
    const notAKeyFetch = keyFetch(["a@s.whatsapp.net"]);
    notAKeyFetch.attrs.type = "set";
    expect(keyFetchUsers(notAKeyFetch)).toBeNull();
    expect(
      keyFetchUsers({ tag: "message", attrs: {}, content: [] })
    ).toBeNull();
  });
});

describe("describeJids", () => {
  it("says the kind and device without the number", () => {
    const text = describeJids([
      `${CONTACT}@s.whatsapp.net`,
      `${CONTACT}:3@s.whatsapp.net`,
      `${CONTACT_LID}:2@lid`
    ]);
    expect(text).toBe("pn:0, pn:3, lid:2");
    expect(text).not.toContain(CONTACT);
  });
});

describe("rewriteKeyFetchToLid", () => {
  it("moves only the direct-chat contact to its LID", () => {
    const node = keyFetch([
      `${CONTACT}@s.whatsapp.net`,
      `${CONTACT}:3@s.whatsapp.net`,
      `${ME}:2@s.whatsapp.net`,
      `${OTHER}@s.whatsapp.net`
    ]);
    const rewritten = rewriteKeyFetchToLid(
      node,
      new Map([[CONTACT, CONTACT_LID]])
    );
    expect(rewritten).toBe(2);
    expect(jidsOf(node)).toEqual([
      `${CONTACT_LID}@lid`,
      `${CONTACT_LID}:3@lid`,
      `${ME}:2@s.whatsapp.net`,
      `${OTHER}@s.whatsapp.net`
    ]);
  });

  it("changes nothing without a direct-chat target", () => {
    const node = keyFetch([`${CONTACT}@s.whatsapp.net`]);
    expect(rewriteKeyFetchToLid(node, new Map())).toBe(0);
    expect(jidsOf(node)).toEqual([`${CONTACT}@s.whatsapp.net`]);
  });
});

describe("DirectTargets", () => {
  it("keeps a target only for a short while", () => {
    let now = 1000;
    const targets = new DirectTargets(() => now);
    targets.note(`${CONTACT}@s.whatsapp.net`, `${CONTACT_LID}@lid`);
    targets.note(`${OTHER}@s.whatsapp.net`, "not a lid");
    expect(targets.current()).toEqual(new Map([[CONTACT, CONTACT_LID]]));
    now += DIRECT_TARGET_TTL_MS + 1;
    expect(targets.current().size).toBe(0);
  });
});

describe("installKeyFetchAddressing", () => {
  const fakeModules = () => {
    const encoded: unknown[] = [];
    const store = new Map<string, unknown>();
    return {
      encoded,
      modules: {
        messages: { convertlidDevice: (jid: string) => jid },
        encode: {
          encodeBinaryNode: (node: unknown) => {
            encoded.push(JSON.parse(JSON.stringify(node)));
            return Buffer.from("x");
          }
        },
        generic: {
          assertNodeErrorFree: (node: { content?: unknown }) => {
            const children = Array.isArray(node.content) ? node.content : [];
            if (children.some(child => child?.tag === "error")) {
              throw new Error("bad-request");
            }
          }
        },
        lidCache: {
          get: (key: string) => store.get(key),
          set: (key: string, value: unknown) => {
            store.set(key, value);
            return true;
          }
        }
      }
    };
  };

  it("asks by LID after the library resolved the contact", () => {
    const { encoded, modules } = fakeModules();
    const logger = silentLogger();
    expect(installKeyFetchAddressing(logger, modules)).toBe(true);
    expect(installKeyFetchAddressing(logger, modules)).toBe(true);

    modules.lidCache.set(`${CONTACT}@s.whatsapp.net`, `${CONTACT_LID}@lid`);
    modules.encode.encodeBinaryNode(
      keyFetch([`${CONTACT}@s.whatsapp.net`, `${ME}:2@s.whatsapp.net`])
    );
    expect(jidsOf(encoded[0] as ReturnType<typeof keyFetch>)).toEqual([
      `${CONTACT_LID}@lid`,
      `${ME}:2@s.whatsapp.net`
    ]);
  });

  it("isolates a mixed key request from a concurrent send on another account", async () => {
    const { modules } = fakeModules();
    installKeyFetchAddressing(silentLogger(), modules);
    const requests: string[][] = [];
    const sendMessage = async () => {
      modules.lidCache.set(`${CONTACT}@s.whatsapp.net`, `${CONTACT_LID}@lid`);
      await new Promise(resolve => setImmediate(resolve));
      const node = keyFetch([
        `${CONTACT}@s.whatsapp.net`,
        `${ME}:51@s.whatsapp.net`,
        `${OTHER}:51@s.whatsapp.net`
      ]);
      modules.encode.encodeBinaryNode(node);
      requests.push(jidsOf(node));
      return undefined;
    };
    const first = {
      user: { id: `${ME}:52@s.whatsapp.net`, lid: `${ME_LID}:52@lid` },
      sendMessage
    };
    const second = {
      user: { id: `${OTHER}:1@s.whatsapp.net`, lid: "333333333333333:1@lid" },
      sendMessage
    };
    scopeKeyFetch(first);
    scopeKeyFetch(second);
    const send = (socket: Parameters<typeof scopeKeyFetch>[0]) =>
      socket.sendMessage(`${CONTACT}@s.whatsapp.net`, { text: "test" });
    await Promise.all([send(first), send(second)]);
    expect(requests).toEqual([
      [`${CONTACT_LID}@lid`, `${ME_LID}:51@lid`, `${OTHER}:51@s.whatsapp.net`],
      [
        `${CONTACT_LID}@lid`,
        `${ME}:51@s.whatsapp.net`,
        "333333333333333:51@lid"
      ]
    ]);
  });

  it.each([
    ["123@g.us", `${ME_LID}@lid`],
    [`${CONTACT}@s.whatsapp.net`, undefined]
  ])(
    "keeps the original address for groups or a missing own LID (%s)",
    async (jid, lid) => {
      const { modules } = fakeModules();
      installKeyFetchAddressing(silentLogger(), modules);
      const node = keyFetch([`${ME}:51@s.whatsapp.net`]);
      const socket: Parameters<typeof scopeKeyFetch>[0] = {
        user: { id: `${ME}@s.whatsapp.net`, lid },
        sendMessage: async () => {
          modules.encode.encodeBinaryNode(node);
          return undefined;
        }
      };
      scopeKeyFetch(socket);
      await socket.sendMessage(jid, { text: "test" });
      expect(jidsOf(node)).toEqual([`${ME}:51@s.whatsapp.net`]);
    }
  );

  it("leaves a group send alone", () => {
    const { encoded, modules } = fakeModules();
    installKeyFetchAddressing(silentLogger(), modules);
    modules.encode.encodeBinaryNode(keyFetch([`${OTHER}@s.whatsapp.net`]));
    expect(jidsOf(encoded[0] as ReturnType<typeof keyFetch>)).toEqual([
      `${OTHER}@s.whatsapp.net`
    ]);
  });

  it("logs what was asked when WhatsApp refuses, and still fails", () => {
    const { modules } = fakeModules();
    const logger = silentLogger();
    installKeyFetchAddressing(logger, modules);
    modules.encode.encodeBinaryNode(
      keyFetch([`${OTHER}@s.whatsapp.net`, `${OTHER}:4@s.whatsapp.net`], "iq-9")
    );
    const refusal = {
      tag: "iq",
      attrs: { id: "iq-9", type: "error" },
      content: [{ tag: "error", attrs: { code: "400", text: "bad-request" } }]
    };
    expect(() => modules.generic.assertNodeErrorFree(refusal)).toThrow(
      "bad-request"
    );
    expect(logger.lines).toEqual([
      {
        msg: "WhatsApp refused the key fetch before a send",
        obj: {
          asked: "pn:0, pn:4",
          rewrittenToLid: 0,
          refusal: { code: "400", text: "bad-request" }
        }
      }
    ]);
    expect(JSON.stringify(logger.lines)).not.toContain(OTHER);
  });

  it("works on the real library and the iq still encodes", async () => {
    const libDir = path.dirname(require.resolve("libzapitu-rf"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const WABinary = require(path.join(libDir, "WABinary", "index.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const caches = require(
      path.join(libDir, "Utils", "cache-utils.js")
    ).default;

    expect(installKeyFetchAddressing(silentLogger())).toBe(true);
    // relayMessage resolves the contact through lidCache before the key fetch
    caches.lidCache.set(`${CONTACT}@s.whatsapp.net`, `${CONTACT_LID}@lid`);
    expect(await caches.lidCache.get(`${CONTACT}@s.whatsapp.net`)).toBe(
      `${CONTACT_LID}@lid`
    );

    const node = keyFetch([
      `${CONTACT}:3@s.whatsapp.net`,
      `${ME}:2@s.whatsapp.net`
    ]);
    const buffer = WABinary.encodeBinaryNode(node);
    const decoded = await WABinary.decodeBinaryNode(buffer);
    const jids = decoded.content[0].content.map(
      (user: { attrs: { jid: string } }) => user.attrs.jid
    );
    expect(jids).toEqual([`${CONTACT_LID}:3@lid`, `${ME}:2@s.whatsapp.net`]);
  });
});
