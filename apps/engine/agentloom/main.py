"""ASGI entrypoint for development: uv run uvicorn agentloom.main:app --port 8765 (the API is under /api)."""

from .app import create_app
from .keys import KEY_NAMES
from .paths import load_env_file
from .web import serve
from .winloop import keep_listening

keep_listening()  # Windows: one aborted connection must not stop the engine from accepting new ones

load_env_file(skip=KEY_NAMES)  # settings from the repository .env; API keys stay out of the environment (keys.py)
app = serve(create_app())
