import * as Sentry from "@sentry/node";
import makeWASocketSingleProcess, {
  WASocket,
  isJidBroadcast,
  CacheStore,
  WAMessageKey,
  WAMessageContent,
  proto,
  jidNormalizedUser,
  BinaryNode
} from "libzapitu-rf";
import makeWASocketMultiThreaded from "libzapitu-rf/worker";

import { Boom } from "@hapi/boom";
// import MAIN_LOGGER from "@whiskeysockets/baileys/lib/Utils/logger";
import NodeCache from "node-cache";
import { format } from "date-fns";
import { Op } from "sequelize";
import { Agent } from "https";
import { Mutex } from "async-mutex";
import { Socket } from "socket.io-client";
import Whatsapp from "../models/Whatsapp";
import { logger, loggerBaileys } from "../utils/logger";
import authState from "../helpers/authState";
import AppError from "../errors/AppError";
import { getIO } from "./socket";
import { StartWhatsAppSession } from "../services/WbotServices/StartWhatsAppSession";
import DeleteBaileysService from "../services/BaileysServices/DeleteBaileysService";
import Contact from "../models/Contact";
import Ticket from "../models/Ticket";
import { GitInfo } from "../gitinfo";
import GetPublicSettingService from "../services/SettingServices/GetPublicSettingService";
import { resolveProductName } from "../helpers/ProductBrand";
import waVersion from "../waversion.json";
import { decideReconnect } from "../helpers/ReconnectPolicy";
import { reconnectWithRetry } from "../helpers/ReconnectRetry";
import {
  getWhatsAppHttpAgent,
  getWhatsAppHttpOptions
} from "../helpers/WhatsAppProxyAgent";
import { getStreamGuardOptions } from "../helpers/HttpStreamGuard";
import {
  WAVersion,
  lookupWAVersion,
  versionRejectedMessage
} from "../helpers/WhatsAppVersion";
import {
  forgetQueueStalls,
  guardQueue,
  queueStallLimit,
  registerQueueStall
} from "../helpers/WhatsAppQueueGuard";
import Message from "../models/Message";
import OutOfTicketMessage from "../models/OutOfTicketMessages";
import BaileysKeys from "../models/BaileysKeys";
import { DecoupledDriverServices } from "../services/DecoupledDriverServices/DecoupledDriverServices";
import ShowTicketService from "../services/TicketServices/ShowTicketService";
import GetTicketWbot from "../helpers/GetTicketWbot";
import { getJidOf } from "../services/WbotServices/getJidOf";
import WhatsappLidMap from "../models/WhatsappLidMap";
import { reach } from "yup";
import crypto from "crypto";
import { GetCompanySetting } from "../helpers/CheckSettings";
import { installHostedDeviceFilter } from "../helpers/HostedDeviceFilter";
import {
  installKeyFetchAddressing,
  scopeKeyFetch
} from "../helpers/KeyFetchAddressing";

// Zap Komunick: contacts with a hosted device (id 99) made every send to them
// fail with "bad-request" (helpers/HostedDeviceFilter)
installHostedDeviceFilter(removed =>
  logger.warn(
    { removed },
    "Left out the hosted device of a contact so the message can be sent"
  )
);
// Zap Komunick: since 07/12/2026 WhatsApp refuses some key fetches addressed
// by phone number (helpers/KeyFetchAddressing)
installKeyFetchAddressing(logger);

// const loggerBaileys = MAIN_LOGGER.child({});
// loggerBaileys.level = process.env.BAILEYS_LOG_LEVEL || "error";

const passkeyTokens = new Map<number, string>();

export function setPasskeyToken(whatsappId: number, token: string): void {
  passkeyTokens.set(whatsappId, token);
}

export function getPasskeyToken(whatsappId: number): string | undefined {
  return passkeyTokens.get(whatsappId);
}

export function resolvePasskeyToken(token: string): number | undefined {
  for (const [id, t] of passkeyTokens.entries()) {
    if (t === token) return id;
  }
  return undefined;
}

export function createCaptureToken(whatsappId: number): string {
  const token = crypto.randomBytes(24).toString("hex");
  passkeyTokens.set(whatsappId, token);
  return token;
}

