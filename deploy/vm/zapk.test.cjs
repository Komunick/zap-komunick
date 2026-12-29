"use strict";
// Runs the real zapk.sh against a temporary root. docker, curl, hostname and
// sleep are fakes: nothing here reaches a daemon, a registry or a domain.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn, spawnSync } = require("node:child_process");

const windows = process.platform === "win32";
const has = (command) =>
  spawnSync("bash", ["-c", `command -v ${command}`]).status === 0;
const hasFlock = has("flock");
const slashes = (file) => file.replace(/\\/g, "/");
const MIGRATIONS = "backend/src/database/migrations";
const ADDS_COLUMN = "20261228170000-add-robot-flow-to-companies.ts";
const DROPS_TABLE = "20261124180000-create-support-tickets.ts";

const FAKES = {
  docker: `#!/usr/bin/env bash
echo "$*" >> "$FAKE/calls"
stamp() { printf '2026-12-29 %06d' "$(wc -l < "$FAKE/calls")"; }
case "$1" in
  image)
    shift 2; format=''; names=()
    while [ $# -gt 0 ]; do case "$1" in --format) format=$2; shift 2 ;; *) names+=("$1"); shift ;; esac; done
    for name in "\${names[@]}"; do
      cut -f2 "$FAKE/images" | grep -qxF "$name" || exit 1
      [ -z "$format" ] || echo "id-$name"
    done ;;
  build)
    while [ "$1" != -t ]; do shift; done
    printf '%s\\t%s\\n' "$(stamp)" "$2" >> "$FAKE/images" ;;
  images) awk -F'\\t' -v repo="$2:" 'index($2, repo) == 1' "$FAKE/images" ;;
  rmi)
    shift
    for name in "$@"; do awk -F'\\t' -v name="$name" '$2 != name' "$FAKE/images" > "$FAKE/images.new"; mv "$FAKE/images.new" "$FAKE/images"; done ;;
  compose)
    release=$(readlink -f "$3"); project=$(basename "$(dirname "$(dirname "$release")")")
    revision=$(sed -n 's/^ZK_REVISION=//p' "$release/.env")
    case " $* " in
      *" backend frontend "*)
        ! grep -qxF "$revision" "$FAKE/broken" || exit 1
        echo "$revision" > "$FAKE/live.$project" ;;
    esac ;;
esac
`,
  curl: `#!/usr/bin/env bash
case "\${!#}" in
  https://superchat.komunick.com/*) project=superchat ;;
  https://superchatdev.komunick.com/*) project=superchatdev ;;
  *) exit 1 ;;
esac
printf '{"revision":"%s"}' "$(cat "$FAKE/live.$project")"
`,
  hostname: "#!/usr/bin/env bash\necho test-vm\n",
  sleep: "#!/usr/bin/env bash\nexit 0\n",
  ...(windows ? { python3: '#!/usr/bin/env bash\nexec python "$@"\n' } : {}),
  ...(hasFlock ? {} : { flock: "#!/usr/bin/env bash\nexit 0\n" }),
};

let base;
let origin;
const revisions = {};

function git(cwd, ...args) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

before(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "zapk-test-"));
  for (const [name, content] of Object.entries(FAKES)) {
    write(path.join(base, "fakes", name), content);
    fs.chmodSync(path.join(base, "fakes", name), 0o755);
  }
  // A small history with the shape zapk.sh expects. The two migrations are the
  // project's own, so the check is exercised on the format they really have.
  origin = path.join(base, "origin");
  fs.mkdirSync(origin);
  git(origin, "init", "-q", "-b", "dev");
  write(path.join(origin, "deploy/arm07/compose.yaml"), "services: {}\n");
  write(path.join(origin, "deploy/arm07/backup.sh"), 'mkdir -p "$1"\n');
  for (const file of ["environment.sh", "environment.cjs"]) {
    write(path.join(origin, "deploy/arm07", file), "");
  }
  write(path.join(origin, MIGRATIONS, "20200101000000-first.ts"), "");
  const commit = (name, migration) => {
    if (migration) {
      write(
        path.join(origin, MIGRATIONS, migration),
        fs.readFileSync(path.join(__dirname, "../..", MIGRATIONS, migration)),
      );
    }
    write(path.join(origin, "version"), name);
    git(origin, "add", "-A");
    git(origin, "commit", "-q", "-m", name);
    revisions[name] = git(origin, "rev-parse", "HEAD");
  };
  commit("A");
  commit("B", ADDS_COLUMN);
  commit("C", DROPS_TABLE);
  for (const name of ["D", "E", "F"]) commit(name);
});

after(() => fs.rmSync(base, { recursive: true, force: true }));

