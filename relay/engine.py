"""Seven investigation stages. Only supplied observations can support a finding."""

import re
import time
from typing import TypedDict

BOOKS = [
    [
        "Database pool exhaustion",
        ["pool exhausted", "too many connections", "pool timeout"],
        "Inspect long transactions and pool waiters. Compare connection limits with replica count before adjusting capacity.",
    ],
    [
        "Certificate expiry",
        ["certificate expired", "cert has expired", "certificate has expired"],
        "Check the certificate chain and expiry at each edge. Prepare a reviewed renewal and verify TLS handshakes.",
    ],
    [
        "Consumer backlog",
        ["consumer lag", "queue backlog", "queue depth"],
        "Compare arrival and processing rates. Inspect stalled consumers and dead letters before replay.",
    ],
    [
        "Memory exhaustion",
        ["oomkilled", "out of memory", "heap exhausted"],
        "Inspect container limits and allocation profiles. Compare memory use with the previous release.",
    ],
    [
        "Upstream throttling",
        ["429", "rate limit", "too many requests"],
        "Inspect provider quotas and retry volume. Review backoff and retry budgets.",
    ],
    [
        "Name resolution failure",
        ["nxdomain", "enotfound", "dns failure"],
        "Compare resolver responses and record changes. Verify names from the affected network.",
    ],
]
ROLES = [
    "Triage",
    "Timeline analyst",
    "Knowledge retrieval",
    "Hypothesis analyst",
    "Evidence reviewer",
    "Response planner",
    "Report writer",
]
CASES = [
    [
        "Dispatch API latency",
        "Dispatch gateway",
        """09:12 INFO Gateway release 4.8 rolled out
09:14 INFO Dispatch request volume stable
09:16 WARN Database connections 98% in use
09:17 ERROR Pool timeout after 5000 ms
09:18 ERROR Connection pool exhausted on dispatch-db
09:19 CRITICAL Dispatch API unavailable in zone B
09:21 WARN Failover requested""",
    ],
    [
        "Radio link handshake failures",
        "Radio bridge",
        """14:10 INFO Edge sync started
14:13 WARN TLS retries increasing
14:15 ERROR Certificate has expired on relay-2
14:16 ERROR Handshake rejected""",
    ],
    [
        "Delayed location updates",
        "Fleet telemetry",
        """18:00 INFO 8 workers online
18:03 WARN Consumer lag 4200 messages
18:04 WARN Queue depth 21000
18:08 ERROR Position data stale""",
    ],
    [
        "Unclassified packet loss",
        "Network edge",
        "11:12 WARN Packet loss observed\n11:13 INFO Diagnostics requested",
    ],
    [
        "Dispatch retries and database delays",
        "Dispatch gateway",
        """10:02 INFO Dispatch release 5.1 deployed
10:03 WARN Provider returned HTTP 429
10:04 ERROR Pool timeout after 5000 ms
10:05 ERROR Database connection pool exhausted
10:06 CRITICAL Dispatch requests failing
10:07 INFO DNS check passed""",
    ],
]


class State(TypedDict, total=False):
    passages: list
    alternatives: list
    logs: str
    service: str
    events: list
    severity: str
    candidates: list
    hypothesis: str
    refs: list
    valid: bool
    action: str
    summary: str
    trace: list
    advisory: str
    usage: dict


def matches(text, book):
    return any(
        re.search(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text, re.I)
        for term in book[1]
    )


def triage(s):
    levels = ["INFO", "WARN", "ERROR", "CRITICAL"]
    events = []
    for n, line in enumerate(s["logs"].splitlines(), 1):
        if not line.strip():
            continue
        m = re.search(r"\b(INFO|WARN(?:ING)?|ERROR|CRITICAL|FATAL)\b", line.upper())
        level = (
            {"WARNING": "WARN", "FATAL": "CRITICAL"}.get(m[0], m[0]) if m else "INFO"
        )
        events.append(dict(id=f"E{n}", line=line.strip(), level=level))
    level = max(levels.index(e["level"]) for e in events)
    return dict(events=events, severity=["P4", "P3", "P2", "P1"][level])


def timeline(s):
    def stamp(e):
        m = re.match(r"(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d(?::\d\d)?", e["line"])
        return m[0] if m else ""

    events = s["events"]
    return dict(events=sorted(events, key=stamp) if all(map(stamp, events)) else events)


def retrieve(s):
    ranked = sorted(
        BOOKS,
        key=lambda b: sum(matches(e["line"], b) for e in s["events"]),
        reverse=True,
    )
    return dict(candidates=[b[0] for b in ranked if matches(s["logs"], b)][:3])


