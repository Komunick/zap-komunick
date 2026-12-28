"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { download, fileKey } = require("./baixar-anexos.js");

const api = "https://api.example.invalid";
const keyOf = (name) =>
  createHash("sha256").update(name, "utf8").digest("hex") + ".pdf";
const file = (name) => ({ name, key: keyOf(name) });
const json = (status, body) => new Response(JSON.stringify(body), { status });

function setup(answer, options = {}) {
  const saved = new Map(options.saved);
  const calls = [];
  return {
    saved,
    calls,
    run: (files) =>
      download({
        files,
        api,
        store: {
          has: async (key) => saved.has(key),
          write: async (key, blob) => {
            if (options.writeError) throw options.writeError;
            saved.set(key, await blob.text());
          },
        },
        getToken: () => "token",
        wait: async () => {},
        fetch: async (url, init) => {
          calls.push(url);
          return answer(url, init, calls.length);
        },
        ...options.download,
      }),
  };
}
const signed = (url) =>
  json(200, { url: `${api}/storage/file/x?from=${encodeURIComponent(url)}` });
const ok = (url) =>
  url.includes("/signedUrl/") ? signed(url) : new Response("conteudo");

test("a chave é a mesma do servidor, com acento e extensão maiúscula", async () => {
  assert.equal(await fileKey("Guia Março.PDF"), keyOf("Guia Março.PDF"));
});

test("baixa o que falta e pula o que já está na pasta", async () => {
  const context = setup(ok, { saved: [[keyOf("a.pdf"), "antigo"]] });
  const result = await context.run([file("a.pdf"), file("b.pdf")]);
  assert.equal(result.skipped, 1);
  assert.equal(result.downloaded, 1);
  assert.equal(context.saved.get(keyOf("a.pdf")), "antigo");
  assert.equal(context.saved.get(keyOf("b.pdf")), "conteudo");
  assert.ok(context.calls.every((url) => !url.includes("a.pdf")));
});

test("arquivo que não existe mais é contado, sem nova tentativa", async () => {
  const context = setup(() => json(404, { error: "File not found" }));
  const result = await context.run([file("a.pdf")]);
  assert.deepEqual(result.missing, ["a.pdf"]);
  assert.equal(context.calls.length, 1);
});

test("repete falha passageira e desiste da permanente", async () => {
  const retry = setup((url, init, count) =>
    count === 1 ? json(503, {}) : ok(url),
  );
  assert.equal((await retry.run([file("a.pdf")])).downloaded, 1);
  const denied = setup(() => json(403, {}));
  assert.deepEqual((await denied.run([file("a.pdf")])).failed, [
    { name: "a.pdf", reason: 403 },
  ]);
  assert.equal(denied.calls.length, 1);
});

test("espera a página renovar a sessão; sem renovação, para", async () => {
  let token = "velha";
  const answer = (url, init) =>
    init && init.headers.Authorization !== "Bearer nova"
      ? json(401, {})
      : ok(url);
  const renewed = setup(answer, {
    download: {
      getToken: () => token,
      wait: async () => {
        token = "nova";
      },
    },
  });
  assert.equal((await renewed.run([file("a.pdf")])).downloaded, 1);
  const expired = setup(() => json(401, {}));
  const result = await expired.run([file("a.pdf"), file("b.pdf")]);
  assert.equal(result.stopped, "session");
  assert.equal(result.downloaded, 0);
  assert.equal(result.failed.length, 0);
});

test("não segue link para outro endereço nem manda a sessão no download", async () => {
  const outside = setup(() => json(200, { url: "https://outro.invalid/x" }));
  const result = await outside.run([file("a.pdf")]);
  assert.equal(result.downloaded, 0);
  assert.ok(outside.calls.every((url) => url.startsWith(api)));
  const inits = [];
  const context = setup((url, init) => {
    if (!url.includes("/signedUrl/")) inits.push(init);
    return ok(url);
  });
  await context.run([file("a.pdf")]);
  assert.deepEqual(inits, [undefined]);
});

test("disco cheio interrompe", async () => {
  const error = Object.assign(new Error("x"), { name: "QuotaExceededError" });
  const context = setup(ok, { writeError: error, download: { parallel: 1 } });
  const result = await context.run([file("a.pdf"), file("b.pdf")]);
  assert.equal(result.stopped, "QuotaExceededError");
});
