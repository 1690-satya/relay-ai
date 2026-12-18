import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const read = (p) => fs.readFileSync("app/" + p, "utf8");
const js = stripTypeScriptTypes(
  read("dashboard.ts")
    .replace(/^import .*$/m, "const data=" + read("data.json"))
    .replace("export function mount", "function mount"),
);
fs.writeFileSync(
  "Relay.html",
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relay · Incident intelligence</title><style>' +
    read("globals.css").replace('@import "tailwindcss";', "") +
    '</style><div id="root"></div><script>' +
    js.replace(/[ \t]+$/gm, "") +
    ';mount(document.getElementById("root"),true)</script></html>',
);
