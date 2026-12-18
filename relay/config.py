"""Select both providers together. Never send OpenAI credentials to Groq."""
import os

def provider():
    return os.getenv("RELAY_PROVIDER") or ("groq" if os.getenv("GROQ_API_KEY") else "openai")

def configured():
    required = {
        "openai": ["OPENAI_API_KEY"],
        "groq": ["GROQ_API_KEY", "SUPABASE_URL", "RELAY_EMBED_SECRET"],
    }.get(provider())
    return bool(required and all(os.getenv(k) for k in required))
