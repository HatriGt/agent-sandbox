#!/bin/sh
# probe2.sh: dark render, then three variants shot in turn
cd /tmp; export ASB_BROWSER_PORT=9336
B="node /usr/local/lib/asb/browser.cjs"
URL=$(node -e 'const f=require("/usr/local/lib/asb/figure-local.cjs");const fs=require("fs");process.stdout.write(f.renderUrl("http://127.0.0.1:8011/dashboard/render.html",fs.readFileSync("/tmp/clear-path.md","utf8"),"dark",776))')
$B size 776 1400 2 >/dev/null; $B goto "$URL" >/dev/null; $B wait "html[data-ready]" 45 >/dev/null
$B eval "(function(){var e=document.querySelector('.react-flow__edges');return JSON.stringify({tag:e.tagName,w:e.getAttribute('width'),h:e.getAttribute('height'),style:e.getAttribute('style'),cls:e.getAttribute('class'),outer:e.outerHTML.slice(0,400),parentTag:e.parentElement.tagName,parentCls:e.parentElement.className})})()"
# a: original layer shown again, overlay removed
$B eval "(function(){var f=document.querySelector('.react-flow');var o=f.querySelector(':scope > svg');o.remove();var e=f.querySelector('.react-flow__edges');e.style.display='';return 'a'})()" >/dev/null
$B shot /tmp/pa.png >/dev/null
# b: original layer hidden, overlay rebuilt via innerHTML with xmlns + viewBox
$B eval "(function(){var f=document.querySelector('.react-flow');var e=f.querySelector('.react-flow__edges');var vp=f.querySelector('.react-flow__viewport');var m=getComputedStyle(vp).transform;var r=f.getBoundingClientRect();var paths='';e.querySelectorAll('path.react-flow__edge-path').forEach(function(p){paths+='<path d=\"'+p.getAttribute('d')+'\" fill=\"none\" stroke=\"rgb(161,161,161)\" stroke-width=\"1.5\"/>'});e.style.display='none';var html='<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"'+Math.round(r.width)+'\" height=\"'+Math.round(r.height)+'\" viewBox=\"0 0 '+Math.round(r.width)+' '+Math.round(r.height)+'\" style=\"position:absolute;left:0;top:0;pointer-events:none\"><g transform=\"'+m+'\">'+paths+'</g></svg>';var d=document.createElement('div');d.innerHTML=html;f.appendChild(d.firstChild);return 'b '+paths.length})()"
$B shot /tmp/pb.png >/dev/null
$B quit >/dev/null
