import fs from "fs";
import { getMessageFileOptions } from "../../services/WbotServices/SendWhatsAppMedia";
import CheckSettings from "../../helpers/CheckSettings";
import GetWhatsappWbot from "../../helpers/GetWhatsappWbot";
import { SendMessage } from "../../helpers/SendMessage";
import Whatsapp from "../../models/Whatsapp";
import { handleMessage } from "../../services/WbotServices/wbotMessageListener";

jest.mock("../../helpers/GetWhatsappWbot", () => jest.fn());
jest.mock("../../helpers/CheckSettings", () => jest.fn());
jest.mock("../../helpers/saveMediaFile", () => jest.fn());
jest.mock("../../models/OutOfTicketMessages", () => ({}));
jest.mock("../../services/WbotServices/SendWhatsAppMedia", () => ({
  getMessageFileOptions: jest.fn()
}));
jest.mock("../../services/WbotServices/wbotMessageListener", () => ({
  handleMessage: jest.fn()
}));
jest.mock("../../services/WbotServices/getJidOf", () => ({
  getJidOf: jest.fn()
}));

it.each([
  [true, undefined],
  [402, 402]
])(
  "does not treat saveOnTicket=%s as a different queue",
  async (saveOnTicket, queueId) => {
    const message = { key: { id: "fixture" } };
    const wbot = { sendMessage: jest.fn().mockResolvedValue(message) };
    const whatsapp = { id: 501, companyId: 10 } as Whatsapp;
    (GetWhatsappWbot as jest.Mock).mockResolvedValue(wbot);

    await SendMessage(whatsapp, {
      number: "000",
      body: "fixture",
      saveOnTicket
    });

    expect(handleMessage).toHaveBeenCalledWith(message, wbot, 10, queueId);
  }
);

describe("file and caption", () => {
  const data = {
    number: "000",
    body: "Sua mensagem",
    mediaPath: "/test/123.pdf",
    mediaName: "boleto.pdf",
    saveOnTicket: true
  };
  const whatsapp = { id: 501, companyId: 10 } as Whatsapp;
  const sendMessage = jest.fn();
  beforeEach(() => {
    jest.spyOn(fs, "statSync").mockReturnValue({ size: 400 } as fs.Stats);
    (CheckSettings as jest.Mock).mockResolvedValue("15");
    (GetWhatsappWbot as jest.Mock).mockResolvedValue({ sendMessage });
    sendMessage.mockResolvedValue({ key: { id: "fixture" } });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  it.each(["document", "image", "video"])(
    "sends %s with its own filename and caption",
    async type => {
      const options = { [type]: { stream: "mock" }, fileName: data.mediaName };
      (getMessageFileOptions as jest.Mock).mockResolvedValue(options);
      await SendMessage(whatsapp, data);
      expect(getMessageFileOptions).toHaveBeenCalledWith(
        data.mediaName,
        data.mediaPath
      );
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledWith(undefined, {
        ...options,
        caption: data.body
      });
    }
  );
  it("records audio once and reports the separate text failure", async () => {
    const options = { audio: { stream: "mock" } };
    (getMessageFileOptions as jest.Mock).mockResolvedValue(options);
    const stages = jest.fn();
    sendMessage
      .mockResolvedValueOnce({ key: { id: "audio" } })
      .mockRejectedValueOnce(new Error("text failed"));
    await expect(SendMessage(whatsapp, data, stages)).rejects.toThrow(
      "text failed"
    );
    expect(sendMessage.mock.calls.map(c => c[1])).toEqual([
      options,
      { text: data.body }
    ]);
    expect(stages.mock.calls).toEqual([["sending"], ["partial"], ["sending"]]);
  });
});
