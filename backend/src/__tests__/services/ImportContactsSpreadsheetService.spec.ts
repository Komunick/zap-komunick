import AppError from "../../errors/AppError";
import CreateContactService from "../../services/ContactServices/CreateContactService";
import ImportContactsSpreadsheetService from "../../services/ContactServices/ImportContactsSpreadsheetService";

const emit = jest.fn();

jest.mock("../../services/ContactServices/CreateContactService", () => ({
  __esModule: true,
  default: jest.fn()
}));
jest.mock("../../libs/socket", () => ({
  getIO: () => ({ to: () => ({ emit }) })
}));
jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}));

const create = CreateContactService as jest.MockedFunction<
  typeof CreateContactService
>;

const csv = (text: string) => Buffer.from(text, "utf8");

describe("importing contacts from a spreadsheet", () => {
  it("creates each contact and reports what happened to every line", async () => {
    create.mockImplementation(async ({ number }) => {
      if (number === "5571999990002") {
        throw new AppError("ERR_DUPLICATED_CONTACT");
      }
      if (number === "5571999990003") {
        throw new Error("database is down");
      }
      return { id: 1, number } as never;
    });

    const result = await ImportContactsSpreadsheetService({
      companyId: 3,
      fileName: "contatos.csv",
      content: csv(
        [
          "nome;numero",
          "Ana;71 99999-0001",
          "Bia;5571999990002",
          ";",
          "Caio;5571999990003",
          "Duda;"
        ].join("\n")
      )
    });

    expect(result).toEqual({
      total: 4,
      created: 1,
      duplicated: 1,
      invalid: 1,
      failed: 1,
      problems: [
        { line: 3, problem: "duplicated" },
        { line: 5, problem: "failed" },
        { line: 6, problem: "noNumber" }
      ]
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 3,
        name: "Ana",
        number: "5571999990001"
      })
    );
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("refuses files that are not spreadsheets", async () => {
    await expect(
      ImportContactsSpreadsheetService({
        companyId: 3,
        fileName: "contatos.pdf",
        content: csv("%PDF")
      })
    ).rejects.toMatchObject({ message: "ERR_IMPORT_INVALID_FILE" });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses files above the row limit before creating anything", async () => {
    const lines = ["nome;numero"];
    for (let i = 0; i < 5001; i += 1) lines.push(`P${i};5571999${i}`);

    await expect(
      ImportContactsSpreadsheetService({
        companyId: 3,
        fileName: "contatos.csv",
        content: csv(lines.join("\n"))
      })
    ).rejects.toMatchObject({ message: "ERR_IMPORT_TOO_MANY_ROWS" });
    expect(create).not.toHaveBeenCalled();
  });
});
