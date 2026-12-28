// Zap Komunick: where the backend has no route out, the event to the robot
// leaves through the egress proxy (KOM-624). The address check is a rule of
// production, so the service is loaded as production in every case here.

jest.mock("bull", () => jest.fn());
jest.mock("axios", () => ({ post: jest.fn() }));
jest.mock("dns/promises", () => ({ lookup: jest.fn() }));
jest.mock("../../helpers/CredentialCipher", () => ({
  decryptCredential: jest.fn(() => "chave")
}));
jest.mock("../../helpers/WhatsAppProxyAgent", () => ({
  getWhatsAppHttpAgent: jest.fn()
}));
jest.mock("../../libs/cache", () => ({ cacheLayer: { del: jest.fn() } }));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../models/ExternalBot", () => ({ findOne: jest.fn() }));
jest.mock("../../models/Ticket", () => ({ update: jest.fn() }));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn() }
}));
jest.mock("../../services/TicketServices/ShowTicketService", () => jest.fn());
jest.mock("../../services/WhatsappService/ShowWhatsAppService", () =>
  jest.fn()
);

const url = "https://robo.example.com/superchat/eventos";
const job = {
  data: {
    companyId: 1,
    whatsappId: 14,
    ticketId: 88,
    evento: "ticket_encerrado",
    body: "{}"
  },
  attemptsMade: 0,
  opts: { attempts: 3 }
};

type Loaded = {
  processor: (event: typeof job) => Promise<void>;
  post: jest.Mock;
  lookup: jest.Mock;
};

const loadAsProduction = (agent: unknown): Loaded => {
  const loaded = {} as Loaded;
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    jest.isolateModules(() => {
      const process = jest.fn();
      jest.requireMock("bull").mockImplementation(() => ({ process }));
      jest.requireMock("../../models/ExternalBot").findOne.mockResolvedValue({
        url,
        keyHash: "hash",
        keyEncrypted: "encrypted"
      });
      jest
        .requireMock("../../helpers/WhatsAppProxyAgent")
        .getWhatsAppHttpAgent.mockReturnValue(agent);
      loaded.post = jest.requireMock("axios").post;
      loaded.post.mockResolvedValue({ status: 200 });
      loaded.lookup = jest.requireMock("dns/promises").lookup;
      jest
        .requireActual("../../services/ExternalBotServices/ExternalBotEvents")
        .startExternalBotQueue();
      [[, loaded.processor]] = process.mock.calls;
    });
  } finally {
    process.env.NODE_ENV = nodeEnv;
  }
  return loaded;
};

describe("event to the robot and the egress proxy", () => {
  it("goes through the proxy without resolving the name in the backend", async () => {
    const agent = { name: "proxy agent" };
    const { processor, post, lookup } = loadAsProduction(agent);
    lookup.mockRejectedValue(new Error("EAI_AGAIN"));

    await processor(job);

    expect(lookup).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(
      url,
      "{}",
      expect.objectContaining({
        httpsAgent: agent,
        proxy: false,
        maxRedirects: 0
      })
    );
  });

  it("goes straight to a public address where no proxy is configured", async () => {
    const { processor, post, lookup } = loadAsProduction(null);
    lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);

    await processor(job);

    expect(lookup).toHaveBeenCalledWith("robo.example.com", { all: true });
    const [, , options] = post.mock.calls[0];
    expect(options).not.toHaveProperty("httpsAgent");
    expect(options).not.toHaveProperty("proxy");
    expect(options.maxRedirects).toBe(0);
  });

  it("still refuses an internal address where no proxy is configured", async () => {
    const { processor, post, lookup } = loadAsProduction(null);
    lookup.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);

    await expect(processor(job)).rejects.toThrow(
      "ERR_EXTERNAL_BOT_PRIVATE_DESTINATION"
    );
    expect(post).not.toHaveBeenCalled();
  });
});
