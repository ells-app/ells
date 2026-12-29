"""Write the engine's OpenAPI document to a file (used by `npm run gen:types`)."""

import json
import sys
import tempfile
from pathlib import Path

from ..app import create_app


def main() -> None:
    out = Path(sys.argv[1])
    # Use a throwaway data dir so exporting never touches the real database.
    with tempfile.TemporaryDirectory() as tmp:
        app = create_app(Path(tmp))
        spec = app.openapi()
        app.state.store.engine.dispose()  # release the SQLite file (needed on Windows)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(spec, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
