import { figureToolSrc } from "../../src/figure-tool.ts";
import fs from "node:fs";
fs.writeFileSync(".shots/moli/figure-local.cjs", figureToolSrc("http://127.0.0.1:8011"));
