import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const script = fs
  .readFileSync("Relay.html", "utf8")
  .split("<script>")[1]
  .split("</script>")[0];
const elements = {},
  root = {
    querySelector(id) {
      return (elements[id] ??= {setAttribute(){},dataset:{}});
    },
  };
let download;
const context = {
  document: {
    getElementById: () => root,
    createElement: () => ({
      click() {
        download = this.href;
      },
    }),
  },
  URL,
  Blob,
  performance,
  setTimeout: (fn, n) => n < 2000 && fn(),
};
vm.runInNewContext(script, context);
assert.match(root.innerHTML, /Start guided demo/);
elements["#Investigation"].onclick();
assert.match(root.innerHTML, /Database pool exhaustion/);
elements["#report"].onclick();
assert.match(await (await fetch(download)).text(), /\* E4/);
elements["#Benchmarks"].onclick();
assert.match(elements["#scores"].innerHTML, /12 \/ 12/);
elements["#Investigation"].onclick();
elements["#new"].onclick();
elements["#service"].value = "<img>";
elements["#logs"].value = "09:12 ERROR Certificate expired";
elements["#form"].onsubmit({ preventDefault() {} });
await new Promise((resolve) => setImmediate(resolve));
assert.match(root.innerHTML, /Certificate expiry/);
assert.match(root.innerHTML, /&lt;img&gt;/);
elements["#History"].onclick();
assert.match(elements["#list"].innerHTML, /Certificate expiry/);
console.log("Offline logic and report checks passed");
