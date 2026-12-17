"""Prepare per-shard native wrappers for the browser YWW runtime."""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path


BLOCK_DEFINITION = re.compile(
    r'extern "C" void (block_([0-9a-fA-F]{8}))\([^)]*\)\s*\{'
)
BLOCK_REFERENCE = re.compile(r"\b(block_[0-9a-fA-F]{8})\s*\(")


def _write_if_changed(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_text() == content:
        return
    path.write_text(content)


def _optimize_yww_crc16_block(source: str, shard: str) -> str:
    """Fuse the game's byte-at-a-time CRC16 loop into one native block per byte."""
    if shard != "shard_5830.cpp" or "block_02ce0960" not in source:
        return source

    original = '''extern "C" void block_02ce096c(nwii::runtime::CPUContext& cpu,
                               nwii::runtime::GuestMemory& memory) {
    (void)memory;
    // 0x02CE096C: 0x39800000
    ++cpu.instruction_count;
    cpu.gpr[12] = 0 + static_cast<uint32_t>(0);
    cpu.pc += 4;
    cpu.pc = 0x02CE0970;
}'''
    optimized = '''extern "C" void block_02ce096c(nwii::runtime::CPUContext& cpu,
                               nwii::runtime::GuestMemory& memory) {
    ++cpu.instruction_count;
    cpu.gpr[12] = 0;
    cpu.pc = 0x02CE0970;
    yww_fast_crc16_byte(cpu, memory);
}'''
    if source.count(original) != 1:
        raise ValueError("YWW CRC16 block signature changed; refusing unsafe optimization")
    source = source.replace(original, optimized, 1)

    helper = r'''
static void yww_fast_crc16_byte(nwii::runtime::CPUContext& cpu,
                                nwii::runtime::GuestMemory& memory) {
    using namespace nwii::runtime;
    uint32_t crc = cpu.gpr[3] & 0xFFFFu;
    uint32_t high_bits = 0;
    bool last_high = false;
    for (uint32_t bit = 0; bit < 8; ++bit) {
        last_high = (crc & 0x8000u) != 0;
        cpu.gpr[9] = last_high ? 0x8000u : 0u;
        if (last_high) {
            cpu.gpr[11] = (crc << 1) & 0xFFFFFFFEu;
            ++high_bits;
            crc = ((crc << 1) ^ 0x1021u) & 0xFFFFu;
        } else {
            crc = (crc << 1) & 0xFFFEu;
        }
    }

    cpu.gpr[3] = crc;
    cpu.gpr[12] = 8;
    cpu.pc = last_high ? 0x02CE0984u : 0x02CE0998u;
    ppc::cmpi(cpu, 0, 12, 8);
    cpu.pc = 0x02CE09A4u;
    // Eight iterations execute 48 base inner-loop instructions; each set high
    // bit takes two more, and a high final bit also executes block 0x02CE0990.
    cpu.instruction_count += 48u + 2u * high_bits + (last_high ? 1u : 0u);

    ++cpu.instruction_count;
    ppc::lbz(cpu, memory, 0, 4, 0);
    ++cpu.instruction_count;
    cpu.gpr[10] += 1;
    cpu.pc += 4;
    ++cpu.instruction_count;
    cpu.gpr[4] += 1;
    cpu.pc += 4;
    ++cpu.instruction_count;
    ppc::cmpl(cpu, 0, 10, 5);
    ++cpu.instruction_count;
    ppc::xor_(cpu, 3, 3, 0, false);
    ++cpu.instruction_count;
    ppc::bc(cpu, 0x02CE096C, 12, 0, false);
}
'''
    include = '#include "runtime/ppc_semantics.h"\n'
    if source.count(include) < 1:
        raise ValueError("YWW CRC16 shard is missing PPC semantics include")
    return source.replace(include, include + helper, 1)


def prepare_native_game(
    cpp_root: Path, output: Path, shard_limit: int | None = None
) -> tuple[Path, list[Path], Path, int]:
    """Generate small local-prototype headers and one registration wrapper per shard.

    The full generated_functions.h is about 57 MB. Every shard only calls blocks
    defined in that same shard, so a local prototype header preserves the source
    while avoiding parsing the global header thousands of times.
    """
    cpp_root = cpp_root.resolve()
    source_root = cpp_root / "src"
    metadata_path = cpp_root.parent / "metadata" / "blocks.tsv"
    if not source_root.is_dir() or not metadata_path.is_file():
        raise FileNotFoundError(
            f"Expected cpp/src and metadata/blocks.tsv beside {cpp_root}"
        )

    translated_counts: dict[int, int] = {}
    with metadata_path.open(newline="") as metadata_file:
        for row in csv.DictReader(metadata_file, delimiter="\t"):
            if row.get("status") != "translated":
                continue
            address = int(row["block_start"], 16)
            if address in translated_counts:
                raise ValueError(f"Duplicate translated block address 0x{address:08x}")
            translated_counts[address] = int(row["instructions"])

    shard_sources = sorted(source_root.glob("shard_*.cpp"))
    if shard_limit is not None:
        shard_sources = shard_sources[:shard_limit]
    if not shard_sources:
        raise FileNotFoundError(f"No shard_*.cpp files found in {source_root}")

    output.mkdir(parents=True, exist_ok=True)
    include_root = output / "include"
    wrapper_root = output / "wrappers"
    optimized_source_root = output / "optimized-src"
    declarations: list[str] = []
    wrapper_paths: list[Path] = []
    seen_blocks: set[int] = set()
    total_blocks = 0

    for shard in shard_sources:
        source = shard.read_text()
        compile_source = shard
        optimized = _optimize_yww_crc16_block(source, shard.name)
        if optimized != source:
            compile_source = optimized_source_root / shard.name
            _write_if_changed(compile_source, optimized)
        matches = list(BLOCK_DEFINITION.finditer(source))
        local_names = {match.group(1) for match in matches}
        external = BLOCK_REFERENCE.findall(source)
        cross_shard = sorted(set(external) - local_names)
        if cross_shard:
            raise ValueError(
                f"{shard.name} references blocks in another shard: "
                + ", ".join(cross_shard[:8])
            )

        shard_blocks: list[tuple[str, int, int]] = []
        for index, match in enumerate(matches):
            name = match.group(1)
            address = int(match.group(2), 16)
            end = matches[index + 1].start() if index + 1 < len(matches) else len(source)
            instruction_count = source[match.end():end].count("++cpu.instruction_count;")
            expected = translated_counts.get(address)
            if expected is None:
                raise ValueError(
                    f"{shard.name} block 0x{address:08x} is absent from translated metadata"
                )
            if instruction_count != expected:
                raise ValueError(
                    f"{shard.name} block 0x{address:08x}: generated code has "
                    f"{instruction_count} instructions, metadata says {expected}"
                )
            if address in seen_blocks:
                raise ValueError(f"Duplicate generated block 0x{address:08x}")
            seen_blocks.add(address)
            shard_blocks.append((name, address, expected))

        shard_name = shard.stem
        shard_include = include_root / shard_name
        prototypes = [
            "#pragma once",
            '#include "runtime/cpu_context.h"',
            '#include "runtime/memory.h"',
            'extern "C" {',
        ]
        prototypes.extend(
            f"void {name}(nwii::runtime::CPUContext&, nwii::runtime::GuestMemory&);"
            for name, _, _ in shard_blocks
        )
        prototypes.append("}")
        _write_if_changed(
            shard_include / "generated_functions.h", "\n".join(prototypes) + "\n"
        )

        wrapper = wrapper_root / f"{shard_name}.cpp"
        wrapper_lines = [
            '#include "runtime/executor.h"',
            '#include "yww-native-blocks.h"',
            '#include "generated_functions.h"',
            f"#include {json.dumps(str(compile_source.resolve()))}",
            "",
            f"std::size_t register_yww_native_{shard_name}(",
            "    nwii::runtime::Executor& executor,",
            "    const std::vector<std::uint32_t>& relocation_sources) {",
            "    std::size_t registered = 0;",
        ]
        for name, address, instruction_count in shard_blocks:
            wrapper_lines.extend([
                f"    if (!nwii::runtime::yww_native_block_has_relocation("
                f"relocation_sources, 0x{address:08x}u, {instruction_count}u)) {{",
                f"        executor.register_native(0x{address:08x}u, "
                f"{instruction_count}u, &{name});",
                "        ++registered;",
                "    }",
            ])
        wrapper_lines.extend(["    return registered;", "}", ""])
        _write_if_changed(wrapper, "\n".join(wrapper_lines))
        wrapper_paths.append(wrapper)
        declarations.append(
            f"std::size_t register_yww_native_{shard_name}("
            "nwii::runtime::Executor&, const std::vector<std::uint32_t>&);"
        )
        total_blocks += len(shard_blocks)

    if shard_limit is None and seen_blocks != set(translated_counts):
        missing = sorted(set(translated_counts) - seen_blocks)
        raise ValueError(
            f"Native source is missing {len(missing)} translated blocks; "
            f"first: {', '.join(f'0x{address:08x}' for address in missing[:8])}"
        )

    header = include_root / "yww-native-blocks.h"
    _write_if_changed(
        header,
        "#pragma once\n"
        "#include <algorithm>\n"
        "#include <cstddef>\n"
        "#include <cstdint>\n"
        "#include <vector>\n"
        '#include "runtime/executor.h"\n'
        "namespace nwii::runtime {\n"
        "inline bool yww_native_block_has_relocation(\n"
        "    const std::vector<std::uint32_t>& sources, std::uint32_t start,\n"
        "    std::uint32_t instruction_count) {\n"
        "    const auto found = std::lower_bound(sources.begin(), sources.end(), start);\n"
        "    const std::uint64_t end = std::uint64_t{start} + "
        "std::uint64_t{instruction_count} * 4;\n"
        "    return found != sources.end() && *found < end;\n"
        "}\n"
        "}\n"
        "std::size_t register_yww_native_blocks(\n"
        "    nwii::runtime::Executor&,\n"
        "    const std::vector<std::uint32_t>& relocation_sources);\n"
        "std::size_t register_yww_native_shard_count();\n"
        "std::size_t register_yww_native_shard(\n"
        "    nwii::runtime::Executor&,\n"
        "    const std::vector<std::uint32_t>& relocation_sources,\n"
        "    std::size_t shard_index);\n",
    )

    registry = output / "register-all.cpp"
    registry_lines = ['#include "yww-native-blocks.h"', "#include <array>", *declarations, ""]
    registry_lines.extend([
        "std::size_t register_yww_native_blocks(",
        "    nwii::runtime::Executor& executor,",
        "    const std::vector<std::uint32_t>& relocation_sources) {",
        "    std::size_t registered = 0;",
    ])
    for shard in shard_sources:
        registry_lines.append(
            f"    registered += register_yww_native_{shard.stem}("
            "executor, relocation_sources);"
        )
    registry_lines.extend(["    return registered;", "}", ""])
    registry_lines.extend([
        "using YwwNativeShardRegistrar = std::size_t (*)(",
        "    nwii::runtime::Executor&, const std::vector<std::uint32_t>&);",
        f"constexpr std::array<YwwNativeShardRegistrar, {len(shard_sources)}>"
        " yww_native_shard_registrars{{",
    ])
    registry_lines.extend(
        f"    &register_yww_native_{shard.stem}," for shard in shard_sources
    )
    registry_lines.extend([
        "}};",
        "std::size_t register_yww_native_shard_count() {",
        "    return yww_native_shard_registrars.size();",
        "}",
        "std::size_t register_yww_native_shard(",
        "    nwii::runtime::Executor& executor,",
        "    const std::vector<std::uint32_t>& relocation_sources,",
        "    std::size_t shard_index) {",
        "    if (shard_index >= yww_native_shard_registrars.size()) return 0;",
        "    return yww_native_shard_registrars[shard_index](",
        "        executor, relocation_sources);",
        "}",
        "",
    ])
    _write_if_changed(registry, "\n".join(registry_lines))

    if shard_limit is None and total_blocks != len(translated_counts):
        raise ValueError(
            f"Generated {total_blocks} native blocks for {len(translated_counts)} "
            "translated metadata entries"
        )
    return include_root, wrapper_paths, registry, total_blocks


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cpp", type=Path, required=True, help="YWW cpp directory")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--limit-shards", type=int)
    args = parser.parse_args()
    include_root, wrappers, registry, blocks = prepare_native_game(
        args.cpp, args.output, args.limit_shards
    )
    print(
        f"Prepared {blocks:,} translated blocks from {len(wrappers):,} shards; "
        f"include={include_root} registry={registry}",
        flush=True,
    )
