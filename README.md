# Relay AI | Multi-Agent Incident Investigation & Intelligence Platform

A portfolio prototype for engineers investigating software reliability incidents. All example dispatch, radio and fleet systems are fictional. No connection to emergency services. Use only synthetic or approved redacted inputs.

[Interactive demo](https://relay-ai-threadripper.vercel.app/?demo=1) · [Investigation dashboard](https://relay-ai-threadripper.vercel.app/)

## Compare two explanations and question the evidence

[Open the mixed incident](https://relay-ai-threadripper.vercel.app/?mixed=1). In **Hypotheses**, compare the pool errors at E3 and E4 with the HTTP 429 at E2. The bars count direct phrase matches among the six runbooks. They are not confidence estimates. The reviewer withholds tied leading diagnoses, rejected citations and candidates with conflicting negation or test markers. Related events can have multiple causes.

Click each **Agent workflow** stage for its purpose and recorded output. The server streams stage completions and elapsed time including orchestration overhead. The bundled examples use local rules. Select **Documents → Load sample SOP** and ask **When do we notify the database engineer?** Expand D1 to compare the response with its source. Demo chat is extractive and keyword-based. To use the model, create a live investigation, attach a runbook before submitting or open Documents on the live result.

### Data flow and limits

- Text and Markdown attachments are split at paragraph boundaries and into chunks of up to 780 characters. Files are limited to 100 KB each and 180 total passages. Uploaded files are held in tab memory. Clear files and chat to remove them. Reports you download can include chat answers and cited text.
- In live mode, a weighted lexical search shortlists up to five passages. The backend embeds those passages and the query, ranks by cosine similarity and keeps up to three. These passages inform the response planner and question answering. The existing curated runbook library remains in pgvector. Attachment embeddings are request-scoped.
- POST /api with logs, question, optional turns and passages requires the operator token. The model sees up to four previous exchanges, at most 16 event excerpts, matched runbooks and retrieved passages. Source prefixes E, R and D identify events, built-in runbooks and attachments. The server checks that cited IDs exist. This does not establish that every generated claim follows from its citations.
- The interface keeps up to 20 exchanges for the active incident. Chat and uploaded passages are omitted from database history, although generated agent notes may contain excerpts. Use redacted examples. Provider quotas apply to live mode.

## Demonstrate the evidence check in 60 seconds

1. Open the guided demo. A deployment precedes an outage, but only E4 and E5 directly support database pool exhaustion.
2. Choose **Remove E4 + E5**. E6 keeps the priority at P1. The diagnosis becomes unresolved because the evidence for a specific failure mode disappeared.
3. Restore the logs, select stage 03 to inspect retrieval, then stage 05 to inspect evidence review. Select stage 07 and open the report. Filter to cited events and download the report.
4. For a different case, run the radio bridge sample from New investigation. Leave the operator field empty for the server demo. Live mode requires private credentials.

The guided view recalculates browser rules locally. It does not send model requests or save experiments in history. Only live mode uses the model, embedding service and private PostgreSQL history.

## Two-minute walkthrough

Open Relay.html in Chrome or Edge. No installation, credit card or network required. Start with Dispatch API latency and switch to Cited only. E4 and E5 document pool exhaustion. E1 shows a deployment but does not establish causality. Click Report to save the evidence as plain text.

Choose New investigation and run the radio bridge scenario. Then try the packet loss case. The reviewer withholds a diagnosis when the six runbooks cannot support it. Open History and Benchmarks. The twelve cases are regression checks, not a general accuracy estimate. The offline version replays stages using browser rules. Browser storage may be disabled for local files.

## Architecture

Next.js App Router mounts a TypeScript dashboard with Tailwind CSS and shared styles. The standalone export uses the same dashboard and a TypeScript implementation of the demo rules. POST /api receives service, logs and optional live. FastAPI streams seven newline-delimited JSON step objects followed by a result or an error. GET /api?op=benchmark runs the demo suite. GET /api?op=history requires operator authorization.

LangGraph orchestrates seven nodes. Live mode adds LangChain and Groq or OpenAI to every role.

| Role | Responsibility |
|---|---|
| Triage | Assign priority from the highest logged level and summarize impact |
| Timeline analyst | Preserve line IDs, order compatible timestamps and flag gaps |
| Knowledge retrieval | Merge exact phrase matches with pgvector cosine results and a model-refined search |
| Hypothesis analyst | Inspect an observation or retrieve more context, then propose a cited hypothesis within three tool rounds |
| Evidence reviewer | Reject unknown or mismatched citations and simple negations. An independent model can veto a match |
| Response planner | Select reviewed runbook instructions and suggest a read-only check |
| Report writer | Assemble a deterministic handoff with evidence and a model-generated follow-up question |

Only role notes are model commentary. Check them independently. Evidence validation is lexical and cannot prove causality. Multiple simultaneous faults, time zones, contradictory logs and unfamiliar wording can defeat these heuristics. Equally ranked leading hypotheses are withheld in demo mode. No remediation executes. No model call runs in demo mode.

## Local development

Use Python 3.12 and Node 24. From the repository root in Windows PowerShell, use two terminals.

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt httpx
.venv\Scripts\python -m uvicorn api.index:app --port 8000
```

```powershell
npm ci
npm run dev
```

Visit http://localhost:3000. Without LangGraph the FastAPI demo can use the sequential runner. Live mode requires all dependencies. Run npm run build before release. The Node dependency lock is included.

## Deployment and live setup

1. Import the repository root as a Next.js project in Vercel Hobby. The single Python function lives at api/index.py. Start without secrets. Check /api for ready and test the sample case, streamed response, report and benchmarks. Check build size, function duration and usage in Vercel before enabling live runs. If the Python bundle exceeds plan limits, deploy Relay.html as index.html in a separate static project for a demo-only portfolio link.
2. For optional live testing create a dedicated Supabase project, run schema.sql as database owner in the SQL editor and use a TLS PostgreSQL connection string from Connect. The private relay schema uses row level security. Seed with the owner, keep runtime grants limited to usage on relay and extensions, select on books, select and insert on runs, sequence usage and corresponding RLS policies if using a restricted role. Never expose database access to the frontend.
3. Choose one provider below. Store secrets in the server environment, never in Git, browser code or chat. Set DATABASE_URL to the project's PostgreSQL pooler URI and RELAY_TOKEN to an independent random operator password. Only this operator password goes into the Live mode form. The default demo needs no environment variables.
   - **Groq and Supabase** — Set RELAY_PROVIDER=groq, GROQ_API_KEY and SUPABASE_URL. The default GROQ_MODEL is openai/gpt-oss-20b. Deploy supabase/functions/relay-embed with the included Supabase config. This function checks a custom bearer secret instead of a Supabase JWT. Generate a separate random RELAY_EMBED_SECRET of at least 32 characters and set the same value in Supabase Edge Function secrets and the FastAPI environment. The function rejects requests when unconfigured. It uses GTE-small with a separate 384-dimensional index table.
   - **OpenAI** — Set RELAY_PROVIDER=openai and OPENAI_API_KEY. OPENAI_MODEL defaults to gpt-4.1-mini. Embeddings use text-embedding-3-small in the 1536-dimensional books table.
   - From a shell with the server variables set, run `python -m relay.provider` to seed the six runbooks. Empty indexes are seeded on first live search. The first request can take longer. Each full investigation makes 8–9 chat requests plus embedding calls. Free-tier quotas may be reached even with one long case. Review provider costs before enabling live mode.
4. Redeploy and enter only the operator token in Live mode. Use synthetic logs. Expect multiple paid calls per case. An empty token runs the demo. Verify that a saved investigation appears in private history and that invalid authorization returns 403. Streaming relies on the client connection. A disconnect or provider timeout may interrupt the run.
5. This is single-operator software. Live logs go to your selected inference and embedding providers and completed records persist in PostgreSQL until removed. History returns the newest 20. Demo storage keeps up to 20 runs per browser. Before wider use add individual authentication, per-user isolation, rate limits, retention controls, redaction, spending controls and monitoring. Keep the public portfolio deployment in demo mode.

## Verification

```sh
python -m tests.check
npm run offline
node tests/offline.mjs
npm run build
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

The included GitHub Actions workflow runs these checks without paid credentials. The Node test exercises the exported script with simulated DOM controls. Playwright checks actual layouts at 390 and 1280 pixels. Benchmark latency excludes UI animation. Run live provider checks separately before claiming a deployed AI system.

## Integration testing without credentials

Run `npm ci --prefix tests/pg` followed by `python -m tests.live`. This spins up disposable PGlite with the pgvector extension on loopback port 55437. It runs schema.sql, seeds deterministic test vectors, invokes the seven-node graph through FastAPI and verifies the saved report via private history. A mocked HTTP transport supplies simulated tool calls for both providers. No real embedding quality, hosted database, TLS, provider latency or cloud costs are measured.

The benchmark suite in relay/evaluation.py covers all six runbooks plus six cases where the diagnosis should be withheld. It compares the predicted label and ordered evidence IDs against hand-written expectations. Run npm run offline after changing cases or runbooks. The UI accepts UTF-8 .txt and .log files with up to 200 lines and 10,000 characters. Check imported contents before submitting.

The GitHub workflow performs both browser checks. Set RELAY_URL to the running Next.js origin to exercise the connected demo locally. The optional CHROME_PATH variable selects an installed Chromium executable.
