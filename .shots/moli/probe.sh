#!/bin/sh
# probe.sh <scheme>: open the local render page in Moli and print the overlay's state
cd /tmp; export ASB_BROWSER_PORT=9336
B="node /usr/local/lib/asb/browser.cjs"
URL=$(node -e 'const f=require("/usr/local/lib/asb/figure-local.cjs");const fs=require("fs");process.stdout.write(f.renderUrl("http://127.0.0.1:8011/dashboard/render.html",fs.readFileSync("/tmp/clear-path.md","utf8"),process.argv[1],776))' "$1")
$B size 776 900 2 >/dev/null; $B goto "$URL" >/dev/null; $B wait "html[data-ready]" 45 >/dev/null
$B eval "$(cat /tmp/probe.js)"
$B quit >/dev/null
