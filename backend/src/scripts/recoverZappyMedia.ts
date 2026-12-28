// Zap Komunick: gives the files back to the attachments that the ZapContábil
// import stored as text (docs/PRD.md, RF-029, second stage).
//
//   node dist/scripts/recoverZappyMedia.js --company=2 --list=/path/list.json
//     writes the names still to download (client data: keep it private)
//   node dist/scripts/recoverZappyMedia.js --company=2 --dir=/path/files
//     dry run: counts what would be attached and the space it takes
//   ... --dir=/path/files --execute
//     stores the files and links them to the messages
//
// The report has counts only, never names or content; a file that cannot be
// stored also goes to the system log, with its path. Safe to run again.
import { promises as fs } from "fs";
import { getPublicPath } from "../helpers/GetPublicPath";

const USAGE =
  "usage: recoverZappyMedia --company=<id> (--list=<file> | --dir=<folder> [--execute])";

// Node 24 has statfs; the installed @types/node is older
const { statfs } = fs as unknown as {
  statfs: (path: string) => Promise<{ bavail: number; bsize: number }>;
};

const args = process.argv.slice(2);
const option = (name: string): string | undefined =>
  args
    .find(arg => arg.startsWith(`--${name}=`))
    ?.split("=")
    .slice(1)
    .join("=");
const print = (value: unknown) =>
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

async function main(): Promise<void> {
  const unknown = args.filter(
    arg =>
      arg !== "--execute" &&
      !["company", "list", "dir"].some(name => arg.startsWith(`--${name}=`))
  );
  if (unknown.length) {
    throw new Error(`unknown argument: ${unknown.join(" ")}\n${USAGE}`);
  }
  const companyId = Number(option("company"));
  const list = option("list");
  const directory = option("dir");
  const execute = args.includes("--execute");
  if (
    !Number.isSafeInteger(companyId) ||
    companyId <= 0 ||
    !!list === !!directory ||
    (list && execute)
  ) {
    throw new Error(USAGE);
  }
  if (directory && !(await fs.stat(directory)).isDirectory()) {
    throw new Error(USAGE);
  }

  const database = (await import("../database")).default;
  const { listZappyMedia, recoverZappyMedia } =
    await import("../services/MessageServices/RecoverZappyMediaService");
  try {
    if (list) {
      const { files, ...counts } = await listZappyMedia(companyId);
      // never replaces an existing file, and only the owner can read it
      await fs.writeFile(list, JSON.stringify({ files }), {
        flag: "wx",
        mode: 0o600
      });
      print({ mode: "list", companyId, ...counts, files: files.length });
      return;
    }

    const dryRun = await recoverZappyMedia({
      companyId,
      directory,
      execute: false
    });
    const disk = await statfs(getPublicPath());
    const freeBytes = disk.bavail * disk.bsize;
    print({ mode: "dry-run", companyId, ...dryRun, freeBytes });
    if (!execute) return;
    if (freeBytes < dryRun.bytes * 1.2) {
      throw new Error("not enough free space for the files: nothing was done");
    }

    const result = await recoverZappyMedia({
      companyId,
      directory,
      execute: true,
      onProgress: ({ messages, attached }) =>
        process.stdout.write(`progress ${messages} read, ${attached} linked\n`)
    });
    print({ mode: "execute", companyId, ...result });
    if (result.failed) process.exitCode = 1;
  } finally {
    await database.close();
  }
}

main().catch(err => {
  process.stderr.write(`${err?.message || err}\n`);
  process.exit(1);
});
