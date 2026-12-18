import json
from fastapi.testclient import TestClient
from api.index import app
from relay.engine import CASES, review, pipeline

c = TestClient(app)
for _, service, logs in CASES:
    data = dict(service=service, logs=logs)
    res = c.post("/api/run", json=data)
    events = [json.loads(line) for line in res.text.splitlines()]
    assert len(events) == 8 and len(events[-1]["result"]["trace"]) == 7, events
    assert c.post("/api/run", json={**data, "live": True}).status_code == 403
    assert c.get("/api/history").status_code == 403
    assert c.post("/api/run", json=dict(service=service, logs=" ")).status_code == 422
for logs in [
    "INFO no pool timeout",
    "ERROR certificate expired test",
    "WARN packets dropped",
]:
    assert not list(pipeline(dict(service="x", logs=logs), graph=False))[-1]["result"][
        "valid"
    ]
r = list(pipeline(dict(service="x", logs=CASES[0][-1]), graph=False))[-1]["result"]
assert not review(dict(r, refs=["E999"]))["valid"]
assert not review(dict(r, refs=["E1"]))["valid"]
rows = c.get("/api/benchmark").json()
assert all(x["citations"] and x["actual"] == x["expected"] for x in rows)
print(rows)
assert c.get("/api?op=history").status_code == 403
assert len(c.get("/api?op=benchmark").json()) == 12
assert len(c.post("/api", json=data).text.splitlines()) == 8

from relay.questions import Answer, checked_answer

assert (
    c.post("/api", json={"question": "Why?", "logs": "WARN timeout"}).status_code == 403
)
assert not checked_answer(Answer(answer="E99", citations=["E1"]), {"E1": "ok"})[
    "citations"
]
assert not checked_answer(Answer(answer="Missing", citations=["D99"]), {})["citations"]
mixed = c.post(
    "/api", json=dict(service="dispatch", logs=CASES[-1][2])
).text.splitlines()
final = json.loads(mixed[-1])["result"]
assert [a["hits"] for a in final["alternatives"]] == [["E3", "E4"], ["E2"]]
assert all(s["ms"] >= 0 for s in final["trace"])
