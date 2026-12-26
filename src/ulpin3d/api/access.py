"""Read-only mode: anyone may look and calculate, but nothing is stored.

ULPIN_READ_ONLY=1 switches it on. The hosting commands do so by default, because the server has no login. Two locks work together: this one refuses
every request that is not a read, except the calculations named below, so a new route is refused until somebody adds it here. And the registry
opens its database so that SQLite refuses to write, whatever the route.
"""
import os

from starlette.responses import JSONResponse

# They answer a question that needs a body, and store nothing.
CALCULATIONS = frozenset({"/units/propose", "/verify", "/api/validation/run"})
REFUSAL = "This server is read-only, so nothing was stored. Run the project on your own computer to register objects."
_WORDS = {"": False, "0": False, "false": False, "no": False, "off": False, "1": True, "true": True, "yes": True, "on": True}


def read_only() -> bool:
    word = os.environ.get("ULPIN_READ_ONLY", "").strip().lower()
    if word not in _WORDS:  # a typing error must not open the server
        raise ValueError(f"ULPIN_READ_ONLY has to be 1 or 0, not {word!r}")
    return _WORDS[word]


class ReadOnlyGuard:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and read_only() and scope["method"] not in ("GET", "HEAD", "OPTIONS") and scope["path"] not in CALCULATIONS:
            await JSONResponse({"detail": REFUSAL}, status_code=403)(scope, receive, send)
            return
        await self.app(scope, receive, send)
