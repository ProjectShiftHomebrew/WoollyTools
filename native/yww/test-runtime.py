"""Build and run synthetic native runtime regressions; no game data needed."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import runpy
import subprocess

HERE = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    builder = runpy.run_path(str(HERE / "build-runtime.py"))
    prepared = builder["prepare_sources"](args.source.resolve())
    builder["patch_yww_null_fetch_shader_buffer"](prepared)
    builder["patch_yww_null_shader_bindings"](prepared)
    env = builder["build_environment"]()
    output = builder["WORK"] / "native-tests"
    output.mkdir(parents=True, exist_ok=True)
    compiler = os.environ.get("CXX", "c++")
    is_emscripten = Path(compiler).name.startswith("em++")
    flags = ["-std=c++20", "-O1",
             f"-I{prepared / 'nWiiURuntime/include'}",
             f"-I{prepared / 'nWiiUAnalyzer/include'}"]
    if is_emscripten:
        flags.append("-fexceptions")
    sources = [prepared / f"nWiiURuntime/src/{name}.cpp"
               for name in builder["RUNTIME_UNITS"]]
    sources.append(HERE / "runtime-tests.cpp")
    sources.append(HERE / "filesystem-probe.cpp")

    def compile_one(source):
        target = output / (source.stem + ".o")
        subprocess.run(
            [compiler, *flags, "-c", str(source), "-o", str(target)],
            check=True, env=env,
        )
        return str(target)

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        objects = list(pool.map(compile_one, sources))
    binary = output / ("runtime-tests.js" if is_emscripten else "runtime-tests")
    link = [compiler, *objects]
    if is_emscripten:
        link.extend(["-sEXIT_RUNTIME=1", "-sENVIRONMENT=node",
                     "-sNO_DISABLE_EXCEPTION_CATCHING=1",
                     "-sSTACK_SIZE=1048576"])
    link.extend(["-o", str(binary)])
    subprocess.run(link, check=True, env=env)
    run = ["node", str(binary)] if is_emscripten else [str(binary)]
    subprocess.run(run, check=True, env=env)


if __name__ == "__main__":
    main()
