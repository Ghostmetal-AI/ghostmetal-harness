"""Profile-local mutable paths; never discover or migrate install-local caches."""
from __future__ import annotations

import os
from pathlib import Path


def resolve_state_dir(environment=None, home=None):
    environment = os.environ if environment is None else environment
    explicit = environment.get("GM_WEB_STATE_DIR")
    if explicit:
        directory = Path(explicit)
        if not directory.is_absolute():
            raise ValueError("GM_WEB_STATE_DIR must be absolute")
        return directory.resolve()
    # Match JS dataHome(): explicit DSH_HOME, otherwise ~/.ghostmetal.
    data_home = Path(environment["DSH_HOME"]) if environment.get("DSH_HOME") else Path(home or Path.home()) / ".ghostmetal"
    return (data_home / "workbench" / "web").resolve()
