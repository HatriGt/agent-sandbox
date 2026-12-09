// Static server for the render page: node serve.cjs <dir> <port>
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const [dir, port, prefix] = [process.argv[2] || ".", Number(process.argv[3] || 8000), process.argv[4] || ""];
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".md": "text/markdown", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".json": "application/json" };
http.createServer((req, res) => {
  let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (prefix && u.startsWith(prefix)) u = u.slice(prefix.length);
  const p = path.join(dir, u);
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end("no"); return; }
    res.writeHead(200, { "content-type": mime[path.extname(p)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(port, "127.0.0.1", () => console.log("serving", dir, "on", port));
