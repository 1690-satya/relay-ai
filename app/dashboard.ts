import data from "./data.json";
type Result = typeof data.sample & { date?: string; live?: boolean };
type Step = Result["trace"][number];
type Score = {
  citations: boolean;
  service: string;
  expected: string;
  actual: string;
  ms: number;
};
const escapeText = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const h = escapeText;
const wait = (n: number) => new Promise((resolve) => setTimeout(resolve, n));
function local(service: string, logs: string): Result {
  const levels = ["INFO", "WARN", "ERROR", "CRITICAL"];
  const events = logs
    .split(/\r?\n/)
    .map((line, i) => {
      const code =
        line
          .toUpperCase()
          .match(/\b(INFO|WARN(?:ING)?|ERROR|CRITICAL|FATAL)\b/)?.[0] || "INFO";
      return {
        id: "E" + (i + 1),
        line: line.trim(),
        level:
          code === "FATAL" ? "CRITICAL" : code === "WARNING" ? "WARN" : code,
      };
    })
    .filter((e) => e.line);
  const stamp = /^(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d(?::\d\d)?/;
  if (events.every((e) => stamp.test(e.line)))
    events.sort((a, b) =>
      a.line.match(stamp)![0].localeCompare(b.line.match(stamp)![0]),
    );
  const severity =
    "P" + (4 - Math.max(...events.map((e) => levels.indexOf(e.level))));
  const hits = data.books
    .map(([name, terms, action]) => ({
      name: String(name),
      action: String(action),
      rows: events.filter((e) =>
        (terms as string[]).some((t) =>
          new RegExp("\\b" + t + "\\b", "i").test(e.line),
        ),
      ),
    }))
    .filter((b) => b.rows.length)
    .sort((a, b) => b.rows.length - a.rows.length)
    .slice(0, 3);
  const top = hits[0],
    valid =
      !!top &&
      hits[1]?.rows.length !== top.rows.length &&
      top.rows.every(
        (e) => !/\b(no|not|never|resolved|false|test|without)\b/i.test(e.line),
      );
  const refs = valid ? top.rows.map((e) => e.id) : [],
    hypothesis = valid ? top.name : "Unresolved";
  const details = [
    severity + " assigned",
    events.length + " events ordered",
    hits.length === 1 ? "1 runbook matched" : hits.length + " runbooks matched",
    top?.name || "Unresolved",
    valid ? refs.length + " citations accepted" : "Evidence insufficient",
    "Review steps prepared",
    "Report assembled",
  ];
  return {
    service,
    logs,
    events,
    severity,
    valid,
    hypothesis,
    refs,
    candidates: hits.map((b) => b.name),
    trace: data.roles.map((role, i) => ({ role, detail: details[i] })),
    action: valid
      ? top.action
      : "Collect correlated traces, recent changes and service metrics before recommending a fix.",
    summary:
      service +
      " · " +
      severity +
      " · " +
      events.length +
      " observations. " +
      (valid
        ? hypothesis +
          " is consistent with " +
          refs.join(", ") +
          ". Confirm causality before intervening."
        : "Insufficient evidence for a supported hypothesis."),
  };
}
export function mount(root: HTMLElement, offline = false) {
  let r: Result = data.sample,
    token = "",
    title = "Dispatch API latency",
    saved: Result[] = [];
  try {
    saved = JSON.parse(localStorage.getItem("relay1") || "[]");
  } catch {}
  const find = <T extends HTMLElement = HTMLElement>(id: string) =>
    root.querySelector<T>("#" + id)!;
  const button = (id: string, label: string, cls = "") =>
    '<button id="' + id + '" class="' + cls + '">' + label + "</button>";
  const on = (id: string, fn: () => void) => {
    find(id).onclick = fn;
  };
  function frame(tab: string, body: string) {
    root.innerHTML = `<header><strong><svg width="34" height="32" viewBox="0 0 34 32" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><path d="M2 17h5l4-11 6 20 5-17 4 8h6"/></svg>Relay</strong><nav>${["Investigation", "History", "Benchmarks"].map((t) => button(t, t, tab === t ? "sel" : "")).join("")}</nav><span class="mode">${offline ? "Offline demo" : r.live ? "Live AI" : "Credit-free demo"}</span></header><main>${body}</main>`;
    on("Investigation", home);
    on("History", historyPage);
    on("Benchmarks", benchmark);
  }
  function trace(steps: Step[]) {
    return data.roles
      .map(
        (role, i) =>
          `<div class="stage ${steps[i] ? "done" : i === steps.length ? "current" : ""}"><i>${steps[i] ? "✓" : i + 1}</i><div>${role}<small>${h(steps[i]?.detail || (i === steps.length ? "Running…" : "Queued"))}</small></div></div>`,
      )
      .join("");
  }
  function home() {
    const events = r.events
      .map(
        (e) =>
          `<div class="event ${r.refs.includes(e.id) ? "source" : ""}"><code>${h(e.id)}</code><b class="${e.level}">${e.level}</b><span>${h(e.line.replace(/\b(INFO|WARN(?:ING)?|ERROR|CRITICAL|FATAL)\b/i, ""))}</span></div>`,
      )
      .join("");
    frame(
      "Investigation",
      `<div class="top"><div><label>INCIDENT WORKSPACE &nbsp; / &nbsp; ${r.date ? new Date(r.date).toLocaleString() : "SAMPLE 01"}</label><h1>${h(title)}</h1></div><div class="actions">${button("report", "↓ &nbsp; Report")}${button("new", "+ &nbsp; New investigation", "primary")}</div></div>
 <div class="grid"><div><section class="finding"><div class="row"><label>LEADING HYPOTHESIS</label><em class="${r.valid ? "" : "amber"}">${r.valid ? "✓ Evidence matched" : "Review required"}</em></div><h2>${h(r.hypothesis)}</h2><p>${h(r.summary)}</p><div class="rule"></div><label>RECOMMENDED NEXT STEP</label><p>${h(r.action)}</p></section>
 <section><div class="row"><h3>Event timeline <code>${r.events.length}</code></h3>${button("filter", "Cited only · " + r.refs.length, "thin")}</div><div id="events">${events}</div></section></div>
 <aside><section><div class="row"><h3>Agent execution</h3><em>7 / 7</em></div><div class="track">${trace(r.trace)}</div>${button("rerun", "↻ &nbsp; Review & rerun", "wide")}</section><section><h3>Retrieved runbooks</h3>${r.candidates.map((c) => "<p>• &nbsp;" + h(c) + "</p>").join("") || "<p>No matches</p>"}</section></aside></div>`,
    );
    on("new", () => form(false));
    on("rerun", () => form(true));
    on("filter", () => {
      const active = find("events").classList.toggle("filtered");
      find("filter").textContent = active
        ? "Show all"
        : "Cited only · " + r.refs.length;
    });
    if (!r.refs.length) find<HTMLButtonElement>("filter").disabled = true;
    on("report", () => {
      const text = [
        "Relay incident report",
        r.live ? "AI assisted" : "Rule-based demo",
        r.date || "Sample",
        r.summary,
        "Next step",
        r.action,
        "Retrieved runbooks",
        ...r.candidates,
        "Evidence (* cited)",
        ...r.events.map(
          (e) => (r.refs.includes(e.id) ? "* " : "") + e.id + " " + e.line,
        ),
        "Execution",
        ...r.trace.map((t) => t.role + " — " + t.detail),
      ].join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      a.download = "Relay-report.txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  }
  function form(reuse: boolean) {
    frame(
      "Investigation",
      `<h1>New investigation</h1><section><form id="form">Sample scenario<select id="preset"><option value="">Custom logs</option>${data.cases.map(([t], i) => '<option value="' + i + '">' + t + "</option>").join("")}</select>Service<input id="service" required maxlength="80"><div class="row">Event log<input type="file" id="importLog" aria-label="Import a text log" accept=".txt,.log,text/plain"></div><textarea id="logs" rows="9" required maxlength="10000" placeholder="09:15 ERROR Pool timeout"></textarea>
 <p>Use synthetic or redacted data. Demo history stays in this browser when storage is available.</p>
 ${offline ? "" : `<details><summary>Live mode · optional</summary><p>Entering a token enables calls to the configured AI provider (charges may apply) and saves the logs to Supabase. Clear it to use demo mode.</p><input type="password" autocomplete="off" id="token" placeholder="Operator token"></details>`}
 <p id="msg"></p><div class="actions"><button class="primary">Run investigation →</button><button type="button" id="cancel">Cancel</button></div></form></section>`,
    );
    const service = find<HTMLInputElement>("service"),
      logs = find<HTMLTextAreaElement>("logs"),
      preset = find<HTMLSelectElement>("preset");
    const file = find<HTMLInputElement>("importLog");
    file.onchange = async () => {
      const item = file.files?.[0];
      if (!item) return;
      const warning = find("msg");
      if (item.size > 40000) {
        warning.textContent = "Choose a UTF-8 log under 40 KB.";
        return;
      }
      const content = await item.text();
      if (
        content.length > 10000 ||
        content.includes("\0") ||
        content.split("\n").length > 200
      ) {
        warning.textContent =
          "Choose plain text up to 10,000 characters and 200 lines.";
        return;
      }
      logs.value = content;
      warning.textContent =
        "Check the log for sensitive values before running.";
    };
    if (reuse) {
      service.value = r.service;
      logs.value = r.logs;
    }
    preset.onchange = () => {
      const c = preset.value ? data.cases[+preset.value] : null;
      service.value = c?.[1] || "";
      logs.value = c?.[2] || "";
    };
    on("cancel", home);
    find("form").onsubmit = (e) => {
      e.preventDefault();
      if (
        !logs.value.trim() ||
        !service.value.trim() ||
        logs.value.split("\n").length > 200
      ) {
        find("msg").textContent = "Enter a service and 1–200 lines.";
        return;
      }
      token = offline ? "" : find<HTMLInputElement>("token").value;
      run(service.value.trim(), logs.value);
    };
  }
  async function run(service: string, logs: string) {
    const steps: Step[] = [];
    root.innerHTML =
      '<main class="running"><label>' +
      (offline
        ? "OFFLINE DEMO · STEP REPLAY"
        : token
          ? "LIVE · AI"
          : "DEMO · FASTAPI") +
      "</label><h1>Investigating " +
      h(service) +
      '</h1><section id="trace">' +
      trace([]) +
      "</section></main>";
    const add = async (step: Step) => {
      steps.push(step);
      find("trace").innerHTML = trace(steps);
      await wait(offline ? 310 : 170);
    };
    try {
      let result: Result | undefined;
      if (offline) {
        result = local(service, logs);
        for (const step of result.trace) await add(step);
      } else {
        const res = await fetch("/api", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ service, logs, live: !!token }),
        });
        if (!res.ok)
          throw Error(
            "API " +
              res.status +
              " · Check the service, input and operator access.",
          );
        const reader = res
          .body!.pipeThrough(new TextDecoderStream())
          .getReader();
        let buffer = "";
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += chunk.value;
          const lines = buffer.split("\n");
          buffer = lines.pop()!;
          for (const line of lines) {
            const event = JSON.parse(line);
            if (event.error) throw Error(event.error);
            if (event.step) await add(event.step);
            if (event.result) result = event.result;
          }
        }
      }
      if (!result) throw Error("Incomplete stream");
      r = { ...result, date: new Date().toISOString(), live: !!token };
      title = service;
      if (!token) {
        saved = [r, ...saved].slice(0, 20);
        try {
          localStorage.setItem("relay1", JSON.stringify(saved));
        } catch {}
      }
      home();
    } catch (err) {
      find("trace").innerHTML =
        "<p>" + h(String(err)) + "</p>" + button("back", "Back");
      on("back", home);
    }
  }
  function historyPage() {
    frame(
      "History",
      '<h1>Investigation history</h1><section><div class="row"><h3>Browser demos</h3>' +
        button("clear", "Clear demos") +
        '</div><div id="list"></div></section>' +
        (offline
          ? ""
          : '<section><h3>Private history</h3><input id="key" type="password" placeholder="Operator token">' +
            button("load", "Load live runs") +
            '<div id="remote"></div></section>'),
    );
    function rows(id: string, items: Result[]) {
      find(id).innerHTML =
        items
          .map((x, i) =>
            button(
              id + i,
              h(x.service) +
                " · " +
                h(x.hypothesis) +
                "<small>" +
                new Date(x.date!).toLocaleString() +
                "</small>",
              "wide",
            ),
          )
          .join("") || "<p>No investigations yet.</p>";
      items.forEach((x, i) =>
        on(id + i, () => {
          r = x;
          title = x.service;
          home();
        }),
      );
    }
    rows("list", saved);
    on("clear", () => {
      if (confirm("Remove all demo history?")) {
        saved = [];
        try {
          localStorage.removeItem("relay1");
        } catch {}
        historyPage();
      }
    });
    if (!offline)
      on("load", async () => {
        try {
          const res = await fetch("/api?op=history", {
            headers: {
              Authorization: "Bearer " + find<HTMLInputElement>("key").value,
            },
            cache: "no-store",
          });
          if (!res.ok) throw Error();
          rows("remote", await res.json());
        } catch {
          find("remote").textContent =
            "Check operator access and server configuration.";
        }
      });
  }
  async function benchmark() {
    frame(
      "Benchmarks",
      '<h1>Benchmarks</h1><section id="scores">Running…</section>',
    );
    const out = find("scores");
    try {
      const rows: Score[] = offline
        ? data.suite.map((row) => {
            const [service, logs, expected, refs] = row as [
              string,
              string,
              string,
              string[],
            ];
            const start = performance.now(),
              result = local(service, logs);
            return {
              service,
              expected,
              actual: result.hypothesis,
              citations: JSON.stringify(result.refs) === JSON.stringify(refs),
              ms: performance.now() - start,
            };
          })
        : await fetch("/api?op=benchmark", { cache: "no-store" }).then((res) =>
            res.json(),
          );
      out.innerHTML =
        "<h2>" +
        rows.filter((x) => x.expected === x.actual).length +
        " / " +
        rows.length +
        " exact matches</h2><p>" +
        rows.filter((x) => x.citations).length +
        " / " +
        rows.length +
        " citation sets correct · " +
        rows.filter(
          (x) => x.expected === "Unresolved" && x.actual === "Unresolved",
        ).length +
        " / " +
        rows.filter((x) => x.expected === "Unresolved").length +
        " inconclusive cases correctly withheld</p><p>Synthetic demo regression cases · " +
        (offline ? "browser" : "server") +
        " processing time. This does not measure live model performance.</p>" +
        rows
          .map(
            (x) =>
              '<div class="row score"><div>' +
              h(x.service) +
              "<small>Expected " +
              h(x.expected) +
              " · Got " +
              h(x.actual) +
              (x.citations ? " · Citations OK" : " · Citation mismatch") +
              "</small></div><code>" +
              x.ms.toFixed(2) +
              " ms</code></div>",
          )
          .join("") +
        button("again", "Run again");
      on("again", benchmark);
    } catch {
      out.textContent = "Benchmark service unavailable.";
    }
  }
  home();
}
