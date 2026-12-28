import { importedMessageBody } from "../../helpers/ZappyHistoryImport";
import {
  isUsableDownload,
  parseImportedAttachment,
  recoveredMessage,
  recoveryFileKey,
  withoutStorageSuffix
} from "../../helpers/ZappyMediaRecovery";

const importedBody = (mediaType: string, fileName: string, body = "") =>
  importedMessageBody({
    externalId: "1",
    fromMe: false,
    createdAt: "2026-11-24T18:55:00.000Z",
    mediaType,
    fileName,
    body
  });

describe("parseImportedAttachment", () => {
  it("reads back what the import wrote", () => {
    expect(
      parseImportedAttachment(
        importedBody("image", "imagem_1795000000000_ab12.jpeg", "segue\na foto")
      )
    ).toEqual({
      fileName: "imagem_1795000000000_ab12.jpeg",
      caption: "segue\na foto"
    });
  });

  it.each([
    importedBody("audio", ""),
    importedBody("application/pdf", ""),
    "mensagem comum",
    "veja 📎 guia.pdf",
    "",
    null
  ])("has no file to ask for in %j", body => {
    expect(parseImportedAttachment(body)).toBeNull();
  });
});

describe("withoutStorageSuffix", () => {
  it.each([
    ["audio_1795000000000_7dP9.ogg", "audio.ogg"],
    ["guia das_4abc5de6.pdf", "guia das.pdf"],
    // a date and a word are part of the real name
    ["guia_20261012.pdf", "guia_20261012.pdf"],
    ["relatorio_contabil.pdf", "relatorio_contabil.pdf"],
    ["_1795000000000_7dP9.ogg", "_1795000000000_7dP9.ogg"]
  ])("%s becomes %s", (stored, shown) => {
    expect(withoutStorageSuffix(stored)).toBe(shown);
  });
});

describe("recoveredMessage", () => {
  it.each([
    ["image", "imagem_1795000000000_ab12.jpeg", "", "image", ""],
    ["audio", "audio_1795000000000_7dP9.ogg", "", "audio", ""],
    ["video", "video_1795000000000_7dP9.mp4", "olha", "video", "olha"],
    ["document", "guia_4abc5de6.pdf", "", "application", "guia.pdf"],
    ["document", "guia_4abc5de6.pdf", "Guia.pdf", "application", "Guia.pdf"],
    [
      "document",
      "guia_4abc5de6.pdf",
      "pagar hoje",
      "application",
      "guia.pdf\npagar hoje"
    ]
  ])("%s %s with text %j", (type, fileName, text, mediaType, body) => {
    const attachment = parseImportedAttachment(
      importedBody(type, fileName, text)
    );
    expect(recoveredMessage(attachment)).toMatchObject({ mediaType, body });
  });
});

describe("recoveryFileKey", () => {
  it("never carries the name or a path", () => {
    expect(recoveryFileKey("../Cliente Fulano.PDF")).toMatch(
      /^[0-9a-f]{64}\.pdf$/
    );
  });
});

describe("isUsableDownload", () => {
  const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));
  it("refuses an empty file and an error page", () => {
    expect(isUsableDownload(bytes(""), "a.pdf")).toBe(false);
    expect(isUsableDownload(bytes("<!DOCTYPE html>"), "a.pdf")).toBe(false);
    expect(isUsableDownload(bytes('{"error":"x"}'), "a.jpeg")).toBe(false);
  });
  it("accepts the file itself", () => {
    expect(isUsableDownload(bytes("%PDF-1.7"), "a.pdf")).toBe(true);
    expect(isUsableDownload(bytes("<html>"), "a.html")).toBe(true);
  });
});
