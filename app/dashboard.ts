import data from "./data.json";
type Passage = { id: string; text: string; name: string };
type Turn = {
  question: string;
  answer: string;
  citations: string[];
  sources: Record<string, string>;
};
type Step = {
  role: string;
  detail: string;
  ms?: number;
  usage?: {
    model: string;
    input: number;
    output: number;
    calls: number;
    missing: boolean;
  };
};
type Alternative = {
  name: string;
  hits: string[];
  excluded: string[];
  check: string;
};
type Result = Omit<typeof data.sample, "trace" | "alternatives"> & {
  date?: string;
  live?: boolean;
  trace: Step[];
  alternatives?: Alternative[];
  passages?: Passage[];
};
function compare(events: Result["events"]): Alternative[] {
  return data.books
    .map(([name, terms, check]) => {
      const hits: string[] = [],
        excluded: string[] = [];
      for (const e of events) {
        if (
          (terms as string[]).some((t) =>
            new RegExp("\\b" + t + "\\b", "i").test(e.line),
          )
        ) {
          (/\b(no|not|never|resolved|false|test|without)\b/i.test(e.line)
            ? excluded
            : hits
          ).push(e.id);
        }
      }
      return { name: String(name), check: String(check), hits, excluded };
    })
    .sort((a, b) => b.hits.length - a.hits.length);
}
function chunks(name: string, content: string, offset: number) {
  const result: Passage[] = [];
  for (const paragraph of content.replaceAll("\r", "").split(/\n\s*\n/)) {
    let rest = paragraph.trim();
    while (rest) {
      let size = rest.length > 780 ? rest.lastIndexOf(" ", 780) : rest.length;
      if (size < 380 && rest.length > 780) size = 780;
      result.push({
        id: "D" + (offset + result.length + 1),
        name,
        text: rest.slice(0, size),
      });
      rest = rest.slice(size).trim();
    }
  }
  return result;
}
function retrieveDocs(docs: Passage[], query: string, live = false) {
  const terms = (text: string) =>
    new Set(
      (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(
        (w) =>
          ![
            "the",
            "and",
            "this",
            "are",
            "for",
            "when",
            "what",
            "which",
            "how",
            "that",
            "should",
            "can",
            "with",
            "from",
            "our",
            "why",
            "was",
            "about",
            "does",
            "have",
          ].includes(w),
      ),
    );
  const q = terms(query),
    words = docs.map((d) => terms(d.text)),
    freq = new Map<string, number>();
  words.forEach((set) =>
    set.forEach((word) => freq.set(word, (freq.get(word) || 0) + 1)),
  );
  const scores = words.map((set, i) => ({
    doc: docs[i],
    score:
      [...set].reduce(
        (sum, w) =>
          sum + (q.has(w) ? Math.log(1 + docs.length / (freq.get(w) || 1)) : 0),
        0,
      ) / Math.sqrt(8 + set.size),
  }));
  return scores
    .filter((x) => x.score > 0 || live)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.doc);
}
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
  const alternatives = compare(events).filter(
    (a) => a.hits.length || a.excluded.length,
  );
  const hits = alternatives.slice(0, 3),
    top = hits[0];
  const valid =
    !!top?.hits.length &&
    !top.excluded.length &&
    hits[1]?.hits.length !== top.hits.length;
  const refs = valid ? top.hits : [],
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
    alternatives,
    events,
    severity,
    valid,
    hypothesis,
    refs,
    candidates: hits.map((b) => b.name),
    trace: data.roles.map((role, i) => ({ role, detail: details[i] })),
    action: valid
      ? top.check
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
  const icons: Record<string, string> = {
    plus: "M12 5v14M5 12h14",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
    repeat: "M4 11a8 8 0 1 1 2 6M4 5v6h6",
    check: "m5 12 5 5L20 6",
    arrow: "M4 12h15m-6-6 6 6-6 6",
    book: "M5 19V5q0-2 2-2h12v18H7a2 2 0 0 1 0-4h12M9 8h6",
    pin: "M6 4h12v17l-6-4-6 4z",
  };
  const icon = (key: string) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="' +
    icons[key] +
    '"/></svg>';
  let ready = false;
  let navigating = false;
  function frame(tab: string, body: string, route = tab) {
    if (typeof window !== "undefined" && !offline) {
      const key = route.toLowerCase().replace(" ", "-");
      if (ready && !navigating && window.location.hash !== "#" + key)
        window.history.pushState(
          null,
          "",
          window.location.pathname + "#" + key,
        );
      document.title =
        (tab === "Start" ? "Incident investigation" : tab) + " · Relay";
    }
    root.innerHTML = `<header><div class="bar"><button id="brand" aria-label="Relay home"><strong><svg aria-hidden="true" width="35" height="34" viewBox="0 0 35 34"><path fill="#e3522d" d="M0 27 10 7h6L6 27zm10 0L20 7h6L16 27zm10 0L30 7h5L25 27z"/></svg>Relay</strong></button><nav>${["Start", "Investigation", "Run lab", "History", "Benchmarks"].map((t) => button(t === "Run lab" ? "lab" : t, t === "Start" ? "Overview" : t === "Investigation" ? "Case" : t, tab === t ? "sel" : "")).join("")}</nav><span class="mode">${offline ? "Offline demo" : r.live && !["Guide", "Start"].includes(tab) ? "Live AI" : "Demo mode"}</span>${button("new", icon("plus") + "New investigation", "primary")}</div></header><main>${body}</main>`;
    if (typeof window !== "undefined") window.scrollTo(0, 0);
    on("brand", startPage);
    on("Start", startPage);
    on("new", () => form(false));
    on("Investigation", home);
    on("History", historyPage);
    on("lab", lab);
    on("Benchmarks", benchmark);
  }
  function trace(steps: Step[]) {
    return data.roles
      .map(
        (role, i) =>
          `<div class="stage ${steps[i] ? "done" : i === steps.length ? "current" : ""}"><i>${steps[i] ? icon("check") : i + 1}</i><div>${role}<small>${h(steps[i]?.detail || (i === steps.length ? "Running…" : "Queued"))}</small></div></div>`,
      )
      .join("");
  }
  function chart() {
    const levels = ["INFO", "WARN", "ERROR", "CRITICAL"];
    const points = r.events.map((e, i) => ({
      x: r.events.length === 1 ? 226 : 67 + (336 * i) / (r.events.length - 1),
      y: 122 - levels.indexOf(e.level) * 34,
      e,
    }));
    const path = points
      .map(({ x, y }, i) => (i ? "L" : "M") + x + " " + y)
      .join(" ");
    const xs = points.filter(
      (_, i) =>
        i === 0 ||
        i === points.length - 1 ||
        (i % Math.ceil(points.length / 7) === 0 &&
          points.length - 1 - i >= points.length / 14),
    );
    return `<figure><figcaption>Severity by event <span>${points.length} events</span></figcaption>
      <svg role="img" aria-label="Log severity in timeline order" viewBox="0 0 424 159" width="100%">
      <defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="5" height="5" patternTransform="rotate(28)"><path d="M0 0V5" stroke="#ff9560" stroke-width="2" opacity=".36"/></pattern></defs>
      ${levels.map((l, i) => `<text x="0" y="${126 - i * 34}">${l}</text><path d="M67 ${122 - i * 34}h336" stroke="#49605e" stroke-dasharray="3 4"/>`).join("")}
      <path d="${path} L${points.at(-1)!.x} 130 H${points[0].x}Z" fill="url(#hatch)"/>
      <path d="${path}" fill="none" stroke="#ff9662" stroke-width="2.3"/>
      ${points.map(({ x, y, e }) => `<circle cx="${x}" cy="${y}" r="${points.length > 35 ? 2 : 4.5}" stroke="#152e2d" stroke-width="1.6" fill="#ffac74"><title>${h(e.line)}</title></circle>`).join("")}
      ${xs.map(({ x, e }) => `<text text-anchor="middle" x="${x}" y="151">${h(e.id)}</text>`).join("")}</svg></figure>`;
  }
  let selectedSample = 0;
  function startPage() {
    const notes = [
      "Dispatch went down seven minutes after a release. Is there enough evidence to roll it back?",
      "The radio bridge stopped accepting connections. Look for the first error that explains why.",
      "Vehicles are still sending updates, but their positions are going stale. Where are the delays?",
      "A monitor reports lost packets. Can two log lines tell us what caused the loss?",
      "An upstream service rejected a request just before the database errors began. Which problem has more evidence?",
    ];
    const samples = data.cases.map(([name, service, logs], index) => {
      const result = local(service, logs);
      const start = logs.slice(0, 5);
      const colors = ["#92a4a4", "#c38a36", "#d75e38", "#a52f20"];
      const bars = result.events
        .map((e, i) => {
          const level = ["INFO", "WARN", "ERROR", "CRITICAL"].indexOf(e.level);
          const height = 5 + level * 6;
          return `<rect x="${i * 8}" y="${25 - height}" width="5" height="${height}" rx="1" fill="${colors[level]}"/>`;
        })
        .join("");
      return {
        name,
        service,
        logs,
        start,
        result,
        html: `<button class="sampleItem" id="sample${index}" aria-pressed="${index === selectedSample}"><span><strong>${h(name)}</strong><small>${start} &nbsp; / &nbsp; ${h(service)}</small></span><svg viewBox="0 0 56 26" width="56" height="26" aria-hidden="true">${bars}</svg></button>`,
      };
    });
    frame(
      "Start",
      `<div class="welcome">
      <div class="deskTop"><div><h1>Incident desk</h1><p>Pick a sample or start a new investigation. Relay checks the logs and shows which events support a possible cause.</p></div>
      <div class="tourLink">${button("tour", "Start guided demo " + icon("arrow"), "primary")}<small>2 minutes · No account needed</small></div></div>
      <div class="desk">
        <div class="inbox"><div class="deskLabel">Sample incidents <span>${samples.length}</span></div>
          <select id="mobileSample" aria-label="Choose a sample incident">${samples.map((s, i) => `<option value="${i}" ${i === selectedSample ? "selected" : ""}>${h(s.name)}</option>`).join("")}</select>
          ${samples.map((s) => s.html).join("")}
        </div>
        <div class="logPane"><div id="preview" aria-live="polite"></div>
        <div class="deskFoot"><small>Fictional logs · Rule-based demo</small>${button("openCase", "Investigate sample " + icon("arrow"), "primary")}</div></div>
      </div>
      <div class="shortGuide"><div><h2>Case tools</h2><p>Current case &nbsp;·&nbsp; ${h(title)}</p></div>
      <div class="toolIndex">${[
        ["openEvidence", "Evidence", "Find the lines behind a diagnosis."],
        ["openDocs", "Documents", "Ask a question about a response guide."],
        ["openLab", "Run lab", "Remove evidence or test a handoff approval."],
        [
          "openBench",
          "Benchmarks",
          "Check the demo rules against 12 known cases.",
        ],
      ]
        .map(
          ([id, name, description]) =>
            `<button id="${id}"><strong>${name}</strong><span>${description}</span>${icon("arrow")}</button>`,
        )
        .join("")}</div></div>
    <div class="faq"><h2>Common questions</h2>
    <div><details><summary>How does the free demo work?</summary><p>Seven stages sort the logs, match known symptoms, check the evidence and prepare a report. The demo uses fixed rules and keyword search. Live mode adds a language model and semantic search. It requires an operator token and may use paid credits.</p></details>
    <details><summary>Can I try my own logs?</summary><p>Choose New investigation. Pick a sample or enter a service name and paste one event per line. Use fictional or redacted data. Demo runs can be saved in your browser. Live runs send data to external providers and store the investigation in Supabase.</p></details>
    <details><summary>Does Relay fix the outage?</summary><p>Relay suggests what to check next. It cannot restart a service or change a database. The approval exercise in Run lab only controls a local handoff download.</p></details></div></div>
    <footer><span>Relay · Incident investigation</span><a href="https://github.com/1690-satya/relay-ai" target="_blank" rel="noopener">View source on GitHub ↗</a></footer>
    </div>`,
    );
    on("tour", () => walkthrough());
    function preview(index: number) {
      selectedSample = index;
      find<HTMLSelectElement>("mobileSample").value = String(index);
      samples.forEach((_, i) =>
        find("sample" + i).setAttribute("aria-pressed", String(i === index)),
      );
      const { result, service } = samples[index];
      const rows = result.events
        .map((e) => {
          const [time, level, ...line] = e.line.split(" ");
          return `<div class="logLine"><time>${h(time)}</time><span class="level${h(level)}">${h(level)}</span><span>${h(line.join(" "))}</span></div>`;
        })
        .join("");
      find("preview").innerHTML =
        `<div class="deskLabel">${h(service)}<span>${result.events.length} events</span></div>
        <p>${notes[index]}</p><div class="rawLog">${rows}</div>`;
    }
    samples.forEach((_, i) => on("sample" + i, () => preview(i)));
    find<HTMLSelectElement>("mobileSample").onchange = () =>
      preview(Number(find<HTMLSelectElement>("mobileSample").value));
    preview(selectedSample);
    on("openCase", () => {
      const { service, logs } = samples[selectedSample];
      token = "";
      run(service, logs);
    });

    on("openBench", benchmark);
    on("openLab", lab);
    on("openEvidence", () => {
      home();
      find("tabEvidence").click();
      if (r.refs.length) find("filter").click();
      find("tabEvidence").scrollIntoView({ block: "start" });
    });
    on("openDocs", () => {
      home();
      find("tabDocuments").click();
      find("tabDocuments").scrollIntoView({ block: "start" });
    });
  }

  function walkthrough(initial = 0) {
    let page = initial;
    const sample = data.sample;
    const selected = new Set(sample.events.map((e) => e.id));
    const sections = ["Alert", "Evidence", "Test", "Report"];
    const steps = [
      [
        "Did the new release cause the outage?",
        "A dispatch service sends jobs to field teams. At 09:19 it stops responding. A release went out at 09:12. Before rolling it back, check what happened in those seven minutes.",
        "Find the clues",
      ],
      [
        "What do the logs actually show?",
        "A connection pool lets requests share a limited number of database connections. When all are busy, new requests have to wait. Two log entries tell us that happened here.",
        "Test the finding",
      ],
      [
        "What if those clues were missing?",
        "Remove E4 and E5. Watch the diagnosis change while the outage remains critical. Restore the lines to see why the evidence matters.",
        "Read the report",
      ],
      [
        "What should the next engineer know?",
        "The logs show that the connection pool filled up. They don’t tell us why. Share the report or open the case to check the timeline and compare other explanations.",
        "Open this case",
      ],
    ];
    function draw() {
      const [heading, intro, next] = steps[page];
      const result = local(
        sample.service,
        sample.events.map((e) => (selected.has(e.id) ? e.line : "")).join("\n"),
      );
      const both = sample.refs.every((id) => !selected.has(id));
      const lines = (ids: string[]) =>
        sample.events
          .filter((e) => ids.includes(e.id))
          .map(
            (e) =>
              `<div class="lessonLine"><code>${e.id}</code><span>${h(e.line)}</span></div>`,
          )
          .join("");
      const body = [
        `<h3>Two events, seven minutes apart</h3>${lines(["E1", "E6"])}<p>These lines establish the order of events. We need to look between them to understand what failed.</p>`,
        `<h3>Two clues about the database</h3>${lines(["E4", "E5"])}<p><b>E4</b> shows a request waited five seconds. <b>E5</b> says the service ran out of available connections. Neither line tells us why the pool filled up.</p>`,
        `<h3>Include these observations</h3><div class="choices">${sample.events
          .filter((e) => sample.refs.includes(e.id))
          .map(
            (e) =>
              `<label class="pick"><input id="pick${e.id}" type="checkbox" ${selected.has(e.id) ? "checked" : ""}><code>${e.id}</code><span>${h(e.line)}</span></label>`,
          )
          .join(
            "",
          )}</div><div class="actions">${button("omit", "Remove E4 + E5", both ? "" : "primary")}${button("reset", "Restore all", both ? "primary" : "")}</div><div id="verdict" role="status"><label>P1 · Critical outage</label><h2>${h(result.hypothesis)}</h2><p>${result.valid ? "Evidence from " + result.refs.join(" and ") + " supports a pool problem." : "E6 still shows the API is down. Without the two database errors, Relay can’t identify a cause."}</p></div>`,
        `<label>Dispatch gateway · Original seven events</label><h2>${h(sample.hypothesis)}</h2><p><b>Impact</b> · Dispatch was unavailable in zone B.</p><p><b>Evidence</b> · E4 and E5 show a timeout and an exhausted database pool. The release is still an unconfirmed cause.</p><p><b>Next check</b> · Look for long-running transactions that may be holding connections open.</p>${button("tourReport", icon("download") + "Download incident report")}`,
      ][page];
      frame(
        "Guide",
        `<div class="lesson"><div class="row"><div class="kicker">Guided demo · ${page + 1} of 4</div>${button("leave", "Exit demo", "thin")}</div>
      <div class="progress">${sections.map((name, i) => `<button id="part${i}" aria-current="${page === i ? "step" : "false"}">${i + 1}. <span>${name}</span></button>`).join("")}</div>
      <div class="lessonBody"><div><h1 tabindex="-1">${heading}</h1><p>${intro}</p>
      ${page === 3 && selected.size < 7 ? "<p class=hint>The report restores all seven events so you can share the original finding.</p>" : ""}</div>
      <div class="lessonCard">${body}</div></div>
      <div class="row lessonNav">${button("previous", page ? "← Back" : "← Overview")}${button("advance", next + " " + icon("arrow"), "primary")}</div>
      </div>`,
        "guide-" + (page + 1),
      );
      on("leave", startPage);
      const go = (n: number) => {
        page = n;
        draw();
        root
          .querySelector<HTMLElement>(".lesson h1")
          ?.focus({ preventScroll: true });
      };
      sections.forEach((_, i) => on("part" + i, () => go(i)));
      on("previous", () => (page ? go(page - 1) : startPage()));
      const openSample = () => {
        r = sample;
        title = "Dispatch API latency";
        token = "";
        home();
      };
      on("advance", () => (page < 3 ? go(page + 1) : openSample()));
      if (page === 2) {
        const update = () => {
          const y = window.scrollY;
          draw();
          window.scrollTo(0, y);
          find("verdict").scrollIntoView({ block: "nearest" });
        };
        sample.refs.forEach((id) =>
          on("pick" + id, () => {
            if (selected.has(id)) selected.delete(id);
            else selected.add(id);
            update();
          }),
        );
        on("omit", () => {
          sample.refs.forEach((id) => selected.delete(id));
          update();
        });
        on("reset", () => {
          sample.refs.forEach((id) => selected.add(id));
          update();
        });
        find<HTMLButtonElement>("omit").disabled = both;
        find<HTMLButtonElement>("reset").disabled =
          selected.size === sample.events.length;
      }
      if (page === 3)
        on("tourReport", () => {
          openSample();
          find("report").click();
        });
    }
    draw();
  }
  let docs: Passage[] = [],
    turns: Turn[] = [],
    caseRef = r,
    loading = false;
  const shortRoles = [
    "Triage",
    "Timeline",
    "Retrieval",
    "Hypothesis",
    "Review",
    "Response",
    "Report",
  ];
  const tasks = [
    "Assign severity from the most urgent observation.",
    "Order the log entries and preserve original line IDs.",
    "Retrieve runbooks and supporting document passages.",
    "Compare candidate failure modes against individual events.",
    "Reject missing citations, negations and ties in supporting evidence.",
    "Recommend a read-only check before any intervention.",
    "Combine the finding, sources and next action for handoff.",
  ];
  function flow(steps: Step[]) {
    return (
      '<div class="flow">' +
      shortRoles
        .map(
          (name, i) =>
            `<button class="station ${steps[i] ? "finished" : steps.length === i ? "active" : ""}" id="station${i}" ${steps[i] ? "" : "disabled"}><i>${steps[i] ? icon("check") : i + 1}</i><span>${name}<small>${steps[i]?.ms != null ? (steps[i].ms! < 1 ? "<1 ms" : Math.round(steps[i].ms!) + " ms") : steps[i] ? "Complete" : steps.length === i ? "Running" : "Queued"}</small></span></button>`,
        )
        .join("") +
      '</div><div id="inspect" hidden></div>'
    );
  }
  function bindFlow(steps: Step[]) {
    steps.forEach((step, i) =>
      on("station" + i, () => {
        const box = find("inspect"),
          close = !box.hidden && box.dataset.index === String(i);
        steps.forEach((_, j) =>
          find("station" + j).setAttribute(
            "aria-pressed",
            String(!close && i === j),
          ),
        );
        box.hidden = close;
        box.dataset.index = String(i);
        box.innerHTML = `<strong>${step.role && h(step.role)}</strong> · ${tasks[i]}<p>${h(step.detail)}</p>`;
      }),
    );
  }
  function alternatives() {
    const rows = compare(r.events);
    return (
      `<p>Ranked by matching log lines. The bars count observations, not probabilities. A tie at the top leaves the diagnosis open.</p>` +
      rows
        .map((a) => {
          const ids = [...a.hits, ...a.excluded];
          return `<details class="candidate" ${ids.length ? "open" : ""}><summary><strong>${h(a.name)}</strong><span>${a.name === r.hypothesis ? "Selected · " : ""}${a.hits.length} ${a.hits.length === 1 ? "match" : "matches"}</span></summary><div class="meter"><div style="width:${(a.hits.length * 100) / r.events.length}%"></div></div>
      ${
        r.events
          .filter((e) => ids.includes(e.id))
          .map(
            (e) =>
              '<div class="proof"><code>' +
              h(e.id) +
              "</code> " +
              h(e.line) +
              (a.excluded.includes(e.id) ? " (excluded)" : "") +
              "</div>",
          )
          .join("") || "<small>No direct evidence in this log.</small>"
      }<p><strong>Check</strong> · ${h(a.check)}</p></details>`;
        })
        .join("")
    );
  }
  function sources() {
    const map: Record<string, string> = {};
    r.events.forEach((e) => (map[e.id] = e.line));
    docs.forEach((d) => (map[d.id] = d.name + " · " + d.text));
    data.books.forEach(([n, , a], i) => (map["R" + (i + 1)] = n + " · " + a));
    return map;
  }
  function offlineAnswer(q: string) {
    const last = turns.at(-1),
      lower = q.toLowerCase(),
      rows = compare(r.events).filter(
        (a) => a.hits.length || a.excluded.length,
      );
    const explicit = q.toUpperCase().match(/\b[EDR]\d+\b/g) || [];
    const src = sources();
    const answer = (answer: string, citations: string[]) => ({
      answer,
      citations,
    });
    const no = answer(
      "I couldn’t find support for that in this incident. Ask about an event ID, competing causes, severity or an attached document.",
      [],
    );
    if (explicit.length)
      return explicit.every((id) => src[id])
        ? answer(
            explicit
              .map(
                (id) =>
                  id +
                  " · " +
                  src[id] +
                  (r.refs.includes(id) ? " (cited)" : ""),
              )
              .join("\n"),
            explicit,
          )
        : no;
    if (/alternat|compet|other cause|compare|weaker/.test(lower))
      return rows.length
        ? answer(
            rows
              .map(
                (a) =>
                  a.name +
                  " — " +
                  a.hits.length +
                  " matching events" +
                  (a.excluded.length
                    ? ", " + a.excluded.length + " excluded"
                    : ""),
              )
              .join("\n"),
            rows.flatMap((a) => a.hits),
          )
        : no;
    if (/severity|priority|critical|\bp[1-4]\b/.test(lower))
      return answer(
        "The highest observed level sets priority " +
          r.severity +
          ". This describes impact, not diagnostic certainty.",
        r.events
          .filter(
            (e) =>
              e.level ===
              ["", "CRITICAL", "ERROR", "WARN", "INFO"][Number(r.severity[1])],
          )
          .map((e) => e.id),
      );
    if (
      /evidence|diagnos|why|cause|support|happen/.test(lower) &&
      !/document|manual|guide/.test(lower)
    )
      return answer(r.summary, r.refs);
    const selected = retrieveDocs(docs, q).slice(0, 2);
    if (selected.length)
      return answer(
        selected.map((d) => d.text).join("\n"),
        selected.map((d) => d.id),
      );
    if (/document|runbook|guide|manual/.test(lower) && docs.length) {
      const matches = retrieveDocs(docs, r.hypothesis + " " + r.logs).slice(
        0,
        2,
      );
      if (matches.length)
        return answer(
          matches.map((d) => d.text).join("\n"),
          matches.map((d) => d.id),
        );
    }
    if (/next|action|check|fix|mitigat/.test(lower)) {
      const idx = data.books.findIndex((b) => b[0] === r.hypothesis);
      return answer(r.action, idx < 0 ? [] : ["R" + (idx + 1)]);
    }
    if (last && /those|these|that|them|more|explain/.test(lower))
      return answer(
        last.citations.map((id) => id + " · " + src[id]).join("\n") ||
          no.answer,
        last.citations,
      );
    return no;
  }
  function showChat() {
    const log = find("conversation");
    log.innerHTML =
      turns
        .map(
          (t) =>
            `<div class="question">${h(t.question)}</div><div class="reply">${h(t.answer)}</div>${t.citations.map((id) => '<details class="sourceText"><summary>' + h(id) + " · View source</summary>" + h(t.sources[id] || "Unavailable") + "</details>").join("")}`,
        )
        .join("") ||
      "<p>Ask about the logs, compare explanations or look up an attached runbook.</p>";
    if (loading) log.innerHTML += "<p>Checking sources…</p>";
    log.scrollTop = log.scrollHeight;
    find<HTMLButtonElement>("send").disabled = loading;
  }
  async function askQuestion(q: string) {
    if (!q || loading) return;
    const context = r,
      src = sources(),
      input = find<HTMLInputElement>("question");
    const auth =
      token || (r.live ? find<HTMLInputElement>("unlock")?.value : "");
    if (r.live && !auth) {
      find("chatMsg").textContent =
        "Enter the operator token to continue this live case.";
      return;
    }
    loading = true;
    showChat();
    find("chatMsg").textContent = "";
    input.value = "";
    try {
      let result: { answer: string; citations: string[] };
      if (!context.live) result = offlineAnswer(q);
      else {
        const passages = retrieveDocs(
          docs,
          q + " " + (turns.at(-1)?.question || ""),
          true,
        ).map(({ id, text }) => ({ id, text }));
        const res = await fetch("/api", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + auth,
          },
          body: JSON.stringify({
            logs: context.logs,
            question: q,
            turns: turns.slice(-4).map((t) => ({
              question: t.question,
              answer: t.answer.slice(0, 1600),
            })),
            passages,
          }),
        });
        if (!res.ok)
          throw Error(
            res.status === 429
              ? "Provider limit reached. Retry later."
              : res.status === 403
                ? "Check the operator token."
                : "Unable to verify the answer. Try a shorter question.",
          );
        result = await res.json();
      }
      if (context === r) {
        turns.push({
          question: q,
          ...result,
          sources: Object.fromEntries(
            result.citations.map((id) => [id, src[id]]),
          ),
        });
        turns = turns.slice(-20);
      }
    } catch (e) {
      if (input.isConnected) {
        input.value = q;
        find("chatMsg").textContent = String(e);
      }
    } finally {
      if (context === r) {
        loading = false;
        if (find("conversation")) showChat();
      }
    }
  }
  function bindPanels() {
    bindFlow(r.trace);
    function tab(active: string) {
      for (const id of ["Evidence", "Hypotheses", "Documents"]) {
        find("panel" + id).hidden = id !== active;
        find("tab" + id).setAttribute("aria-pressed", String(id === active));
      }
    }
    for (const id of ["Evidence", "Hypotheses", "Documents"])
      on("tab" + id, () => tab(id));
    function showDocs() {
      const top = retrieveDocs(docs, r.logs + " " + r.hypothesis);
      find("docList").innerHTML = docs.length
        ? `<p>${docs.length} passages · ${top.length} lexical matches for this incident</p>` +
          [...top, ...docs.filter((d) => !top.includes(d))]
            .map(
              (d) =>
                `<details class="passage" ${top.includes(d) ? "open" : ""}><summary>${d.id} · ${h(d.name)}</summary>${h(d.text)}</details>`,
            )
            .join("")
        : "<p>No references attached.</p>";
      find("tabDocuments").textContent =
        "Documents" +
        (docs.length ? " (" + new Set(docs.map((d) => d.name)).size + ")" : "");
    }
    function attach(items: Passage[]) {
      if (!items.length || docs.length + items.length > 180) {
        find("docMsg").textContent =
          "Use nonempty plain text with up to 180 passages total.";
        return;
      }
      docs.push(...items);
      showDocs();
      find("docMsg").textContent =
        "Ready. Ask a question or rerun this case with the document.";
    }
    on("exampleDoc", () => {
      if (!docs.some((d) => d.name === "Dispatch SOP.md"))
        attach(
          chunks(
            "Dispatch SOP.md",
            "Pool timeout escalation: inspect waiting connections and transaction duration. Notify the database on-call engineer if the wait queue grows for five minutes.\n\nFor HTTP 429 throttling, check the upstream retry budget and the Retry-After header before increasing concurrency.",
            docs.length,
          ),
        );
    });
    on("removeDocs", () => {
      if (loading) return;
      docs = [];
      turns = [];
      showDocs();
      showChat();
      find("docMsg").textContent = "Attachments and chat cleared.";
    });
    const upload = find<HTMLInputElement>("documents");
    upload.onchange = async () => {
      const items: Passage[] = [];
      try {
        const files = Array.from(upload.files || []);
        if (files.length > 5) throw Error();
        for (const file of files) {
          if (!/\.(md|txt)$/i.test(file.name) || file.size > 100000)
            throw Error();
          const text = await file.text();
          if (!text.trim() || text.includes("\0")) throw Error();
          items.push(...chunks(file.name, text, docs.length + items.length));
        }
        if (upload.isConnected) attach(items);
      } catch {
        if (upload.isConnected)
          find("docMsg").textContent =
            "Select up to five UTF-8 .md or .txt files under 100 KB each.";
      }
      upload.value = "";
    };
    showDocs();
    showChat();
    on("compareCase", () => {
      const [, service, logs] = data.cases.at(-1)!;
      token = "";
      run(service, logs);
    });
    on("chatEvidence", () =>
      askQuestion("What evidence supports this diagnosis?"),
    );
    on("chatOther", () => askQuestion("Compare competing causes"));
    on("chatDocs", () => {
      tab("Documents");
      find("panelDocuments").scrollIntoView({ block: "nearest" });
    });
    find("chatForm").onsubmit = (e) => {
      e.preventDefault();
      askQuestion(find<HTMLInputElement>("question").value.trim());
    };
  }
  const decisions = new WeakMap<Result, string[]>();
  function lab() {
    const incident = r;
    const audit = decisions.get(r) || [];
    decisions.set(r, audit);
    frame(
      "Run lab",
      `<div class="lab">
      <div class="top"><div><label>Run lab / ${h(r.service)}</label><h1>${h(title)}</h1></div>
      <div class="actions">${button("returnCase", "Back to case")}${button("audit", "Export review", "primary")}</div></div>
      <p class="hint">Run lab lets you test this investigation without changing the original case. Choose a task below. Export review saves your decision log as JSON.</p>
      <div class="shortcuts">${["Inspect timing", "Review an action", "Remove evidence", "Compare prompts"].map((name, i) => button("shortcut" + i, name)).join("")}</div>
      <div class="labGrid">
      <article class="labBox"><label>Stage timing</label><div class="row"><h3>Where did the time go?</h3><small id="duration"></small></div>
      <p>Each bar shows how long a stage took in milliseconds. Select a row to read its result. The total excludes startup and network time between your device and Relay.</p><div id="bars"></div><div id="stageNote" aria-live="polite"></div>
      <div id="cost"></div></article>
      <article class="labBox gate"><label>Decision policy</label><h3>Review a handoff</h3>
      <p>Choose an action to see whether the policy allows it. You can approve a report for download. Service restarts are always blocked.</p>
      <select id="operation" aria-label="Proposed action"><option value="handoff">Prepare team handoff</option><option value="read">Inspect cited logs</option><option value="change">Restart service</option></select>
      ${button("evaluate", "Check policy", "primary")}<div id="gateVerdict" aria-live="polite"></div>
      <small>Local review exercise · No external actions</small>
      <details open><summary>Decision log</summary><div id="auditTrail"></div></details></article></div>
      <div class="labGrid">
      <article class="labBox"><label>Evidence replay</label><h3>What if a log line is missing?</h3>
      <p>Remove the cited lines to see if the diagnosis still holds. Only this panel changes. Restore all to return to the original evidence.</p>
      <div class="actions">${button("drop", "Remove citations", "thin")}${button("resetLab", "Restore all", "thin")}</div>
      <div id="lines">${r.events.map((e, i) => `<label><input type="checkbox" checked value="${i}"><code>${h(e.id)}</code><span>${h(e.line)}</span></label>`).join("")}</div>
      <div id="replayResult" aria-live="polite"></div></article>
      <article class="labBox"><label>Prompt comparison</label><h3>Ask the same case two ways</h3>
      <p>Compare the answers and their sources. Edit either question and try again.</p><p>${r.live ? "Uses two live questions and provider quota. Only the original logs are included." : "Uses local keyword rules and the original case. No model calls."}</p>
      ${r.live && !token ? '<input id="labToken" type="password" aria-label="Operator token" placeholder="Operator token">' : ""}
      ${["Why this diagnosis?", "Compare competing causes"].map((q, i) => `<label class="prompt">${i ? "B" : "A"}<input id="prompt${i}" maxlength="500" value="${q}"></label>`).join("")}
      ${button("comparePrompts", "Compare answers", "primary")}<div id="answers" aria-live="polite"></div></article></div></div>`,
    );
    window.scrollTo(0, 0);
    on("returnCase", home);
    root.querySelectorAll<HTMLElement>(".labBox").forEach((box, i) =>
      on("shortcut" + i, () => {
        box.tabIndex = -1;
        box.focus({ preventScroll: true });
        box.scrollIntoView({ block: "start" });
      }),
    );
    function download(name: string, body: object) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }),
      );
      a.download = name + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    const entry = () => ({
      service: r.service,
      run: r.date || "sample",
      finding: r.hypothesis,
      citations: r.refs,
      decisions: audit,
    });
    on("audit", () => download("Relay-review", entry()));
    const showAudit = () =>
      (find("auditTrail").innerHTML =
        audit
          .slice(-5)
          .reverse()
          .map((x) => `<p>${h(x)}</p>`)
          .join("") || "No decisions yet.");
    function record(action: string) {
      audit.push(new Date().toISOString() + " · " + action);
      showAudit();
    }
    showAudit();
    const op = find<HTMLSelectElement>("operation"),
      verdict = find("gateVerdict");
    op.onchange = () => verdict.replaceChildren();
    on("evaluate", () => {
      const reason =
        op.value === "change"
          ? "Blocked · Service changes disabled"
          : op.value === "read"
            ? "Allowed · Read only"
            : !r.valid || !r.refs.length
              ? "Blocked · No supported diagnosis"
              : "Pending · Handoff needs approval";
      record(reason);
      verdict.innerHTML = `<strong>${reason}</strong>`;
      if (op.value === "read")
        verdict.innerHTML +=
          r.events
            .filter((e) => r.refs.includes(e.id))
            .map((e) => `<p>${h(e.id)} · ${h(e.line)}</p>`)
            .join("") || "<p>No citations</p>";
      if (op.value !== "handoff" || !r.valid || !r.refs.length) return;
      verdict.innerHTML += `<p>${h(r.summary)}</p><p>${h(r.action)}</p><div class="actions">${button("approve", "Approve")}${button("deny", "Reject")}</div>`;
      on("deny", () => {
        record("Rejected handoff");
        verdict.textContent = "Handoff rejected.";
      });
      on("approve", () => {
        record("Approved handoff");
        verdict.innerHTML = button("handoff", "Download approved handoff");
        on("handoff", () => {
          record("Exported handoff");
          download("Relay-handoff", {
            ...entry(),
            summary: r.summary,
            next: r.action,
          });
        });
      });
    });
    function bars(steps: Step[], sample = false) {
      const total = steps.reduce((n, s) => n + (s.ms || 0), 0);
      let offset = 0;
      find("duration").textContent =
        (sample ? "Rule replay · " : "") + total.toFixed(2) + " ms";
      find("bars").innerHTML = steps
        .map((s, i) => {
          const start = offset;
          offset += s.ms || 0;
          const scale = 100 / (total || 1);
          return `<button class="spanRow" id="span${i}"><span>${h(s.role)}</span><i><b style="left:${start * scale}%;width:${(s.ms || 0) * scale}%"></b></i><code>${(s.ms || 0).toFixed(2)}</code></button>`;
        })
        .join("");
      steps.forEach((s, i) =>
        on("span" + i, () => {
          steps.forEach((_, j) =>
            find("span" + j).setAttribute("aria-pressed", String(i === j)),
          );
          find("stageNote").textContent =
            s.detail +
            (s.usage
              ? " · " +
                s.usage.calls +
                " calls · " +
                (s.usage.missing
                  ? "Usage unavailable"
                  : s.usage.input + " in / " + s.usage.output + " out")
              : "");
        }),
      );
      find("span4").click();
    }
    const holder = find("bars");
    if (r.trace.every((s) => typeof s.ms === "number")) bars(r.trace);
    else if (offline || r.live)
      holder.textContent = "This recording has no stage timings.";
    else {
      holder.innerHTML = button("measure", "Measure a rule-based replay");
      on("measure", async () => {
        holder.textContent = "Timing seven stages…";
        try {
          const res = await fetch("/api", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              service: incident.service,
              logs: incident.logs,
              live: false,
            }),
          });
          if (!res.ok) throw Error();
          const result = JSON.parse(
            (await res.text()).trim().split("\n").at(-1)!,
          ).result;
          if (!result?.trace?.length) throw Error();
          if (holder.isConnected) bars(result.trace, true);
        } catch {
          holder.textContent = "Timing unavailable. Reopen Run lab to retry.";
        }
      });
    }
    if (incident === data.sample && !offline)
      holder.querySelector<HTMLButtonElement>("#measure")?.click();
    const usage = r.trace.flatMap((s) => (s.usage ? [s.usage] : []));
    const cost = find("cost");
    cost.textContent = r.live
      ? "Token counts unavailable for this run."
      : "0 model calls · $0.00 · Rule-based investigation";
    if (r.live && usage.length === 7 && !usage.some((u) => u.missing)) {
      const sum = (key: "input" | "output" | "calls") =>
        usage.reduce((a, u) => a + u[key], 0);
      cost.innerHTML = `<b>${h(usage[0].model)}</b> · ${sum("calls")} calls · ${sum("input")} input / ${sum("output")} output tokens
      <p>Estimate chat cost in USD per million tokens. Excludes embeddings and follow-ups.</p>
      <div class="actions"><input aria-label="Input rate" id="rateIn" type="number" min="0" step="any" placeholder="Input $"><input aria-label="Output rate" id="rateOut" type="number" min="0" step="any" placeholder="Output $"><b id="estimate"></b></div>`;
      cost.oninput = () => {
        const rates = ["rateIn", "rateOut"].map(
          (id) => find<HTMLInputElement>(id).valueAsNumber,
        );
        find("estimate").textContent = rates.every(
          (n) => Number.isFinite(n) && n >= 0,
        )
          ? "$" +
            (
              (rates[0] * sum("input") + rates[1] * sum("output")) /
              1e6
            ).toFixed(6)
          : "";
      };
    }
    const lines = Array.from(find("lines").querySelectorAll("input"));
    function replay() {
      const logs = r.logs.split(/\r?\n/);
      lines.forEach((x, i) => {
        if (!x.checked) logs[Number(r.events[i].id.slice(1)) - 1] = "";
      });
      const result = logs.join("\n").trim()
        ? local(r.service, logs.join("\n"))
        : null;
      find("replayResult").innerHTML =
        `Original · ${h(r.hypothesis)}<br><b>Replay · ${result ? h(result.hypothesis) : "No observations"}</b> · ${result?.refs.map(h).join(", ") || "No citations"}`;
    }
    find("lines").onchange = replay;
    on("drop", () => {
      lines.forEach((x, i) => (x.checked = !r.refs.includes(r.events[i].id)));
      replay();
    });
    on("resetLab", () => {
      lines.forEach((x) => (x.checked = true));
      replay();
    });
    replay();
    const answers = find("answers"),
      submit = find<HTMLButtonElement>("comparePrompts");
    on("comparePrompts", async () => {
      const qs = [0, 1].map((i) =>
        find<HTMLInputElement>("prompt" + i).value.trim(),
      );
      const auth = token || find<HTMLInputElement>("labToken")?.value;
      if (qs.some((q) => !q) || (r.live && !auth)) {
        answers.textContent = "Fill in both questions and any required token.";
        return;
      }
      submit.disabled = true;
      answers.textContent = "Comparing…";
      const results = await Promise.all(
        qs.map(async (q, i) => {
          const start = performance.now();
          try {
            let answer: { answer: string; citations: string[] };
            if (!incident.live) answer = offlineAnswer(q);
            else {
              const response = await fetch("/api", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: "Bearer " + auth,
                },
                body: JSON.stringify({ logs: incident.logs, question: q }),
              });
              if (!response.ok) throw Error();
              answer = await response.json();
            }
            return `<div><b>${i ? "B" : "A"} · ${h(q)}</b><p>${h(answer.answer)}</p><small>${answer.citations.map(h).join(", ") || "No citations"} · ${(performance.now() - start).toFixed(2)} ms</small></div>`;
          } catch {
            return (
              (i ? "B" : "A") + " · Failed. Check operator access and quota."
            );
          }
        }),
      );
      answers.innerHTML = results.join("");
      submit.disabled = false;
    });
  }
  function home() {
    if (caseRef !== r) {
      turns = [];
      loading = false;
      docs = (r.passages || []).map((d) => ({
        ...d,
        name: d.name || "Reference",
      }));
      caseRef = r;
    }
    const events = r.events
      .map((e) => {
        const cited = r.refs.includes(e.id);
        const stamp =
          e.line.match(/^(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d(?::\d\d)?/)?.[0] ||
          "";
        const msg = e.line
          .slice(stamp.length)
          .trim()
          .replace(/^(INFO|WARN(?:ING)?|ERROR|CRITICAL|FATAL)\b\s*/i, "");
        return `<div class="event ${cited ? "source" : ""}"><code>${h(e.id)}</code><time>${h(stamp) || "—"}</time><b class="${h(e.level)}">${h(e.level)}</b><span>${h(msg)}</span>${cited ? '<i title="Cited evidence">' + icon("pin") + "</i>" : ""}</div>`;
      })
      .join("");
    frame(
      "Investigation",
      `<div class="top"><div><label><b class="priority ${h(r.severity)}">${h(r.severity)}</b> ${r.date ? new Date(r.date).toLocaleString() : "Sample incident"} <u>/</u> ${h(r.service)}</label><h1>${h(title)}</h1></div>
    <div class="actions">${button("guide", '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 1v14l11-7z"/></svg>Guided demo', "demoLaunch")}${button("rerun", icon("repeat") + "Rerun")}${button("report", icon("download") + "Download report")}</div></div>
    <div class="caseBar"><span>${r.valid ? "Start with the highlighted logs to check the finding." : "The evidence is inconclusive. Compare the possible explanations."}</span><div class="actions">${button("jumpProof", r.valid ? "Show supporting logs" : "Compare causes", "thin")}${button("jumpLab", "Test in Run lab →", "thin")}</div></div>
    <div class="overview"><div class="finding"><label>${r.valid ? "Likely cause" : "Investigation status"}</label><h2>${h(r.hypothesis)}</h2>
    <p>${r.valid ? "Supported by " + r.refs.map((id) => "<code>" + h(id) + "</code>").join(" ") + ". Confirm the cause before intervening." : "The logs don’t establish a single cause."}</p>
    <div class="next">${icon("arrow")}<div><strong>Next step</strong><p>${h(r.action)}</p></div></div></div>${chart()}</div>
    <div class="workflow"><div class="row"><h3>How Relay reached this finding</h3><small>${r.live ? "Live run" : r.date ? "Rule-based run" : "Sample run"} · Select a stage to inspect</small></div><p class="hint">Each stage passes its result to the next. Select Review to see whether the evidence supports the proposed cause.</p>${flow(r.trace)}</div>
    <div class="grid"><section class="timeline"><div class="panels">${["Evidence", "Hypotheses", "Documents"].map((x, i) => '<button id="tab' + x + '" aria-pressed="' + !i + '">' + x + "</button>").join("")}</div>
    <div id="panelEvidence"><div class="row"><h3>Event timeline</h3>${button("filter", icon("pin") + "Cited only (" + r.refs.length + ")", "thin")}</div>
    <p class="hint">Each E number identifies one original log line. Highlighted lines support the finding. Use Hypotheses to compare causes or Documents to check the response guide.</p><div class="head"><span>ID</span><span>Time</span><span>Level</span><span>Observation</span></div>
    <div id="events">${events}</div>
    <div class="books">${icon("book")}<strong>Runbooks</strong><span>${r.candidates.map(h).join(" · ") || "No matches"}</span></div></div>
    <div id="panelHypotheses" hidden><div class="row"><h3>Competing explanations</h3>${button("compareCase", "Try mixed case", "thin")}</div>${alternatives()}</div>
    <div id="panelDocuments" hidden><h3>Reference documents</h3><p>A runbook is a team’s response guide. Use it to check what to do next. It cannot prove what happened.</p>${button("askSample", "Load sample guide & prepare a question")}
    <p>Add redacted text or Markdown files. Each file can be up to 100 KB. Documents stay in this tab until you change cases or refresh. Live questions and reruns send selected passages to the AI and embedding providers. Generated notes may be saved in history.</p>
    <input type="file" id="documents" aria-label="Attach documents" multiple accept=".txt,.md"><div class="actions">${button("exampleDoc", "Load sample SOP", "thin")}${button("removeDocs", "Clear files & chat", "thin")}</div><small id="docMsg" role="status"></small><div id="docList"></div></div></section>
    <aside class="chat"><div class="row"><h3>Ask Relay</h3><small>${r.live ? "Live AI" : "Local rules"}</small></div>
    <div id="conversation" aria-live="polite"></div><div class="prompts">${button("chatEvidence", "Why this diagnosis?", "thin")}${button("chatOther", "Compare causes", "thin")}${button("chatDocs", "Attach documents", "thin")}</div>
    ${r.live && !token ? '<input type="password" id="unlock" placeholder="Operator token" autocomplete="off">' : ""}
    <form id="chatForm"><input id="question" aria-label="Incident question" placeholder="Ask a follow-up…" maxlength="500" required><button aria-label="Send" id="send" class="primary">${icon("arrow")}</button></form><small id="chatMsg" role="status"></small><small>${r.live ? "Live answers use provider quota. Check cited sources." : "Demo answers use keyword matching. Start a live run for AI chat."}</small></aside></div>`,
    );
    bindPanels();
    on("jumpLab", lab);
    on("jumpProof", () => {
      find(r.valid ? "tabEvidence" : "tabHypotheses").click();
      if (r.valid && !find("events").classList.contains("filtered"))
        find("filter").click();
      find("tabEvidence").scrollIntoView({ block: "start" });
    });
    on("askSample", () => {
      find("exampleDoc").click();
      find("question").scrollIntoView({ block: "center" });
      find<HTMLInputElement>("question").value =
        "When do we notify the database engineer?";
      find("question").focus();
      find("chatMsg").textContent =
        "Press Send to see the answer and open its source.";
    });
    if (
      r.service === data.cases.at(-1)![1] &&
      r.logs === data.cases.at(-1)![2] &&
      typeof window !== "undefined"
    )
      find("tabHypotheses").click();
    on("guide", () => walkthrough());
    on("rerun", () => form(true));
    on("filter", () => {
      const active = find("events").classList.toggle("filtered");
      find("filter").setAttribute("aria-pressed", String(active));
      find("filter").innerHTML = active
        ? "Show all"
        : icon("pin") + "Cited only (" + r.refs.length + ")";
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
        "Competing hypotheses",
        ...compare(r.events)
          .filter((a) => a.hits.length || a.excluded.length)
          .map(
            (a) =>
              a.name +
              " · support " +
              a.hits.join(", ") +
              " · excluded " +
              a.excluded.join(", "),
          ),
        ...turns.flatMap((t) => [
          "Q: " + t.question,
          "A: " + t.answer,
          ...t.citations.map((id) => id + " " + t.sources[id]),
        ]),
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
      `<h1>New investigation</h1><p class="hint">Choose a sample to fill in the form, or paste your own redacted logs. Select Run investigation to watch the seven stages and open the report. Leave live mode closed for a free demo.</p><section><form id="form">Sample scenario<select aria-label="Sample scenario" id="preset"><option value="">Custom logs</option>${data.cases.map(([t], i) => '<option value="' + i + '">' + t + "</option>").join("")}</select>Service name<input aria-label="Service name" placeholder="e.g. Dispatch gateway" id="service" required maxlength="80"><div class="row">Event log<input type="file" id="importLog" aria-label="Import a text log" accept=".txt,.log,text/plain"></div><textarea aria-label="Event log" id="logs" rows="9" required maxlength="10000" placeholder="09:15 ERROR Pool timeout"></textarea>
 <details><summary>Attach a reference document ${reuse && docs.length ? "(" + docs.length + " passages already attached)" : ""}</summary>
 <p>Optional .txt or .md up to 100 KB. Live runs send selected passages to embedding and AI providers. Generated notes may be saved. In demo mode, ask questions about the document after the run.</p>
 <input type="file" id="runDoc" aria-label="Runbook for investigation" accept=".txt,.md"></details>
 <p>Use synthetic or redacted data. Demo history stays in this browser when storage is available.</p>
 ${offline ? "" : `<details><summary>Live mode · optional</summary><p>Entering a token enables calls to the configured AI provider (charges may apply) and saves the logs to Supabase. Clear it to use demo mode.</p><input type="password" autocomplete="off" id="token" placeholder="Operator token"></details>`}
 <p id="msg"></p><div class="actions"><button class="primary">Run investigation →</button><button type="button" id="cancel">Cancel</button></div></form></section>`,
      reuse ? "rerun" : "new",
    );
    const service = find<HTMLInputElement>("service"),
      logs = find<HTMLTextAreaElement>("logs"),
      preset = find<HTMLSelectElement>("preset");
    const file = find<HTMLInputElement>("importLog");
    const extra = find<HTMLInputElement>("runDoc");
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
    find("form").onsubmit = async (e) => {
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
      const attached = reuse ? [...docs] : [];
      const ref = extra.files?.[0];
      if (ref) {
        try {
          if (!/\.(md|txt)$/i.test(ref.name) || ref.size > 100000)
            throw Error();
          const raw = await ref.text();
          if (!extra.isConnected) return;
          if (!raw.trim() || raw.includes("\0")) throw Error();
          attached.push(...chunks(ref.name, raw, attached.length));
          if (attached.length > 180) throw Error();
        } catch {
          find("msg").textContent =
            "Use a UTF-8 text or Markdown runbook under 100 KB and 180 passages.";
          return;
        }
      }
      run(service.value.trim(), logs.value, attached);
    };
  }
  async function run(
    service: string,
    logs: string,
    attachments: Passage[] = [],
  ) {
    const passages = retrieveDocs(attachments, logs, !!token).map(
      ({ id, text }) => ({ id, text }),
    );
    const steps: Step[] = [];
    if (typeof window !== "undefined") window.scrollTo(0, 0);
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
      flow([]) +
      "</section></main>";
    const streamPanel = find("trace");
    const add = async (step: Step) => {
      if (streamPanel.isConnected === false) return;
      steps.push(step);
      find("trace").innerHTML = flow(steps) + trace(steps);
      bindFlow(steps);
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
          body: JSON.stringify({
            service,
            logs,
            live: !!token,
            passages: token ? passages : [],
          }),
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
      if (streamPanel.isConnected === false) return;
      if (!result) throw Error("Incomplete stream");
      r = { ...result, date: new Date().toISOString(), live: !!token };
      title = service;
      caseRef = r;
      docs = attachments;
      turns = [];
      loading = false;
      if (!token) {
        saved = [r, ...saved].slice(0, 20);
        try {
          localStorage.setItem("relay1", JSON.stringify(saved));
        } catch {}
      }
      home();
    } catch (err) {
      if (streamPanel.isConnected === false) return;
      find("trace").innerHTML =
        "<p>" + h(String(err)) + "</p>" + button("back", "Back");
      on("back", home);
    }
  }
  function historyPage() {
    frame(
      "History",
      '<h1>Investigation history</h1><p class="hint">Select a past run to reopen its findings. This browser keeps up to 20 demo runs. The guided example is temporary. Private runs require your operator token.</p><section><div class="row"><h3>Browser demos</h3>' +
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
          .join("") ||
        "<p>No saved cases yet. Choose New investigation and run a sample to save your first case.</p>";
      items.forEach((x, i) =>
        on(id + i, () => {
          r = x;
          token = "";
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
      '<h1>Benchmarks</h1><p class="hint">Relay runs the same 12 fictional incidents through its demo rules. Each case has an expected finding and a list of supporting log IDs. An unresolved result is correct when evidence is missing or conflicting.</p><section id="scores">Running…</section>',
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
  function route() {
    const hash = window.location.hash.slice(1);
    const params = new URLSearchParams(window.location.search);
    navigating = true;
    try {
      if (/^guide-[1-4]$/.test(hash)) walkthrough(Number(hash.slice(-1)) - 1);
      else if (hash === "new" || hash === "rerun") form(hash === "rerun");
      else if (hash === "investigation") home();
      else if (hash === "history") historyPage();
      else if (hash === "benchmarks") benchmark();
      else if (hash === "run-lab" || params.get("lab") === "1") lab();
      else if (params.get("demo") === "1") walkthrough();
      else if (params.get("mixed") === "1") {
        const [label, service, logs] = data.cases.at(-1)!;
        token = "";
        r = local(service, logs);
        title = label;
        home();
      } else startPage();
    } finally {
      navigating = false;
    }
  }
  if (typeof window === "undefined" || offline) {
    startPage();
    return;
  }
  route();
  ready = true;
  window.addEventListener("popstate", route);
  return () => window.removeEventListener("popstate", route);
}