export type Session = WASocket & {
  id?: number;
  myJid?: string;
  myLid?: string;
  cacheMessage?: (msg: proto.IWebMessageInfo) => void;
  isRefreshing?: boolean;
  // Zap Komunick: channel through the official Meta API (RF-036,
  // services/WhatsappOfficialServices/OfficialSession)
  official?: boolean;
  downloadOfficialMedia?: (
    media: unknown,
    maxBytes: number
  ) => Promise<{ data: Buffer; mimetype: string; filename: string }>;
  fetchOfficialMediaInfo?: (
    mediaId: string
  ) => Promise<{ url: string; mimeType: string; fileSize: number | null }>;
};

const sessions: Session[] = [];

// Zap Komunick: the official channel has no socket; its session joins the
// list so getWbot works for it as for Baileys (RF-036)
export const registerSession = (session: Session): void => {
  const index = sessions.findIndex(s => s.id === session.id);
  if (index !== -1) sessions.splice(index, 1);
  sessions.push(session);
};

// Zap Komunick: reconnections in a row per connection, for the backoff
const reconnectAttempts = new Map<number, number>();

// Zap Komunick: from Ticketz v1.0.135 (4f3129c1), the number of the session
export const getConnectedNumber = (whatsappId: number): string | undefined => {
  const session = sessions.find(s => s.id === whatsappId);
  if (!session?.myJid) return undefined;
  return session.myJid.split("@")[0];
};

export const getWbot = (whatsappId: number): Session => {
  const sessionIndex = sessions.findIndex(s => s.id === whatsappId);

  if (sessionIndex === -1) {
    throw new AppError("ERR_WAPP_NOT_INITIALIZED");
  }
  return sessions[sessionIndex];
};

export const removeWbot = async (
  whatsappId: number,
  isLogout = true
): Promise<void> => {
  try {
    const sessionIndex = sessions.findIndex(s => s.id === whatsappId);
    if (sessionIndex !== -1) {
      if (isLogout) {
        await sessions[sessionIndex].logout();
      }

      sessions[sessionIndex].ev.removeAllListeners("connection.update");
      sessions[sessionIndex].ev.removeAllListeners("creds.update");
      sessions[sessionIndex].ev.removeAllListeners("presence.update");
      sessions[sessionIndex].ev.removeAllListeners("groups.upsert");
      sessions[sessionIndex].ev.removeAllListeners("groups.update");
      sessions[sessionIndex].ev.removeAllListeners("group-participants.update");
      sessions[sessionIndex].ev.removeAllListeners("contacts.upsert");
      sessions[sessionIndex].ev.removeAllListeners("contacts.update");
      sessions[sessionIndex].end(null);

      sessions[sessionIndex].ws.removeAllListeners();
      await sessions[sessionIndex].ws.close();
      sessions.splice(sessionIndex, 1);
    }
  } catch (err) {
    logger.error(err);
  }
  if (isLogout) {
    await BaileysKeys.destroy({
      where: { whatsappId }
    });
  }
};

/**
 * Closes every active WhatsApp session without logging out, so credentials
 * are preserved and sessions can be resumed after a restart. Used during
 * graceful shutdown.
 */
export const closeAllSessions = async (): Promise<void> => {
  const ids = sessions.map(s => s.id).filter((id): id is number => !!id);

  if (ids.length === 0) {
    logger.info("No active WhatsApp sessions to close.");
    return;
  }

  logger.info(`Closing ${ids.length} WhatsApp session(s)...`);
  await Promise.allSettled(ids.map(id => removeWbot(id, false)));
  logger.info("All WhatsApp sessions closed.");
};

const waVersionCache = new NodeCache({
  stdTTL: 60 * 60 * 24, // 24 hours
  checkperiod: 60 * 30, // 30 minutes
  useClones: false
});

const waVersionMutex = new Mutex();
const checkWbotDuplicity = new Mutex();

// Zap Komunick: when every source fails, try again in 5 min, not in 24 h
const WA_VERSION_RETRY_SECONDS = 5 * 60;

/**
 * Current WhatsApp Web version, looked up through the egress proxy when there
 * is one (helpers/WhatsAppVersion), never below backend/src/waversion.json.
 * Before 09/12/2026 the proxy path used only the file and every connection
 * fell with 405 when WhatsApp stopped accepting it.
 */
