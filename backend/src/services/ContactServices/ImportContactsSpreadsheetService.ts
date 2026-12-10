import AppError from "../../errors/AppError";
import { getIO } from "../../libs/socket";
import { logger } from "../../utils/logger";
import {
  MAX_IMPORT_ROWS,
  RowProblem,
  isSpreadsheetFile,
  mapRow,
  readSpreadsheetRows
} from "../../helpers/ContactSpreadsheet";
import CreateContactService from "./CreateContactService";

// Zap Komunick: imports the contacts of a spreadsheet one row at a time and
// says how it went, so the admin knows which lines to fix. The old import
// answered "importing" at once and only logged the failures.

export type ImportProblem = RowProblem | "duplicated" | "failed";

export interface ImportResult {
  total: number;
  created: number;
  duplicated: number;
  invalid: number;
  failed: number;
  // Line of the file (the header is line 1) and why it was left out
  problems: { line: number; problem: ImportProblem }[];
}

const MAX_LISTED_PROBLEMS = 50;

interface Request {
  companyId: number;
  fileName: string;
  content: Buffer;
}

const ImportContactsSpreadsheetService = async ({
  companyId,
  fileName,
  content
}: Request): Promise<ImportResult> => {
  if (!isSpreadsheetFile(fileName)) {
    throw new AppError("ERR_IMPORT_INVALID_FILE", 400);
  }

  let rows;
  try {
    rows = readSpreadsheetRows(content, fileName);
  } catch (error) {
    logger.warn({ error: error?.message }, "Could not read the spreadsheet");
    throw new AppError("ERR_IMPORT_INVALID_FILE", 400);
  }

  if (rows.length > MAX_IMPORT_ROWS) {
    throw new AppError("ERR_IMPORT_TOO_MANY_ROWS", 400);
  }

  const result: ImportResult = {
    total: 0,
    created: 0,
    duplicated: 0,
    invalid: 0,
    failed: 0,
    problems: []
  };

  const note = (line: number, problem: ImportProblem) => {
    if (result.problems.length < MAX_LISTED_PROBLEMS) {
      result.problems.push({ line, problem });
    }
  };

  const io = getIO();

  for (let index = 0; index < rows.length; index += 1) {
    const { line, cells } = rows[index];
    const mapped = mapRow(cells);

    if (mapped.kind !== "empty") {
      result.total += 1;
    }

    if (mapped.kind === "invalid") {
      result.invalid += 1;
      note(line, mapped.problem);
    } else if (mapped.kind === "contact") {
      try {
        const contact = await CreateContactService({
          ...mapped.contact,
          companyId
        } as Parameters<typeof CreateContactService>[0]);
        result.created += 1;
        io.to(`company-${companyId}-mainchannel`).emit(
          `company-${companyId}-contact`,
          { action: "update", contact }
        );
      } catch (error) {
        if (
          error instanceof AppError &&
          error.message === "ERR_DUPLICATED_CONTACT"
        ) {
          result.duplicated += 1;
          note(line, "duplicated");
        } else {
          result.failed += 1;
          note(line, "failed");
          logger.error(
            { line, error: error?.message },
            "Could not create a contact from the spreadsheet"
          );
        }
      }
    }
  }

  logger.info(
    {
      companyId,
      total: result.total,
      created: result.created,
      duplicated: result.duplicated,
      invalid: result.invalid,
      failed: result.failed
    },
    "Contacts imported from a spreadsheet"
  );

  return result;
};

export default ImportContactsSpreadsheetService;
