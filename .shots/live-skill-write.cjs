// Runs INSIDE the agent-sandbox container: replaces one skill's content (and description) in the
// encrypted skills blob of the named owners, keeping every other skill untouched.
//   node /app/live-skill-write.cjs <skill-name> <content-file> <description-file> <owner-key>[,<owner-key>...]
// Owner keys: a user login, "operator", or an org key ("org_…"). Backs each old blob up to
// /tmp/skills-<owner>-<ts>.json before writing.
const D = require("better-sqlite3");
const crypto = require("node:crypto");
const fs = require("node:fs");
const [name, contentFile, descFile, ownersArg] = process.argv.slice(2);
if (!name || !contentFile || !descFile || !ownersArg) { console.error("usage: <skill> <content-file> <description-file> <owners>"); process.exit(2); }
const key = process.env.SECRETS_KEY ? Buffer.from(process.env.SECRETS_KEY.trim(), /^[0-9a-f]{64}$/i.test(process.env.SECRETS_KEY.trim()) ? "hex" : "base64") : Buffer.from(fs.readFileSync("/app/data/secrets.key", "utf8").trim(), "hex");
const open = (sealed) => { const [v, iv, tag, ct] = sealed.split("."); const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")); d.setAuthTag(Buffer.from(tag, "base64url")); return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8"); };
const seal = (plain) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", key, iv); const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]); return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${ct.toString("base64url")}`; };
const db = new D("/app/data/asb.sqlite");
const content = fs.readFileSync(contentFile, "utf8").replace(/\r\n/g, "\n");
const description = fs.readFileSync(descFile, "utf8").replace(/\r\n/g, "\n").trim();
const now = Date.now();
for (const o of ownersArg.split(",")) {
  let ownerId = o;
  if (o !== "operator" && !o.startsWith("org_")) {
    const u = db.prepare("select id from users where lower(login) = lower(?)").get(o);
    if (!u) { console.error(`no user ${o}`); process.exit(1); }
    ownerId = u.id;
  }
  const row = db.prepare("select data_enc from user_blobs where owner_id = ? and kind = 'skills'").get(ownerId);
  if (!row) { console.error(`no skills blob for ${o}`); process.exit(1); }
  const raw = open(row.data_enc);
  fs.writeFileSync(`/tmp/skills-${o}-${now}.json`, raw);
  const store = JSON.parse(raw);
  const s = store.skills?.[name];
  if (!s) { console.error(`${o}: no skill ${name}`); process.exit(1); }
  const before = s.content.length;
  s.content = content;
  s.description = description;
  s.updatedAt = now;
  const json = JSON.stringify(store);
  db.prepare("update user_blobs set data_enc = ?, updated_at = ? where owner_id = ? and kind = 'skills'").run(seal(json), new Date(now).toISOString(), ownerId);
  console.log(`${o} (${ownerId}): ${name} ${before} → ${content.length} chars; backup /tmp/skills-${o}-${now}.json`);
}
