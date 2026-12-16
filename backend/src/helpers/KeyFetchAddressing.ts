// Zap Komunick: key fetch addressed by LID (docs/TAD.md, "Busca de chaves pelo LID").
//
// Before the first message to a device, the library asks WhatsApp for its keys:
// <iq xmlns="encrypt" type="get"><key><user jid="..."/>...</key></iq>. Since
// about 19:00 UTC on 07/12/2026 WhatsApp answers that request with 400
// "bad-request" for some contacts when the devices are addressed by phone
// number (`5571...:3@s.whatsapp.net`); one refused device fails the whole
// send (ERR_SENDING_WAPP_MSG). Baileys 7 and WhatsApp Web ask by LID
// (`<lid>:3@lid`). libzapitu-rf already stores the sessions of a direct chat
// under the contact's LID (convertlidDevice), so asking by LID keeps the
// session where the library looks for it.
//
// After a new pairing the library may also need the keys of the account's
// other devices. Use the sending socket's own LID for those, never the
// contact's. A refused key fetch is logged without phone numbers.

import { AsyncLocalStorage } from "async_hooks";
import path from "path";
import type { WASocket } from "libzapitu-rf";

type BinaryNode = {
  tag: string;
  attrs: Record<string, string>;
  content?: unknown;
};

type LidCache = {
  get: (key: string) => unknown;
  set: (key: string, value: unknown, ...rest: unknown[]) => unknown;
  zkTracked?: true;
};

export type ParsedJid = { user: string; device: number; server: string };

const PN_SERVER = "s.whatsapp.net";
const LID_SERVER = "lid";
// how long a direct-chat target counts as "being sent to now"
export const DIRECT_TARGET_TTL_MS = 15 * 1000;
const MAX_TRACKED_IQS = 200;

export function parseJid(jid: unknown): ParsedJid | null {
  if (typeof jid !== "string") return null;
  const at = jid.indexOf("@");
  if (at <= 0) return null;
  const server = jid.slice(at + 1);
  const [userPart, devicePart] = jid.slice(0, at).split(":");
  const [user] = userPart.split("_");
  const device = devicePart === undefined ? 0 : Number(devicePart);
  if (!user || !Number.isInteger(device) || device < 0) return null;
  return { user, device, server };
}

/** The <user> children of a key fetch, or null for any other node. */
export function keyFetchUsers(node: BinaryNode): BinaryNode[] | null {
  if (
    !node ||
    node.tag !== "iq" ||
    node.attrs?.xmlns !== "encrypt" ||
    node.attrs?.type !== "get" ||
    !Array.isArray(node.content)
  ) {
    return null;
  }
  const key = (node.content as BinaryNode[]).find(
    child => child?.tag === "key"
  );
  if (!key || !Array.isArray(key.content)) return null;
  return (key.content as BinaryNode[]).filter(child => child?.tag === "user");
}

/** "pn:0, pn:3, lid:0" - the kind and device of each jid, never the number. */
export function describeJids(jids: string[]): string {
  return jids
    .map(jid => {
      const parsed = parseJid(jid);
      if (!parsed) return "invalid";
      const kind =
        parsed.server === PN_SERVER
          ? "pn"
          : parsed.server === LID_SERVER
            ? "lid"
            : parsed.server;
      return `${kind}:${parsed.device}`;
    })
    .join(", ");
}

/**
 * Rewrites, in place, the phone-number devices of `directTargets` (phone user
 * -> LID user) to LID. Every other jid is left as it is. Returns how many
 * were rewritten.
 */
export function rewriteKeyFetchToLid(
  node: BinaryNode,
  directTargets: Map<string, string>
): number {
  const users = keyFetchUsers(node);
  if (!users || !directTargets.size) return 0;
  let rewritten = 0;
  users.forEach(user => {
    const parsed = parseJid(user.attrs?.jid);
    if (!parsed || parsed.server !== PN_SERVER) return;
    const lidUser = directTargets.get(parsed.user);
    if (!lidUser) return;
    user.attrs = {
      ...user.attrs,
      jid: parsed.device
        ? `${lidUser}:${parsed.device}@${LID_SERVER}`
        : `${lidUser}@${LID_SERVER}`
    };
    rewritten += 1;
  });
  return rewritten;
}

/**
 * Direct-chat targets of the sends running now. relayMessage resolves the
 * LID of a direct-chat contact through lidCache (get, or set after a USync)
 * right before asking for keys; group sends never touch it.
 */
export class DirectTargets {
  private targets = new Map<string, { lid: string; until: number }>();

  constructor(private now: () => number = Date.now) {}

  note(pnJid: unknown, lidJid: unknown): void {
    const pn = parseJid(pnJid);
    const lid = parseJid(lidJid);
    if (!pn || pn.server !== PN_SERVER || !lid || lid.server !== LID_SERVER) {
      return;
    }
    this.targets.set(pn.user, {
      lid: lid.user,
      until: this.now() + DIRECT_TARGET_TTL_MS
    });
  }

  current(): Map<string, string> {
    const now = this.now();
    const live = new Map<string, string>();
    this.targets.forEach((target, pnUser) => {
      if (target.until < now) this.targets.delete(pnUser);
      else live.set(pnUser, target.lid);
    });
    return live;
  }
}

type SendingSocket = Pick<WASocket, "user" | "sendMessage">;
const currentSend = new AsyncLocalStorage<{
  targets: DirectTargets;
  owner?: SendingSocket["user"];
}>();