def compare(events):
    rows = []
    for name, terms, action in BOOKS:
        hits, excluded = [], []
        for event in events:
            if matches(event["line"], [name, terms, action]):
                negative = re.search(
                    r"\b(no|not|never|resolved|false|test|without)\b",
                    event["line"],
                    re.I,
                )
                (excluded if negative else hits).append(event["id"])
        if hits or excluded:
            rows.append(dict(name=name, hits=hits, excluded=excluded, check=action))
    return sorted(rows, key=lambda row: -len(row["hits"]))


def propose(s):
    rows = compare(s["events"])
    if (
        not rows
        or not rows[0]["hits"]
        or (len(rows) > 1 and len(rows[0]["hits"]) == len(rows[1]["hits"]))
    ):
        return dict(hypothesis="Unresolved", refs=[])
    return dict(hypothesis=rows[0]["name"], refs=rows[0]["hits"])


def review(s):
    book = next((b for b in BOOKS if b[0] == s["hypothesis"]), None)
    sources = {e["id"]: e for e in s["events"]}

    def supports(i):
        return (
            i in sources
            and matches(sources[i]["line"], book)
            and not re.search(
                r"\b(no|not|never|resolved|false|test|without)\b",
                sources[i]["line"],
                re.I,
            )
        )

    rows = compare(s["events"])
    leader = propose(s)["hypothesis"]
    ok = bool(
        rows
        and s["hypothesis"] == leader
        and not rows[0]["excluded"]
        and book
        and s["hypothesis"] in s["candidates"]
        and s["refs"]
        and all(map(supports, s["refs"]))
    )
    return dict(
        alternatives=rows,
        valid=ok,
        refs=list(dict.fromkeys(s["refs"])) if ok else [],
        hypothesis=s["hypothesis"] if ok else "Unresolved",
    )


def plan(s):
    return dict(
        action=next(
            (b[2] for b in BOOKS if b[0] == s["hypothesis"] and s["valid"]),
            "Collect correlated traces, recent changes and service metrics before recommending a fix.",
        )
    )


def write(s):
    return dict(
        summary=f"{s['service']} · {s['severity']} · {len(s['events'])} observations. "
        + (
            f"{s['hypothesis']} is consistent with {', '.join(s['refs'])}. Confirm causality before intervening."
            if s["valid"]
            else "Insufficient evidence for a supported hypothesis."
        )
    )


STAGES = [triage, timeline, retrieve, propose, review, plan, write]


def detail(i, s):
    return [
        s.get("severity", "") + " assigned",
        f"{len(s.get('events', []))} events ordered",
        (
            "1 runbook matched"
            if len(s.get("candidates", [])) == 1
            else f"{len(s.get('candidates', []))} runbooks matched"
        ),
        s.get("hypothesis"),
        f"{len(s.get('refs', []))} citations accepted"
        if s.get("valid")
        else "Evidence insufficient",
        "Review steps prepared",
        "Report assembled",
    ][i]


def pipeline(initial, live=False, graph=True):
    state = dict(initial, trace=[])
    stages = STAGES.copy()
    if live:
        from .provider import search, investigate, specialists

        stages[2:4] = [search, investigate]
        stages = specialists(stages)

    # Time stage bodies only. Graph setup and stream scheduling are separate.
    durations = {}

    def timed(fn):
        def invoke(state):
            start = time.perf_counter()
            delta = fn(state)
            durations[fn.__name__] = (time.perf_counter() - start) * 1000
            return delta

        invoke.__name__ = fn.__name__
        return invoke

    stages = [timed(fn) for fn in stages]

    def sequential():
        for fn in stages:
            yield fn(state)

    def compiled():
        from langgraph.graph import StateGraph, START, END

        g = StateGraph(State)
        prev = START
        for fn in stages:
            g.add_node(fn.__name__, fn)
            g.add_edge(prev, fn.__name__)
            prev = fn.__name__
        g.add_edge(prev, END)
        for update in g.compile().stream(state, stream_mode="updates"):
            yield next(iter(update.values()))

    for i, delta in enumerate(compiled() if graph else sequential()):
        ms = round(durations[stages[i].__name__], 3)
        usage = delta.pop("usage", None)
        state.update(delta)
        step = dict(role=ROLES[i], detail=detail(i, state), ms=ms)
        if usage:
            step["usage"] = usage
        if delta.get("advisory"):
            step["detail"] += " · AI note — " + delta["advisory"]
        state["trace"].append(step)
        yield {"step": step}
    yield {"result": state}
