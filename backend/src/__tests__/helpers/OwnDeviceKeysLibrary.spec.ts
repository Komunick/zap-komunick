import {
  BinaryNode,
  generateSignalPubKey,
  parseAndInjectE2ESessions,
  SignalRepository
} from "libzapitu-rf";
import { installKeyFetchAddressing } from "../../helpers/KeyFetchAddressing";

test("keeps the sender's keys separate from the contact's for devices 0 and 51", async () => {
  const logger = { info: jest.fn(), error: jest.fn() };
  expect(installKeyFetchAddressing(logger)).toBe(true);

  // Both accounts have the same device numbers in a single key response.
  const devices = [
    { jid: "222@lid", identity: new Uint8Array(32).fill(1) },
    { jid: "444@lid", identity: new Uint8Array(32).fill(2) },
    { jid: "222:51@lid", identity: new Uint8Array(32).fill(3) },
    { jid: "444:51@lid", identity: new Uint8Array(32).fill(4) }
  ];
  const response: BinaryNode = {
    tag: "iq",
    attrs: { type: "result", xmlns: "encrypt" },
    content: [
      {
        tag: "list",
        attrs: {},
        content: devices.map(({ jid, identity }) => ({
          tag: "user",
          attrs: { jid },
          content: [
            { tag: "identity", attrs: {}, content: identity },
            {
              tag: "registration",
              attrs: {},
              content: Uint8Array.of(0, 0, 0, 1)
            }
          ]
        }))
      }
    ]
  };
  const repository: SignalRepository = {
    injectE2ESession: jest.fn().mockResolvedValue(undefined),
    decryptGroupMessage: jest.fn(),
    processSenderKeyDistributionMessage: jest.fn(),
    decryptMessage: jest.fn(),
    encryptMessage: jest.fn(),
    encryptGroupMessage: jest.fn(),
    jidToSignalProtocolAddress: jest.fn()
  };
  await parseAndInjectE2ESessions(
    response,
    repository,
    "444@lid",
    "111@s.whatsapp.net",
    "222@lid"
  );

  expect(repository.injectE2ESession).toHaveBeenCalledTimes(devices.length);
  devices.forEach(({ jid, identity }) => {
    expect(repository.injectE2ESession).toHaveBeenCalledWith({
      jid,
      session: expect.objectContaining({
        identityKey: generateSignalPubKey(identity)
      })
    });
  });
});
