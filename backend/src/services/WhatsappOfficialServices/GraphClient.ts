import axios, { AxiosRequestConfig } from "axios";
import { getWhatsAppHttpAgent } from "../../helpers/WhatsAppProxyAgent";
import {
  OfficialGraphFailure,
  officialGraphFailure,
  officialGraphVersion
} from "../../helpers/WhatsappOfficialRules";

// Zap Komunick: calls to the Meta Graph API for the official WhatsApp channel
// (docs/PRD.md, RF-036). Only this file talks to graph.facebook.com, through
// the egress proxy of WhatsApp when there is one (docs/TAD.md); the errors
// carry Meta's reason, never the token.

type Json = Record<string, unknown>;

const TIMEOUT_MS = 15000;

export class OfficialGraphError extends Error {
  failure: OfficialGraphFailure;

  constructor(failure: OfficialGraphFailure) {
    super(failure.message);
    this.name = "OfficialGraphError";
    this.failure = failure;
  }
}

const graphUrl = (path: string): string =>
  `https://graph.facebook.com/${officialGraphVersion(
    process.env.META_GRAPH_VERSION
  )}/${path}`;

const parseBody = (text: string): Json => {
  try {
    const parsed = text ? JSON.parse(text) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

/**
 * One HTTPS call to Meta. Every status is an answer; only a call that got
 * none throws, and without the axios error, which holds the token.
 */
const callMeta = async (
  token: string,
  config: AxiosRequestConfig,
  timeoutMs: number
): Promise<{ status: number; data: unknown }> => {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const httpsAgent = getWhatsAppHttpAgent();
    return await axios.request({
      ...config,
      ...(httpsAgent ? { httpsAgent } : {}),
      headers: { ...config.headers, Authorization: `Bearer ${token}` },
      // the proxy is the agent: axios must not read HTTP(S)_PROXY on its own
      proxy: false,
      signal,
      validateStatus: () => true
    });
  } catch (err) {
    if (/maxContentLength/.test((err as Error)?.message || "")) {
      throw new Error("ERR_FILESIZE_OVER_LIMIT");
    }
    throw new OfficialGraphError({
      status: 0,
      code: null,
      message: signal.aborted ? "timeout" : "network"
    });
  }
};

const isOk = (status: number): boolean => status >= 200 && status < 300;

const request = async (
  token: string,
  path: string,
  {
    method = "GET",
    json,
    form
  }: { method?: string; json?: Json; form?: FormData } = {}
): Promise<Json> => {
  const response = await callMeta(
    token,
    {
      url: graphUrl(path),
      method,
      headers: json ? { "Content-Type": "application/json" } : {},
      data: json ? JSON.stringify(json) : form,
      maxRedirects: 0,
      responseType: "text",
      transformResponse: [(data: string) => data]
    },
    TIMEOUT_MS
  );
  const body = parseBody(String(response.data || ""));
  if (!isOk(response.status)) {
    throw new OfficialGraphError(officialGraphFailure(response.status, body));
  }
  return body;
};

/** The number behind a phone number id, as Meta shows it. */
export const fetchOfficialPhoneNumber = async (
  phoneNumberId: string,
  token: string
): Promise<{ displayPhoneNumber: string; verifiedName: string }> => {
  const body = await request(
    token,
    `${phoneNumberId}?fields=display_phone_number,verified_name`
  );
  return {
    displayPhoneNumber: String(body.display_phone_number || ""),
    verifiedName: String(body.verified_name || "")
  };
};

/**
 * Meta only sends the messages of a WhatsApp account to the apps subscribed
 * to it. Subscribing again changes nothing.
 */
export const subscribeOfficialApp = async (
  wabaId: string,
  token: string
): Promise<void> => {
  const body = await request(token, `${wabaId}/subscribed_apps`, {
    method: "POST"
  });
  if (body.success !== true) {
    throw new OfficialGraphError({
      status: 502,
      code: null,
      message: "Meta did not confirm the app subscription"
    });
  }
};

/** POST /{phone-number-id}/messages; returns the wamid. */
export const sendOfficialMessage = async (
  phoneNumberId: string,
  token: string,
  payload: Json
): Promise<string> => {
  const body = await request(token, `${phoneNumberId}/messages`, {
    method: "POST",
    json: payload
  });
  const [sent] = Array.isArray(body.messages) ? body.messages : [];
  const id = (sent as Json)?.id;
  if (typeof id !== "string") {
    throw new OfficialGraphError({
      status: 502,
      code: null,
      message: "Meta did not return the message id"
    });
  }
  return id;
};

export const markOfficialRead = async (
  phoneNumberId: string,
  token: string,
  messageId: string
): Promise<void> => {
  await request(token, `${phoneNumberId}/messages`, {
    method: "POST",
    json: {
      messaging_product: "whatsapp",
      status: "read",
      message_id: messageId
    }
  });
};

/** Media goes to Meta before the message that uses it. */
export const uploadOfficialMedia = async (
  phoneNumberId: string,
  token: string,
  data: Buffer,
  mimetype: string,
  filename: string
): Promise<string> => {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimetype);
  form.append(
    "file",
    new Blob([Uint8Array.from(data)], { type: mimetype }),
    filename
  );
  const body = await request(token, `${phoneNumberId}/media`, {
    method: "POST",
    form
  });
  if (typeof body.id !== "string") {
    throw new OfficialGraphError({
      status: 502,
      code: null,
      message: "Meta did not return the media id"
    });
  }
  return body.id;
};

export interface OfficialMediaInfo {
  url: string;
  mimeType: string;
  fileSize: number | null;
}

/** Where the media of a received message can be downloaded (5 minutes). */
export const fetchOfficialMediaInfo = async (
  mediaId: string,
  token: string
): Promise<OfficialMediaInfo> => {
  const body = await request(token, encodeURIComponent(mediaId));
  const url = typeof body.url === "string" ? body.url : "";
  if (!/^https:\/\//.test(url)) {
    throw new OfficialGraphError({
      status: 502,
      code: null,
      message: "Meta did not return the media address"
    });
  }
  const size = Number(body.file_size);
  return {
    url,
    mimeType: String(body.mime_type || ""),
    fileSize: Number.isFinite(size) ? size : null
  };
};

export const downloadOfficialMedia = async (
  url: string,
  token: string,
  maxBytes: number
): Promise<Buffer> => {
  const response = await callMeta(
    token,
    {
      url,
      method: "GET",
      responseType: "arraybuffer",
      maxContentLength: maxBytes,
      beforeRedirect: ({ protocol }: { protocol?: string }) => {
        if (protocol !== "https:") {
          throw new Error("Meta media redirects must use HTTPS");
        }
      }
    },
    TIMEOUT_MS * 4
  );
  if (!isOk(response.status)) {
    throw new OfficialGraphError({
      status: response.status,
      code: null,
      message: `HTTP ${response.status}`
    });
  }
  const data = Buffer.from(response.data as ArrayBuffer);
  if (data.length > maxBytes) throw new Error("ERR_FILESIZE_OVER_LIMIT");
  return data;
};
