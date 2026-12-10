import iconv from "iconv-lite";
import { utils, write } from "xlsx";
import {
  decodeText,
  isSpreadsheetFile,
  mapRow,
  normalizeNumber,
  readSpreadsheetRows
} from "../../helpers/ContactSpreadsheet";

describe("reading the contacts spreadsheet", () => {
  it("reads Excel's CSV UTF-8, whose first column carries a byte order mark", () => {
    const csv = Buffer.from(
      "\uFEFFname;number;email\nJoão;5571999990001;j@x.com\n",
      "utf8"
    );
    expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));

    const [{ cells: row }] = readSpreadsheetRows(csv, "contatos.csv");

    expect(row).toEqual({
      name: "João",
      number: "5571999990001",
      email: "j@x.com"
    });
  });

  it("reads Excel's plain CSV, saved in Windows-1252, with accents intact", () => {
    const csv = iconv.encode(
      "Nome;Número;Cidade\nConceição;71 99999-0001;Salvador\n",
      "win1252"
    );

    expect(decodeText(csv)).toContain("Conceição");
    const [{ cells: row }] = readSpreadsheetRows(csv, "contatos.csv");
    expect(row).toEqual({
      Nome: "Conceição",
      Número: "71 99999-0001",
      Cidade: "Salvador"
    });
  });

  it("reads comma separated files and keeps numbers as typed", () => {
    const csv = Buffer.from(
      "name,number\nAna,+1 212 555 0100\n\nBia,071999990002\n"
    );

    const rows = readSpreadsheetRows(csv, "contatos.csv");

    // The blank line is skipped, but Bia keeps her line number in the file
    expect(rows).toEqual([
      { line: 2, cells: { name: "Ana", number: "+1 212 555 0100" } },
      { line: 4, cells: { name: "Bia", number: "071999990002" } }
    ]);
  });

  it("reads .xlsx, where a phone in a General cell is a number", () => {
    const sheet = utils.aoa_to_sheet([
      ["Nome", "Celular", "E-mail"],
      ["Carla", 5571999990003, "c@x.com"]
    ]);
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, "Planilha1");
    const buffer = write(book, { type: "buffer", bookType: "xlsx" });

    const [{ cells: row }] = readSpreadsheetRows(buffer, "contatos.xlsx");

    expect(row).toEqual({
      Nome: "Carla",
      Celular: "5571999990003",
      "E-mail": "c@x.com"
    });
  });

  it("only takes spreadsheet files", () => {
    expect(isSpreadsheetFile("lista.XLSX")).toBe(true);
    expect(isSpreadsheetFile("lista.csv")).toBe(true);
    expect(isSpreadsheetFile("lista.pdf")).toBe(false);
    expect(isSpreadsheetFile("lista")).toBe(false);
  });
});

describe("phone numbers from the spreadsheet", () => {
  it.each([
    ["5571999990001", "5571999990001"],
    ["(71) 99999-0001", "5571999990001"],
    ["71 9999-0001", "557199990001"],
    ["071 99999-0001", "5571999990001"],
    ["+55 71 99999-0001", "5571999990001"],
    ["0055 71 99999-0001", "5571999990001"],
    ["55 99999-0001", "5555999990001"],
    ["+1 212 555 0100", "12125550100"]
  ])("%s becomes %s", (raw, expected) => {
    expect(normalizeNumber(raw)).toBe(expected);
  });
});

describe("mapping a row to a contact", () => {
  it("recognizes Portuguese headers and keeps other columns as extra info", () => {
    const mapped = mapRow({
      " NOME ": "Davi",
      Telefone: "(71) 99999-0004",
      "E-mail": "d@x.com",
      Empresa: "Loja Exemplo",
      Observação: ""
    });

    expect(mapped).toEqual({
      kind: "contact",
      contact: {
        name: "Davi",
        number: "5571999990004",
        email: "d@x.com",
        extraInfo: [{ name: "Empresa", value: "Loja Exemplo" }]
      }
    });
  });

  it("reads the extra info of a file exported by the Contacts page", () => {
    const mapped = mapRow({
      Name: "Eva",
      Number: "5571999990005",
      Email: "",
      ExtraInfo: JSON.stringify([{ name: "CPF", value: "000" }])
    });

    expect(mapped).toMatchObject({
      kind: "contact",
      contact: { extraInfo: [{ name: "CPF", value: "000" }] }
    });
  });

  it("uses the number as the name when the name is blank", () => {
    expect(mapRow({ nome: "", numero: "5571999990006" })).toMatchObject({
      kind: "contact",
      contact: { name: "5571999990006" }
    });
  });

  it("skips blank rows and flags rows without a usable number", () => {
    expect(mapRow({ nome: "", numero: "" })).toEqual({ kind: "empty" });
    expect(mapRow({ nome: "Fabi", numero: "" })).toEqual({
      kind: "invalid",
      problem: "noNumber"
    });
    expect(mapRow({ nome: "Gil", numero: "9999-0001" })).toEqual({
      kind: "invalid",
      problem: "invalidNumber"
    });
  });
});
