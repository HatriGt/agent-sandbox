// Runs INSIDE the agent-sandbox container: which encrypted blobs mention a string, with context.
//   node /app/live-blob-grep.cjs <needle> [context-chars]
const D = require("better-sqlite3");
const crypto = require("node:crypto");
const fs = require("node:fs");
const [needle, ctxArg] = process.argv.slice(2);
const ctxN = Number(ctxArg ?? 400);
const key = process.env.SECRETS_KEY ? Buffer.from(process.env.SECRETS_KEY.trim(), /^[0-9a-f]{64}$/i.test(process.env.SECRETS_KEY.trim()) ? "hex" : "base64") : Buffer.from(fs.readFileSync("/app/data/secrets.key", "utf8").trim(), "hex");
const open = (sealed) => { const [v, iv, tag, ct] = sealed.split("."); const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")); d.setAuthTag(Buffer.from(tag, "base64url")); return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8"); };
const db = new D("/app/data/asb.sqlite", { readonly: true });
const logins = Object.fromEntries(db.prepare("select id, login from users").all().map((u) => [u.id, u.login]));
for (const r of db.prepare("select owner_id, kind, data_enc from user_blobs").all()) {
  let raw; try { raw = open(r.data_enc); } catch { continue; }
  let i = raw.indexOf(needle);
  if (i < 0) continue;
  console.log(`== ${r.owner_id} (${logins[r.owner_id] ?? "-"}) kind=${r.kind} len=${raw.length} hits=${raw.split(needle).length - 1}`);
  console.log(raw.slice(Math.max(0, i - ctxN), i + ctxN).replace(/\\n/g, "\n"));
}
