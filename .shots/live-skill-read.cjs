// Runs INSIDE the agent-sandbox container (copy to /app first): prints one owner skill from the
// encrypted skills blob.  node /app/live-skill-read.cjs <skill-name> [owner-login] [--write=<file>]
const D = require("better-sqlite3");
const crypto = require("node:crypto");
const fs = require("node:fs");
const [name, login = "HatriGt", ...flags] = process.argv.slice(2);
const key = process.env.SECRETS_KEY ? Buffer.from(process.env.SECRETS_KEY.trim(), /^[0-9a-f]{64}$/i.test(process.env.SECRETS_KEY.trim()) ? "hex" : "base64") : Buffer.from(fs.readFileSync("/app/data/secrets.key", "utf8").trim(), "hex");
const open = (sealed) => { const [v, iv, tag, ct] = sealed.split("."); const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")); d.setAuthTag(Buffer.from(tag, "base64url")); return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8"); };
const db = new D("/app/data/asb.sqlite", { readonly: true });
const user = db.prepare("select id, login from users where lower(login) = lower(?)").get(login);
if (!user) { console.error("no user " + login); process.exit(1); }
const rows = db.prepare("select owner_id, kind, updated_at from user_blobs where kind = 'skills'").all();
for (const r of rows) {
  let raw; try { raw = open(db.prepare("select data_enc from user_blobs where owner_id = ? and kind = ?").get(r.owner_id, r.kind).data_enc); } catch (e) { continue; }
  const store = JSON.parse(raw);
  const skills = Object.values(store.skills ?? {});
  const mine = r.owner_id === user.id;
  console.error(`owner ${r.owner_id}${mine ? " (" + login + ")" : ""}: ${skills.map((s) => s.name).join(", ")}`);
  const s = skills.find((x) => x.name === name);
  if (s && (mine || !flags.includes("--mine"))) {
    console.error(`--- ${name} from owner ${r.owner_id}: enabled=${s.enabled} source=${JSON.stringify(s.source ?? null)} files=${(s.files ?? []).map((f) => f.path).join(",")} updatedAt=${s.updatedAt} len=${s.content.length}`);
    const w = flags.find((f) => f.startsWith("--write="));
    if (w) fs.writeFileSync(w.slice(8), `---\nname: ${s.name}\ndescription: ${s.description}\n---\n${s.content}`);
    else console.log(s.content);
  }
}
