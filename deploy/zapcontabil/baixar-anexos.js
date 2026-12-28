// Zap Komunick: baixa do ZapContábil os arquivos que faltam no histórico
// importado (docs/PRD.md, RF-029, segunda etapa). Só lê: não altera nada lá.
//
// Uso: no Chrome, com o ZapContábil aberto e logado, cole este arquivo no
// console da página. Aparece um painel: escolha a lista gerada por
// recoverZappyMedia --list e a pasta de destino. Pode parar e continuar depois;
// o que já foi baixado é pulado. Usa a sessão da própria página: nenhuma senha
// ou chave é pedida, mostrada ou gravada.
(function (root) {
  "use strict";

  const RETRY_STATUS = [408, 429, 500, 502, 503, 504];
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // mesmo cálculo de backend/src/helpers/ZappyMediaRecovery.ts
  async function fileKey(name) {
    const digest = await root.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(name),
    );
    const hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const extension = /\.[^./\\]*$/.exec(name);
    return hash + (extension ? extension[0].toLowerCase() : "");
  }

  async function download({
    files,
    store,
    api,
    getToken,
    fetch = root.fetch.bind(root),
    parallel = 3,
    wait = pause,
    sessionWaitMs = 5 * 60 * 1000,
    shouldStop = () => false,
    onProgress = () => {},
  }) {
    const result = {
      total: files.length,
      skipped: 0,
      downloaded: 0,
      missing: [],
      failed: [],
      bytes: 0,
      stopped: null,
    };

    // a página renova a própria sessão; aqui só se espera a chave nova
    const renewedToken = async (expired) => {
      for (let waited = 0; waited < sessionWaitMs; waited += 5000) {
        if (shouldStop()) return null;
        const token = getToken();
        if (token && token !== expired) return token;
        await wait(5000);
      }
      return null;
    };

    const signedUrl = async (name) => {
      const address = `${api}/storage/signedUrl/${encodeURIComponent(name)}?expiresInSeconds=300`;
      let token = getToken();
      let response = await fetch(address, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 401) {
        token = await renewedToken(token);
        if (!token) {
          result.stopped = result.stopped || "session";
          return { stop: true };
        }
        response = await fetch(address, {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      if (response.status === 404) return { missing: true };
      if (!response.ok) return { status: response.status };
      const { url } = await response.json();
      // o link tem de ser do próprio ZapContábil
      if (!url || new URL(url).origin !== new URL(api).origin) {
        return { status: "address" };
      }
      return { url };
    };

    const one = async ({ name, key }) => {
      if (key !== (await fileKey(name))) throw new Error("list");
      if (await store.has(key)) {
        result.skipped += 1;
        return;
      }
      let reason = "network";
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (attempt) await wait(2000 * 2 ** attempt);
        if (shouldStop()) return;
        try {
          const signed = await signedUrl(name);
          if (signed.stop) return;
          if (signed.missing) {
            result.missing.push(name);
            return;
          }
          reason = signed.status;
          if (signed.url) {
            const response = await fetch(signed.url);
            reason = response.status;
            if (response.ok) {
              const content = await response.blob();
              if (content.size) {
                await store.write(key, content);
                result.downloaded += 1;
                result.bytes += content.size;
                return;
              }
              reason = "empty";
            }
          }
          if (typeof reason === "number" && !RETRY_STATUS.includes(reason)) {
            break;
          }
        } catch (error) {
          // disco cheio ou pasta sem permissão: repetir não resolve
          if (["QuotaExceededError", "NotAllowedError"].includes(error?.name)) {
            result.stopped = error.name;
            return;
          }
          reason = "network";
        }
      }
      result.failed.push({ name, reason });
    };

    let next = 0;
    const worker = async () => {
      while (next < files.length && !shouldStop() && !result.stopped) {
        const file = files[next];
        next += 1;
        await one(file);
        onProgress(result);
      }
    };
    await Promise.all(Array.from({ length: parallel }, worker));
    if (!result.stopped && next < files.length) result.stopped = "user";
    return result;
  }

  // Cada arquivo só aparece na pasta depois de inteiro (createWritable).
  // Subpastas pelos 2 primeiros caracteres deixariam a busca do servidor mais
  // complexa sem ganho: a pasta é só de passagem.
  function folderStore(folder) {
    return {
      async has(key) {
        try {
          const file = await (await folder.getFileHandle(key)).getFile();
          return file.size > 0;
        } catch (error) {
          if (error.name === "NotFoundError") return false;
          throw error;
        }
      },
      async write(key, content) {
        const handle = await folder.getFileHandle(key, { create: true });
        const output = await handle.createWritable();
        await output.write(content);
        await output.close();
      },
    };
  }

  function openPanel() {
    document.getElementById("zk-anexos")?.remove();
    const panel = document.createElement("div");
    panel.id = "zk-anexos";
    panel.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:99999;width:320px;padding:16px;background:#fff;color:#111;border:1px solid #999;border-radius:8px;font:14px sans-serif";
    const title = document.createElement("strong");
    title.textContent = "Baixar anexos do histórico";
    const list = document.createElement("input");
    list.type = "file";
    list.accept = ".json";
    list.setAttribute("aria-label", "Lista de arquivos");
    list.style.cssText = "display:block;margin:12px 0;width:100%";
    const start = document.createElement("button");
    start.textContent = "Escolher pasta e começar";
    const stop = document.createElement("button");
    stop.textContent = "Parar";
    stop.disabled = true;
    stop.style.marginLeft = "8px";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = "Escolha a lista gerada no servidor.";
    panel.append(title, list, start, stop, status);
    document.body.append(panel);

    let stopping = false;
    stop.onclick = () => {
      stopping = true;
      status.textContent = "Parando…";
    };
    start.onclick = async () => {
      if (!list.files[0]) {
        status.textContent = "Falta escolher a lista.";
        return;
      }
      try {
        const folder = await root.showDirectoryPicker({ mode: "readwrite" });
        const { files } = JSON.parse(await list.files[0].text());
        stopping = false;
        start.disabled = true;
        stop.disabled = false;
        const describe = (r) =>
          `${r.downloaded + r.skipped} de ${r.total} na pasta, ${r.missing.length} não existem mais, ${r.failed.length} com falha`;
        const result = await download({
          files,
          store: folderStore(folder),
          api: `https://api-${location.host}`,
          getToken: () => {
            const token = localStorage.getItem("token");
            return token && token !== "undefined" ? JSON.parse(token) : null;
          },
          shouldStop: () => stopping,
          onProgress: (r) => {
            if (!stopping) status.textContent = describe(r);
          },
        });
        const why = {
          session: "Sessão expirada: entre de novo e recomece. ",
          user: "Parado. ",
          QuotaExceededError: "Disco cheio. ",
          NotAllowedError: "Sem permissão para gravar na pasta. ",
        };
        status.textContent = `${result.stopped ? why[result.stopped] : "Terminou. "}${describe(result)}.`;
      } catch (error) {
        status.textContent =
          error.name === "AbortError"
            ? "Nenhuma pasta escolhida."
            : "A lista não pôde ser lida ou não é a esperada.";
      } finally {
        start.disabled = false;
        stop.disabled = true;
      }
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { download, fileKey };
  } else {
    openPanel();
  }
})(globalThis);
