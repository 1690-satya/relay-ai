// Only the private application backend should have the shared embedding secret.
const session = new Supabase.ai.Session("gte-small");
Deno.serve(async (req) => {
  const key = Deno.env.get("RELAY_EMBED_SECRET");
  if (!key || key.length < 32 || req.headers.get("authorization") !== "Bearer " + key)
    return new Response("Forbidden", { status: 403 });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const body = await req.json().catch(() => null);
  if (typeof body?.input !== "string" || !body.input.trim() || body.input.length > 8192)
    return new Response("Invalid input", { status: 400 });
  const embedding = await session.run(body.input, {mean_pool: true, normalize: true});
  return Response.json({embedding: Array.from(embedding)});
});
