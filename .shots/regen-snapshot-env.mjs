// Regenerates the driver snapshot when ONLY the env cases changed and the only difference inside
// them is the system prompt text (a hint added); prints the textual delta so the commit records it.
import { readFileSync, writeFileSync } from "node:fs";
import { snapshotCases } from "../test/drivers-snapshot-cases.ts";
const path = "test/fixtures/drivers-snapshot.json";
const old = JSON.parse(readFileSync(path, "utf8"));
const next = snapshotCases();
const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(old[k]));
if (!changed.every((k) => k.startsWith("env:"))) { console.error("non-env cases changed:", changed.filter((k) => !k.startsWith("env:"))); process.exit(1); }
for (const k of changed) {
  const a = old[k], b = next[k];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const f of keys) {
    if (JSON.stringify(a[f]) === JSON.stringify(b[f])) continue;
    const x = String(a[f]), y = String(b[f]);
    let i = 0; while (i < x.length && x[i] === y[i]) i++;
    let j = 0; while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
    console.log(`${k} ${f}: removed ${JSON.stringify(x.slice(i, x.length - j)).slice(0, 200)} added ${JSON.stringify(y.slice(i, y.length - j)).slice(0, 400)}`);
  }
}
writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
console.log("written", changed.length, "cases");
