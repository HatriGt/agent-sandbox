#!/bin/sh
cd /tmp; export ASB_BROWSER_PORT=9336
B="node /usr/local/lib/asb/browser.cjs"
URL=$(node -e 'const f=require("/usr/local/lib/asb/figure-local.cjs");const fs=require("fs");process.stdout.write(f.renderUrl("http://127.0.0.1:8011/dashboard/render.html",fs.readFileSync("/tmp/clear-path.md","utf8"),"light",776))')
$B size 776 900 2 >/dev/null; $B goto "$URL" >/dev/null
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  $B eval "JSON.stringify({t:Math.round(performance.now()),edges:document.querySelectorAll('.react-flow__edge-path').length,nodes:document.querySelectorAll('.react-flow__node').length,shimmer:!!document.querySelector('.shimmer'),settled:document.documentElement.getAttribute('data-settled'),vp:(document.querySelector('.react-flow__viewport')||{}).getAttribute&&document.querySelector('.react-flow__viewport').getAttribute('style')})"
  sleep 1
done
$B quit >/dev/null
