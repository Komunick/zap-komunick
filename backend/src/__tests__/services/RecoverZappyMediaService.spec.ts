import os from "os";
import path from "path";
import { promises as fs } from "fs";
import saveMediaToFile from "../../helpers/saveMediaFile";
import { recoveryFileKey } from "../../helpers/ZappyMediaRecovery";
import Message from "../../models/Message";
import {
  listZappyMedia,
  recoverZappyMedia
} from "../../services/MessageServices/RecoverZappyMediaService";

let publicPath: string;
jest.mock("../../helpers/GetPublicPath", () => ({
  getPublicPath: () => publicPath
}));
jest.mock("../../helpers/saveMediaFile", () => jest.fn());
jest.mock("../../models/Message", () => ({
  findAll: jest.fn(),
  update: jest.fn()
}));
jest.mock("../../models/Ticket", () => ({}));

const IMAGE = "imagem_1795000000000_ab12.jpeg";
const MEDIA_URL = "media/2/10/301/random/imagem.jpeg";
const stored = () => path.join(publicPath, MEDIA_URL);
const row = (id: string, body: string) => ({
  id,
  ticketId: 301,
  companyId: 2,
  body,
  ticket: { id: 301, companyId: 2, contactId: 10 }
});
let directory: string;
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "zappy-media-"));
  directory = path.join(root, "files");
  publicPath = path.join(root, "public");
  await fs.mkdir(directory);
  (saveMediaToFile as jest.Mock).mockImplementation(async ({ data }) => {
    await fs.mkdir(path.dirname(stored()), { recursive: true });
    await fs.writeFile(stored(), data);
    return MEDIA_URL;
  });
  (Message.update as jest.Mock).mockResolvedValue([1]);
  (Message.findAll as jest.Mock).mockResolvedValue([
    row("a", `📎 ${IMAGE}`),
    row("b", "📎 audio"),
    row("c", "📎 sumiu_1795000000000_ab12.pdf")
  ]);
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const download = (content: string) =>
  fs.writeFile(path.join(directory, recoveryFileKey(IMAGE)), content);
const run = (execute: boolean) =>
  recoverZappyMedia({ companyId: 2, directory, execute });

it("lists each file once and counts the messages without a name", async () => {
  (Message.findAll as jest.Mock).mockResolvedValue([
    row("a", `📎 ${IMAGE}`),
    row("b", `📎 ${IMAGE}`),
    row("c", "📎 audio")
  ]);
  expect(await listZappyMedia(2)).toEqual({
    files: [{ name: IMAGE, key: recoveryFileKey(IMAGE) }],
    messages: 3,
    withoutName: 1
  });
});

it("only counts in the dry run", async () => {
  await download("jpeg");
  expect(await run(false)).toMatchObject({
    messages: 3,
    withoutName: 1,
    notDownloaded: 1,
    ready: 1,
    bytes: 4,
    attached: 0
  });
  expect(saveMediaToFile).not.toHaveBeenCalled();
  expect(Message.update).not.toHaveBeenCalled();
});

it("links the file only to the message as it was read", async () => {
  await download("jpeg");
  expect(await run(true)).toMatchObject({ attached: 1, failed: 0 });
  expect(Message.update).toHaveBeenCalledWith(
    { mediaUrl: MEDIA_URL, mediaType: "image", body: "" },
    {
      where: {
        id: "a",
        ticketId: 301,
        companyId: 2,
        mediaUrl: null,
        isDeleted: false,
        body: `📎 ${IMAGE}`
      },
      silent: true
    }
  );
  expect(await fs.readFile(stored(), "utf8")).toBe("jpeg");
});

it("leaves no loose file when the message changed or the database fails", async () => {
  await download("jpeg");
  (Message.update as jest.Mock).mockResolvedValueOnce([0]);
  expect(await run(true)).toMatchObject({ attached: 0, changedMeanwhile: 1 });
  await expect(fs.access(stored())).rejects.toThrow();

  (Message.update as jest.Mock).mockRejectedValueOnce(new Error("cliente"));
  expect(await run(true)).toMatchObject({ failed: 1, errors: { Error: 1 } });
  await expect(fs.access(stored())).rejects.toThrow();
});

it("refuses an error page in place of the file", async () => {
  await download('{"error":"File not found"}');
  expect(await run(true)).toMatchObject({ invalidFile: 1, attached: 0 });
  expect(Message.update).not.toHaveBeenCalled();
});

it("stops when every file fails, as with a full disk", async () => {
  await download("jpeg");
  (Message.findAll as jest.Mock).mockResolvedValue(
    Array.from({ length: 50 }, (_, i) => row(`m${i}`, `📎 ${IMAGE}`))
  );
  (saveMediaToFile as jest.Mock).mockRejectedValue(new Error("disk"));
  expect(await run(true)).toMatchObject({ failed: 20, stopped: true });
});
