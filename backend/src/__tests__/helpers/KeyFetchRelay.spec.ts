import path from "path";
import type { BinaryNode } from "libzapitu-rf";
import {
  installKeyFetchAddressing,
  keyFetchUsers,
  scopeKeyFetch
} from "../../helpers/KeyFetchAddressing";

test("a real direct relay fetches and stores the contact and companion 51 under separate LIDs", async () => {
  const lib = path.dirname(require.resolve("libzapitu-rf"));
  const contact = "5500000000001@s.whatsapp.net";
  const contactLid = "1010101010101@lid";
  const me = {
    id: "5500000000002:52@s.whatsapp.net",
    lid: "2020202020202:52@lid"
  };
  const myPhone = "2020202020202@lid";
  const companion = "2020202020202:51@lid";
  const logger = {
    child: jest.fn().mockReturnThis(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn()
  };
  const injected: string[] = [];
  const requested: string[] = [];
  const sendNode = jest.fn();

  // Only the transport and Signal store are fake. The real relay resolves the
  // contact, discovers our other device, checks sessions and parses the reply.
  jest.doMock(path.join(lib, "Socket", "newsletter.js"), () => ({
    makeNewsletterSocket: () => ({
      user: me,
      authState: {
        creds: { me },
        keys: {
          transaction: (run: () => Promise<void>) => run(),
          get: async (type: string) =>
            type === "session"
              ? { [myPhone]: true }
              : {
                  [contactLid]: {
                    senderTimestamp: Math.floor(Date.now() / 1000)
                  }
                }
        }
      },
      executeUSyncQuery: jest
        .fn()
        .mockResolvedValueOnce({ list: [{ id: contact, lid: contactLid }] })
        .mockResolvedValueOnce({
          list: [
            {
              id: "5500000000002@s.whatsapp.net",
              devices: { deviceList: [{ id: 51, keyIndex: 1 }] }
            }
          ]
        }),
      signalRepository: {
        jidToSignalProtocolAddress: (jid: string) => jid,
        injectE2ESession: async ({ jid }: { jid: string }) => {
          injected.push(jid);
        },
        encryptMessage: async () => ({
          type: "msg",
          ciphertext: Buffer.alloc(1)
        })
      },
      query: async (node: BinaryNode) => {
        const binary = jest.requireActual(
          path.join(lib, "WABinary", "index.js")
        );
        const decoded = await binary.decodeBinaryNode(
          binary.encodeBinaryNode(node)
        );
        const users = keyFetchUsers(decoded);
        requested.push(...users.map(user => user.attrs.jid));
        return {
          tag: "iq",
          attrs: { type: "result" },
          content: [
            {
              tag: "list",
              attrs: {},
              content: users.map(user => ({
                tag: "user",
                attrs: user.attrs,
                content: [
                  { tag: "registration", attrs: {}, content: Buffer.alloc(4) },
                  { tag: "identity", attrs: {}, content: Buffer.alloc(32) }
                ]
              }))
            }
          ]
        };
      },
      sendNode
    })
  }));
  const { makeMessagesSocket } = jest.requireActual(
    path.join(lib, "Socket", "messages-send.js")
  );
  expect(installKeyFetchAddressing(logger)).toBe(true);
  const socket = makeMessagesSocket({
    logger,
    patchMessageBeforeSending: (message: unknown) => message
  });
  scopeKeyFetch(socket);
  await socket.sendMessage(contact, { text: "teste offline" });

  expect(requested).toEqual([contactLid, companion]);
  expect(injected).toEqual([contactLid, companion]);
  expect(sendNode).toHaveBeenCalledTimes(1);
  expect(sendNode.mock.calls[0][0].attrs.to).toBe(contact);
});
