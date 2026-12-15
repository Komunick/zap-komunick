import axios from "axios";
import { createServer, Server } from "http";
import { AddressInfo } from "net";
import {
  OfficialGraphError,
  downloadOfficialMedia,
  fetchOfficialPhoneNumber,
  subscribeOfficialApp,
  uploadOfficialMedia
} from "../../services/WhatsappOfficialServices/GraphClient";

// Zap Komunick: how the official channel reaches Meta (RF-036). The servers
// here are local: no test calls Meta.

const TOKEN = "fixture-meta-token-".padEnd(48, "x");
const previousProxy = process.env.SUPERCHAT_WHATSAPP_PROXY_URL;
const servers: Server[] = [];

const listen = async (server: Server): Promise<string> => {
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeEach(() => {
  delete process.env.SUPERCHAT_WHATSAPP_PROXY_URL;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(
    servers
      .splice(0)
      .map(server => new Promise(resolve => server.close(resolve)))
  );
  if (previousProxy === undefined) {
    delete process.env.SUPERCHAT_WHATSAPP_PROXY_URL;
  } else {
    process.env.SUPERCHAT_WHATSAPP_PROXY_URL = previousProxy;
  }
});

describe("egress proxy", () => {
  const refusingProxy = async (): Promise<string[]> => {
    const targets: string[] = [];
    const proxy = createServer();
    proxy.on("connect", (request, socket) => {
      targets.push(`${request.url} ${JSON.stringify(request.headers)}`);
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
    process.env.SUPERCHAT_WHATSAPP_PROXY_URL = await listen(proxy);
    return targets;
  };

  it("takes the Graph API and the media through the proxy, without the token in sight", async () => {
    const targets = await refusingProxy();

    const errors = [
      await fetchOfficialPhoneNumber("106540352242922", TOKEN).catch(e => e),
      await downloadOfficialMedia(
        "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=777",
        TOKEN,
        1000
      ).catch(e => e)
    ];

    expect(targets.map(target => target.split(" ")[0])).toEqual([
      "graph.facebook.com:443",
      "lookaside.fbsbx.com:443"
    ]);
    expect(targets.join()).not.toContain(TOKEN);
    errors.forEach(error => {
      expect(error).toBeInstanceOf(OfficialGraphError);
      // the refusal of the proxy itself: no reason from Meta in it
      expect(error.failure).toEqual({
        status: 403,
        code: null,
        message: "HTTP 403"
      });
      expect(JSON.stringify(error)).not.toContain(TOKEN);
    });
  });

  it("never falls back to a direct call when the proxy address is wrong", async () => {
    process.env.SUPERCHAT_WHATSAPP_PROXY_URL = "socks5://proxy.local:1080";
    const request = jest.spyOn(axios, "request");

    await expect(
      fetchOfficialPhoneNumber("106540352242922", TOKEN)
    ).rejects.toMatchObject({ failure: { status: 0, message: "network" } });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("subscription of the app", () => {
  const reply = (status: number, body: unknown) =>
    jest
      .spyOn(axios, "request")
      .mockResolvedValue({ status, data: JSON.stringify(body) });

  it("subscribes the app to the WhatsApp account", async () => {
    const request = reply(200, { success: true });

    await subscribeOfficialApp("102290129340398", TOKEN);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        method: "POST",
        url: "https://graph.facebook.com/v26.0/102290129340398/subscribed_apps",
        maxRedirects: 0,
        proxy: false
      })
    );
  });

  it("fails with Meta's reason, or when Meta does not confirm", async () => {
    reply(403, { error: { code: 200, message: "Permissions error" } });
    await expect(
      subscribeOfficialApp("102290129340398", TOKEN)
    ).rejects.toMatchObject({
      failure: { status: 403, code: 200, message: "Permissions error" }
    });

    reply(200, {});
    await expect(
      subscribeOfficialApp("102290129340398", TOKEN)
    ).rejects.toBeInstanceOf(OfficialGraphError);
  });
});

describe("sent files", () => {
  it("uploads the file as a form Meta can read, byte by byte", async () => {
    const received: { type: string; body: string }[] = [];
    const origin = await listen(
      createServer((request, response) => {
        const chunks: string[] = [];
        request.setEncoding("latin1");
        request.on("data", chunk => chunks.push(chunk));
        request.on("end", () => {
          received.push({
            type: request.headers["content-type"],
            body: chunks.join("")
          });
          response.end(JSON.stringify({ id: "media-1" }));
        });
      })
    );
    const send = axios.request.bind(axios);
    jest
      .spyOn(axios, "request")
      .mockImplementation(config => send({ ...config, url: origin }));

    const id = await uploadOfficialMedia(
      "106540352242922",
      TOKEN,
      Buffer.from([0, 255, 1, 254]),
      "image/png",
      "foto.png"
    );

    expect(id).toBe("media-1");
    expect(received[0].type).toMatch(/^multipart\/form-data; boundary=/);
    expect(received[0].body).toMatch(
      /name="messaging_product"\r\n\r\nwhatsapp\r\n/
    );
    expect(received[0].body).toContain('filename="foto.png"');
    expect(received[0].body).toContain("Content-Type: image/png");
    expect(received[0].body).toContain("\x00\xff\x01\xfe");
  });
});

describe("received files", () => {
  const fileServer = () =>
    listen(
      createServer((request, response) => {
        if (request.url === "/moved") {
          response.writeHead(302, { Location: "/file" }).end();
        } else if (request.url === "/gone") {
          response.writeHead(404).end("no");
        } else {
          response.end(
            request.headers.authorization === `Bearer ${TOKEN}`
              ? Buffer.from([0, 255, 1, 254])
              : "no token"
          );
        }
      })
    );

  it("keeps the bytes as they came and stops above the limit", async () => {
    const origin = await fileServer();

    const data = await downloadOfficialMedia(`${origin}/file`, TOKEN, 4);
    expect([...data]).toEqual([0, 255, 1, 254]);
    await expect(
      downloadOfficialMedia(`${origin}/file`, TOKEN, 3)
    ).rejects.toThrow("ERR_FILESIZE_OVER_LIMIT");
  });

  it("stops in the middle of a file that goes over the limit", async () => {
    const origin = await listen(
      createServer((_request, response) => {
        // never ends: only stopping early answers the test
        const timer = setInterval(() => response.write("x".repeat(64)), 5);
        response.on("close", () => clearInterval(timer));
      })
    );

    await expect(
      downloadOfficialMedia(`${origin}/endless`, TOKEN, 100)
    ).rejects.toThrow("ERR_FILESIZE_OVER_LIMIT");
  });

  it("refuses an error page and a redirect outside HTTPS", async () => {
    const origin = await fileServer();

    await expect(
      downloadOfficialMedia(`${origin}/gone`, TOKEN, 100)
    ).rejects.toMatchObject({ failure: { status: 404 } });
    await expect(
      downloadOfficialMedia(`${origin}/moved`, TOKEN, 100)
    ).rejects.toMatchObject({ failure: { status: 0, message: "network" } });
  });
});
