"""Explicit offline test adapter; production never imports this launcher."""
from pathlib import Path
import runpy
import sys

fixture = Path(sys.argv[1]).resolve()
worker = Path(sys.argv[2]).resolve()
sys.path.insert(0, str(fixture))
runpy.run_path(str(fixture / 'sitecustomize.py'), run_name='offline_setup')
runpy.run_path(str(worker), run_name='__main__')