// Each scenario has its own server root, images, live versions and remote.
async function server(name) {
  const root = slashes(path.join(base, name));
  const fake = `${root}/fake`;
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(path|zapk_.*)$/i.test(key)),
  );
  const env = {
    ...inherited,
    PATH: path.join(base, "fakes") + path.delimiter + process.env.PATH,
    // Without this Git Bash copies the target of "ln -s" instead of linking it.
    ...(windows ? { CYGWIN: "winsymlinks:sys", MSYS: "winsymlinks:sys" } : {}),
    FAKE: fake,
    ZAPK_ROOT: root,
    ZAPK_LOG: `${root}/deploy.log`,
    ZAPK_LOCK: `${root}/deploy.lock`,
    ZAPK_LOCK_PROD: `${root}/production.lock`,
  };
  const bash = (...args) =>
    new Promise((resolve) => {
      execFile("bash", args, { env, encoding: "utf8" }, (error, stdout, stderr) =>
        resolve({ status: error ? error.code : 0, output: stdout + stderr }),
      );
    });
  for (const file of ["images", "calls", "broken"]) write(`${fake}/${file}`, "");
  write(
    `${root}/host.env`,
    `ZAPK_HOST=test-vm\nZAPK_INGRESS=caddy\nZAPK_REPO=${root}/remote.git\n`,
  );
  for (const file of fs.readdirSync(__dirname)) {
    if (/^(zapk|common)\.sh$|^override\..*\.yaml$/.test(file)) {
      write(`${root}/bin/${file}`, fs.readFileSync(path.join(__dirname, file)));
      fs.chmodSync(`${root}/bin/${file}`, 0o755);
    }
  }
  write(`${root}/bin/whatsapp-connect-proxy.cjs`, "");
  git(base, "clone", "-q", "--bare", origin, `${root}/remote.git`);
  git(base, "clone", "-q", `${root}/remote.git`, `${root}/checkout`);
  for (const project of ["superchat", "superchatdev"]) {
    const release = `${root}/${project}/releases/${"0".repeat(40)}`;
    write(
      `${release}/.env`,
      `COMPOSE_PROJECT_NAME=${project}\nZK_BACKEND_INTERNAL_IP=172.29.1.11\nPOSTGRES_PASSWORD=${project}-secret\n`,
    );
    write(`${release}/.env-backend`, "CREDENTIALS_MASTER_KEY=master\n");
    write(`${release}/backup.sh`, 'mkdir -p "$1"\n');
    const linked = await bash("-c", `ln -s '${release}' '${root}/${project}/current'`);
    assert.equal(linked.status, 0, linked.output);
  }

  const read = (file) => {
    try {
      return fs.readFileSync(`${root}/${file}`, "utf8").trim();
    } catch {
      return null;
    }
  };
  const letter = (revision) =>
    Object.keys(revisions).find((key) => revisions[key] === revision) ?? revision;
  const run = (...args) =>
    bash(`${root}/bin/zapk.sh`, ...args.map((arg) => revisions[arg] ?? arg));
  return {
    root,
    env,
    read,
    run,
    write: (file, content) => write(`${root}/${file}`, content),
    async ok(...args) {
      const result = await run(...args);
      assert.equal(result.status, 0, `${args.join(" ")}\n${result.output}`);
      return result.output;
    },
    async refused(...args) {
      const result = await run(...args);
      assert.equal(result.status, 1, `${args.join(" ")}\n${result.output}`);
      return result.output;
    },
    async publish(...names) {
      for (const name of names) {
        await this.ok("deploy-dev", name);
        await this.ok("promote");
      }
    },
    branchAt: (name) =>
      git(`${root}/remote.git`, "update-ref", "refs/heads/dev", revisions[name]),
    live: (project) => letter(read(`fake/live.${project}`)),
    state: (file) => {
      const value = read(`state/${file}`);
      return value === null ? null : letter(value);
    },
    async current(project) {
      const { output } = await bash("-c", `readlink -f '${root}/${project}/current'`);
      return letter(path.posix.basename(output.trim()));
    },
    forgetCalls: () => write(`${fake}/calls`, ""),
    calls: () => read("fake/calls"),
    images: (repository) =>
      read("fake/images")
        .split("\n")
        .map((line) => line.split("\t")[1] ?? "")
        .filter((image) => image.startsWith(`${repository}:`))
        .map((image) => letter(image.split(":")[1]))
        .sort()
        .join(""),
  };
}

// Takes a lock from another process, as the poller or a publication would.
const hold = (t, file) =>
  new Promise((resolve) => {
    const holder = spawn("bash", ["-c", 'exec 7>"$1"; flock 7; echo held; read -r _', "hold", file]);
    t.after(() => holder.kill());
    holder.stdout.once("data", () => resolve(() => new Promise((done) => {
      holder.once("close", done);
      holder.stdin.end("\n");
    })));
  });

