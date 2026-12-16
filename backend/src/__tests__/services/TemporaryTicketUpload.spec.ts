import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import request from "supertest";
import receiveTicketFiles from "../../middleware/receiveTicketFiles";
import { discardLeftoverUploads } from "../../helpers/UploadsInOrder";

it("stages multipart bytes under random names outside public and removes both files on refusal", async () => {
  const app = express();
  const paths: string[] = [];
  const names: string[] = [];
  const contents: string[] = [];
  app.post("/messages/1", receiveTicketFiles, (req, res) => {
    try {
      (req.files as Express.Multer.File[]).forEach(file => {
        paths.push(file.path);
        names.push(file.originalname);
        contents.push(fs.readFileSync(file.path, "utf8"));
      });
    } finally {
      discardLeftoverUploads(req.files);
    }
    res.sendStatus(409);
  });
  await request(app)
    .post("/messages/1")
    .attach("medias", Buffer.from("first"), "same.pdf")
    .attach("medias", Buffer.from("last"), "same.pdf")
    .expect(409);
  expect(new Set(paths).size).toBe(2);
  expect(names).toEqual(["same.pdf", "same.pdf"]);
  expect(contents).toEqual(["first", "last"]);
  paths.forEach(file => {
    expect(path.dirname(file)).toBe(os.tmpdir());
    expect(path.basename(file)).not.toContain("same");
    expect(fs.existsSync(file)).toBe(false);
  });
});
