import path from "path";
import iconv from "iconv-lite";
import { read, utils } from "xlsx";

// Zap Komunick: reads the spreadsheet of contacts that an admin imports on the
// Contacts page. It takes .csv (as Excel, Google Sheets or a text editor save
// it) and .xlsx/.xls/.ods, and maps each row to a contact without touching the
// database, so the rules below can be tested on their own.

export const SPREADSHEET_EXTENSIONS = [".csv", ".txt", ".xlsx", ".xls", ".ods"];
export const MAX_IMPORT_ROWS = 5000;

export type SpreadsheetRow = Record<string, string>;

export interface NumberedRow {
  // Line of the file, the header being line 1, as the admin sees it
  line: number;
  cells: SpreadsheetRow;
}

export interface ExtraInfoItem {
  name: string;
  value: string;
}

export interface MappedContact {
  name: string;
  number: string;
  email: string;
  extraInfo: ExtraInfoItem[];
}

export type RowProblem = "noNumber" | "invalidNumber";

export type MappedRow =
  | { kind: "empty" }
  | { kind: "invalid"; problem: RowProblem }
  | { kind: "contact"; contact: MappedContact };

const NAME_KEYS = ["name", "nome", "nome completo", "cliente", "contato"];
const NUMBER_KEYS = [
  "number",
  "numero",
  "telefone",
  "celular",
  "whatsapp",
  "fone",
  "tel"
];
const EMAIL_KEYS = ["email", "e-mail", "e mail"];
const EXTRA_INFO_KEY = "extrainfo";

export function isSpreadsheetFile(fileName: string): boolean {
  return SPREADSHEET_EXTENSIONS.includes(path.extname(fileName).toLowerCase());
}

// "Número " and "NUMERO" are the same column.
export function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();
}

// Excel's "CSV UTF-8" starts with a byte order mark, and its plain "CSV" is
// saved in Windows-1252 on Brazilian Windows. Both must read as text.
export function decodeText(buffer: Buffer): string {
  let bytes = buffer;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    bytes = bytes.subarray(3);
  }
  const utf8 = bytes.toString("utf8");
  if (!utf8.includes("�")) return utf8;
  return iconv.decode(bytes, "win1252");
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    // A phone typed in a General cell is a number; never let it become 5.57E+12
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  return String(value).trim();
}

export function readSpreadsheetRows(
  buffer: Buffer,
  fileName: string
): NumberedRow[] {
  const extension = path.extname(fileName).toLowerCase();
  const workbook =
    extension === ".csv" || extension === ".txt"
      ? // raw keeps every cell as typed: "+55 71..." and "071..." stay text
        read(decodeText(buffer), { type: "string", raw: true })
      : read(buffer, { type: "buffer" });

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return [];

  const rows = utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: true
  });

  return rows.map((row, index) => {
    const cells: SpreadsheetRow = {};
    Object.keys(row).forEach(key => {
      cells[key] = cellText(row[key]);
    });
    // Blank lines are left out of the rows, so the position in the sheet
    // comes from SheetJS's hidden __rowNum__ (0 is the header line)
    const rowNum = (row as { __rowNum__?: number }).__rowNum__;
    return { line: (rowNum ?? index + 1) + 1, cells };
  });
}

// Digits only, with Brazil's 55 in front when the number came without a
// country code (10 or 11 digits: area code + phone). A number written with
// "+" already has its country code and is kept as it is.
export function normalizeNumber(raw: string): string {
  const text = raw.trim();
  const hasPlus = text.startsWith("+");
  let digits = text.replace(/\D/g, "");
  if (!hasPlus) {
    digits = digits.replace(/^0+/, "");
    if (digits.length === 10 || digits.length === 11) {
      digits = `55${digits}`;
    }
  }
  return digits;
}

function isValidNumber(number: string): boolean {
  return number.length >= 10 && number.length <= 15;
}

function parseExtraInfo(value: string): ExtraInfoItem[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(item => item && item.name)
      .map(item => ({
        name: String(item.name),
        value: cellText(item.value)
      }));
  } catch {
    return [];
  }
}

export function mapRow(row: SpreadsheetRow): MappedRow {
  let name = "";
  let rawNumber = "";
  let email = "";
  let extraInfo: ExtraInfoItem[] = [];
  const otherColumns: ExtraInfoItem[] = [];
  let hasAnyValue = false;

  Object.keys(row).forEach(header => {
    const value = row[header];
    if (value) hasAnyValue = true;
    const key = normalizeHeader(header);

    if (NAME_KEYS.includes(key)) {
      name = name || value;
    } else if (NUMBER_KEYS.includes(key)) {
      rawNumber = rawNumber || value;
    } else if (EMAIL_KEYS.includes(key)) {
      email = email || value;
    } else if (key === EXTRA_INFO_KEY) {
      // The file exported by this same page carries the extra fields as JSON
      extraInfo = parseExtraInfo(value);
    } else if (value && key && !key.startsWith("__empty")) {
      otherColumns.push({ name: header.replace(/^\uFEFF/, "").trim(), value });
    }
  });

  if (!hasAnyValue) return { kind: "empty" };
  if (!rawNumber) return { kind: "invalid", problem: "noNumber" };

  const number = normalizeNumber(rawNumber);
  if (!isValidNumber(number)) {
    return { kind: "invalid", problem: "invalidNumber" };
  }

  return {
    kind: "contact",
    contact: {
      name: name || number,
      number,
      email,
      extraInfo: [...extraInfo, ...otherColumns]
    }
  };
}
