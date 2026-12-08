// Run a shell command on an Instabox host through the gateway, from inside the controller's
// container (the host row's SSH token lives there and never leaves it). The machine must be
// awake (the gateway refuses a suspended one): press Wake on the Fleet page or POST
// /hosts.json {action:"wake"} first.
//   docker cp .shots/live/ibx-ssh.cjs agent-sandbox:/app/ibx-ssh.cjs
//   docker exec agent-sandbox node /app/ibx-ssh.cjs <host-id> '<command>'
const Database = require("better-sqlite3");
const path = require("path");
const { execFileSync } = require("child_process");
const [hostId, cmd] = process.argv.slice(2);
if (!hostId || !cmd) throw new Error("usage: ibx-ssh.cjs <host-id> '<command>'");
const db = new Database(path.join(process.env.DATA_DIR || "/app/data", "asb.sqlite"), { readonly: true });
const row = db.prepare("select spec_json from hosts where id = ?").get(hostId);
if (!row) throw new Error(`no host ${hostId}`);
const spec = JSON.parse(row.spec_json);
const target = String(spec.ssh || "");
if (!/@ssh\.instabox\.sh$/.test(target)) throw new Error(`host ${hostId} is not an Instabox gateway target`);
const out = execFileSync("ssh", ["-p", "2222", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=20", "-o", "BatchMode=yes", target, cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
process.stdout.write(out);
