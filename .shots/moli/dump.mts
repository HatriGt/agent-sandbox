import { BROWSER_DAEMON_SRC } from "../../src/browser-daemon.ts";
import { figureToolSrc } from "../../src/figure-tool.ts";
import fs from "node:fs";
fs.writeFileSync(".shots/moli/browser.cjs", BROWSER_DAEMON_SRC);
fs.writeFileSync(".shots/moli/figure.cjs", figureToolSrc("https://agent-sandbox.ajeethkumar.dev"));
console.log("dumped", BROWSER_DAEMON_SRC.length, figureToolSrc("x").length);
