import os, secrets, json, importlib.util, time
from fastapi import FastAPI, HTTPException, Header
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from relay.engine import pipeline
from relay.questions import Passage, Question, ask
from relay.config import configured, provider
from relay.evaluation import SUITE

app = FastAPI(title="Relay", docs_url=None, redoc_url=None)
GRAPH = importlib.util.find_spec("langgraph") is not None


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid")
    logs: str = Field(min_length=1, max_length=10000)
    service: str = Field(min_length=1, max_length=80)
    live: bool = False
    passages: list[Passage] = Field(default_factory=list, max_length=5)

    @field_validator("logs", "service")
    @classmethod
    def nonempty(cls, v):
        if not v.strip() or "\x00" in v or len(v.splitlines()) > 200:
            raise ValueError("Use 1–200 nonempty input lines")
        return v


def authorize(token):
    key = os.getenv("RELAY_TOKEN", "")
    if not key or not secrets.compare_digest(
        (token or "").encode(), ("Bearer " + key).encode()
    ):
        raise HTTPException(403, "Operator access required")
    if not os.getenv("DATABASE_URL"):
        raise HTTPException(503, "Live providers not configured")


@app.get("/api/history")
def history(authorization: str | None = Header(None)):
    authorize(authorization)
    from relay.provider import recent

    return recent()


@app.post("/api")
@app.post("/api/")
@app.post("/api/run")
def run(body: Question | Request, authorization: str | None = Header(None)):
    if isinstance(body, Question):
        authorize(authorization)
        if (
            not configured()
            or not body.logs.strip()
            or len(body.logs.splitlines()) > 200
        ):
            raise HTTPException(422, "Check logs and configuration")
        try:
            return ask(body)
        except Exception as exc:
            code = 429 if getattr(exc, "status_code", None) == 429 else 502
            raise HTTPException(code, "Could not verify provider response") from None
    if body.live:
        authorize(authorization)
        if not GRAPH or not configured():
            raise HTTPException(503, "Live providers not configured")

    def stream():
        try:
            for event in pipeline(body.model_dump(), body.live, GRAPH):
                if body.live and "result" in event:
                    from relay.provider import save

                    event["result"]["provider"] = provider()
                    save({k: v for k, v in event["result"].items() if k != "passages"})
                yield json.dumps(event) + "\n"
        except Exception as exc:
            if getattr(exc, "status_code", None) == 429:
                yield '{"error":"Provider rate limit reached. Wait before retrying or use demo mode."}\n'
                return
            yield '{"error":"Investigation failed. Check provider configuration, quota and database setup."}\n'

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/benchmark")
def benchmark():
    rows = []
    for service, logs, gold, refs in SUITE:
        start = time.perf_counter()
        r = list(pipeline(dict(service=service, logs=logs), graph=GRAPH))[-1]["result"]
        rows.append(
            dict(
                service=service,
                expected=gold,
                citations=r["refs"] == refs,
                actual=r["hypothesis"],
                ms=round((time.perf_counter() - start) * 1000, 2),
            )
        )
    return rows


@app.get("/api")
@app.get("/api/")
def gateway(op: str = "", authorization: str | None = Header(None)):
    if op == "history":
        return history(authorization)
    if op == "benchmark":
        return benchmark()
    return {"status": "ready", "graph": GRAPH}