const getCurrentWAVersion = async (): Promise<WAVersion> =>
  waVersionMutex.runExclusive(async () => {
    const cached = waVersionCache.get<WAVersion>("waVersion");
    if (cached) return cached;

    const lookup = await lookupWAVersion(
      waVersion as WAVersion,
      getWhatsAppHttpOptions() || {}
    );
    const found = lookup.found
      .map(({ source, version }) => `${source} v${version.join(".")}`)
      .join(", ");
    if (lookup.found.length) {
      logger.info(
        { failed: lookup.failed },
        `WA version lookup: ${found}; file v${waVersion.join(".")}`
      );
      waVersionCache.set("waVersion", lookup.version);
    } else {
      logger.warn(
        { failed: lookup.failed },
        `WA version lookup failed on every source, using the file v${waVersion.join(
          "."
        )}`
      );
      waVersionCache.set("waVersion", lookup.version, WA_VERSION_RETRY_SECONDS);
    }
    return lookup.version;
  });

export const initWASocket = async (
  whatsapp: Whatsapp,
  proxy?: Agent,
  isRefresh = false
): Promise<Session | null> => {
  return new Promise((resolve, reject) => {
    try {
      (async () => {
        const io = getIO();

        const whatsappUpdate = await Whatsapp.findOne({
          where: { id: whatsapp.id }
        });

        if (!whatsappUpdate) {
          resolve(null);
          return;
        }

        const { id, name, provider } = whatsappUpdate;

        function handleReachoutTimelock(
          timelock: {
            isActive?: boolean;
            timeEnforcementEnds?: Date;
            enforcementType?: string;
          },
          logData: Record<string, unknown>
        ): void {
          if (!timelock?.isActive) {
            return;
          }

          const message = `Session ${name} is temporarily restricted up to ${
            timelock.timeEnforcementEnds
              ? format(timelock.timeEnforcementEnds, "dd/MM/yyyy HH:mm:ss")
              : "unknown"
          } - ${timelock.enforcementType}.`;

          logger.warn(logData, message);
          io.to(`company-${whatsapp.companyId}-admin`)
            .to("role-connections")
            .to(`role-connections/${whatsapp.id}`)
            .emit(`error`, { message });
        }

        const isLegacy = provider === "stable";

        const version = await getCurrentWAVersion();

        logger.info(`using WA v${version.join(".")}`);
        logger.info(`isLegacy: ${isLegacy}`);
        logger.info(`Starting session ${name}`);
        let retriesQrCode = 0;
        let qrExpired = false;

        let wsocket: Session = null;
        const store = new NodeCache({
          stdTTL: 120,
          checkperiod: 30,
          useClones: false
        });

        async function getMessage(
          key: WAMessageKey
        ): Promise<WAMessageContent> {
          if (!key.id) return null;

          const message = store.get(key.id);

          if (message) {
            logger.debug({ message }, "cacheMessage: recovered from cache");
            return message;
          }

          logger.debug(
            { key },
            "cacheMessage: not found in cache - fallback to database"
          );

          let msg: Message | OutOfTicketMessage;

          msg = await Message.findOne({
            where: { id: key.id, fromMe: true }
          });

          if (!msg) {
            msg = await OutOfTicketMessage.findOne({
              where: { id: key.id }
            });
          }

          if (!msg) {
            logger.debug({ key }, "cacheMessage: not found in database");
            return undefined;
          }

          try {
            const data = JSON.parse(msg.dataJson);
            logger.debug(
              { key, data },
              "cacheMessage: recovered from database"
            );
            store.set(key.id, data.message);
            return data.message || undefined;
          } catch (error) {
            logger.error(
              { key },
              `cacheMessage: error parsing message from database - ${error.message}`
            );
          }

          return undefined;
        }

        const { state, saveState } = await authState(whatsapp);

        const msgRetryCounterCache = new NodeCache();
        const internalGroupCache = new NodeCache({
          stdTTL: 5 * 60,
          useClones: false
        });
        const groupCache: CacheStore = {
          get: <T>(key: string): T => {
            logger.debug(`groupCache.get ${key}`);
            const value = internalGroupCache.get(key);
            if (!value) {
              logger.debug(`groupCache.get ${key} not found`);
              wsocket.groupMetadata(key).then(async metadata => {
                logger.debug({ key, metadata }, `groupCache.get ${key} set`);
                internalGroupCache.set(key, metadata);
              });
            }
            return value as T;
          },
          set: async (key: string, value: any) => {
            logger.debug({ key, value }, `groupCache.set ${key}`);
            return internalGroupCache.set(key, value);
          },
          del: async (key: string) => {
            logger.debug(`groupCache.del ${key}`);
            return internalGroupCache.del(key);
          },
          flushAll: async () => {
            logger.debug("groupCache.flushAll");
            return internalGroupCache.flushAll();
          }
        };

        const appName = resolveProductName(
          await GetPublicSettingService({ key: "appName" })
        );
        const hostName = process.env.BACKEND_URL?.split("/")[2];
        const appVersion = GitInfo.tagName || GitInfo.commitHash;
        const clientName = `${appName} ${appVersion}${
          hostName ? ` - ${hostName}` : ""
        }`;

        let makeWASocket: typeof makeWASocketSingleProcess;
        if (
          !proxy &&
          (await GetCompanySetting(1, "useMultiThreadedWbot", "disabled")) ===
            "enabled"
        ) {
          makeWASocket = makeWASocketMultiThreaded;
        } else {
          makeWASocket = makeWASocketSingleProcess;
        }

        wsocket = makeWASocket({
          logger: loggerBaileys,
          printQRInTerminal: false,
          emitOwnEvents: false,
          markOnlineOnConnect: false,
          browser: [clientName, "Desktop", appVersion],
          auth: {
            creds: state.creds,
            keys: state.keys
          },
          version,
          defaultQueryTimeoutMs: 60000,
          // retryRequestDelayMs: 250,
          // keepAliveIntervalMs: 1000 * 60 * 10 * 3,
          msgRetryCounterCache,
          // syncFullHistory: true,
          generateHighQualityLinkPreview: true,
          getMessage,
          agent: proxy,
          // media uploads go through axios with this agent: it must tunnel
          fetchAgent: proxy ? (getWhatsAppHttpAgent() ?? proxy) : proxy,
          // Axios options for the library's HTTP requests (app state blobs,
          // media). Without them these requests bypass the egress proxy and
          // fail with EAI_AGAIN where only the proxy can reach WhatsApp.
          // The stream guard has functions, which a worker thread cannot receive.
          options:
            getWhatsAppHttpOptions() ??
            (makeWASocket === makeWASocketSingleProcess
              ? getStreamGuardOptions()
              : {}),
          cachedGroupMetadata: async jid => groupCache.get(jid),
          shouldIgnoreJid: jid =>
            isJidBroadcast(jid) || jid?.endsWith("@newsletter"),
          transactionOpts: { maxCommitRetries: 1, delayBetweenTriesMs: 10 }
        });

        if (makeWASocket === makeWASocketSingleProcess) {
          scopeKeyFetch(wsocket);
        }

        wsocket.ev.on("call", async event => {
          logger.trace({ event }, "Received call event");
        });

        wsocket.ws.on("CB:call", async (node: BinaryNode) => {
          logger.trace({ node }, "Received raw call node");
        });

        // Zap Komunick: WhatsApp may send statuses (stories) as top-level
        // <status> stanzas, which the library does not know. Without an ack the
        // server closes the stream or holds the messages behind them
        // (WhiskeySockets/Baileys#2858).
        wsocket.ws.on("CB:status", async (node: BinaryNode) => {
          try {
            await wsocket.sendMessageAck(node);
          } catch (error) {
            logger.warn({ error }, `Socket ${name}: status not acknowledged`);
          }
        });

        // Zap Komunick: a stalled queue of incoming messages reconnects with
        // the same credentials (helpers/WhatsAppQueueGuard). Without an exposed
        // queue the connection works, only without this protection.
        if (
          makeWASocket === makeWASocketSingleProcess &&
          wsocket.processingMutex
        ) {
          const stallLimit = queueStallLimit(id);
          guardQueue(wsocket.processingMutex, stallLimit, () => {
            if (!wsocket.ws.isOpen) return;
            registerQueueStall(id);
            const message = `Socket ${name}: incoming queue stalled for ${
              stallLimit / 1000
            } s, reconnecting`;
            logger.error(message);
            Sentry.captureMessage(message);
            // 408: helpers/ReconnectPolicy reconnects without a new QR code
            wsocket.end(new Boom(message, { statusCode: 408 }));
          });
        }

        wsocket.isRefreshing = isRefresh;

        wsocket.cacheMessage = (msg: proto.IWebMessageInfo): void => {
          if (!msg.key.fromMe) return;

          logger.debug({ message: msg.message }, "cacheMessage: saved");

          store.set(msg.key.id, msg.message);
        };

        wsocket.ev.on(
          "connection.update",
          async ({ connection, lastDisconnect, qr, reachoutTimeLock }) => {
            if (qrExpired) return;

            if (reachoutTimeLock) {
              handleReachoutTimelock(reachoutTimeLock, { reachoutTimeLock });
            }

            logger.info(
              { lastDisconnect },
              `Socket  ${name} Connection Update ${connection || ""}`
            );

            if (connection === "close") {
              // Zap Komunick: Baileys puts the server's failure message in
              // Boom.data. The status code alone cannot identify a bad session.
              const error = lastDisconnect?.error as Boom<{ message?: string }>;
              const statusCode = error?.output?.statusCode;
              const attempt = reconnectAttempts.get(id) || 0;
              const decision = decideReconnect(statusCode, attempt, {
                failureMessage: error?.data?.message
              });
              logger.warn(
                { statusCode, attempt, decision },
                `Socket ${name} closed: ${decision.reason} -> ${decision.action}`
              );

              const rejected = versionRejectedMessage(
                statusCode,
                name,
                version
              );
              if (rejected) {
                logger.error({ statusCode, version }, rejected);
                // look the version up again before the next attempt
                waVersionCache.del("waVersion");
              }

              const notifySession = () =>
                io
                  .to(`company-${whatsapp.companyId}-admin`)
                  .emit(`company-${whatsapp.companyId}-whatsappSession`, {
                    action: "update",
                    session: whatsapp
                  });

              if (decision.action === "logout") {
                reconnectAttempts.delete(id);
                forgetQueueStalls(id);
                await removeWbot(id);
                await whatsapp.update({
                  status: "DISCONNECTED",
                  session: "",
                  qrcode: ""
                });
                await DeleteBaileysService(whatsapp.id);
                notifySession();
              } else if (decision.action === "stop") {
                // keep the credentials: "try again" in Connections takes it back
                reconnectAttempts.delete(id);
                await removeWbot(id, false);
                await whatsapp.update({ status: "DISCONNECTED", qrcode: "" });
                notifySession();
                io.to(`company-${whatsapp.companyId}-admin`)
                  .to("role-connections")
                  .emit("error", {
                    message: `Session ${name} was opened by another client (same WhatsApp credentials in another server or browser). It was stopped instead of fighting over it.`
                  });
              } else {
                reconnectAttempts.set(id, attempt + 1);
                // a database failure here must not cancel the reconnection
                await whatsapp
                  .update({ status: "PENDING" })
                  .catch(err => logger.error(err));
                notifySession();
                removeWbot(id, false).then(() => {
                  logger.info(
                    `Reconnecting ${name} in ${decision.delayMs} ms (attempt ${
                      attempt + 1
                    })`
                  );
                  reconnectWithRetry(
                    name,
                    async () => {
                      await whatsapp.reload();
                      await StartWhatsAppSession(
                        whatsapp,
                        whatsapp.companyId,
                        true,
                        { propagateErrors: true }
                      );
                    },
                    // stop if deleted or if another session took its place
                    async () =>
                      !sessions.some(s => s.id === id && s !== wsocket) &&
                      !!(await Whatsapp.findByPk(id)),
                    decision.delayMs
                  );
                });
              }
            }

            if (connection === "open") {
              reconnectAttempts.delete(id);
              wsocket.fetchAccountReachoutTimelock().then(timelock => {
                handleReachoutTimelock(timelock, { timelock });
              });

              wsocket.fetchNewChatMessageCap().then(cap => {
                logger.info({ cap }, "Fetched new chat message cap");
              });

              await whatsapp.reload({
                include: ["wavoip"]
              });

              wsocket.myLid = jidNormalizedUser(wsocket.user?.lid);
              wsocket.myJid = jidNormalizedUser(wsocket.user.id);

              await whatsapp.update({
                status: "CONNECTED",
                qrcode: "",
                retries: 0
              });

              logger.debug(
                {
                  id: jidNormalizedUser(wsocket.user.id),
                  name: wsocket.user.name,
                  lid: jidNormalizedUser(wsocket.user?.lid),
                  notify: wsocket.user?.notify,
                  verifiedName: wsocket.user?.verifiedName,
                  imgUrl: wsocket.user?.imgUrl,
                  status: wsocket.user?.status
                },
                `Session ${name} details`
              );

              io.to(`company-${whatsapp.companyId}-admin`).emit(
                `company-${whatsapp.companyId}-whatsappSession`,
                {
                  action: "update",
                  session: whatsapp
                }
              );

              await checkWbotDuplicity.runExclusive(async () => {
                const sessionIndex = sessions.findIndex(
                  s => s.id === whatsapp.id
                );
                if (sessionIndex === -1) {
                  wsocket.id = whatsapp.id;
                  sessions.push(wsocket);
                }

                const anotherSameJid =
                  !!wsocket.myJid &&
                  sessions.find(
                    s => s.id !== whatsapp.id && s.myJid === wsocket.myJid
                  );

                if (anotherSameJid) {
                  logger.warn(
                    {
                      id: anotherSameJid.id,
                      jid: anotherSameJid.myJid
                    },
                    "Another session with the same jid/lid detected"
                  );
                  const duplicatedWbot = getWbot(anotherSameJid.id);
                  duplicatedWbot.logout();
                  duplicatedWbot.ws.close();
                }
              });

              if (wsocket.isRefreshing) {
                setTimeout(() => {
                  wsocket
                    .resyncAppState(
                      [
                        "critical_block",
                        "critical_unblock_low",
                        "regular_high",
                        "regular_low",
                        "regular"
                      ],
                      true
                    )
                    .catch(error => {
                      logger.error(
                        { message: error.message },
                        `Error resyncing app state for session ${name}`
                      );
                    });
                }, 5000);
                wsocket.isRefreshing = false;
              }
              resolve(wsocket);
            }

            if (qr !== undefined) {
              if (retriesQrCode >= 3) {
                qrExpired = true;
                wsocket.ev.removeAllListeners("connection.update");
                wsocket.ev.removeAllListeners("creds.update");
                const sessionIndex = sessions.indexOf(wsocket);
                if (sessionIndex !== -1) sessions.splice(sessionIndex, 1);
                await wsocket.ws.close().catch(err => logger.error(err));
                await DeleteBaileysService(whatsapp.id).catch(err =>
                  logger.error(err)
                );
                await whatsapp.update({
                  status: "DISCONNECTED",
                  qrcode: ""
                });
                io.to(`company-${whatsapp.companyId}-admin`).emit(
                  `company-${whatsapp.companyId}-whatsappSession`,
                  {
                    action: "update",
                    session: {
                      id: whatsapp.id,
                      status: whatsapp.status,
                      qrcode: whatsapp.qrcode,
                      updatedAt: whatsapp.updatedAt,
                      retries: whatsapp.retries
                    }
                  }
                );
                resolve(null);
              } else {
                logger.info(`Session QRCode Generate ${name}`);
                retriesQrCode += 1;

                await whatsapp.update({
                  qrcode: qr,
                  status: "qrcode",
                  retries: 0
                });
                if (qrExpired) return;
                const sessionIndex = sessions.findIndex(
                  s => s.id === whatsapp.id
                );

                if (sessionIndex === -1) {
                  wsocket.id = whatsapp.id;
                  sessions.push(wsocket);
                }

                io.to(`company-${whatsapp.companyId}-admin`).emit(
                  `company-${whatsapp.companyId}-whatsappSession`,
                  {
                    action: "update",
                    session: whatsapp
                  }
                );
              }
            }
          }
        );
        wsocket.ev.on("creds.update", saveState);

        wsocket.ev.on("pair.passkey.request", async () => {
          logger.info(`Session ${name} requires passkey authentication`);
          const token = createCaptureToken(whatsapp.id);

          await whatsapp.update({
            status: "passkey_required",
            qrcode: token,
            retries: 0
          });

          io.to(`company-${whatsapp.companyId}-admin`).emit(
            `company-${whatsapp.companyId}-whatsappSession`,
            {
              action: "update",
              session: whatsapp
            }
          );

          // Close the socket so the ongoing QR-code loop does not overwrite the
          // capture token that is now stored in the qrcode field. The capture
          // endpoint will restart the session once the extension posts the dump.
          wsocket.ev.removeAllListeners("connection.update");
          wsocket.end(null);
        });

        wsocket.ev.on(
          "presence.update",
          async ({ id: remoteJid, presences }) => {
            try {
              logger.debug(
                { remoteJid, presences },
                "Received contact presence"
              );
              if (!presences[remoteJid]?.lastKnownPresence) {
                // ignore presence from groups
                return;
              }

              let contact = await Contact.findOne({
                where: {
                  number: remoteJid.endsWith("@lid")
                    ? remoteJid
                    : remoteJid.replace(/\D/g, ""),
                  companyId: whatsapp.companyId
                }
              });

              if (!contact && remoteJid.endsWith("@lid")) {
                const lidMap = await WhatsappLidMap.findOne({
                  where: {
                    lid: remoteJid,
                    companyId: whatsapp.companyId
                  },
                  include: [Contact]
                });
                contact = lidMap?.contact;
              }

              if (!contact) {
                return;
              }
              const ticket = await Ticket.findOne({
                where: {
                  contactId: contact.id,
                  whatsappId: whatsapp.id,
                  status: {
                    [Op.or]: ["open", "pending"]
                  }
                }
              });

              if (ticket) {
                io.to(ticket.id.toString())
                  .to(`company-${whatsapp.companyId}-${ticket.status}`)
                  .to(`queue-${ticket.queueId}-${ticket.status}`)
                  .emit(`company-${whatsapp.companyId}-presence`, {
                    ticketId: ticket.id,
                    presence: presences[remoteJid].lastKnownPresence
                  });
              }
            } catch (error) {
              logger.error(
                { remoteJid, presences },
                "presence.update: error processing"
              );
              if (error instanceof Error) {
                logger.error(`Error: ${error.name} ${error.message}`);
              } else {
                logger.error(`Error was object of type: ${typeof error}`);
              }
            }
          }
        );

        wsocket.ev.on("groups.upsert", groups => {
          logger.debug("Received new group");
          groups.forEach(group => {
            groupCache.set(group.id, group);
          });
        });

        wsocket.ev.on("groups.update", async ([event]) => {
          logger.debug("Received group update");
          const metadata = await wsocket.groupMetadata(event.id);
          groupCache.set(event.id, metadata);
        });

        wsocket.ev.on("group-participants.update", async event => {
          logger.debug("Received group participants update");
          try {
            const metadata = await wsocket.groupMetadata(event.id);
            groupCache.set(event.id, metadata);
          } catch (error) {
            groupCache.del(event.id);
          }
        });
      })().catch(reject);
    } catch (error) {
      Sentry.captureException(error);
      console.log(error);
      reject(error);
    }
  });
};

const decoupledDriverServices = DecoupledDriverServices.getInstance();

decoupledDriverServices.registerFunction(
  "presenceUpdate",
  async (user, parameters) => {
    const { ticketId, presence } = parameters;
    const ticket = await ShowTicketService(ticketId);
    if (!ticket || ticket.companyId !== user.companyId) {
      return;
    }

    const wbot = await GetTicketWbot(ticket);
    if (!wbot) {
      return;
    }

    const jid = getJidOf(ticket);

    if (jid.endsWith("@lid")) {
      return;
    }

    wbot.sendPresenceUpdate(presence, jid).catch(err => {
      logger.error(
        {
          message: err.message,
          jid,
          presence,
          ticketId: ticket.id,
          companyId: ticket.companyId,
          connection: ticket.whatsapp?.name
        },
        "Error sending presence update"
      );
    });
  }
);
