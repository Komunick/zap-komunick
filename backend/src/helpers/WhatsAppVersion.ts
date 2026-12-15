// Zap Komunick: which WhatsApp Web version the socket announces (docs/TAD.md,
// "Versão do WhatsApp"). WhatsApp refuses old versions with 405 "Connection
// Failure" and no QR code: from 07/12/2026 20:28 to 09/12/2026 every
// connection fell because, behind the egress proxy, only the fixed version of
// waversion.json was used (fixed by hand in PR 95).
//
// Now the current version is looked up in the same way the socket goes out
// (through the proxy when there is one) and the greater of what was found
// and the fixed file wins, so the file is a floor, never a ceiling.

import axios, { AxiosRequestConfig } from "axios";

export type WAVersion = [number, number, number];

export type VersionSource = {
  name: string;
  url: string;
  parse: (data: unknown) => WAVersion | null;
};

export type HttpGet = (
  url: string,
  config: AxiosRequestConfig
) => Promise<{ data: unknown }>;

export type VersionLookup = {
  version: WAVersion;
  // where each value came from, for the log
  found: { source: string; version: WAVersion }[];
  failed: { source: string; error: string }[];
};

export const VERSION_TIMEOUT_MS = 10000;

/** [2, 3000, 1058029178], { version: [...] } or "2.3000.1058029178" */
export function parseVersion(value: unknown): WAVersion | null {
  let parts: unknown = value;
  if (typeof parts === "string") {
    const text = parts.trim();
    if (text.startsWith("[") || text.startsWith("{")) {
      try {
        parts = JSON.parse(text);
      } catch {
        return null;
      }
    } else {
      parts = text.split(".").map(part => (part === "" ? NaN : Number(part)));
    }
  }
  if (parts && !Array.isArray(parts) && typeof parts === "object") {
    parts = (parts as { version?: unknown }).version;
  }
  if (!Array.isArray(parts) || parts.length !== 3) return null;
  if (!parts.every(part => Number.isSafeInteger(part) && part >= 0)) {
    return null;
  }
  // WhatsApp Web is 2.x; anything else is a broken answer, not a version
  if (parts[0] !== 2) return null;
  return parts as WAVersion;
}

/** client_revision of https://web.whatsapp.com/sw.js (what WhatsApp Web runs) */
export function parseServiceWorker(data: unknown): WAVersion | null {
  if (typeof data !== "string") return null;
  const match = /\\?"client_revision\\?":\s*(\d+)/.exec(data);
  if (!match) return null;
  return parseVersion([2, 3000, Number(match[1])]);
}

export function greaterVersion(a: WAVersion, b: WAVersion): WAVersion {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return a;
    if (a[i] < b[i]) return b;
  }
  return a;
}

export const VERSION_SOURCES: VersionSource[] = [
  // the only source the production egress proxy lets through (it only
  // tunnels whatsapp.com and whatsapp.net, deploy/arm04)
  {
    name: "web.whatsapp.com/sw.js",
    url: "https://web.whatsapp.com/sw.js",
    parse: parseServiceWorker
  },
  // Ticketz; redirects to jsDelivr
  {
    name: "waversion.ticke.tz",
    url: "https://waversion.ticke.tz",
    parse: parseVersion
  },
  {
    name: "baileys-version.json",
    url: "https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json",
    parse: parseVersion
  }
];

const defaultGet: HttpGet = (url, config) => axios.get(url, config);

/**
 * Asks every source at once (through `httpOptions`, the proxy options of the
 * WhatsApp library when there is a proxy) and returns the greatest version
 * among the answers and `floor` (backend/src/waversion.json). A source that
 * fails or answers nonsense is skipped; if all fail, `floor` is used.
 */
export async function lookupWAVersion(
  floor: WAVersion,
  httpOptions: AxiosRequestConfig = {},
  {
    get = defaultGet,
    sources = VERSION_SOURCES,
    timeoutMs = VERSION_TIMEOUT_MS
  }: { get?: HttpGet; sources?: VersionSource[]; timeoutMs?: number } = {}
): Promise<VersionLookup> {
  const results = await Promise.allSettled(
    sources.map(async source => {
      const { data } = await get(source.url, {
        ...httpOptions,
        timeout: timeoutMs,
        // sw.js is JavaScript and jsDelivr may answer text/plain: parse here
        responseType: "text",
        transitional: { forcedJSONParsing: false },
        maxRedirects: 3,
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      const version = source.parse(data);
      if (!version) throw new Error("no version in the answer");
      return version;
    })
  );

  const lookup: VersionLookup = { version: floor, found: [], failed: [] };
  results.forEach((result, index) => {
    const source = sources[index].name;
    if (result.status === "fulfilled") {
      lookup.found.push({ source, version: result.value });
      lookup.version = greaterVersion(lookup.version, result.value);
    } else {
      lookup.failed.push({
        source,
        error: result.reason?.message || String(result.reason)
      });
    }
  });
  return lookup;
}

/**
 * Log line for a socket closed with 405: WhatsApp refused the connection
 * before pairing, which in practice means the announced version is too old.
 */
export function versionRejectedMessage(
  statusCode: number | undefined,
  name: string,
  version: number[]
): string | null {
  if (statusCode !== 405) return null;
  return (
    `Socket ${name} closed with 405 (Connection Failure) using WA v${version.join(
      "."
    )}: probable cause is a WhatsApp Web version WhatsApp no longer accepts. ` +
    "The version is looked up again on the next attempt; if it keeps failing, " +
    "raise backend/src/waversion.json."
  );
}
