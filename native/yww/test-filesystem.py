"""Test the browser's lazy file bridge with synthetic files, no game data."""
import os
from pathlib import Path
import runpy
import subprocess

HERE = Path(__file__).resolve().parent
builder = runpy.run_path(str(HERE / "build-runtime.py"))
output = builder["WORK"] / "filesystem-probe.js"
output.parent.mkdir(parents=True, exist_ok=True)
env = builder["build_environment"]()
subprocess.run([
    "em++", "-std=c++20", "-O1", str(HERE / "filesystem-probe.cpp"),
    "--no-entry", "-sASYNCIFY=2", "-sASYNCIFY_STACK_SIZE=131072",
    "-sJSPI=1",
    '-sASYNCIFY_IMPORTS=["woolly_ensure_title_file_async"]',
    '-sJSPI_IMPORTS=["woolly_ensure_title_file_async"]',
    '-sJSPI_EXPORTS=["filesystem_probe_case"]',
    "-sFORCE_FILESYSTEM=1", "-sALLOW_MEMORY_GROWTH=1", "-sMODULARIZE=1",
    "-sEXPORT_ES6=1", "-sENVIRONMENT=web",
    '-sEXPORTED_FUNCTIONS=["_filesystem_probe_case","_filesystem_probe_enable_source","_malloc","_free"]',
    '-sEXPORTED_RUNTIME_METHODS=["FS","ccall"]', "-o", str(output),
], env=env, check=True)
env["YWW_FILESYSTEM_PROBE"] = str(output)
subprocess.run(["node", "--test",
    str(builder["APP"] / "web/private/develop/ywwgme/game-mount.test.js")],
    env=env, check=True)