describe("zapk.sh rollback", { concurrency: true }, () => {
  it("takes production to the previous version without building or migrating", async () => {
    const vm = await server("previous");
    await vm.publish("A", "B");
    assert.equal(vm.live("superchat"), "B");
    assert.equal(vm.state("prod.prev"), "A");
    vm.forgetCalls();

    await vm.ok("rollback", "production");

    assert.equal(vm.live("superchat"), "A");
    assert.equal(await vm.current("superchat"), "A");
    assert.equal(vm.state("prod.rev"), "A");
    assert.equal(vm.live("superchatdev"), "B", "homologation is another environment");
    assert.doesNotMatch(vm.calls(), /^build|migrate|postgres redis/m);
  });

  it("does not go further back when the command is repeated, unless told where to", async () => {
    const vm = await server("repeated");
    await vm.publish("A", "B", "C");
    await vm.ok("rollback", "production", "--mesmo-assim");
    assert.equal(vm.live("superchat"), "B");

    const output = await vm.refused("rollback", "production");
    assert.match(output, /sem versao anterior registrada/);
    assert.match(output, new RegExp(`${revisions.A.slice(0, 8)}.*volta sem construir`));
    assert.equal(vm.live("superchat"), "B");

    await vm.ok("rollback", "production", revisions.A.slice(0, 8));
    assert.equal(vm.live("superchat"), "A");
    assert.equal((await vm.run("rollback", "production", "../../etc")).status, 1);
    assert.equal((await vm.run("rollback", "production", "abcdef0")).status, 1);
    assert.equal((await vm.run("rollback")).status, 2);
    assert.equal(vm.live("superchat"), "A");
  });

  it("carries the settings in use and keeps the ones the old release had", async () => {
    const vm = await server("settings");
    await vm.publish("A", "B");
    const release = (name) => `superchat/releases/${revisions[name]}`;
    vm.write(
      `${release("B")}/.env`,
      vm.read(`${release("B")}/.env`) + "\nZK_ROBOT_HOSTS=robot.example.com\n",
    );
    vm.write(`${release("B")}/.env-backend`, "CREDENTIALS_MASTER_KEY=rotated\n");

    await vm.ok("rollback", "production");

    const settings = vm.read(`${release("A")}/.env`);
    assert.match(settings, /^ZK_ROBOT_HOSTS=robot\.example\.com$/m);
    assert.match(settings, /^POSTGRES_PASSWORD=superchat-secret$/m);
    assert.match(settings, new RegExp(`^ZK_REVISION=${revisions.A}$`, "m"));
    assert.match(settings, new RegExp(`^ZK_BACKEND_IMAGE=id-zapk-backend:${revisions.A}$`, "m"));
    assert.match(settings, new RegExp(`^ZK_FRONTEND_IMAGE=id-zapk-frontend-prod:${revisions.A}$`, "m"));
    assert.equal(vm.read(`${release("A")}/.env-backend`), "CREDENTIALS_MASTER_KEY=rotated");
    assert.equal(vm.read(`${release("A")}/.env-backend.antes`), "CREDENTIALS_MASTER_KEY=master");
    assert.doesNotMatch(vm.read(`${release("A")}/.env.antes`), /ROBOT/);
  });

  it("keeps the poller from publishing the rejected version, and lets the next commit in", async () => {
    const vm = await server("poller");
    vm.branchAt("A");
    await vm.ok("poll");
    vm.branchAt("B");
    await vm.ok("poll");
    assert.equal(vm.live("superchatdev"), "B");

    await vm.ok("rollback", "development");
    assert.equal(vm.live("superchatdev"), "A");
    await vm.ok("poll");
    assert.equal(vm.live("superchatdev"), "A", "the rejected version came back by itself");

    vm.branchAt("D");
    await vm.ok("poll");
    assert.equal(vm.live("superchatdev"), "D");
    assert.equal(vm.state("dev.prev"), "A");
  });

  it("also holds back a commit that was already waiting when homologation went back", async () => {
    const vm = await server("waiting");
    await vm.ok("deploy-dev", "A");
    await vm.ok("deploy-dev", "B");
    vm.branchAt("D");
    await vm.ok("rollback", "development");
    await vm.ok("poll");
    assert.equal(vm.live("superchatdev"), "A");
  });

  it("stops when the update removed something from the database, until a person insists", async () => {
    const vm = await server("database");
    await vm.publish("B", "C");

    const output = await vm.refused("rollback", "production");
    assert.match(output, new RegExp(DROPS_TABLE));
    assert.match(output, /nada foi alterado/);
    assert.equal(vm.live("superchat"), "C");
    assert.equal(await vm.current("superchat"), "C");
    assert.equal(vm.state("prod.prev"), "B");

    await vm.ok("rollback", "production", "--mesmo-assim");
    assert.equal(vm.live("superchat"), "B");
  });

  it("returns to the last version that worked when a publication did not come up", async () => {
    const vm = await server("unfinished");
    await vm.publish("A", "B");
    await vm.ok("deploy-dev", "D");
    vm.write("fake/broken", revisions.D + "\n");

    const output = await vm.refused("promote");
    assert.match(output, /rollback production/);
    assert.equal(await vm.current("superchat"), "D");
    assert.equal(vm.state("prod.rev"), "B");

    await vm.ok("rollback", "production", "--mesmo-assim");
    assert.equal(vm.live("superchat"), "B", "went past the version that was working");
    assert.equal(await vm.current("superchat"), "B");
  });

  it("switches the current version back on when the old one does not come up", async () => {
    const vm = await server("both-ways");
    await vm.publish("A", "B");
    vm.write("fake/broken", revisions.A + "\n");

    assert.match(await vm.refused("rollback", "production"), /continua em/);
    assert.equal(vm.live("superchat"), "B");
    assert.equal(await vm.current("superchat"), "B");
    assert.equal(vm.state("prod.rev"), "B");
    assert.equal(vm.state("prod.prev"), "A");
  });

  it("cleans old images but never the current or the previous one of each environment", async () => {
    const vm = await server("cleanup");
    await vm.publish("A", "B");
    for (const name of ["C", "D", "E", "F"]) await vm.ok("deploy-dev", name);
    assert.equal(vm.images("zapk-backend"), "ABDEF");
    assert.equal(vm.images("zapk-frontend-prod"), "AB");
    vm.forgetCalls();
    await vm.ok("rollback", "production");
    assert.doesNotMatch(vm.calls(), /^build/m);
  });

  it("lists where each environment can go, and rebuilds an image that was deleted", async () => {
    const vm = await server("list");
    await vm.publish("A", "B");
    const line = (name, text) =>
      new RegExp(`^  ${revisions[name].slice(0, 8)}  \\S+ \\S+  ${text}$`, "m");
    let output = await vm.ok("versoes");
    assert.match(output, /^production \(superchat\.komunick\.com\)$/m);
    assert.match(output, /^development \(superchatdev\.komunick\.com\)$/m);
    assert.match(output, line("B", "no ar"));
    assert.match(output, line("A", "guardada, volta sem construir \\(anterior\\)"));

    vm.write(
      "fake/images",
      vm.read("fake/images").split("\n").filter((image) => !image.includes(`prod:${revisions.A}`)).join("\n") + "\n",
    );
    output = await vm.ok("versoes");
    assert.match(output, line("A", "imagem apagada, .* \\(anterior\\)"));
    vm.forgetCalls();
    await vm.ok("rollback", "production");
    assert.equal(vm.live("superchat"), "A");
    assert.match(vm.calls(), new RegExp(`^build .*zapk-frontend-prod:${revisions.A}`, "m"));
  });

  it("does not wait for a homologation build, and never runs along with another production change", {
    skip: hasFlock ? false : "flock is not available here",
  }, async (t) => {
    const vm = await server("locks");
    await vm.publish("A", "B");
    await hold(t, vm.env.ZAPK_LOCK);
    const release = await hold(t, vm.env.ZAPK_LOCK_PROD);
    assert.match(await vm.refused("rollback", "production"), /publicacao em andamento/);
    assert.equal(vm.live("superchat"), "B");
    await release();
    await vm.ok("rollback", "production");
    assert.equal(vm.live("superchat"), "A");
  });

  it("waits for the poller's short check, but not for a publication that is running", {
    skip: hasFlock ? false : "flock is not available here",
  }, async (t) => {
    const vm = await server("waits");
    await vm.publish("D");
    const duringTheCheck = async (...args) => {
      const release = await hold(t, vm.env.ZAPK_LOCK);
      setTimeout(release, 1500);
      await vm.ok(...args);
    };
    await duringTheCheck("deploy-dev", "E");
    assert.equal(vm.live("superchatdev"), "E");
    await duringTheCheck("promote");
    assert.equal(vm.live("superchat"), "E");
    await duringTheCheck("rollback", "development");
    assert.equal(vm.live("superchatdev"), "D");

    await hold(t, vm.env.ZAPK_LOCK);
    const outputs = await Promise.all([
      vm.refused("deploy-dev", "F"),
      vm.refused("promote"),
      vm.refused("rollback", "development", "E"),
      vm.ok("poll"),
    ]);
    for (const output of outputs.slice(0, 3)) assert.match(output, /em andamento/);
    assert.equal(outputs[3], "");
    assert.equal(vm.live("superchatdev"), "D");
    assert.equal(vm.live("superchat"), "E");
  });
});
