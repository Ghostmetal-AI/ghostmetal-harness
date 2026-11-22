import json
import os
from pathlib import Path
import runpy
import sys
import time

sys.path.insert(0, str(Path(__file__).parent))
from worker_stubs import install

install()
worker = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(worker.parent))
namespace = runpy.run_path(str(worker), run_name="offline_state_test")
state = namespace["_load_history"].__globals__
state["_load_history"]()
state["_load_search_cache"]()
before = {"history": sorted(state["HISTORY"]), "search": sorted(state["SEARCH_CACHE"])}
label = sys.argv[2]
state["_record_history"](label, {"terminal": "SUCCESS", "method": "scrapling-http", "elapsedMs": 1}, [])
state["SEARCH_CACHE"][label] = {"ts": time.time(), "payload": {"marker": label}}
state["_save_search_cache"]()
result = {"before": before, "stateDir": str(state["STATE_DIR"]), "historyPath": str(state["HISTORY_PATH"]), "searchPath": str(state["SEARCH_CACHE_PATH"])}
state["close"]()
sys.__stdout__.write(json.dumps(result) + "\n")
