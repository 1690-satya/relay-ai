# Relay AI

At 09:12, a new version of the dispatch gateway goes out. Seven minutes later, the API stops responding. Would you roll back the release?

That’s the first case you’ll see in [Relay](https://relay-ai-threadripper.vercel.app/). I built it so I could trace a suggested cause back to the exact log lines that support it.

[Try the guided demo](https://relay-ai-threadripper.vercel.app/?demo=1) and choose **Find the clues**, then **Test the finding**. Click **Remove E4 + E5**. Those two lines mention a pool timeout and an exhausted pool. Without them, the outage is still critical, but Relay changes its diagnosis to *Unresolved*. Even with both lines present, we still don’t know whether the release caused the pool to fill up.

## What happens when two things go wrong?

In the [second case](https://relay-ai-threadripper.vercel.app/?mixed=1), an upstream service returns HTTP 429 just before the database errors start. Open **Hypotheses** to see the evidence for each explanation. Two lines point to the connection pool and one points to throttling. Both problems could be real.

I chose to show the matching lines and their counts. I don’t have enough labeled incidents to turn those counts into meaningful probabilities.

From the overview choose **Ask a question**, then **Load sample guide & prepare a question**. Press Send to ask *“When do we notify the database engineer?”* Expand the citation to read the passage Relay used.

The public examples run on rules and keyword search, so you can try them without an account or API key. Live mode uses Groq or OpenAI and requires an operator token. All the incidents here are fictional.

## What happens when the evidence disappears?

Open [Run lab](https://relay-ai-threadripper.vercel.app/?lab=1). The waterfall times each stage of a fresh rule-based replay of the sample. Click a bar to see its output. Remove the cited lines in Evidence replay and compare the result with the original. The replay runs in your browser and leaves the case untouched.

Try **Restart service** under Decision policy. Relay blocks it. Switch to **Prepare team handoff** to inspect the draft, approve or reject it, and export the review. This is a browser exercise. Decisions last for the current case in memory, and Relay has no access to your infrastructure.

Prompt comparison uses local rules in the demo. In live mode it sends two independent questions about the original logs to the configured model. Investigation token counts come from the model responses. Enter your own rates to estimate chat costs, excluding embeddings and follow-ups.

## How it works

The [Next.js dashboard](app/dashboard.ts) sends the logs to [FastAPI](api/index.py). The server streams results as each of the seven [LangGraph stages](relay/engine.py) finishes. Click a stage to see what it produced.

The first two stages assign a priority and put events in order. Each event keeps its original line number, so you can find it again in the source file. The next two retrieve runbooks and propose an explanation. In live mode, the model can [inspect a log entry or refine its search](relay/provider.py) before it answers.

The evidence reviewer is where I put the strictest checks. A citation has to exist and match a symptom in the proposed runbook. If two explanations tie for the lead, Relay leaves the case open. The last two stages suggest a check and write a report. Relay never makes changes to the affected service.

### Where it falls short

Relay knows six failure modes. Its phrase matching can miss unfamiliar wording, and two copies of the same error can give one explanation more weight than it deserves. A useful next test would be to replay a noisy incident with duplicate logs and see whether the ranking changes.

The [12 test cases](relay/evaluation.py) check the expected diagnosis and the exact event IDs cited by the rules. Six deliberately expect *Unresolved*. They tell me when a code change breaks familiar cases. They don’t tell me how often the model would get a real outage right.

## Run it locally

For the quickest look, download [Relay.html](Relay.html) and open it in a browser. It works offline.

To run the full app, I used Python 3.12 and Node.js 24. From the repository root, start the API in PowerShell or a terminal with a virtual environment activated.

```sh
python -m pip install -r requirements.txt
python -m uvicorn api.index:app --port 8000
```

In a second terminal, start the dashboard.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Leave the operator token blank for demo mode.

<details>
<summary>Connect Supabase and a model provider</summary>

Run [schema.sql](schema.sql) in a dedicated Supabase project. The tables live in the private `relay` schema with row-level security enabled. Use a TLS pooler connection for `DATABASE_URL`. A restricted runtime role needs schema access, runbook reads, history reads and inserts, sequence access and matching policies. Seed the runbooks separately with a role that can write them.

Set the variables in the API process or in Vercel’s production settings. [The example file](.env.example) lists the names. Generate a random `RELAY_TOKEN` for the operator. This is the only secret you enter in the dashboard.

- **Groq** — Set `RELAY_PROVIDER=groq`, `GROQ_API_KEY` and `SUPABASE_URL`. The default model is `openai/gpt-oss-20b`. Deploy [relay-embed](supabase/functions/relay-embed/index.ts) with the included Supabase configuration. Set the same random `RELAY_EMBED_SECRET` of at least 32 characters in FastAPI and the Edge Function secrets. The function checks this secret itself. GTE-small produces 384-dimensional vectors.
- **OpenAI** — Set `RELAY_PROVIDER=openai` and `OPENAI_API_KEY`. The defaults are `gpt-4.1-mini` and `text-embedding-3-small`. The 1,536-dimensional vectors go into a separate table.

Run `python -m relay.provider` with the server variables set to seed the runbooks. Otherwise the first live search attempts to seed an empty table. An investigation usually makes eight or nine chat requests plus embedding calls. Check your provider limits before running several cases.

On Vercel, deploy the repository root as a Next.js project. Redeploy after changing environment variables. Check `/api` for readiness, then try a synthetic case and look for its report in private history.

</details>

<details>
<summary>What gets sent and saved?</summary>

Use synthetic or redacted logs. The interface accepts up to 200 lines or 10,000 characters. Live mode sends incident data to the configured providers. Completed live reports stay in PostgreSQL until removed. The operator token grants access to the latest 20 reports. This is a single-operator app. Demo history stays in the browser.

Text and Markdown attachments stay in the current tab. Each file can be up to 100 KB, with a combined limit of 180 passages. The browser splits text into passages of up to 780 characters and shortlists five using keyword overlap. In live mode, the server sends those passages for embedding and keeps up to three by cosine similarity. The six built-in runbooks use pgvector separately.

[Follow-up questions](relay/questions.py) can use the last four exchanges, up to 16 log excerpts and relevant references. Citations beginning with E point to events, R to built-in runbooks and D to uploaded documents. Relay checks that the IDs exist. You still need to read the source to judge the answer.

Chat and raw attachment passages are omitted from database history. Generated notes and downloaded reports can contain excerpts.

</details>

<details>
<summary>Run the tests</summary>

```sh
python -m tests.check
npm ci --prefix tests/pg
python -m tests.live
npm run offline
node tests/offline.mjs
npm run build
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

Despite its name, `tests.live` uses mocked provider responses and a temporary PGlite database on port 55437. It exercises tool calls, vector retrieval, follow-up questions and history without spending API credits.

The browser tests run at 390 and 1280 pixels. Set `RELAY_URL` to the running dashboard to test the connected app. Otherwise they open the standalone export. Run `npm run offline` after editing the dashboard, sample cases or runbooks.

</details>
