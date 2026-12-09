#!/bin/sh
cd /tmp; export ASB_BROWSER_PORT=9336
B="node /usr/local/lib/asb/browser.cjs"
URL=$(node -e 'const f=require("/usr/local/lib/asb/figure-local.cjs");const fs=require("fs");process.stdout.write(f.renderUrl("http://127.0.0.1:8011/dashboard/render.html",fs.readFileSync("/tmp/clear-path.md","utf8"),"light",776))')
E="JSON.stringify({t:Math.round(performance.now()),edges:document.querySelectorAll('.react-flow__edge-path').length,settled:document.documentElement.getAttribute('data-settled'),vp:document.querySelector('.react-flow__viewport').getAttribute('style')})"
$B size 776 900 2 >/dev/null; $B goto "$URL" >/dev/null
$B wait "html[data-nope]" 4 2>/dev/null; echo "after 4s of wait frames:"; $B eval "$E"
$B shot /tmp/p5a.png >/dev/null; echo "after a full shot:"; $B eval "$E"
$B wait "html[data-ready]" 20 >/dev/null; echo "after ready:"; $B eval "$E"
$B quit >/dev/null
