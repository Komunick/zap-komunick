import { createServer } from "http";
import { AddressInfo } from "net";
import { Agent } from "https";
import createHttpsProxyAgent from "https-proxy-agent";
import {
  VERSION_SOURCES,
  WAVersion,
  greaterVersion,
  lookupWAVersion,
  parseServiceWorker,
  parseVersion,
  versionRejectedMessage
} from "../../helpers/WhatsAppVersion";

const FILE: WAVersion = [2, 3000, 1058029178];

// answers by URL, like the three real sources on 09/12/2026
function fakeGet(answers: Record<string, unknown>): jest.Mock {
  return jest.fn(async (url: string) => {
    const answer = answers[url];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new Error(`unexpected ${url}`);
    return { data: answer };
  });
}

const SW = "https://web.whatsapp.com/sw.js";
const TICKETZ = "https://waversion.ticke.tz";
const BAILEYS =
  "https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json";

describe("WhatsApp version", () => {
  it("reads the version in every format the sources answer", () => {
    expect(parseVersion([2, 3000, 1056109635])).toEqual([2, 3000, 1056109635]);
    expect(parseVersion("[2, 3000, 1056109635]")).toEqual([
      2, 3000, 1056109635
    ]);
    expect(parseVersion({ version: [2, 3000, 1058029178] })).toEqual([
      2, 3000, 1058029178
    ]);
    expect(parseVersion('{"version":[2,3000,1058029178]}')).toEqual([
      2, 3000, 1058029178
    ]);
    expect(parseVersion("2.3000.1058113756")).toEqual([2, 3000, 1058113756]);
  });

  it.each([
    null,
    "",
    "<html>blocked</html>",
    [2, 3000],
    [2, 3000, -1],
    [2, 3000, "1"],
    [2, 3000, 1.5],
    [3, 3000, 1],
    { version: "2.3000.1" },
    "2..1"
  ])("refuses an answer that is not a version: %p", value => {
    expect(parseVersion(value)).toBeNull();
  });

  it("reads client_revision from WhatsApp Web's service worker", () => {
    const sw =
      'self.__swData=JSON.parse("{\\"server_revision\\":1058113756,\\"client_revision\\":1058113756,\\"push_phase\\":\\"C3\\"}")';
    expect(parseServiceWorker(sw)).toEqual([2, 3000, 1058113756]);
    expect(parseServiceWorker('{"client_revision": 1058113756}')).toEqual([
      2, 3000, 1058113756
    ]);
    expect(parseServiceWorker("no revision here")).toBeNull();
    expect(parseServiceWorker({ client_revision: 1 })).toBeNull();
  });

  it("compares part by part", () => {
    expect(greaterVersion([2, 3000, 2], [2, 3000, 10])).toEqual([2, 3000, 10]);
    expect(greaterVersion([2, 3001, 0], [2, 3000, 99])).toEqual([2, 3001, 0]);
    expect(greaterVersion([2, 3000, 5], [2, 3000, 5])).toEqual([2, 3000, 5]);
  });

  it("uses the greatest version found, with the file as a floor", async () => {
    const get = fakeGet({
      [SW]: '{\\"client_revision\\":1058113756}',
      [TICKETZ]: "[2, 3000, 1056109635]",
      [BAILEYS]: '{"version":[2,3000,1058029178]}'
    });

    const lookup = await lookupWAVersion(FILE, {}, { get });

    expect(lookup.version).toEqual([2, 3000, 1058113756]);
    expect(lookup.found).toEqual([
      { source: "web.whatsapp.com/sw.js", version: [2, 3000, 1058113756] },
      { source: "waversion.ticke.tz", version: [2, 3000, 1056109635] },
      { source: "baileys-version.json", version: [2, 3000, 1058029178] }
    ]);
    expect(lookup.failed).toEqual([]);
  });

  it("never goes below the file when the sources are older", async () => {
    const get = fakeGet({
      [SW]: new Error("Request failed with status code 403"),
      [TICKETZ]: "[2, 3000, 1056109635]",
      [BAILEYS]: '{"version":[2,3000,1023223821]}'
    });

    const lookup = await lookupWAVersion(FILE, {}, { get });

    expect(lookup.version).toEqual(FILE);
    expect(lookup.failed).toEqual([
      {
        source: "web.whatsapp.com/sw.js",
        error: "Request failed with status code 403"
      }
    ]);
  });

  it("falls back to the file when every source fails or answers nonsense", async () => {
    const get = fakeGet({
      [SW]: "<html>captcha</html>",
      [TICKETZ]: new Error("tunneling socket could not be established"),
      [BAILEYS]: new Error("timeout of 10000ms exceeded")
    });

    const lookup = await lookupWAVersion(FILE, {}, { get });

    expect(lookup.version).toEqual(FILE);
    expect(lookup.found).toEqual([]);
    expect(lookup.failed.map(f => f.error)).toEqual([
      "no version in the answer",
      "tunneling socket could not be established",
      "timeout of 10000ms exceeded"
    ]);
  });

  it("sends every request with the proxy options and a timeout", async () => {
    const httpsAgent = new Agent();
    const get = fakeGet({
      [SW]: "x",
      [TICKETZ]: "x",
      [BAILEYS]: "x"
    });

    await lookupWAVersion(FILE, { httpsAgent, proxy: false }, { get });

    expect(get).toHaveBeenCalledTimes(VERSION_SOURCES.length);
    get.mock.calls.forEach(([, config]) => {
      expect(config.httpsAgent).toBe(httpsAgent);
      expect(config.proxy).toBe(false);
      expect(config.timeout).toBe(10000);
      expect(config.responseType).toBe("text");
    });
    httpsAgent.destroy();
  });

  it("asks the sources through the egress proxy, never directly", async () => {
    // a proxy like deploy/arm04: records the CONNECT and refuses it
    const targets: string[] = [];
    const proxy = createServer();
    proxy.on("connect", (request, socket) => {
      targets.push(request.url);
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, "127.0.0.1", resolve);
    });
    const { port } = proxy.address() as AddressInfo;
    const httpsAgent = createHttpsProxyAgent(
      `http://127.0.0.1:${port}`
    ) as unknown as Agent;

    try {
      const lookup = await lookupWAVersion(
        FILE,
        { httpsAgent, proxy: false },
        { timeoutMs: 3000 }
      );

      expect(lookup.version).toEqual(FILE);
      expect(lookup.found).toEqual([]);
      expect(targets.sort()).toEqual([
        "raw.githubusercontent.com:443",
        "waversion.ticke.tz:443",
        "web.whatsapp.com:443"
      ]);
    } finally {
      proxy.close();
    }
  });

  it("explains a 405 as a probable version problem", () => {
    const message = versionRejectedMessage(405, "JBFraga", [2, 3000, 1]);
    expect(message).toContain("405");
    expect(message).toContain("WA v2.3000.1");
    expect(message).toContain("probable cause");
    expect(message).toContain("JBFraga");
    expect(versionRejectedMessage(408, "JBFraga", [2, 3000, 1])).toBeNull();
    expect(
      versionRejectedMessage(undefined, "JBFraga", [2, 3000, 1])
    ).toBeNull();
  });
});