// libzapitu-rf shares the encoder between all connections. Keep the account
// and any contact lookup local to this send, including across async uploads.
export function scopeKeyFetch(socket: SendingSocket): void {
  const send = socket.sendMessage.bind(socket) as SendingSocket["sendMessage"];
  socket.sendMessage = (jid, content, options) => {
    const direct = parseJid(jid)?.server === PN_SERVER;
    return currentSend.run(
      { targets: new DirectTargets(), owner: direct ? socket.user : undefined },
      () => send(jid, content, options)
    );
  };
}

type Logger = {
  info: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
};

type Modules = {
  encode: {
    encodeBinaryNode: ((node: BinaryNode, ...rest: unknown[]) => unknown) & {
      zkKeyFetch?: true;
    };
  };
  generic: {
    assertNodeErrorFree: ((node: BinaryNode) => void) & { zkKeyFetch?: true };
  };
  lidCache: LidCache;
  messages: {
    convertlidDevice: (
      jid: string,
      contactLid: string,
      myJid: string,
      myLid: string
    ) => string;
  };
};

function loadModules(): Modules {
  const libDir = path.dirname(require.resolve("libzapitu-rf"));
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    encode: require(path.join(libDir, "WABinary", "encode.js")),
    generic: require(path.join(libDir, "WABinary", "generic-utils.js")),
    messages: require(path.join(libDir, "Utils", "messages.js")),
    lidCache: require(path.join(libDir, "Utils", "cache-utils.js")).default
      .lidCache
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
}

/**
 * Installs the LID addressing and the refusal log in libzapitu-rf.
 * Idempotent. Single-process socket only (see HostedDeviceFilter).
 */
export function installKeyFetchAddressing(
  logger: Logger,
  modules: Modules = loadModules(),
  targets: DirectTargets = new DirectTargets()
): boolean {
  const { encode, generic, lidCache, messages } = modules;
  if (
    typeof encode?.encodeBinaryNode !== "function" ||
    typeof generic?.assertNodeErrorFree !== "function" ||
    typeof messages?.convertlidDevice !== "function" ||
    typeof lidCache?.get !== "function" ||
    typeof lidCache?.set !== "function"
  ) {
    return false;
  }
  if (encode.encodeBinaryNode.zkKeyFetch) return true;

  // In alpha.26/27 convertlidDevice compares a bare user to a full JID.
  // A key reply already addressed to our LID would otherwise be stored
  // under the contact's LID with the same device number.
  const convert = messages.convertlidDevice;
  messages.convertlidDevice = (jid, contactLid, myJid, myLid) => {
    const device = parseJid(jid);
    if (device?.server === LID_SERVER) {
      const owner = parseJid(myLid);
      if (owner?.server === LID_SERVER && device.user === owner.user)
        return jid;
    }
    return convert(jid, contactLid, myJid, myLid);
  };

  const activeTargets = () => currentSend.getStore()?.targets ?? targets;
  if (!lidCache.zkTracked) {
    const originalGet = lidCache.get.bind(lidCache);
    const originalSet = lidCache.set.bind(lidCache);
    lidCache.get = (key: string) => {
      const value = originalGet(key);
      if (value) activeTargets().note(key, value);
      return value;
    };
    lidCache.set = (key: string, value: unknown, ...rest: unknown[]) => {
      activeTargets().note(key, value);
      return originalSet(key, value, ...rest);
    };
    lidCache.zkTracked = true;
  }

  // iq id -> what was asked, to explain a refusal
  const asked = new Map<string, { sent: string; rewritten: number }>();

  const originalEncode = encode.encodeBinaryNode;
  const wrappedEncode = ((node: BinaryNode, ...rest: unknown[]) => {
    const users = keyFetchUsers(node);
    if (users) {
      const active = activeTargets();
      const owner = currentSend.getStore()?.owner;
      if (owner) active.note(owner.id, owner.lid);
      const rewritten = rewriteKeyFetchToLid(node, active.current());
      if (node.attrs?.id) {
        asked.set(node.attrs.id, {
          sent: describeJids(users.map(user => user.attrs?.jid)),
          rewritten
        });
        if (asked.size > MAX_TRACKED_IQS) {
          asked.delete(asked.keys().next().value as string);
        }
      }
    }
    return originalEncode(node, ...rest);
  }) as Modules["encode"]["encodeBinaryNode"];
  wrappedEncode.zkKeyFetch = true;
  encode.encodeBinaryNode = wrappedEncode;

  const originalAssert = generic.assertNodeErrorFree;
  const wrappedAssert = ((node: BinaryNode) => {
    const id = node?.attrs?.id;
    const request = id ? asked.get(id) : undefined;
    if (request) asked.delete(id);
    try {
      originalAssert(node);
    } catch (error) {
      if (request) {
        const errorNode = Array.isArray(node.content)
          ? (node.content as BinaryNode[]).find(child => child?.tag === "error")
          : undefined;
        logger.error(
          {
            asked: request.sent,
            rewrittenToLid: request.rewritten,
            refusal: errorNode?.attrs
          },
          "WhatsApp refused the key fetch before a send"
        );
      }
      throw error;
    }
  }) as Modules["generic"]["assertNodeErrorFree"];
  wrappedAssert.zkKeyFetch = true;
  generic.assertNodeErrorFree = wrappedAssert;

  logger.info({}, "Key fetch by LID installed");
  return true;
}
