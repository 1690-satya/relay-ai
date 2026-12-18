"""No external accounts. Use a temporary local pgvector database and mock model transport."""

import os, json, subprocess, httpx
from unittest.mock import patch
from fastapi.testclient import TestClient
from api.index import app
from relay import provider as p
from relay.engine import CASES, BOOKS

chat = p.ChatOpenAI
connect = p.psycopg.connect
calls = []


def respond(req):
    body = json.loads(req.content)
    assert body["tool_choice"] == "required" and not body["parallel_tool_calls"]
    names = [t["function"]["name"] for t in body["tools"]]
    if "Assessment" in names:
        name, args = (
            "Assessment",
            dict(note="Check E4", evidence=["E4"], challenge=False),
        )
    elif "conclude" in names:
        name, args = "conclude", dict(hypothesis=BOOKS[0][0], refs=["E4", "E5"])
    else:
        name, args = "inspect_event", dict(event_id="E4")
    calls.append(name)
    tool_call = dict(
        id=f"call_{len(calls)}",
        type="function",
        function=dict(name=name, arguments=json.dumps(args)),
    )
    msg = dict(role="assistant", content=None, tool_calls=[tool_call])
    return httpx.Response(
        200,
        json=dict(
            id="test",
            object="chat.completion",
            created=1,
            model=body["model"],
            choices=[dict(index=0, finish_reason="tool_calls", message=msg)],
        ),
    )


def model(**kwargs):
    return chat(
        **kwargs, http_client=httpx.Client(transport=httpx.MockTransport(respond))
    )


class Vectors:
    def embed_documents(self, texts):
        return [[float(i == j) for i in range(384 if p.provider()=="groq" else 1536)] for j, _ in enumerate(texts)]

    def embed_query(self, text):
        return self.embed_documents([text])[0]


def check(mode):
    calls.clear()
    with (
        patch.dict(
            os.environ,
            dict(RELAY_PROVIDER=mode, GROQ_API_KEY="test", SUPABASE_URL="https://example.invalid", RELAY_EMBED_SECRET="x"*32, OPENAI_API_KEY="unit", RELAY_TOKEN="test", DATABASE_URL="local"),
        ),
        patch.object(p, "ChatOpenAI", model),
        patch.object(p, "vectors", Vectors),
        patch.object(
            p.psycopg,
            "connect",
            lambda *a, **kw: connect(
                "postgresql://postgres@127.0.0.1:55437/postgres?sslmode=disable",
                connect_timeout=4, prepare_threshold=None,
            ),
        ),
    ):
        p.seed()
        assert p.nearest("pool")[0] == BOOKS[0][0]
        client = TestClient(app, headers={"Authorization": "Bearer test"})
        _, service, logs = CASES[0]
        events = client.post(
            "/api", json=dict(service=service, logs=logs, live=True)
        ).text.splitlines()
        result = json.loads(events[-1])
        if "error" in result:
            from relay.engine import pipeline

            list(pipeline(dict(service=service, logs=logs), True))
        assert result["result"]["valid"] and len(events) == 8
        assert (
            calls.count("Assessment") == 6
            and "inspect_event" in calls
            and "conclude" in calls
        )
        history = client.get("/api?op=history").json()
        assert history[0]["provider"] == mode
        assert history[0]["refs"] == ["E4", "E5"]
        print("Graph, tool dispatch, vector retrieval, history passed", calls)


if __name__ == "__main__":
    server = subprocess.Popen(
        ["node", "tests/pg/server.mjs"], stdout=subprocess.PIPE, text=True
    )
    try:
        assert server.stdout.readline().strip() == "ready"
        check("openai")
        check("groq")
    finally:
        server.terminate()
        server.wait(timeout=10)
