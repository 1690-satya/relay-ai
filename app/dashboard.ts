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
  function frame(tab: string, body: string) {
    root.innerHTML = `<header><div class="bar"><strong><svg aria-hidden="true" width="35" height="34" viewBox="0 0 35 34"><path fill="#e3522d" d="M0 27 10 7h6L6 27zm10 0L20 7h6L16 27zm10 0L30 7h5L25 27z"/></svg>Relay</strong><nav>${["Investigation", "Run lab", "History", "Benchmarks"].map((t) => button(t === "Run lab" ? "lab" : t, t, tab === t ? "sel" : "")).join("")}</nav><span class="mode">${offline ? "Offline demo" : r.live ? "Live AI" : "Demo mode"}</span>${button("new", icon("plus") + "New investigation", "primary")}</div></header><main>${body}</main>`;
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
  function walkthrough() {
    const sample = data.sample;
    const excluded = new Set<string>();
    let stage = 4;
    const logs = sample.events
      .map(
        (e) =>
          `<label class="pick"><input type="checkbox" id="pick${e.id}" checked><code>${e.id}</code><span>${h(e.line)}</span></label>`,
      )
      .join("");
    frame(
      "Investigation",
      `<div class="top"><div><label>Interactive demo &nbsp; / &nbsp; Browser rules · No API calls</label><h1>What took dispatch offline?</h1></div>${button("leave", "Exit demo")}</div>
    <div class="experiment"><div class="scenario"><div class="row"><h3>Dispatch gateway</h3><strong id="total"></strong></div>
    <p>A release went out at 09:12. Seven minutes later, dispatch stopped responding. Was the release responsible?</p>
    <div class="choices">${logs}</div>
    <div class="actions">${button("omit", "Remove E4 + E5", "primary")}${button("reset", "Restore all")}</div>
    </div><div class="inspector"><div id="verdict" aria-live="polite"></div>
    <div class="explore"><div class="row"><h3>Inside the investigation</h3><small id="stepcount"></small></div>
    <div class="nodes">${data.roles.map((role, i) => '<button id="node' + i + '" aria-label="' + role + '" title="' + role + '">0' + (i + 1) + "</button>").join("")}</div>
    <div id="explain" aria-live="polite"></div>
    <div class="row">${button("prev", "← Previous", "thin")}${button("forward", "Next agent →", "thin")}</div></div></div></div>
    <div class="takeaway"><strong>Try this</strong> Keep E6 selected and remove E4 and E5. The outage is still critical. Does the diagnosis hold?</div>`,
    );
    function refresh() {
      const active = sample.events.filter((e) => !excluded.has(e.id));
      const current = local(
        sample.service,
        sample.events.map((e) => (excluded.has(e.id) ? "" : e.line)).join("\n"),
      );
      for (const e of sample.events) {
        const box = find<HTMLInputElement>("pick" + e.id);
        box.checked = !excluded.has(e.id);
        box.disabled = box.checked && active.length === 1;
      }
      find("total").textContent = active.length + " / 7 events";
      find<HTMLButtonElement>("omit").disabled =
        !active.some((e) => !sample.refs.includes(e.id)) ||
        sample.refs.every((id) => excluded.has(id));
      find<HTMLButtonElement>("reset").disabled = !excluded.size;
      find("verdict").innerHTML =
        `<label>${current.severity} · ${current.refs.length} cited events</label><h2>${h(current.hypothesis)}</h2>
      <p>${current.valid ? "The selected logs support a pool issue. They don’t establish that the release caused it." : active.some((e) => e.id === "E6") ? "The outage is visible, but the remaining logs don’t identify a cause." : "No selected log directly matches a runbook."}</p>`;
      data.roles.forEach((role, i) =>
        find("node" + i).setAttribute("aria-pressed", String(stage === i)),
      );
      find("stepcount").textContent = stage + 1 + " of 7";
      const details = [
        "The highest selected log level determines priority. Critical maps to P1, error to P2, warning to P3 and info to P4.",
        "Events are ordered by timestamp. A release preceding an outage establishes sequence, not causality.",
        "The demo matches symptom phrases against six runbooks. Live mode also searches Supabase by vector similarity.",
        "The demo ranks candidates by matching event count. In live mode the model can inspect events and refine its search before submitting a hypothesis.",
        "Each citation must refer to a real event and match the proposed failure mode. The demo rejects common negations and tied leading candidates.",
        current.action,
        current.summary,
      ];
      find("explain").innerHTML =
        `<strong>${data.roles[stage]}</strong><p>${h(details[stage])}</p><div class="output">${h(current.trace[stage].detail)}</div>`;
      find<HTMLButtonElement>("prev").disabled = stage === 0;
      find("forward").textContent =
        stage === 6 ? "Open report →" : "Next agent →";
    }
    sample.events.forEach((e) =>
      on("pick" + e.id, () => {
        if (excluded.has(e.id)) excluded.delete(e.id);
        else excluded.add(e.id);
        refresh();
      }),
    );
    data.roles.forEach((role, i) =>
      on("node" + i, () => {
        stage = i;
        refresh();
      }),
    );
    on("omit", () => {
      sample.refs.forEach((id) => excluded.add(id));
      stage = 4;
      refresh();
    });
    on("reset", () => {
      excluded.clear();
      refresh();
    });
    on("prev", () => {
      stage--;
      refresh();
    });
    on("forward", () => {
      if (stage === 6) {
        r = {
          ...local(
            sample.service,
            sample.events
              .map((e) => (excluded.has(e.id) ? "" : e.line))
              .join("\n"),
          ),
          date: new Date().toISOString(),
        };
        title = "Dispatch API latency";
        home();
        window.scrollTo(0, 0);
        return;
      }
      stage++;
      refresh();
    });
    on("leave", () => {
      home();
      window.scrollTo(0, 0);
    });
    refresh();
    window.scrollTo(0, 0);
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
      <div class="labGrid">
      <article class="labBox"><div class="row"><h3>Execution waterfall</h3><small id="duration"></small></div>
      <div id="bars"></div><div id="stageNote" aria-live="polite"></div>
      <div id="cost"></div></article>
      <article class="labBox gate"><label>01 / Decision policy</label><h3>Review a handoff</h3>
      <p>Only supported findings can enter a handoff. A reviewer must approve the draft before export. Infrastructure changes are blocked.</p>
      <select id="operation" aria-label="Proposed action"><option value="handoff">Prepare team handoff</option><option value="read">Inspect cited logs</option><option value="change">Restart service</option></select>
      ${button("evaluate", "Check policy", "primary")}<div id="gateVerdict" aria-live="polite"></div>
      <small>Local review exercise · No external actions</small>
      <details open><summary>Decision log</summary><div id="auditTrail"></div></details></article></div>
      <div class="labGrid">
      <article class="labBox"><label>02 / Evidence replay</label><h3>What if a log line is missing?</h3>
      <p>Uncheck observations to rerun the local rules. The original investigation stays intact.</p>
      <div class="actions">${button("drop", "Remove citations", "thin")}${button("resetLab", "Restore all", "thin")}</div>
      <div id="lines">${r.events.map((e, i) => `<label><input type="checkbox" checked value="${i}"><code>${h(e.id)}</code><span>${h(e.line)}</span></label>`).join("")}</div>
      <div id="replayResult" aria-live="polite"></div></article>
      <article class="labBox"><label>03 / Prompt comparison</label><h3>Ask the same case two ways</h3>
      <p>${r.live ? "Uses two live questions and provider quota. Only the original logs are included." : "Uses local keyword rules and the original case. No model calls."}</p>
      ${r.live && !token ? '<input id="labToken" type="password" aria-label="Operator token" placeholder="Operator token">' : ""}
      ${["Why this diagnosis?", "Compare competing causes"].map((q, i) => `<label class="prompt">${i ? "B" : "A"}<input id="prompt${i}" maxlength="500" value="${q}"></label>`).join("")}
      ${button("comparePrompts", "Compare answers", "primary")}<div id="answers" aria-live="polite"></div></article></div></div>`,
    );
    window.scrollTo(0, 0);
    on("returnCase", home);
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
    <div class="overview"><div class="finding"><label>Working hypothesis</label><h2>${h(r.hypothesis)}</h2>
    <p>${r.valid ? "Supported by " + r.refs.map((id) => "<code>" + h(id) + "</code>").join(" ") + ". Confirm the cause before intervening." : "The logs don’t establish a single cause."}</p>
    <div class="next">${icon("arrow")}<div><strong>Next step</strong><p>${h(r.action)}</p></div></div></div>${chart()}</div>
    <div class="workflow"><div class="row"><h3>Agent workflow</h3><small>${r.live ? "Live run" : r.date ? "Rule-based run" : "Sample run"} · Select a stage to inspect</small></div>${flow(r.trace)}</div>
    <div class="grid"><section class="timeline"><div class="panels">${["Evidence", "Hypotheses", "Documents"].map((x, i) => '<button id="tab' + x + '" aria-pressed="' + !i + '">' + x + "</button>").join("")}</div>
    <div id="panelEvidence"><div class="row"><h3>Event timeline</h3>${button("filter", icon("pin") + "Cited only (" + r.refs.length + ")", "thin")}</div>
    <div class="head"><span>ID</span><span>Time</span><span>Level</span><span>Observation</span></div>
    <div id="events">${events}</div>
    <div class="books">${icon("book")}<strong>Runbooks</strong><span>${r.candidates.map(h).join(" · ") || "No matches"}</span></div></div>
    <div id="panelHypotheses" hidden><div class="row"><h3>Competing explanations</h3>${button("compareCase", "Try mixed case", "thin")}</div>${alternatives()}</div>
    <div id="panelDocuments" hidden><h3>Reference documents</h3>
    <p>Add redacted text or Markdown files. Each file can be up to 100 KB. Documents stay in this tab until you change cases or refresh. Live questions and reruns send selected passages to the AI and embedding providers. Generated notes may be saved in history.</p>
    <input type="file" id="documents" aria-label="Attach documents" multiple accept=".txt,.md"><div class="actions">${button("exampleDoc", "Load sample SOP", "thin")}${button("removeDocs", "Clear files & chat", "thin")}</div><small id="docMsg" role="status"></small><div id="docList"></div></div></section>
    <aside class="chat"><div class="row"><h3>Ask Relay</h3><small>${r.live ? "Live AI" : "Local rules"}</small></div>
    <div id="conversation" aria-live="polite"></div><div class="prompts">${button("chatEvidence", "Why this diagnosis?", "thin")}${button("chatOther", "Compare causes", "thin")}${button("chatDocs", "Attach documents", "thin")}</div>
    ${r.live && !token ? '<input type="password" id="unlock" placeholder="Operator token" autocomplete="off">' : ""}
    <form id="chatForm"><input id="question" aria-label="Incident question" placeholder="Ask a follow-up…" maxlength="500" required><button aria-label="Send" id="send" class="primary">${icon("arrow")}</button></form><small id="chatMsg" role="status"></small><small>${r.live ? "Live answers use provider quota. Check cited sources." : "Demo answers use keyword matching. Start a live run for AI chat."}</small></aside></div>`,
    );
    bindPanels();
    if (
      r.service === data.cases.at(-1)![1] &&
      r.logs === data.cases.at(-1)![2] &&
      typeof window !== "undefined"
    )
      find("tabHypotheses").click();
    on("guide", walkthrough);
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
      `<h1>New investigation</h1><section><form id="form">Sample scenario<select id="preset"><option value="">Custom logs</option>${data.cases.map(([t], i) => '<option value="' + i + '">' + t + "</option>").join("")}</select>Service<input id="service" required maxlength="80"><div class="row">Event log<input type="file" id="importLog" aria-label="Import a text log" accept=".txt,.log,text/plain"></div><textarea id="logs" rows="9" required maxlength="10000" placeholder="09:15 ERROR Pool timeout"></textarea>
 <details><summary>Attach a reference document ${reuse && docs.length ? "(" + docs.length + " passages already attached)" : ""}</summary>
 <p>Optional .txt or .md up to 100 KB. Live runs send selected passages to embedding and AI providers. Generated notes may be saved. In demo mode, ask questions about the document after the run.</p>
 <input type="file" id="runDoc" aria-label="Runbook for investigation" accept=".txt,.md"></details>
 <p>Use synthetic or redacted data. Demo history stays in this browser when storage is available.</p>
 ${offline ? "" : `<details><summary>Live mode · optional</summary><p>Entering a token enables calls to the configured AI provider (charges may apply) and saves the logs to Supabase. Clear it to use demo mode.</p><input type="password" autocomplete="off" id="token" placeholder="Operator token"></details>`}
 <p id="msg"></p><div class="actions"><button class="primary">Run investigation →</button><button type="button" id="cancel">Cancel</button></div></form></section>`,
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
    const add = async (step: Step) => {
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
  if (
    typeof window !== "undefined" &&
    window.location.search.includes("demo=1")
  )
    walkthrough();
  else if (
    typeof window !== "undefined" &&
    window.location.search.includes("mixed=1")
  ) {
    const [label, service, logs] = data.cases.at(-1)!;
    r = local(service, logs);
    title = label;
    home();
  } else if (
    typeof window !== "undefined" &&
    window.location.search.includes("lab=1")
  )
    lab();
  else home();
}
