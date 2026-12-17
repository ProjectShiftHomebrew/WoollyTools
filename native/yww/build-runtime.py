"""Build the browser runtime, optionally linking translated YWW guest code."""

import argparse
import ast
import concurrent.futures
import csv
import hashlib
import os
import re
from pathlib import Path
import shutil
import subprocess
import zipfile

from build_game_native import prepare_native_game

HERE = Path(__file__).resolve().parent
APP = HERE.parents[1]
ROOT = HERE.parents[3]
WORK = ROOT / "generated-artifacts/yww-browser-runtime-build"
DESTINATION = APP / "web/private/develop/ywwgme"

RUNTIME_UNITS = [
    "memory", "executor", "execution_image", "latte_surface", "latte_shader",
    "gx2_runtime",
    "cafe_runtime", "cafe_coreinit", "cafe_filesystem", "cafe_olv",
    "cafe_padscore", "cafe_act", "cafe_proc_ui", "machine", "native_hooks",
    "patch_guard",
]


def checked_replace(path: Path, before: str, after: str):
    content = path.read_text()
    before_positions = []
    cursor = 0
    while True:
        cursor = content.find(before, cursor)
        if cursor < 0:
            break
        before_positions.append(cursor)
        cursor += 1

    after_positions = []
    cursor = 0
    while True:
        cursor = content.find(after, cursor)
        if cursor < 0:
            break
        after_positions.append(cursor)
        cursor += 1

    # Some insertions intentionally retain the original text (for example,
    # adding an include immediately before an existing declaration). Treat a
    # match as complete only when it is part of the replacement itself. Merely
    # finding `after` elsewhere in this large source file is not proof that the
    # intended patch was applied.
    for position in before_positions:
        already_replaced = any(
            replacement <= position and
            position + len(before) <= replacement + len(after)
            for replacement in after_positions
        )
        if not already_replaced:
            path.write_text(
                content[:position] + after +
                content[position + len(before):]
            )
            return

    if after_positions:
        return
    raise RuntimeError(
        f"Upstream source changed; review the browser port in {path.name}"
    )


def prepare_sources(source: Path) -> Path:
    destination = WORK / "source"
    for name in ("nWiiURuntime", "nWiiUAnalyzer"):
        if not (source / name / "include").is_dir():
            raise RuntimeError(f"{source} is not an extracted nWiiURecomp source tree.")
        shutil.copytree(source / name, destination / name, dirs_exist_ok=True)
    ppc_header = destination / "nWiiURuntime/include/runtime/ppc_semantics.h"
    checked_replace(
        ppc_header,
        "void ps_add(CPUContext& cpu, uint32_t frt, uint32_t fra, uint32_t frb);\n",
        "void ps_div(CPUContext& cpu, uint32_t frt, uint32_t fra, uint32_t frb);\n"
        "void ps_add(CPUContext& cpu, uint32_t frt, uint32_t fra, uint32_t frb);\n",
    )
    checked_replace(
        ppc_header,
        "void subfze(CPUContext& cpu, uint32_t rt, uint32_t ra, bool oe, bool rc);\n"
        "void neg(CPUContext& cpu, uint32_t rt, uint32_t ra, bool rc);",
        "void subfze(CPUContext& cpu, uint32_t rt, uint32_t ra, bool oe, bool rc);\n"
        "void subfme(CPUContext& cpu, uint32_t rt, uint32_t ra, bool oe, bool rc);\n"
        "void neg(CPUContext& cpu, uint32_t rt, uint32_t ra, bool rc);",
    )
    checked_replace(
        ppc_header,
        "void lfd(CPUContext& cpu, GuestMemory& memory, uint32_t frt, uint32_t ra,\n"
        "         int32_t displacement);\n"
        "void stfs(CPUContext& cpu, GuestMemory& memory, uint32_t frs, uint32_t ra,",
        "void lfd(CPUContext& cpu, GuestMemory& memory, uint32_t frt, uint32_t ra,\n"
        "         int32_t displacement);\n"
        "void lfdu(CPUContext& cpu, GuestMemory& memory, uint32_t frt, uint32_t ra,\n"
        "          int32_t displacement);\n"
        "void lfdx(CPUContext& cpu, GuestMemory& memory, uint32_t frt, uint32_t ra,\n"
        "          uint32_t rb);\n"
        "void stfs(CPUContext& cpu, GuestMemory& memory, uint32_t frs, uint32_t ra,",
    )
    ppc_inline = destination / "nWiiURuntime/include/runtime/ppc_semantics_inl.h"
    checked_replace(
        ppc_inline,
        "inline void ps_add(CPUContext& cpu, uint32_t frt, uint32_t fra, uint32_t frb) {\n",
        "inline void ps_div(CPUContext& cpu, uint32_t frt, uint32_t fra,\n"
        "                   uint32_t frb) {\n"
        "    const float lane0 =\n"
        "        static_cast<float>(std::bit_cast<double>(cpu.fpr[fra][0])) /\n"
        "        static_cast<float>(std::bit_cast<double>(cpu.fpr[frb][0]));\n"
        "    const float lane1 =\n"
        "        static_cast<float>(std::bit_cast<double>(cpu.fpr[fra][1])) /\n"
        "        static_cast<float>(std::bit_cast<double>(cpu.fpr[frb][1]));\n"
        "    cpu.fpr[frt][0] = std::bit_cast<uint64_t>(static_cast<double>(lane0));\n"
        "    cpu.fpr[frt][1] = std::bit_cast<uint64_t>(static_cast<double>(lane1));\n"
        "    cpu.pc += 4;\n"
        "}\n\n"
        "inline void ps_add(CPUContext& cpu, uint32_t frt, uint32_t fra, uint32_t frb) {\n",
    )
    checked_replace(
        ppc_inline,
        "inline void neg(CPUContext& cpu, uint32_t rt, uint32_t ra, bool rc) {\n",
        "inline void subfme(CPUContext& cpu, uint32_t rt, uint32_t ra,\n"
        "                   bool oe, bool rc) {\n"
        "    const uint32_t a = cpu.gpr[ra];\n"
        "    const bool carry_in = (cpu.xer & kXerCa) != 0;\n"
        "    const uint32_t operand = ~a;\n"
        "    const uint64_t result = static_cast<uint64_t>(operand) +\n"
        "                            0xFFFFFFFFu + carry_in;\n"
        "    const uint32_t value = static_cast<uint32_t>(result);\n"
        "    cpu.gpr[rt] = value;\n"
        "    set_ca(cpu, (result >> 32) != 0);\n"
        "    if (oe) {\n"
        "        const bool overflow = ((~(operand ^ 0xFFFFFFFFu) &\n"
        "                                (operand ^ value)) >> 31) != 0;\n"
        "        set_ov(cpu, overflow);\n"
        "    }\n"
        "    if (rc) set_integer_cr(cpu, 0, value);\n"
        "    cpu.pc += 4;\n"
        "}\n\n"
        "inline void neg(CPUContext& cpu, uint32_t rt, uint32_t ra, bool rc) {\n",
    )
    checked_replace(
        ppc_inline,
        "inline void stfs(CPUContext& cpu, GuestMemory& memory, uint32_t frs, uint32_t ra,\n",
        "inline void lfdu(CPUContext& cpu, GuestMemory& memory, uint32_t frt, uint32_t ra,\n"
        "                 int32_t displacement) {\n"
        "    require_update_form(cpu, frt, ra, false);\n"
        "    const uint32_t address = cpu.gpr[ra] + static_cast<uint32_t>(displacement);\n"
        "    cpu.fpr[frt][0] = memory.read64(address, cpu.pc);\n"
        "    cpu.gpr[ra] = address;\n"
        "    cpu.pc += 4;\n"
        "}\n\n"
        "inline void lfdx(CPUContext& cpu, GuestMemory& memory, uint32_t frt, uint32_t ra,\n"
        "                 uint32_t rb) {\n"
        "    const uint32_t address = (ra ? cpu.gpr[ra] : 0) + cpu.gpr[rb];\n"
        "    cpu.fpr[frt][0] = memory.read64(address, cpu.pc);\n"
        "    cpu.pc += 4;\n"
        "}\n\n"
        "inline void stfs(CPUContext& cpu, GuestMemory& memory, uint32_t frs, uint32_t ra,\n",
    )
    executor = destination / "nWiiURuntime/src/executor.cpp"
    checked_replace(
        executor,
        "    case 50:\n"
        "    case 52:\n",
        "    case 50:\n"
        "    case 51:\n"
        "    case 52:\n",
    )
    checked_replace(
        executor,
        "    case 50:\n"
        "        ppc::lfd(cpu, image_.memory, instruction.rt(), instruction.ra(),\n"
        "                 instruction.simm());\n"
        "        return;\n"
        "    case 52:",
        "    case 50:\n"
        "        ppc::lfd(cpu, image_.memory, instruction.rt(), instruction.ra(),\n"
        "                 instruction.simm());\n"
        "        return;\n"
        "    case 51:\n"
        "        ppc::lfdu(cpu, image_.memory, instruction.rt(), instruction.ra(),\n"
        "                  instruction.simm());\n"
        "        return;\n"
        "    case 52:",
    )
    checked_replace(
        executor,
        "        case 535:\n"
        "        case 567:\n"
        "        case 55:\n",
        "        case 535:\n"
        "        case 567:\n"
        "        case 599:\n"
        "        case 55:\n",
    )
    checked_replace(
        executor,
        "        case 567:\n"
        "            ppc::lfsux(cpu, image_.memory, instruction.rt(), instruction.ra(),\n"
        "                       instruction.rb());\n"
        "            return;\n"
        "        case 55:",
        "        case 567:\n"
        "            ppc::lfsux(cpu, image_.memory, instruction.rt(), instruction.ra(),\n"
        "                       instruction.rb());\n"
        "            return;\n"
        "        case 599:\n"
        "            ppc::lfdx(cpu, image_.memory, instruction.rt(), instruction.ra(),\n"
        "                      instruction.rb());\n"
        "            return;\n"
        "        case 55:",
    )
    checked_replace(
        executor,
        "        case 10:\n"
        "        case 11:\n",
        "        case 232:\n"
        "        case 744:\n"
        "            if (instruction.rb() != 0) {\n"
        "                unsupported(pc, \"subfme requires a zero RB field\");\n"
        "            }\n"
        "            break;\n"
        "        case 10:\n"
        "        case 11:\n",
    )
    checked_replace(
        executor,
        "        case 20: // ps_sub\n"
        "        case 21: // ps_add\n",
        "        case 18: // ps_div\n"
        "        case 20: // ps_sub\n"
        "        case 21: // ps_add\n",
    )
    checked_replace(
        executor,
        "        case 10:\n"
        "            ppc::addc(cpu, instruction.rt(), instruction.ra(),\n"
        "                      instruction.rb(), instruction.rc());\n"
        "            return;\n"
        "        case 200:",
        "        case 10:\n"
        "            ppc::addc(cpu, instruction.rt(), instruction.ra(),\n"
        "                      instruction.rb(), instruction.rc());\n"
        "            return;\n"
        "        case 232:\n"
        "        case 744:\n"
        "            ppc::subfme(cpu, instruction.rt(), instruction.ra(),\n"
        "                        xo == 744, instruction.rc());\n"
        "            return;\n"
        "        case 200:",
    )
    checked_replace(
        executor,
        "        } else if (instruction.xo5() == 21) {\n"
        "            ppc::ps_add(cpu, instruction.rt(), instruction.ra(),\n"
        "                        instruction.rb());",
        "        } else if (instruction.xo5() == 18) {\n"
        "            ppc::ps_div(cpu, instruction.rt(), instruction.ra(),\n"
        "                        instruction.rb());\n"
        "        } else if (instruction.xo5() == 21) {\n"
        "            ppc::ps_add(cpu, instruction.rt(), instruction.ra(),\n"
        "                        instruction.rb());",
    )
    surface = destination / "nWiiURuntime/src/latte_surface.cpp"
    shutil.copy2(HERE / "gx2-msaa.inc",
                 destination / "nWiiURuntime/include/runtime/gx2-msaa.inc")
    checked_replace(surface,
        "                                          uint32_t num_slices) {\n"
        "    constexpr uint32_t num_samples = 1;",
        "                                          uint32_t num_slices,\n"
        "                                          uint32_t num_samples = 1) {")
    checked_replace(surface,
        "                     bpp / 8u;\n    return info;",
        "                     bpp / 8u * num_samples;\n    return info;")
    checked_replace(surface, "// Source: Decaf gx2_surface.cpp GX2CalcSurfaceSizeAndAlignment",
        '#include "runtime/gx2-msaa.inc"\n\n'
        "// Source: Decaf gx2_surface.cpp GX2CalcSurfaceSizeAndAlignment")
    checked_replace(surface,
        "        return surface_error(LatteSurfaceComputeErrorCode::unsupported_aa,\n"
        "                             surface);",
        "        return calculate_browser_msaa_surface(surface);")
    procui_header = destination / "nWiiURuntime/include/runtime/cafe_proc_ui.h"
    checked_replace(
        procui_header,
        "    uint32_t save_callback{};\n    std::array<std::vector<ProcUiCallbackRegistration>,",
        "    uint32_t save_callback{};\n    uint32_t save_argument{};\n"
        "    std::array<std::vector<ProcUiCallbackRegistration>,",
    )
    checked_replace(
        procui_header,
        "    uint32_t save_argument{};\n"
        "    std::array<std::vector<ProcUiCallbackRegistration>,",
        "    uint32_t save_argument{};\n"
        "    uint32_t mem1_storage{};\n"
        "    uint32_t mem1_storage_size{};\n"
        "    std::array<std::vector<ProcUiCallbackRegistration>,",
    )
    checked_replace(
        procui_header,
        "    ProcUiState state_;",
        "    ProcUiState state_;\n    bool initial_acquire_sent_{};")
    procui = destination / "nWiiURuntime/src/cafe_proc_ui.cpp"
    checked_replace(
        procui,
        "            const uint32_t callback = cpu.gpr[3];\n"
        "            if (callback == 0 || callback % 4 != 0) {\n"
        "                throw GuestFault(\"invalid ProcUI save callback\", callback, 4,\n"
        "                                 cpu.pc, MemoryAccess::execute);\n"
        "            }\n"
        "            memory_.validate(callback, 4, cpu.pc, MemoryAccess::execute);\n"
        "            state_ = {true, callback};\n"
        "            return HleAction::return_to_lr;",
        "            const uint32_t callback = cpu.gpr[3];\n"
        "            if (callback != 0) {\n"
        "                if (callback % 4 != 0) {\n"
        "                    throw GuestFault(\"invalid ProcUI save callback\", callback, 4,\n"
        "                                     cpu.pc, MemoryAccess::execute);\n"
        "                }\n"
        "                memory_.validate(callback, 4, cpu.pc, MemoryAccess::execute);\n"
        "            }\n"
        "            state_ = {true, callback};\n"
        "            initial_acquire_sent_ = false;\n"
        "            return HleAction::return_to_lr;",
    )
    checked_replace(
        procui,
        '        });\n    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIProcessMessages",',
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIInitEx", [this](CPUContext& cpu, GuestMemory&) {\n'
        '            const uint32_t callback = cpu.gpr[3];\n'
        '            if (callback != 0) {\n'
        '                if (callback % 4 != 0) {\n'
        '                    throw GuestFault("invalid ProcUI save callback", callback, 4,\n'
        '                                     cpu.pc, MemoryAccess::execute);\n'
        '                }\n'
        '                memory_.validate(callback, 4, cpu.pc, MemoryAccess::execute);\n'
        '            }\n'
        '            state_ = {true, callback, cpu.gpr[4]};\n'
        '            initial_acquire_sent_ = false;\n'
        '            return HleAction::return_to_lr;\n'
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIIsRunning", [this](CPUContext& cpu, GuestMemory&) {\n'
        '            cpu.gpr[3] = state_.running ? 1 : 0;\n'
        '            return HleAction::return_to_lr;\n'
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIInForeground", [this](CPUContext& cpu, GuestMemory&) {\n'
        '            cpu.gpr[3] = state_.running ? 1 : 0;\n'
        '            return HleAction::return_to_lr;\n'
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIInShutdown", [](CPUContext& cpu, GuestMemory&) {\n'
        '            cpu.gpr[3] = 0;\n'
        '            return HleAction::return_to_lr;\n'
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIShutdown", [this](CPUContext&, GuestMemory&) {\n'
        '            state_ = {};\n'
        '            initial_acquire_sent_ = false;\n'
        '            return HleAction::return_to_lr;\n'
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUISetMEM1Storage", [this](CPUContext& cpu, GuestMemory&) {\n'
        '            const uint32_t buffer = cpu.gpr[3];\n'
        '            const uint32_t size = cpu.gpr[4];\n'
        '            if (size && !buffer)\n'
        '                throw GuestFault("null ProcUI MEM1 storage", buffer, size,\n'
        '                                 cpu.pc, MemoryAccess::write);\n'
        '            if (size) memory_.validate_range(buffer, size, cpu.pc, MemoryAccess::write);\n'
        '            state_.mem1_storage = buffer;\n'
        '            state_.mem1_storage_size = size;\n'
        '            return HleAction::return_to_lr;\n'
        '        });\n'
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIProcessMessages",',
    )
    checked_replace(
        procui,
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIProcessMessages",\n'
        '        [](CPUContext& cpu, GuestMemory&) {\n'
        '            cpu.gpr[3] = 0;\n'
        '            return HleAction::return_to_lr;\n'
        '        });',
        '    runtime.register_handler(\n'
        '        "proc_ui", "ProcUIProcessMessages",\n'
        '        [this, &runtime](CPUContext& cpu, GuestMemory&) {\n'
        '            if (state_.running && !initial_acquire_sent_) {\n'
        '                initial_acquire_sent_ = true;\n'
        '                for (const auto& callback : state_.callbacks[0]) {\n'
        '                    runtime.queue_callback(callback.callback,\n'
        '                                           callback.param, 0, 0, 0);\n'
        '                }\n'
        '            }\n'
        '            cpu.gpr[3] = 0; // PROCUI_STATUS_IN_FOREGROUND\n'
        '            return HleAction::return_to_lr;\n'
        '        });')
    image = destination / "nWiiURuntime/src/execution_image.cpp"
    # A returning guest thread needs an OS-owned exit trampoline even when
    # the title never imported OSExitThread itself.
    checked_replace(destination / "nWiiURuntime/src/machine.cpp",
        "    cafe_runtime_.register_imports(executor_);",
        '    const auto exit = std::find_if(image_.imports.begin(), image_.imports.end(),\n'
        '        [](const auto& entry) { return entry.second.module == "coreinit" &&\n'
        '            entry.second.symbol == "OSExitThread"; });\n'
        '    if (exit == image_.imports.end() &&\n'
        '        !image_.imports.emplace(0xCFFE0000,\n'
        '            ImportTarget{"coreinit", "OSExitThread"}).second)\n'
        '        throw std::runtime_error("OS thread exit trampoline collision");\n'
        "    cafe_runtime_.register_imports(executor_);")
    checked_replace(
        image,
        "            section.type == nwiiu::analyzer::kShtRplImports);",
        "            section.type == nwiiu::analyzer::kShtRplExports ||\n"
        "            section.type == nwiiu::analyzer::kShtRplImports);",
    )
    checked_replace(
        image,
        "        if (section.type == nwiiu::analyzer::kShtProgbits) {",
        "        if (section.type == nwiiu::analyzer::kShtProgbits ||\n"
        "            section.type == nwiiu::analyzer::kShtRplExports) {",
    )
    coreinit = destination / "nWiiURuntime/src/cafe_coreinit.cpp"
    content = coreinit.read_text()
    start_marker = "            constexpr uint32_t imported_iob_prefix = 0x20;"
    end_marker = "            memory_.patch32(address, abi::kGhsIob);"
    if start_marker in content:
        start = content.index(start_marker)
        end = content.index(end_marker, start)
        content = content[:start] + (
            "            // Keep the import slot as a pointer to canonical GHS storage.\n"
            "            // Adjacent import sections must never be overwritten.\n"
        ) + content[end:]
        coreinit.write_text(content)
    elif end_marker not in content:
        raise RuntimeError("Upstream _iob import handling changed; review the browser port.")
    checked_replace(
        coreinit,
        "void CafeCoreinit::register_handlers(CafeRuntime& runtime) {",
        (HERE / "cafe-alarm-dispatch.inc").read_text()
        + "\nvoid CafeCoreinit::register_handlers(CafeRuntime& runtime) {")
    checked_replace(
        coreinit,
        '    runtime.register_handler(\n'
        '        "coreinit", "OSCreateAlarm",',
        (HERE / "cafe-alarm-handlers.inc").read_text()
        + '\n    runtime.register_handler(\n'
        '        "coreinit", "OSCreateAlarm",')
    checked_replace(
        coreinit,
        "            cpu.gpr[3] = 1;\n"
        "            return HleAction::return_to_lr;\n"
        "        });\n"
        "    runtime.register_handler(\n"
        '        "coreinit", "OSYieldThread",',
        "            armed_alarms_.insert(alarm);\n"
        "            cpu.gpr[3] = 1;\n"
        "            return HleAction::return_to_lr;\n"
        "        });\n"
        "    runtime.register_handler(\n"
        '        "coreinit", "OSYieldThread",')
    frame_marker = (
        '    runtime.register_handler(\n'
        '        "coreinit", "MEMGetAllocatableSizeForFrmHeapEx",'
    )
    checked_replace(coreinit, frame_marker,
                    (HERE / "cafe-coreinit-additions.inc").read_text() + "\n" + frame_marker)
    # Coreinit-owned synchronization objects must not consume the title's
    # default heap: __preinit_user is allowed to reserve that entire heap.
    checked_replace(coreinit, "constexpr uint32_t kErreulaHandle =",
                    "constexpr uint32_t kBrowserGhsHeap = 0x01030000;\n"
                    "constexpr uint32_t kBrowserGhsHeapSize = 0x10000;\n"
                    "constexpr uint32_t kErreulaHandle =")
    checked_replace(coreinit, "    init_mutex(abi::kGhsMutex, 0);",
                    "    memory_.map(kBrowserGhsHeap, kBrowserGhsHeapSize, {true, true, false});\n"
                    "    create_expanded_heap(kBrowserGhsHeap, kBrowserGhsHeapSize, 0, 0);\n"
                    "    init_mutex(abi::kGhsMutex, 0);")
    checked_replace(coreinit,
                    "                abi::kMem2Heap, abi::kOsMutexSize, 8, cpu.pc);",
                    "                kBrowserGhsHeap, abi::kOsMutexSize, 8, cpu.pc);")
    checked_replace(coreinit,
                    'fault("GHS mutex heap exhausted", abi::kMem2Heap, 4,',
                    'fault("GHS mutex heap exhausted", kBrowserGhsHeap, 4,')
    checked_replace(coreinit,
                    "free_expanded(abi::kMem2Heap, address, cpu.pc);",
                    "free_expanded(kBrowserGhsHeap, address, cpu.pc);")
    checked_replace(destination / "nWiiURuntime/include/runtime/cafe_coreinit.h",
        "    uint32_t base_heap(uint32_t type, uint32_t pc = 0) const;",
        "    uint32_t base_heap(uint32_t type, uint32_t pc = 0) const;\n"
        "    static constexpr uint32_t browser_ghs_heap = 0x01030000;\n"
        "    void bind_loader_heaps(uint32_t address) { loader_heaps_ = address; }\n"
        "    void set_dynload_allocator(uint32_t alloc, uint32_t free) {\n"
        "        dynload_alloc_ = alloc;\n"
        "        dynload_free_ = free;\n"
        "    }\n"
        "    uint32_t dynload_allocator_alloc() const { return dynload_alloc_; }\n"
        "    uint32_t dynload_allocator_free() const { return dynload_free_; }\n"
        "    HleAction browser_ghs_lock(CPUContext& cpu) {\n"
        "        return lock_mutex(abi::kGhsMutex, cpu);\n"
        "    }\n"
        "    HleAction browser_ghs_unlock(CPUContext& cpu) {\n"
        "        return unlock_mutex(abi::kGhsMutex, cpu);\n"
        "    }\n"
        "    HleAction browser_free_frame(CPUContext& cpu) {\n"
        "        const uint32_t mode = cpu.gpr[4];\n"
        "        if (mode & ~uint32_t{3})\n"
        '            fault("invalid frame-heap free mode", mode, 4, cpu.pc);\n'
        "        auto& heap = frame_heap(cpu.gpr[3], cpu.pc);\n"
        "        if (mode & 1) heap.head = heap.start;\n"
        "        if (mode & 2) heap.tail = heap.end;\n"
        "        mirror_frame(heap);\n"
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_os_init_mutex(CPUContext& cpu) {\n"
        "        init_mutex(cpu.gpr[3], cpu.pc);\n"
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_os_lock_mutex(CPUContext& cpu) {\n"
        "        return lock_mutex(cpu.gpr[3], cpu);\n"
        "    }\n"
        "    HleAction browser_os_try_lock_mutex(CPUContext& cpu) {\n"
        "        return try_lock_mutex(cpu.gpr[3], cpu);\n"
        "    }\n"
        "    HleAction browser_os_unlock_mutex(CPUContext& cpu) {\n"
        "        return unlock_mutex(cpu.gpr[3], cpu);\n"
        "    }\n"
        "    HleAction browser_ghs_mtx_dst(CPUContext& cpu, GuestMemory& memory) {\n"
        "        const uint32_t pointer = cpu.gpr[3];\n"
        "        const uint32_t address = pointer_to_mutex(cpu, memory);\n"
        "        auto& state = mutex(address, cpu.pc);\n"
        "        if (state.owner != 0 || !state.waiters.empty())\n"
        '            fault("destroying locked GHS mutex", address, abi::kOsMutexSize, cpu.pc);\n'
        "        mutexes_.erase(address);\n"
        "        free_expanded(browser_ghs_heap, address, cpu.pc);\n"
        "        validate_range(pointer, 4, cpu.pc, MemoryAccess::write);\n"
        "        memory.write32(pointer, 0, cpu.pc);\n"
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_ghs_mtx_init(CPUContext& cpu, GuestMemory& memory) {\n"
        "        const uint32_t pointer = cpu.gpr[3];\n"
        "        if ((pointer & 3) != 0) fault(\"invalid GHS mutex pointer alignment\", pointer, 4, cpu.pc);\n"
        "        validate_range(pointer, 4, cpu.pc, MemoryAccess::write);\n"
        "        const uint32_t address = allocate_expanded(browser_ghs_heap, abi::kOsMutexSize, 8, cpu.pc);\n"
        "        if (address == 0) fault(\"GHS mutex heap exhausted\", browser_ghs_heap, 4, cpu.pc);\n"
        "        init_mutex(address, cpu.pc);\n"
        "        memory.write32(pointer, address, cpu.pc);\n"
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_ghs_mtx_lock(CPUContext& cpu, GuestMemory& memory) {\n"
        "        return lock_mutex(pointer_to_mutex(cpu, memory), cpu);\n"
        "    }\n"
        "    HleAction browser_ghs_mtx_unlock(CPUContext& cpu, GuestMemory& memory) {\n"
        "        return unlock_mutex(pointer_to_mutex(cpu, memory), cpu);\n"
        "    }\n"
        "    HleAction browser_gh_set_errno(CPUContext& cpu, GuestMemory& memory) {\n"
        "        memory.write32(abi::kGhsErrno, cpu.gpr[3], cpu.pc);\n"
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_ghs_flock_destroy(CPUContext& cpu) {\n"
        "        if (cpu.gpr[3] >= abi::kGhsIobCount)\n"
        '            fault("invalid GHS file lock index", cpu.gpr[3], 4, cpu.pc);\n'
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_ghs_flock_file(CPUContext& cpu) {\n"
        "        if (cpu.gpr[3] >= abi::kGhsIobCount)\n"
        '            fault("invalid GHS file lock index", cpu.gpr[3], 4, cpu.pc);\n'
        "        return lock_mutex(abi::kGhsMutex, cpu);\n"
        "    }\n"
        "    HleAction browser_ghs_flock_ptr(CPUContext& cpu) {\n"
        "        const uint32_t pointer = cpu.gpr[3];\n"
        "        uint32_t base = abi::kGhsIob;\n"
        "        const auto in_iob = [pointer](uint32_t candidate) {\n"
        "            return pointer >= candidate &&\n"
        "                   pointer < candidate + abi::kGhsIobEntrySize * abi::kGhsIobCount &&\n"
        "                   (pointer - candidate) % abi::kGhsIobEntrySize == 0;\n"
        "        };\n"
        "        if (!in_iob(base)) {\n"
        "            bool found = false;\n"
        "            for (const auto& entry : image_.imports) {\n"
        "                if (entry.second.module == \"coreinit\" &&\n"
        "                    entry.second.symbol == \"_iob\" && in_iob(entry.first)) {\n"
        "                    base = entry.first;\n"
        "                    found = true;\n"
        "                    break;\n"
        "                }\n"
        "            }\n"
        "            if (!found)\n"
        '                fault("invalid GHS file pointer", pointer, abi::kGhsIobEntrySize, cpu.pc);\n'
        "        }\n"
        "        const uint32_t index = (pointer - base) / abi::kGhsIobEntrySize;\n"
        "        cpu.gpr[3] = abi::kGhsFlocks + index * sizeof(uint32_t);\n"
        "        return HleAction::return_to_lr;\n"
        "    }\n"
        "    HleAction browser_ghs_funlock_file(CPUContext& cpu) {\n"
        "        if (cpu.gpr[3] >= abi::kGhsIobCount)\n"
        '            fault("invalid GHS file lock index", cpu.gpr[3], 4, cpu.pc);\n'
        "        return unlock_mutex(abi::kGhsMutex, cpu);\n"
        "    }")
    checked_replace(destination / "nWiiURuntime/include/runtime/cafe_coreinit.h",
        "    Machine* machine_{};",
        "    Machine* machine_{};\n    uint32_t loader_heaps_{};")
    checked_replace(
        destination / "nWiiURuntime/include/runtime/cafe_coreinit.h",
        "#include <optional>\n",
        "#include <optional>\n#include <set>\n")
    checked_replace(
        destination / "nWiiURuntime/include/runtime/cafe_coreinit.h",
        "    void advance_ticks(uint64_t delta) { ticks_ += delta; }",
        "    void advance_ticks(uint64_t delta) { ticks_ += delta; }\n"
        "    void dispatch_due_alarms();")
    checked_replace(
        destination / "nWiiURuntime/include/runtime/cafe_coreinit.h",
        "    uint64_t ticks_{};",
        "    uint64_t ticks_{};\n    std::set<uint32_t> armed_alarms_;")
    checked_replace(coreinit,
        "uint32_t CafeCoreinit::base_heap(uint32_t type, uint32_t pc) const {",
        "uint32_t CafeCoreinit::base_heap(uint32_t type, uint32_t pc) const {\n"
        "    if (loader_heaps_) {\n"
        "        uint32_t offset;\n"
        "        if (type == 0) offset = 0;\n"
        "        else if (type == 1) offset = 8;\n"
        "        else if (type == 8) offset = 4;\n"
        '        else fault("invalid base heap", type, 4, pc);\n'
        "        return memory_.read32(loader_heaps_ + offset, pc);\n"
        "    }")
    checked_replace(coreinit,
        "allocate_expanded(abi::kMem2Heap, cpu.gpr[3], 8,",
        "allocate_expanded(base_heap(1, cpu.pc), cpu.gpr[3], 8,")
    checked_replace(coreinit,
        "                abi::kMem2Heap, cpu.gpr[3], static_cast<int32_t>(cpu.gpr[4]),",
        "                base_heap(1, cpu.pc), cpu.gpr[3], static_cast<int32_t>(cpu.gpr[4]),")
    checked_replace(coreinit,
        "free_expanded(abi::kMem2Heap, cpu.gpr[3], cpu.pc);",
        "free_expanded(base_heap(1, cpu.pc), cpu.gpr[3], cpu.pc);")
    coreinit_text = coreinit.read_text()
    if ("allocate_expanded(abi::kMem2Heap, cpu.gpr[3]" in coreinit_text or
            "free_expanded(abi::kMem2Heap, cpu.gpr[3], cpu.pc)" in coreinit_text):
        raise RuntimeError(
            "Default-heap API bindings still bypass the live loader heap handles."
        )
    filesystem = destination / "nWiiURuntime/src/cafe_filesystem.cpp"
    shutil.copyfile(HERE / "browser-files.h",
                    destination / "nWiiURuntime/include/runtime/browser_files.h")
    checked_replace(filesystem, '#include "runtime/cafe_filesystem.h"',
                    '#include "runtime/cafe_filesystem.h"\n#include "runtime/browser_files.h"')
    checked_replace(filesystem, '#include "runtime/browser_files.h"',
        '#include "runtime/browser_files.h"\n'
        '#ifdef __EMSCRIPTEN__\n'
        'EM_JS(int, woolly_ensure_title_file_async, (const char* path), {\n'
        '    const source = Module.ywwFileSource;\n'
        '    if (!source) return 1;\n'
        '    return (async () => {\n'
        '        try {\n'
        '            await source.ensure(UTF8ToString(path));\n'
        '            return 1;\n'
        '        } catch (error) {\n'
        '            source.reportError(String(error.message || error));\n'
        '            return 0;\n'
        '        }\n'
        '    })();\n'
        '});\n'
        '#endif')
    checked_replace(filesystem,
        '    constexpr std::string_view prefix = "/vol/content";',
        '    std::string normalized_path;\n'
        '    const bool relative_content = guest_path == "vol/content" || guest_path.starts_with("vol/content/");\n'
        '    const bool relative_meta = guest_path == "vol/meta" || guest_path.starts_with("vol/meta/");\n'
        '    if (relative_content || relative_meta) {\n'
        '        normalized_path.reserve(guest_path.size() + 1);\n'
        '        normalized_path.push_back(\'/\');\n'
        '        normalized_path.append(guest_path);\n'
        '        guest_path = normalized_path;\n'
        '    }\n'
        '    const bool is_meta = guest_path == "/vol/meta" || guest_path.starts_with("/vol/meta/");\n'
        '    const std::string_view prefix = is_meta ? "/vol/meta" : "/vol/content";')
    checked_replace(filesystem,
        '    const auto path = resolve_under(content_root_, relative, allow_missing,',
        '    const auto root = is_meta ? canonical_root(content_root_.parent_path() / "meta") : content_root_;\n'
        '    const auto path = resolve_under(root, relative, allow_missing,')
    checked_replace(filesystem,
        '    const auto status = std::filesystem::status(resolved->path, error);',
        '    if (!save && !woolly_ensure_title_file(resolved->path.c_str()))\n'
        '        return finish(client, kErrorAccess, error_mask);\n'
        '    const auto status = std::filesystem::status(resolved->path, error);')
    memory_header = destination / "nWiiURuntime/include/runtime/memory.h"
    checked_replace(
        memory_header,
        "namespace nwii::runtime {\n",
        "namespace nwii::runtime {\n"
        "inline constexpr uint32_t canonical_guest_address(uint32_t address) {\n"
        "    if (address >= 0x80000000u && address < 0x82000000u) {\n"
        "        return 0xF4000000u + (address - 0x80000000u);\n"
        "    }\n"
        "    return address;\n"
        "}\n")
    for signature in (
        "    uint8_t read8(uint32_t address, uint32_t pc) const {\n",
        "    uint16_t read16(uint32_t address, uint32_t pc) const {\n",
        "    uint32_t read32(uint32_t address, uint32_t pc) const {\n",
        "    uint64_t read64(uint32_t address, uint32_t pc) const {\n",
        "    void write8(uint32_t address, uint8_t value, uint32_t pc) {\n",
        "    void write16(uint32_t address, uint16_t value, uint32_t pc) {\n",
        "    void write32(uint32_t address, uint32_t value, uint32_t pc) {\n",
        "    void write64(uint32_t address, uint64_t value, uint32_t pc) {\n",
    ):
        checked_replace(
            memory_header, signature,
            signature + "        address = canonical_guest_address(address);\n")
    memory_source = destination / "nWiiURuntime/src/memory.cpp"
    checked_replace(
        memory_source,
        "void GuestMemory::validate(uint32_t address, uint32_t width, uint32_t pc,\n"
        "                           MemoryAccess access) const {\n",
        "void GuestMemory::validate(uint32_t address, uint32_t width, uint32_t pc,\n"
        "                           MemoryAccess access) const {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "void GuestMemory::validate_range(uint32_t address, uint32_t size, uint32_t pc,\n"
        "                                 MemoryAccess access) const {\n",
        "void GuestMemory::validate_range(uint32_t address, uint32_t size, uint32_t pc,\n"
        "                                 MemoryAccess access) const {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "void GuestMemory::read_bytes(uint32_t address, std::span<uint8_t> output,\n"
        "                             uint32_t pc) const {\n",
        "void GuestMemory::read_bytes(uint32_t address, std::span<uint8_t> output,\n"
        "                             uint32_t pc) const {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "void GuestMemory::write_bytes(uint32_t address,\n"
        "                              std::span<const uint8_t> input, uint32_t pc) {\n",
        "void GuestMemory::write_bytes(uint32_t address,\n"
        "                              std::span<const uint8_t> input, uint32_t pc) {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "void GuestMemory::fill(uint32_t address, uint32_t size,\n"
        "                       std::span<const uint8_t> pattern, uint32_t pc) {\n",
        "void GuestMemory::fill(uint32_t address, uint32_t size,\n"
        "                       std::span<const uint8_t> pattern, uint32_t pc) {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "uint32_t GuestMemory::fetch32(uint32_t address) const {\n",
        "uint32_t GuestMemory::fetch32(uint32_t address) const {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "void GuestMemory::patch16(uint32_t address, uint16_t value) {\n",
        "void GuestMemory::patch16(uint32_t address, uint16_t value) {\n"
        "    address = canonical_guest_address(address);\n")
    checked_replace(
        memory_source,
        "void GuestMemory::patch32(uint32_t address, uint32_t value) {\n",
        "void GuestMemory::patch32(uint32_t address, uint32_t value) {\n"
        "    address = canonical_guest_address(address);\n")
    machine_header = destination / "nWiiURuntime/include/runtime/machine.h"
    checked_replace(
        machine_header,
        "    void queue_callback(uint32_t function, uint32_t argument,\n"
        "                        bool external = false);",
        "    void queue_callback(uint32_t function, uint32_t argument,\n"
        "                        bool external = false);\n"
        "    void queue_callback(uint32_t function, uint32_t argument0,\n"
        "                        uint32_t argument1, uint32_t argument2,\n"
        "                        uint32_t argument3, bool external = false);")
    checked_replace(
        machine_header,
        "    struct PendingCallback {\n"
        "        uint32_t function;\n"
        "        uint32_t argument;\n"
        "        uint32_t owner_thread;\n"
        "    };",
        "    struct PendingCallback {\n"
        "        uint32_t function;\n"
        "        std::array<uint32_t, 4> arguments;\n"
        "        uint32_t owner_thread;\n"
        "    };")
    machine_source = destination / "nWiiURuntime/src/machine.cpp"
    checked_replace(
        machine_source,
        "        coreinit_.advance_ticks(delta);",
        "        coreinit_.advance_ticks(delta);\n"
        "        coreinit_.dispatch_due_alarms();")
    checked_replace(
        machine_source,
        "void Machine::queue_callback(uint32_t function, uint32_t argument,\n"
        "                             bool external) {\n"
        "    if (function == 0) {\n"
        "        return;\n"
        "    }\n"
        "    if (callback_return_address_ == 0) {\n"
        "        const auto found = std::find_if(\n"
        "            image_.imports.begin(), image_.imports.end(),\n"
        "            [](const auto& item) {\n"
        "                return item.second.module == \"coreinit\" &&\n"
        "                       item.second.symbol == \"OSExitThread\";\n"
        "            });\n"
        "        if (found == image_.imports.end()) {\n"
        "            throw std::logic_error(\"guest callback requires OSExitThread\");\n"
        "        }\n"
        "        callback_return_address_ = found->first;\n"
        "    }\n"
        "    pending_callbacks_.push_back(\n"
        "        {function, argument,\n"
        "         external || current_ == nullptr ? 0 : current_->address});\n"
        "}",
        "void Machine::queue_callback(uint32_t function, uint32_t argument,\n"
        "                             bool external) {\n"
        "    queue_callback(function, argument, 0, 0, 0, external);\n"
        "}\n"
        "\n"
        "void Machine::queue_callback(uint32_t function, uint32_t argument0,\n"
        "                             uint32_t argument1, uint32_t argument2,\n"
        "                             uint32_t argument3, bool external) {\n"
        "    if (function == 0) {\n"
        "        return;\n"
        "    }\n"
        "    if (callback_return_address_ == 0) {\n"
        "        const auto found = std::find_if(\n"
        "            image_.imports.begin(), image_.imports.end(),\n"
        "            [](const auto& item) {\n"
        "                return item.second.module == \"coreinit\" &&\n"
        "                       item.second.symbol == \"OSExitThread\";\n"
        "            });\n"
        "        if (found == image_.imports.end()) {\n"
        "            throw std::logic_error(\"guest callback requires OSExitThread\");\n"
        "        }\n"
        "        callback_return_address_ = found->first;\n"
        "    }\n"
        "    pending_callbacks_.push_back(\n"
        "        {function, {argument0, argument1, argument2, argument3},\n"
        "         external || current_ == nullptr ? 0 : current_->address});\n"
        "}")
    checked_replace(
        machine_source,
        "    cafe_runtime_.prepare_audio_frame(callback.argument);",
        "    cafe_runtime_.prepare_audio_frame(callback.arguments[0]);")
    checked_replace(
        machine_source,
        "    candidate.cpu.gpr[3] = callback.argument;",
        "    for (uint32_t index = 0; index < callback.arguments.size(); ++index) {\n"
        "        candidate.cpu.gpr[3 + index] = callback.arguments[index];\n"
        "    }")
    checked_replace(
        machine_source,
        "    cafe_runtime_.capture_audio_frame(active_callback_->argument);",
        "    cafe_runtime_.capture_audio_frame(active_callback_->arguments[0]);")
    cafe_runtime_header = destination / "nWiiURuntime/include/runtime/cafe_runtime.h"
    checked_replace(
        cafe_runtime_header,
        "    void register_handler(std::string module, std::string symbol,\n"
        "                          HleHandler handler);",
        "    void register_handler(std::string module, std::string symbol,\n"
        "                          HleHandler handler);\n"
        "    void queue_callback(uint32_t function, uint32_t argument0,\n"
        "                        uint32_t argument1, uint32_t argument2,\n"
        "                        uint32_t argument3);")
    cafe_runtime_source = destination / "nWiiURuntime/src/cafe_runtime.cpp"
    checked_replace(
        cafe_runtime_source,
        "void CafeRuntime::register_handler(std::string module, std::string symbol,\n"
        "                                   HleHandler handler) {",
        "void CafeRuntime::queue_callback(uint32_t function, uint32_t argument0,\n"
        "                                 uint32_t argument1, uint32_t argument2,\n"
        "                                 uint32_t argument3) {\n"
        "    if (machine_ == nullptr) {\n"
        "        throw std::logic_error(\"guest callback requires an attached machine\");\n"
        "    }\n"
        "    machine_->queue_callback(function, argument0, argument1,\n"
        "                             argument2, argument3, true);\n"
        "}\n"
        "\n"
        "void CafeRuntime::register_handler(std::string module, std::string symbol,\n"
        "                                   HleHandler handler) {")
    checked_replace(
        filesystem,
        '    bind("coreinit", "FSWriteFile", [this](CPUContext& cpu) {',
        '    bind("coreinit", "FSReadFileAsync", [this, &runtime](CPUContext& cpu) {\n'
        '        const auto client = cpu.gpr[3];\n'
        '        const auto command = cpu.gpr[4];\n'
        '        const auto buffer = cpu.gpr[5];\n'
        '        const auto element_size = cpu.gpr[6];\n'
        '        const auto count = cpu.gpr[7];\n'
        '        const auto handle = cpu.gpr[8];\n'
        '        const auto position = cpu.gpr[9];\n'
        '        const auto mask = cpu.gpr[10];\n'
        '        if (const auto failure = command_failure(client, command, mask)) {\n'
        '            return *failure;\n'
        '        }\n'
        '        const auto found = files_.find(handle);\n'
        '        if (found == files_.end() || found->second.client != client) {\n'
        '            return finish(client, kErrorInvalidFile, mask);\n'
        '        }\n'
        '        auto& file = found->second;\n'
        '        if (!file.read) {\n'
        '            return finish(client, kErrorPermission, mask);\n'
        '        }\n'
        '        const uint64_t total = static_cast<uint64_t>(element_size) * count;\n'
        '        if (total > std::numeric_limits<uint32_t>::max() ||\n'
        '            (total != 0 && (buffer == 0 || total - 1 >\n'
        '                std::numeric_limits<uint32_t>::max() - buffer))) {\n'
        '            return finish(client, kErrorInvalidBuffer, mask);\n'
        '        }\n'
        '        uint32_t callback{};\n'
        '        uint32_t context{};\n'
        '        const auto async_data = memory_.read32(cpu.gpr[1] + 8, cpu.pc);\n'
        '        if (async_data != 0) {\n'
        '            memory_.validate_range(async_data, 8, cpu.pc, MemoryAccess::read);\n'
        '            callback = memory_.read32(async_data, cpu.pc);\n'
        '            context = memory_.read32(async_data + 4, cpu.pc);\n'
        '            if (callback != 0) {\n'
        '                memory_.validate(callback, 4, cpu.pc, MemoryAccess::execute);\n'
        '            }\n'
        '        }\n'
        '        int32_t callback_status = kStatusOk;\n'
        '        if (total != 0) {\n'
        '            if (element_size == 0) {\n'
        '                return finish(client, kErrorInvalidBuffer, mask);\n'
        '            }\n'
        '            memory_.validate_range(buffer, static_cast<uint32_t>(total),\n'
        '                                  cpu.pc, MemoryAccess::write);\n'
        '            file.position = position;\n'
        '            file.stream.clear();\n'
        '            file.stream.seekg(static_cast<std::streamoff>(file.position),\n'
        '                              std::ios::beg);\n'
        '            if (file.stream.fail()) {\n'
        '                return finish(client, kErrorOutOfRange, mask);\n'
        '            }\n'
        '            std::array<char, 4096> bytes{};\n'
        '            uint64_t transferred{};\n'
        '            while (transferred < total) {\n'
        '                const auto amount = static_cast<std::streamsize>(\n'
        '                    std::min<uint64_t>(bytes.size(), total - transferred));\n'
        '                file.stream.read(bytes.data(), amount);\n'
        '                const auto read = file.stream.gcount();\n'
        '                for (std::streamsize index = 0; index < read; ++index) {\n'
        '                    memory_.write8(buffer + static_cast<uint32_t>(transferred + index),\n'
        '                                   static_cast<uint8_t>(bytes[index]), cpu.pc);\n'
        '                }\n'
        '                transferred += static_cast<uint64_t>(read);\n'
        '                if (read != amount) {\n'
        '                    break;\n'
        '                }\n'
        '            }\n'
        '            file.position += transferred;\n'
        '            file.stream.clear();\n'
        '            if (transferred == 0) {\n'
        '                finish(client, kErrorEndFile, mask);\n'
        '            } else {\n'
        '                success(client, static_cast<int32_t>(transferred / element_size));\n'
        '            }\n'
        '        } else {\n'
        '            success(client);\n'
        '        }\n'
        '        if (callback != 0) {\n'
        '            runtime.queue_callback(callback, client, command,\n'
        '                                   static_cast<uint32_t>(callback_status), context);\n'
        '        }\n'
        '        return kStatusOk;\n'
        '    });\n'
        '    bind("coreinit", "FSWriteFile", [this](CPUContext& cpu) {')
    gx2 = destination / "nWiiURuntime/src/gx2_runtime.cpp"
    # AA contributes to storage size, but not to the pitch/slice register's
    # pixel height. Preserve the actual fragment-enabled color mode.
    checked_replace(gx2,
        "if (depth_format == 0 || surface.aa != 0 || view_mip != 0 ||",
        "if (depth_format == 0 || surface.aa > 3 || view_mip != 0 ||")
    checked_replace(gx2,
        "if (!format || surface.aa != 0 ||",
        "if (!format || surface.aa > 3 ||")
    checked_replace(gx2,
        "static_cast<uint64_t>(layout->pitch) * slices *\n"
        "                bytes_per_element;",
        "static_cast<uint64_t>(layout->pitch) * slices *\n"
        "                bytes_per_element * (1u << surface.aa);")
    checked_replace(gx2,
        "static_cast<uint64_t>(layout->pitch) * slices *\n"
        "                format->bytes_per_element;",
        "static_cast<uint64_t>(layout->pitch) * slices *\n"
        "                format->bytes_per_element * (1u << surface.aa);")
    checked_replace(gx2,
        "(number_type << 12) | (component_swap << 16) |",
        "(number_type << 12) | (component_swap << 16) |\n"
        "                ((surface.aa != 0 ? 2u : 0u) << 18) |")
    checked_replace(destination / "nWiiURuntime/src/cafe_runtime.cpp",
        '        symbol != "GX2EndDisplayList";',
        '        symbol != "GX2EndDisplayList" && symbol != "GX2CopyDisplayList";')
    checked_replace(gx2,
        "    const auto call_display_list = [this](CPUContext& cpu, GuestMemory&) {",
        (HERE / "gx2-display-list.inc").read_text() + "\n" +
        (HERE / "gx2-browser-controls.inc").read_text() + "\n" +
        "    const auto call_display_list = [this](CPUContext& cpu, GuestMemory&) {")
    checked_replace(gx2,
        "    for (const auto& recorded : display_list.commands) {\n",
        "    uint32_t consumed = 0;\n"
        "    for (const auto& recorded : display_list.commands) {\n"
        "        if (consumed >= size) break;\n"
        "        consumed += kDisplayListCommandTokenSize;\n")
    checked_replace(gx2,
        "        if (size < display_list.size) {\n"
        "            if (command_size > size) {",
        "        if (size < display_list.size) {\n"
        "            if (consumed > size) {")
    checked_replace(gx2, "            size -= command_size;\n",
                         "            // consumed tracks the requested prefix.\n")
    checked_replace(gx2,
        "Gx2State parse_init(GuestMemory& memory, uint32_t attributes, uint32_t pc) {",
        "Gx2State parse_init(GuestMemory& memory, uint32_t attributes, uint32_t pc,\n"
        "                   Machine* machine, uint32_t& allocated, uint32_t& heap) {")
    checked_replace(gx2,
        "    const auto base = static_cast<uint64_t>(pending.command_buffer_base);",
        "    // GX2 allocates its default pool if the application omitted one.\n"
        "    // Same allocator/alignment as MEMAllocFromDefaultHeapEx(size, 256).\n"
        "    if (!pending.command_buffer_base && machine &&\n"
        "        pending.app_io_stack_size <= pending.command_buffer_size) {\n"
        "        heap = machine->coreinit().base_heap(1, pc);\n"
        "        allocated = machine->coreinit().allocate_expanded(heap,\n"
        "            pending.command_buffer_size, 256, pc);\n"
        "        pending.command_buffer_base = allocated;\n"
        "    }\n"
        "    const auto base = static_cast<uint64_t>(pending.command_buffer_base);")
    checked_replace(gx2,
        '    runtime.register_handler(\n'
        '        "gx2", "GX2Init", [this](CPUContext& cpu, GuestMemory&) {\n'
        '            auto pending = parse_init(memory_, cpu.gpr[3], cpu.pc);\n'
        '            state_ = pending;\n'
        '            return HleAction::return_to_lr;\n'
        '        });',
        (HERE / "gx2-browser-init.inc").read_text().rstrip())
    checked_replace(gx2,
        "            if (size != 0xFFFFFFFFu && size != 0) {\n"
        "                memory_.validate_range(buffer, size, cpu.pc,\n"
        "                                       MemoryAccess::read);\n"
        "            }",
        "            // GX2 uses a null address for cache invalidations with no\n"
        "            // mapped CPU range; keep the cache hint but do not validate\n"
        "            // or dereference address zero.\n"
        "            if (buffer != 0 && size != 0xFFFFFFFFu && size != 0) {\n"
        "                memory_.validate_range(buffer, size, cpu.pc,\n"
        "                                       MemoryAccess::read);\n"
        "            }")
    checked_replace(destination / "nWiiURuntime/include/runtime/gx2_runtime.h",
        "    Gx2State state_;",
        "    Gx2State state_;\n    uint32_t owned_command_buffer_{};\n"
        "    uint32_t owned_command_heap_{};")
    checked_replace(destination / "nWiiURuntime/include/runtime/gx2_runtime.h",
        "    uint32_t profile_mode{};",
        "    uint32_t profile_mode{};\n    uint32_t debug_mode{};")

    renderer = destination / "nWiiURuntime/include/runtime/wwhd_renderer.h"
    checked_replace(renderer, "    bool pump_events() {",
        "    uint32_t rendered_frames() const { return swap_count_; }\n"
        "#if defined(__EMSCRIPTEN__)\n"
        "    bool webgl_smoke_test() { return gpu_ && gpu_->smoke_test(); }\n"
        "#endif\n\n"
        "    bool pump_events() {")
    checked_replace(renderer,
        "        if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO)) {",
        "#if defined(__EMSCRIPTEN__)\n"
        "        SDL_SetHint(SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR, \"#ywwCanvas\");\n"
        "        if (!SDL_Init(SDL_INIT_VIDEO)) {\n"
        "#else\n"
        "        if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO)) {\n"
        "#endif")
    checked_replace(renderer, "The Wind Waker HD", "Yoshi's Woolly World")
    checked_replace(renderer,
        '        renderer_ = SDL_CreateRenderer(window_, "vulkan");',
        "#if defined(__EMSCRIPTEN__)\n"
        '        renderer_ = SDL_CreateRenderer(window_, "opengles2");\n'
        "#else\n"
        '        renderer_ = SDL_CreateRenderer(window_, "vulkan");\n'
        "#endif")
    checked_replace(renderer, "        SDL_AudioSpec audio_spec{};",
                    "#ifndef __EMSCRIPTEN__\n        SDL_AudioSpec audio_spec{};")
    checked_replace(renderer, "        gpu_ = std::make_unique<WwhdGpu>();",
                    "#endif\n        gpu_ = std::make_unique<WwhdGpu>();")
    checked_replace(renderer,
        "        while (cafe_.pop_audio_frame(samples)) {",
        "        while (cafe_.pop_audio_frame(samples)) {\n"
        "            if (audio_ == nullptr) continue;")

    gpu = destination / "nWiiURuntime/include/runtime/wwhd_gpu.h"
    gpu_webgl = destination / "nWiiURuntime/include/runtime/wwhd_gpu_webgl.h"
    shutil.copy2(Path(__file__).resolve().with_name("wwhd_gpu_webgl.h"),
                 gpu_webgl)
    checked_replace(
        gpu, "#pragma once",
        '#pragma once\n#if defined(__EMSCRIPTEN__)\n'
        '#include "runtime/wwhd_gpu_webgl.h"\n#else')
    checked_replace(
        gpu, "} // namespace nwii::runtime",
        "} // namespace nwii::runtime\n#endif")

    latte = destination / "nWiiURuntime/src/latte_shader.cpp"
    checked_replace(latte, "#include <shaderc/shaderc.hpp>",
        "#if !defined(__EMSCRIPTEN__)\n"
        "#include <shaderc/shaderc.hpp>\n"
        "#else\n"
        "#include <emscripten.h>\n"
        "#endif")
    checked_replace(latte, "namespace nwii::runtime {",
        "#if defined(__EMSCRIPTEN__)\n"
        "EM_JS(int, yww_compile_glsl_to_spirv,\n"
        "    (const char* source, int stage, uint32_t* output, int capacity), {\n"
        "    const compiler = globalThis.ywwGlslangCompiler;\n"
        "    if (!compiler) return -1;\n"
        "    const cache = globalThis.__ywwPendingSpirv ||\n"
        "                  (globalThis.__ywwPendingSpirv = new Map());\n"
        "    const text = UTF8ToString(source);\n"
        "    const key = stage + \"|\" + text;\n"
        "    try {\n"
        "        let words = cache.get(key);\n"
        "        if (!words) {\n"
        "            words = compiler.compileGLSL(text,\n"
        "                stage === 0 ? \"vertex\" : \"fragment\", false, \"1.0\");\n"
        "            cache.set(key, words);\n"
        "        }\n"
        "        if (!output) return words.length;\n"
        "        if (capacity < words.length) return -words.length;\n"
        "        HEAPU32.set(words, output >>> 2);\n"
        "        cache.delete(key);\n"
        "        return words.length;\n"
        "    } catch (error) {\n"
        "        globalThis.ywwLastShaderError = String(error);\n"
        "        return -1;\n"
        "    }\n"
        "});\n"
        "#endif\n\n"
        "namespace nwii::runtime {")
    checked_replace(latte,
        "std::vector<uint32_t> compile(const std::string& source,\n"
        "                              shaderc_shader_kind kind, const char* name) {\n"
        "    shaderc::Compiler compiler;\n"
        "    shaderc::CompileOptions options;\n"
        "    options.SetTargetEnvironment(shaderc_target_env_vulkan,\n"
        "                                 shaderc_env_version_vulkan_1_0);\n"
        "    options.SetTargetSpirv(shaderc_spirv_version_1_0);\n"
        "    options.SetWarningsAsErrors();\n"
        "    const auto result = compiler.CompileGlslToSpv(source, kind, name, options);\n"
        "    if (result.GetCompilationStatus() != shaderc_compilation_status_success) {\n"
        "        throw std::runtime_error(std::string{name} + \": \" +\n"
        "                                 result.GetErrorMessage() + \"\\n\" + source);\n"
        "    }\n"
        "    return {result.cbegin(), result.cend()};\n"
        "}",
        "std::vector<uint32_t> compile(const std::string& source,\n"
        "                              bool vertex, const char* name) {\n"
        "#if defined(__EMSCRIPTEN__)\n"
        "    const int stage = vertex ? 0 : 1;\n"
        "    const int count = yww_compile_glsl_to_spirv(\n"
        "        source.c_str(), stage, nullptr, 0);\n"
        "    if (count <= 0) {\n"
        "        throw std::runtime_error(std::string{name} +\n"
        "                                 \": browser GLSL compilation failed\");\n"
        "    }\n"
        "    std::vector<uint32_t> result(static_cast<size_t>(count));\n"
        "    const int written = yww_compile_glsl_to_spirv(\n"
        "        source.c_str(), stage, result.data(), count);\n"
        "    if (written != count) {\n"
        "        throw std::runtime_error(std::string{name} +\n"
        "                                 \": browser SPIR-V copy failed\");\n"
        "    }\n"
        "    return result;\n"
        "#else\n"
        "    const shaderc_shader_kind kind = vertex\n"
        "        ? shaderc_glsl_vertex_shader : shaderc_glsl_fragment_shader;\n"
        "    shaderc::Compiler compiler;\n"
        "    shaderc::CompileOptions options;\n"
        "    options.SetTargetEnvironment(shaderc_target_env_vulkan,\n"
        "                                 shaderc_env_version_vulkan_1_0);\n"
        "    options.SetTargetSpirv(shaderc_spirv_version_1_0);\n"
        "    options.SetWarningsAsErrors();\n"
        "    const auto result = compiler.CompileGlslToSpv(source, kind, name, options);\n"
        "    if (result.GetCompilationStatus() != shaderc_compilation_status_success) {\n"
        "        throw std::runtime_error(std::string{name} + \": \" +\n"
        "                                 result.GetErrorMessage() + \"\\n\" + source);\n"
        "    }\n"
        "    return {result.cbegin(), result.cend()};\n"
        "#endif\n"
        "}")
    checked_replace(latte,
        "compile(result.vertex_glsl,\n"
        "                                  shaderc_glsl_vertex_shader, \"Latte vertex\")",
        "compile(result.vertex_glsl, true, \"Latte vertex\")")
    checked_replace(latte,
        "compile(result.fragment_glsl,\n"
        "                                    shaderc_glsl_fragment_shader, \"Latte pixel\")",
        "compile(result.fragment_glsl, false, \"Latte pixel\")")
    return destination


def build_environment():
    env = os.environ.copy()
    if "EM_CACHE" in env:
        return env
    cache = WORK / "emscripten-cache"
    if not (cache / "sysroot").is_dir():
        raw = subprocess.check_output(["em-config", "CACHE"], text=True).strip()
        default_cache = ast.literal_eval(raw) if raw[:1] in ("'", '"') else raw
        shutil.copytree(Path(default_cache) / "sysroot", cache / "sysroot")
        for directory, _, _ in os.walk(cache):
            path = Path(directory)
            path.chmod(path.stat().st_mode | 0o200)
        (cache / "sysroot_install.stamp").touch()
    env["EM_CACHE"] = str(cache)
    return env


def instrument_rpx_parser(prepared: Path):
    parser = prepared / "nWiiUAnalyzer/src/rpx.cpp"
    header = prepared / "nWiiUAnalyzer/include/nwiiu/analyzer/rpx.h"
    checked_replace(
        header,
        "#include <optional>\n",
        "#include <optional>\n#include <span>\n",
    )
    checked_replace(
        header,
        "RpxImage load_rpx(const std::filesystem::path& path, Target target);\n",
        "RpxImage load_rpx(std::span<const uint8_t> bytes, Target target);\n"
        "RpxImage load_rpx(const std::filesystem::path& path, Target target);\n",
    )
    checked_replace(
        parser,
        "#include <fstream>\n",
        "#include <fstream>\n#include <emscripten.h>\n",
    )
    checked_replace(
        parser,
        "RpxImage load_rpx(const std::filesystem::path& path, Target target) {\n"
        "    const std::vector<uint8_t> bytes = read_file(path);\n"
        "    const std::string hash = sha256(bytes);\n",
        "RpxImage load_rpx(std::span<const uint8_t> bytes, Target target) {\n"
        "    EM_ASM({\n"
        "        const message = '[YWW RPX] parser entered; bytes: ' + $0;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, static_cast<int>(bytes.size()));\n"
        "    const std::string hash = sha256(bytes);\n"
        "    EM_ASM({ console.info('[YWW RPX] SHA-256 complete'); });\n",
    )
    checked_replace(
        parser,
        "    const bool valid_entry =\n",
        "    EM_ASM({\n"
        "        const message = '[YWW RPX] sections decompressed: ' + $0;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, static_cast<int>(image.sections.size()));\n"
        "    const bool valid_entry =\n",
    )
    checked_replace(
        parser,
        "    for (const Symbol& symbol : image.symbols) {\n",
        "    EM_ASM({\n"
        "        const message = '[YWW RPX] symbols parsed: ' + $0;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, static_cast<int>(image.symbols.size()));\n"
        "    for (const Symbol& symbol : image.symbols) {\n",
    )
    checked_replace(
        parser,
        "    const auto symbol_less = [&image](uint32_t lhs, uint32_t rhs) {\n",
        "    EM_ASM({\n"
        "        const message = '[YWW RPX] imports/exports parsed: ' + $0 + '/' + $1;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, static_cast<int>(image.imports.size()),\n"
        "       static_cast<int>(image.exports.size()));\n"
        "    const auto symbol_less = [&image](uint32_t lhs, uint32_t rhs) {\n",
    )
    checked_replace(
        parser,
        "    for (const Section& section : image.sections) {\n"
        "        if (section.type != kShtRela) {\n",
        "    EM_ASM({ console.info('[YWW RPX] symbol sorting complete'); });\n"
        "    for (const Section& section : image.sections) {\n"
        "        if (section.type != kShtRela) {\n",
    )
    checked_replace(
        parser,
        "            image.relocations.push_back(\n"
        "                {section.info, source_address, type, symbol_index, symbol.name,\n"
        "                 addend, static_cast<uint32_t>(target)});\n",
        "            image.relocations.push_back(\n"
        "                {section.info, source_address, type, symbol_index, symbol.name,\n"
        "                 addend, static_cast<uint32_t>(target)});\n"
        "            if ((offset / 12 + 1) % 100000 == 0) {\n"
        "                EM_ASM({\n"
        "                    const message = '[YWW RPX] relocations parsed: ' + $0;\n"
        "                    console.info(message);\n"
        "                    const out = document.getElementById('consoleOutput');\n"
        "                    if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "                }, static_cast<int>(image.relocations.size()));\n"
        "            }\n",
    )
    checked_replace(
        parser,
        "    return image;\n",
        "    EM_ASM({\n"
        "        const message = '[YWW RPX] relocation parsing complete: ' + $0;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
    "    }, static_cast<int>(image.relocations.size()));\n"
        "    return image;\n",
    )
    checked_replace(
        parser,
        "    return image;\n}\n",
        "    return image;\n}\n\n"
        "RpxImage load_rpx(const std::filesystem::path& path, Target target) {\n"
        "    const std::vector<uint8_t> bytes = read_file(path);\n"
        "    return load_rpx(std::span<const uint8_t>(bytes.data(), bytes.size()), "
        "target);\n"
        "}\n",
    )


def instrument_machine_constructor(prepared: Path):
    machine = prepared / "nWiiURuntime/src/machine.cpp"
    machine_header = prepared / "nWiiURuntime/include/runtime/machine.h"
    abi_header = prepared / "nWiiURuntime/include/runtime/cafe_abi.h"
    checked_replace(
        abi_header,
        "constexpr uint32_t kMainThread = 0x01000000;\n",
        "constexpr uint32_t kMainThread = 0x010016A0; // Wii U default thread, core 1\n",
    )
    checked_replace(
        machine,
        "    threads_.push_back(\n"
        "        {main, coreinit_.main_thread_address(), 16, ThreadState::ready, 7, 0,\n"
        "         enqueue_sequence_++});\n",
        "    threads_.push_back(\n"
        "        {main, coreinit_.main_thread_address(), 16, ThreadState::ready, 2, 0,\n"
        "         enqueue_sequence_++});\n",
    )
    checked_replace(
        machine,
        "uint32_t Machine::current_thread_address() const {\n"
        "    if (current_ == nullptr) {\n"
        "        throw std::logic_error(\"no current Cafe thread\");\n"
        "    }\n"
        "    return current_->address;\n"
        "}\n",
        "uint32_t Machine::current_thread_address() const {\n"
        "    if (current_ == nullptr) {\n"
        "#if defined(__EMSCRIPTEN__)\n"
        "        return coreinit_.main_thread_address();\n"
        "#else\n"
        "        throw std::logic_error(\"no current Cafe thread\");\n"
        "#endif\n"
        "    }\n"
        "    return current_->address;\n"
        "}\n",
    )
    checked_replace(
        machine,
        "uint32_t Machine::current_core_id() const {\n"
        "    if (current_ == nullptr) {\n"
        "        throw std::logic_error(\"no current Cafe thread\");\n"
        "    }\n"
        "    return current_core_;\n"
        "}\n",
        "uint32_t Machine::current_core_id() const {\n"
        "    if (current_ == nullptr) {\n"
        "#if defined(__EMSCRIPTEN__)\n"
        "        return 0;\n"
        "#else\n"
        "        throw std::logic_error(\"no current Cafe thread\");\n"
        "#endif\n"
        "    }\n"
        "    return current_core_;\n"
        "}\n",
    )
    checked_replace(
        machine_header,
        "    void dump_threads(std::ostream& output) const;\n",
        "    void dump_threads(std::ostream& output) const;\n"
        "    uint8_t diagnostic_main_state() const {\n"
        "        return threads_.empty() ? 0xFF : "
        "static_cast<uint8_t>(threads_.front().state);\n"
        "    }\n"
        "    uint32_t diagnostic_main_wait_object() const {\n"
        "        return threads_.empty() ? 0 : threads_.front().wait_object;\n"
        "    }\n"
        "    uint8_t diagnostic_main_affinity() const {\n"
        "        return threads_.empty() ? 0 : threads_.front().affinity;\n"
        "    }\n"
        "    uint8_t diagnostic_main_pinned_core() const {\n"
        "        return threads_.empty() ? 0xFF : threads_.front().pinned_core;\n"
        "    }\n"
        "    uint8_t diagnostic_scheduler_slot() const { return scheduler_slot_; }\n"
        "    uint32_t diagnostic_thread_count() const {\n"
        "        return static_cast<uint32_t>(threads_.size());\n"
        "    }\n"
        "    uint32_t diagnostic_current_thread() const {\n"
        "        return current_ == nullptr ? 0 : current_->address;\n"
        "    }\n"
        "    uint32_t diagnostic_last_active_thread() const {\n"
        "        return last_active_thread_;\n"
        "    }\n"
        "    uint8_t diagnostic_last_slice_category() const {\n"
        "        return diagnostic_last_slice_category_;\n"
        "    }\n"
        "    uint64_t diagnostic_last_slice_delta() const {\n"
        "        return diagnostic_last_slice_delta_;\n"
        "    }\n"
        "    uint32_t diagnostic_last_slice_pc() const {\n"
        "        return diagnostic_last_slice_pc_;\n"
        "    }\n"
        "    uint32_t diagnostic_run_entry_count() const {\n"
        "        return diagnostic_run_entry_count_;\n"
        "    }\n",
    )
    machine_header_content = machine_header.read_text()
    required_diagnostics = (
        "diagnostic_main_state()",
        "diagnostic_main_wait_object()",
        "diagnostic_main_affinity()",
        "diagnostic_main_pinned_core()",
        "diagnostic_scheduler_slot()",
        "diagnostic_thread_count()",
        "diagnostic_current_thread()",
        "diagnostic_last_active_thread()",
        "diagnostic_last_slice_category()",
        "diagnostic_last_slice_delta()",
        "diagnostic_last_slice_pc()",
        "diagnostic_run_entry_count()",
    )
    if not all(marker in machine_header_content for marker in required_diagnostics):
        raise RuntimeError("Cafe scheduler diagnostics were not applied to machine.h.")
    checked_replace(
        machine,
        "void Machine::dump_threads(std::ostream& output) const {\n"
        "    for (const auto& item : threads_) {\n"
        "        output << \"THREAD address=0x\" << std::hex << item.address\n"
        "               << \" pc=0x\" << item.cpu.pc << \" lr=0x\" << item.cpu.lr\n"
        "               << \" entry=0x\"\n"
        "               << image_.memory.read32(item.address + abi::kOsThreadEntryOffset,\n"
        "                                       item.cpu.pc)\n"
        "               << \" priority=\" << std::dec << item.priority\n"
        "               << \" affinity=\" << unsigned(item.affinity)\n"
        "               << \" state=\" << static_cast<int>(item.state)\n"
        "               << \" wait=0x\" << std::hex << item.wait_object\n"
        "               << \" sleeping=\" << item.sleeping << '\\n';\n"
        "    }\n"
        "}\n",
        "void Machine::dump_threads(std::ostream& output) const {\n"
        "    for (const auto& item : threads_) {\n"
        "        output << \"THREAD address=0x\" << std::hex << item.address\n"
        "               << \" pc=0x\" << item.cpu.pc << \" lr=0x\" << item.cpu.lr\n"
        "               << \" sp=0x\" << item.cpu.gpr[1] << \" r3=0x\" << item.cpu.gpr[3]\n"
        "               << \" r31=0x\" << item.cpu.gpr[31] << \" entry=0x\"\n"
        "               << image_.memory.read32(item.address + abi::kOsThreadEntryOffset,\n"
        "                                       item.cpu.pc)\n"
        "               << \" priority=\" << std::dec << item.priority\n"
        "               << \" affinity=\" << unsigned(item.affinity)\n"
        "               << \" state=\" << static_cast<int>(item.state)\n"
        "               << \" wait=0x\" << std::hex << item.wait_object\n"
        "               << \" sleeping=\" << item.sleeping;\n"
        "        if (item.state == ThreadState::running && item.cpu.gpr[1] != 0) {\n"
        "            const uint32_t stack = item.cpu.gpr[1];\n"
        "            output << \" stack\";\n"
        "            for (uint32_t offset = 0; offset < 0x80; offset += 4) {\n"
        "                try {\n"
        "                    output << \" +0x\" << offset << \"=0x\"\n"
        "                           << image_.memory.read32(stack + offset, item.cpu.pc);\n"
        "                } catch (...) {\n"
        "                    output << \" +0x\" << offset << \"=<unmapped>\";\n"
        "                    break;\n"
        "                }\n"
        "            }\n"
        "            uint32_t frame = stack;\n"
        "            output << \" backtrace\";\n"
        "            for (uint32_t depth = 0; depth < 12; ++depth) {\n"
        "                try {\n"
        "                    const uint32_t caller_frame =\n"
        "                        image_.memory.read32(frame, item.cpu.pc);\n"
        "                    if (caller_frame <= frame || caller_frame - frame > 0x10000) {\n"
        "                        break;\n"
        "                    }\n"
        "                    const uint32_t return_address =\n"
        "                        image_.memory.read32(caller_frame + 4, item.cpu.pc);\n"
        "                    output << \" #\" << std::dec << depth << \"=0x\"\n"
        "                           << std::hex << return_address;\n"
        "                    frame = caller_frame;\n"
        "                } catch (...) {\n"
        "                    output << \" <unmapped>\";\n"
        "                    break;\n"
        "                }\n"
        "            }\n"
        "        }\n"
        "        output << '\\n';\n"
        "    }\n"
        "}\n",
    )
    checked_replace(
        machine_header,
        "    uint32_t last_active_thread_{};\n",
        "    uint32_t last_active_thread_{};\n"
        "    uint8_t diagnostic_last_slice_category_{0xFF};\n"
        "    uint64_t diagnostic_last_slice_delta_{};\n"
        "    uint32_t diagnostic_last_slice_pc_{};\n"
        "    uint32_t diagnostic_run_entry_count_{};\n",
    )
    checked_replace(
        machine,
        "#include <limits>\n",
        "#include <limits>\n#include <emscripten.h>\n",
    )
    checked_replace(
        machine,
        "namespace nwii::runtime {\n",
        "namespace nwii::runtime {\n"
        "namespace {\n"
        "ExecutionImage& trace_machine_init(ExecutionImage& image, const char* label) {\n"
        "    EM_ASM({\n"
        "        const message = '[YWW machine] initializing ' + UTF8ToString($0);\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, label);\n"
        "    return image;\n"
        "}\n"
        "void trace_machine_stage(const char* label) {\n"
        "    EM_ASM({\n"
        "        const message = '[YWW machine] ' + UTF8ToString($0);\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, label);\n"
        "}\n"
        "} // namespace\n",
    )
    checked_replace(
        machine,
        "    : image_(image), coreinit_(image, std::move(shared_font)),\n"
        "      filesystem_(image, std::move(title_root), std::move(save_root)),\n"
        "      olv_(image), cafe_runtime_(image), executor_(image) {\n"
        "    coreinit_.attach_machine(*this);\n"
        "    cafe_runtime_.attach_machine(*this);\n",
        "    : image_(image),\n"
        "      coreinit_(trace_machine_init(image, \"Coreinit\"), std::move(shared_font)),\n"
        "      filesystem_(trace_machine_init(image, \"filesystem\"), "
        "std::move(title_root), std::move(save_root)),\n"
        "      olv_(trace_machine_init(image, \"OLV\")),\n"
        "      cafe_runtime_(trace_machine_init(image, \"Cafe runtime\")),\n"
        "      executor_(trace_machine_init(image, \"executor\")) {\n"
        "    trace_machine_stage(\"constructor body entered\");\n"
        "    coreinit_.attach_machine(*this);\n"
        "    trace_machine_stage(\"Coreinit attached\");\n"
        "    cafe_runtime_.attach_machine(*this);\n"
        "    trace_machine_stage(\"Cafe runtime attached\");\n",
    )
    for statement, stage in [
        ("    coreinit_.register_handlers(cafe_runtime_);\n", "Coreinit handlers registered"),
        ("    filesystem_.register_handlers(cafe_runtime_);\n", "filesystem handlers registered"),
        ("    olv_.register_handlers(cafe_runtime_);\n", "OLV handlers registered"),
        ("    cafe_runtime_.register_imports(executor_);\n", "Cafe imports registered"),
        ("    initialize_cpu(image_, main);\n", "initial CPU context initialized"),
        ("                                image_.stack_top, image_.stack_base);\n", "main thread initialized"),
    ]:
        checked_replace(
            machine,
            statement,
            statement + f'    trace_machine_stage("{stage}");\n',
        )
    checked_replace(
        machine,
        "    CPUContext main;\n",
        "    CPUContext main;\n"
        '    trace_machine_stage("main thread setup started");\n',
    )
    checked_replace(
        machine,
        "    uint64_t executed = 0;\n"
        "    if (global_instruction_budget == 0) {\n",
        "    ++diagnostic_run_entry_count_;\n"
        "    if (diagnostic_run_entry_count_ <= 4)\n"
        '        { std::string message = "Machine::run entry";\n'
        "          if (current_ != nullptr) {\n"
        '              message += " while active thread PC " + '
        "std::to_string(current_->cpu.pc);\n"
        "              const auto imported = image_.imports.find(current_->cpu.pc);\n"
        "              if (imported != image_.imports.end())\n"
        '                  message += " import " + imported->second.module + '
        '"::" + imported->second.symbol;\n'
        '              else message += " not import";\n'
        '          } else message += " with no current thread";\n'
        "          trace_machine_stage(message.c_str()); }\n"
        "    uint64_t executed = 0;\n"
        "    if (global_instruction_budget == 0) {\n",
    )
    checked_replace(
        machine,
        "        auto slice = executor_.run_slice(current_->cpu, endpoint,\n"
        "                                         current_->address);\n",
        "        if (diagnostic_run_entry_count_ <= 4)\n"
        '            trace_machine_stage("Machine::run entering Executor::run_slice");\n'
        "        auto slice = executor_.run_slice(current_->cpu, endpoint,\n"
        "                                         current_->address);\n"
        "        if (diagnostic_run_entry_count_ <= 4)\n"
        '            trace_machine_stage("Machine::run returned from Executor::run_slice");\n',
    )
    checked_replace(
        machine,
        "#include <stdexcept>\n",
        "#include <sstream>\n#include <stdexcept>\n",
    )
    checked_replace(
        machine,
        "            if (wake_earliest_sleeper()) {\n"
        "                continue;\n"
        "            }\n",
        "            if (diagnose)\n"
        '                trace_machine_stage("Machine::run before wake_earliest_sleeper");\n'
        "            const bool woke_earliest = wake_earliest_sleeper();\n"
        "            if (diagnose)\n"
        '                trace_machine_stage(woke_earliest\n'
        '                    ? "Machine::run woke earliest sleeper"\n'
        '                    : "Machine::run found no sleeper to wake");\n'
        "            if (woke_earliest) {\n"
        "                continue;\n"
        "            }\n",
    )
    checked_replace(
        machine,
        "            return scheduler_stop(StopCategory::deadlock,\n"
        "                                  \"Cafe scheduler deadlock\", executed);\n",
        '            trace_machine_stage("Machine::run found no ready thread");\n'
        "            return scheduler_stop(StopCategory::deadlock,\n"
        "                                  \"Cafe scheduler deadlock\", executed);\n",
    )
    if "Machine::run entering Executor::run_slice" not in machine.read_text():
        raise RuntimeError("Cafe scheduler entry trace was not applied.")
    checked_replace(
        machine,
        "        const uint64_t delta = current_->cpu.instruction_count - before;\n",
        "        const uint64_t delta = current_->cpu.instruction_count - before;\n"
        "        diagnostic_last_slice_category_ = "
        "static_cast<uint8_t>(slice.category);\n"
        "        diagnostic_last_slice_delta_ = delta;\n"
        "        diagnostic_last_slice_pc_ = current_->cpu.pc;\n",
    )
    if "diagnostic_last_slice_pc_ = current_->cpu.pc;" not in machine.read_text():
        raise RuntimeError("Cafe scheduler last-slice diagnostics were not applied.")


def remove_expected_guest_fault_catch(prepared: Path):
    memory_header = prepared / "nWiiURuntime/include/runtime/memory.h"
    memory_source = prepared / "nWiiURuntime/src/memory.cpp"
    gx2_source = prepared / "nWiiURuntime/src/gx2_runtime.cpp"
    checked_replace(
        memory_header,
        "    void validate_range(uint32_t address, uint32_t size, uint32_t pc,\n"
        "                        MemoryAccess access) const;\n",
        "    void validate_range(uint32_t address, uint32_t size, uint32_t pc,\n"
        "                        MemoryAccess access) const;\n"
        "    bool range_accessible(uint32_t address, uint32_t size,\n"
        "                          MemoryAccess access) const;\n",
    )
    checked_replace(
        memory_source,
        "const uint8_t* GuestMemory::page(uint32_t address) const {\n",
        "bool GuestMemory::range_accessible(uint32_t address, uint32_t size,\n"
        "                                  MemoryAccess access) const {\n"
        "    address = canonical_guest_address(address);\n"
        "    if (external() || size == 0) {\n"
        "        return true;\n"
        "    }\n"
        "    const uint64_t end = static_cast<uint64_t>(address) + size;\n"
        "    if (end > (uint64_t{1} << std::numeric_limits<uint32_t>::digits)) {\n"
        "        return false;\n"
        "    }\n"
        "    auto mapping = std::upper_bound(\n"
        "        mappings_.begin(), mappings_.end(), address,\n"
        "        [](uint32_t value, const Mapping& candidate) {\n"
        "            return value < candidate.address;\n"
        "        });\n"
        "    if (mapping == mappings_.begin()) {\n"
        "        return false;\n"
        "    }\n"
        "    --mapping;\n"
        "    uint64_t current = address;\n"
        "    while (current < end) {\n"
        "        const uint64_t mapping_end =\n"
        "            static_cast<uint64_t>(mapping->address) + mapping->size;\n"
        "        if (current < mapping->address || current >= mapping_end ||\n"
        "            !permits(mapping->permissions, access)) {\n"
        "            return false;\n"
        "        }\n"
        "        current = std::min(end, mapping_end);\n"
        "        if (current == end) {\n"
        "            return true;\n"
        "        }\n"
        "        ++mapping;\n"
        "        if (mapping == mappings_.end() || mapping->address != current) {\n"
        "            return false;\n"
        "        }\n"
        "    }\n"
        "    return true;\n"
        "}\n\n"
        "const uint8_t* GuestMemory::page(uint32_t address) const {\n",
    )
    checked_replace(
        gx2_source,
        "Gx2Runtime::Gx2Runtime(ExecutionImage& image) : memory_(image.memory) {\n"
        "    try {\n"
        "        memory_.validate_range(kDisplayListReplayScratch,\n"
        "                               kDisplayListReplayScratchSize, 0,\n"
        "                               MemoryAccess::write);\n"
        "    } catch (const GuestFault&) {\n"
        "        memory_.map(kDisplayListReplayScratch, kDisplayListReplayScratchSize,\n"
        "                    {true, true, false});\n"
        "    }\n"
        "}",
        "Gx2Runtime::Gx2Runtime(ExecutionImage& image) : memory_(image.memory) {\n"
        "    if (!memory_.range_accessible(kDisplayListReplayScratch,\n"
        "                                  kDisplayListReplayScratchSize,\n"
        "                                  MemoryAccess::write)) {\n"
        "        memory_.map(kDisplayListReplayScratch, kDisplayListReplayScratchSize,\n"
        "                    {true, true, false});\n"
        "    }\n"
        "}",
    )
def instrument_hle_rebinding(prepared: Path):
    executor_header = prepared / "nWiiURuntime/include/runtime/executor.h"
    checked_replace(
        executor_header,
        "    void register_hle(uint32_t address, HleHandler handler);\n",
        "    bool has_hle_handler(uint32_t address) const {\n"
        "        return hle_handlers_.find(address) != hle_handlers_.end();\n"
        "    }\n"
        "    void set_ignore_noncritical_hle(bool ignore) {\n"
        "        ignore_noncritical_hle_ = ignore;\n"
        "    }\n"
        "    void register_hle(uint32_t address, HleHandler handler);\n",
    )
    if "bool has_hle_handler(uint32_t address) const" not in executor_header.read_text():
        raise RuntimeError("Executor HLE lookup diagnostic was not applied.")
    checked_replace(
        executor_header,
        "    std::set<uint32_t> patched_addresses_;\n",
        "    std::set<uint32_t> patched_addresses_;\n"
        "    bool ignore_noncritical_hle_{true};\n"
        "    std::set<uint32_t> ignored_noncritical_hle_addresses_;\n",
    )
    if "ignored_noncritical_hle_addresses_" not in executor_header.read_text():
        raise RuntimeError("Non-critical HLE ignore state was not applied.")

    cafe_runtime = prepared / "nWiiURuntime/src/cafe_runtime.cpp"
    checked_replace(
        cafe_runtime,
        "        if (handler_found) {\n"
        "            executor.register_hle(address, handler->second);\n"
        "        }\n",
        "        if (handler_found &&\n"
        "            !executor.has_hle_handler(address)) {\n"
        "            executor.register_hle(address, handler->second);\n"
        "        }\n",
    )
    if "!executor.has_hle_handler(address)" not in cafe_runtime.read_text():
        raise RuntimeError("Cafe import refresh was not made idempotent.")

    executor_source = prepared / "nWiiURuntime/src/executor.cpp"
    checked_replace(
        executor_source,
        "            if (handler == hle_handlers_.end()) {\n"
        "                auto stop = make_stop(StopCategory::missing_hle,\n"
        "                                      \"unimplemented Cafe import\", cpu);\n"
        "                stop.module = import->second.module;\n"
        "                stop.symbol = import->second.symbol;\n"
        "                std::copy_n(cpu.gpr.begin() + 3, stop.argument_gprs.size(),\n"
        "                            stop.argument_gprs.begin());\n"
        "                return terminal(std::move(stop));\n"
        "            }\n",
        "            if (handler == hle_handlers_.end()) {\n"
        "                const bool noncritical_debug_import =\n"
        "                    import->second.module == \"coreinit\" &&\n"
        "                    (import->second.symbol == \"OSReport\" ||\n"
        "                     import->second.symbol == \"OSVReport\");\n"
        "                if (ignore_noncritical_hle_ && noncritical_debug_import) {\n"
        "                    if (ignored_noncritical_hle_addresses_.insert(cpu.pc).second) {\n"
        "                        std::fprintf(stderr,\n"
        "                                     \"[YWW HLE] Ignored non-critical Cafe import %s::%s at 0x%08x\\\\n\",\n"
        "                                     import->second.module.c_str(),\n"
        "                                     import->second.symbol.c_str(), cpu.pc);\n"
        "                    }\n"
        "                    cpu.gpr[3] = 0;\n"
        "                    cpu.pc = cpu.lr;\n"
        "                    continue;\n"
        "                }\n"
        "                auto stop = make_stop(StopCategory::missing_hle,\n"
        "                                      \"unimplemented Cafe import\", cpu);\n"
        "                stop.module = import->second.module;\n"
        "                stop.symbol = import->second.symbol;\n"
        "                std::copy_n(cpu.gpr.begin() + 3, stop.argument_gprs.size(),\n"
        "                            stop.argument_gprs.begin());\n"
        "                return terminal(std::move(stop));\n"
        "            }\n",
    )
    if "ignored_noncritical_hle_addresses_.insert(cpu.pc)" not in executor_source.read_text():
        raise RuntimeError("Non-critical HLE continuation was not applied.")

    machine_source = prepared / "nWiiURuntime/src/machine.cpp"
    checked_replace(
        machine_source,
        "        if (slice.category == SliceCategory::terminal) {\n"
        "            if (slice.terminal->category == StopCategory::guest_exit) {\n",
        "        if (slice.category == SliceCategory::terminal) {\n"
        "            if (slice.terminal->category == StopCategory::missing_hle) {\n"
        "                cafe_runtime_.register_imports(executor_);\n"
        "                if (executor_.has_hle_handler(slice.terminal->pc)) {\n"
        "                    continue;\n"
        "                }\n"
        "            }\n"
        "            if (slice.terminal->category == StopCategory::guest_exit) {\n",
    )
    if "cafe_runtime_.register_imports(executor_);" not in machine_source.read_text():
        raise RuntimeError("Late Cafe HLE rebinding was not applied.")


def instrument_cafe_runtime(prepared: Path):
    runtime = prepared / "nWiiURuntime/src/cafe_runtime.cpp"
    checked_replace(
        runtime,
        "#include <algorithm>\n",
        "#include <algorithm>\n#include <emscripten.h>\n",
    )
    checked_replace(
        runtime,
        "namespace nwii::runtime {\n",
        "namespace nwii::runtime {\n"
        "namespace {\n"
        "void trace_cafe_stage(const char* label) {\n"
        "    EM_ASM({\n"
        "        const message = '[YWW cafe] ' + UTF8ToString($0);\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, label);\n"
        "}\n"
        "void trace_cafe_binding(const char* module, const char* symbol, "
        "uint32_t address, int has_module, int has_handler, int is_bound) {\n"
        "    EM_ASM({\n"
        "        const message = '[YWW cafe] import bind ' + UTF8ToString($0) + "
        "'::' + UTF8ToString($1) + ' at 0x' + $2.toString(16) + "
        "' module=' + $3 + ' handler=' + $4 + ' bound=' + $5;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, module, symbol, address, has_module, has_handler, is_bound);\n"
        "}\n"
        "void trace_cafe_registration(const char* module, const char* symbol, "
        "int inserted) {\n"
        "    EM_ASM({\n"
        "        const message = '[YWW cafe] handler registration ' + "
        "UTF8ToString($0) + '::' + UTF8ToString($1) + ' inserted=' + $2;\n"
        "        console.info(message);\n"
        "        const out = document.getElementById('consoleOutput');\n"
        "        if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "    }, module, symbol, inserted);\n"
        "}\n"
        "} // namespace\n",
    )
    checked_replace(
        runtime,
        "CafeRuntime::CafeRuntime(ExecutionImage& image)\n"
        "    : image_(image), proc_ui_(image), gx2_(image) {\n"
        "    proc_ui_.register_handlers(*this);\n"
        "    padscore_.register_handlers(*this);\n"
        "    act_.register_handlers(*this);\n"
        "    gx2_.register_handlers(*this);\n",
        "CafeRuntime::CafeRuntime(ExecutionImage& image)\n"
        "    : image_(image), proc_ui_(image), gx2_(image) {\n"
        "    trace_cafe_stage(\"constructor body entered\");\n"
        "    proc_ui_.register_handlers(*this);\n"
        "    trace_cafe_stage(\"ProcUI handlers registered\");\n"
        "    padscore_.register_handlers(*this);\n"
        "    trace_cafe_stage(\"padscore handlers registered\");\n"
        "    act_.register_handlers(*this);\n"
        "    trace_cafe_stage(\"ACT handlers registered\");\n"
        "    gx2_.register_handlers(*this);\n"
        "    trace_cafe_stage(\"GX2 handlers registered\");\n",
    )
    checked_replace(
        runtime,
        "void CafeRuntime::register_handler(std::string module, std::string symbol,\n"
        "                                   HleHandler handler) {\n"
        "    const bool records_display_command =\n",
        "void CafeRuntime::register_handler(std::string module, std::string symbol,\n"
        "                                   HleHandler handler) {\n"
        "    static uint32_t yww_handler_count = 0;\n"
        "    const uint32_t yww_current_handler = ++yww_handler_count;\n"
        "    if (yww_current_handler <= 20) {\n"
        "        EM_ASM({\n"
        "            const message = '[YWW cafe] registering: ' + "
        "UTF8ToString($0) + '::' + UTF8ToString($1);\n"
        "            console.info(message);\n"
        "            const out = document.getElementById('consoleOutput');\n"
        "            if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "        }, module.c_str(), symbol.c_str());\n"
        "    }\n"
        "    if (yww_current_handler % 100 == 0) {\n"
        "        const std::string message = \"registered \" + "
        "std::to_string(yww_handler_count) + \" Cafe handlers\";\n"
        "        trace_cafe_stage(message.c_str());\n"
        "    }\n"
        "    const bool records_display_command =\n",
    )
    checked_replace(
        runtime,
        "    if (!inserted) {\n"
        "        throw std::invalid_argument(\"Cafe handler pair already registered: \" +\n"
        "                                    module_it->first + \"::\" +\n"
        "                                    handler_it->first);\n",
        "    if (!inserted) {\n"
        "        EM_ASM({\n"
        "            const message = '[YWW cafe] duplicate handler: ' + "
        "UTF8ToString($0) + '::' + UTF8ToString($1);\n"
        "            console.warn(message);\n"
        "            const out = document.getElementById('consoleOutput');\n"
        "            if (out) { const line = document.createElement('div'); "
        "line.textContent = message; out.append(line); out.scrollTop = out.scrollHeight; }\n"
        "        }, module_it->first.c_str(), handler_it->first.c_str());\n"
        "        return;\n",
    )
    checked_replace(
        runtime,
        "    const auto [handler_it, inserted] =\n"
         "        module_it->second.emplace(std::move(registered_symbol),\n"
         "                                  std::move(handler));\n"
        "    if (!inserted) {\n",
        "    const auto [handler_it, inserted] =\n"
        "        module_it->second.emplace(std::move(registered_symbol),\n"
        "                                  std::move(handler));\n"
         "    if ((yww_registration_module == \"coreinit\" &&\n"
         "         (yww_registration_symbol == \"FSAddClient\" ||\n"
         "          yww_registration_symbol == \"FSInit\" ||\n"
         "          yww_registration_symbol == \"OSCreateThread\")) ||\n"
         "        (yww_registration_module == \"nn_save\" &&\n"
         "         yww_registration_symbol == \"SAVEInit\")) {\n"
         "        EM_ASM({\n"
         "            console.info(\"[YWW registration] \" + UTF8ToString($0) +\n"
         "                \"::\" + UTF8ToString($1) + \" -> \" + UTF8ToString($2) +\n"
         "                \"::\" + UTF8ToString($3) + \" inserted=\" + $4);\n"
         "        }, yww_registration_module.c_str(), yww_registration_symbol.c_str(),\n"
         "           module_it->first.c_str(), handler_it->first.c_str(),\n"
         "           inserted ? 1 : 0);\n"
         "    }\n"
        "    if (!inserted) {\n",
    )
    checked_replace(
        runtime,
        "            executor.register_hle(address, handler->second);\n"
        "        }\n"
        "    }\n"
        "}\n"
        "} // namespace nwii::runtime\n",
        "            executor.register_hle(address, handler->second);\n"
        "        }\n"
        "    }\n"
        "    for (const auto& [address, target] : image_.imports) {\n"
         "        if (target.module != \"coreinit\" ||\n"
         "            (target.symbol != \"MEMGetAllocatableSizeForExpHeapEx\" &&\n"
         "             target.symbol != \"OSCreateThread\")) {\n"
        "            continue;\n"
        "        }\n"
        "        const auto module = handlers_.find(target.module);\n"
        "        const bool has_module = module != handlers_.end();\n"
        "        const bool has_handler = has_module &&\n"
        "            module->second.find(target.symbol) != module->second.end();\n"
        "        trace_cafe_binding(target.module.c_str(), target.symbol.c_str(),\n"
        "                           address, has_module ? 1 : 0,\n"
        "                           has_handler ? 1 : 0,\n"
        "                           executor.has_hle_handler(address) ? 1 : 0);\n"
        "    }\n"
        "}\n"
        "} // namespace nwii::runtime\n",
    )


def patch_yww_empty_shader_resource_name(game_cpp: Path):
    """Use the existing not-found path when an optional shader name is null."""
    shard = game_cpp / "src" / "shard_5526.cpp"
    if not shard.is_file():
        raise RuntimeError(f"Expected YWW shader shard is missing: {shard}")

    text = shard.read_text()
    marker = "YWW_EMPTY_SHADER_RESOURCE_NAME_FALLBACK"
    if marker in text:
        return

    anchor = (
        'extern "C" void block_02c15e60(nwii::runtime::CPUContext& cpu,'
        "\n"
        "                               nwii::runtime::GuestMemory& memory) {\n"
        "    (void)memory;\n"
        "    // 0x02C15E60: 0x80BE0018\n"
        "    ++cpu.instruction_count;\n"
        "    cpu.gpr[5] = memory.read32(cpu.gpr[30] + static_cast<uint32_t>(24), cpu.pc);\n"
        "    cpu.pc += 4;\n"
    )
    if anchor not in text:
        raise RuntimeError(
            "Could not locate the expected YWW shader-resource lookup block; "
            "refusing to patch a different code path."
        )

    replacement = anchor + (
        "    // YWW_EMPTY_SHADER_RESOURCE_NAME_FALLBACK: a null optional name record\n"
        "    // follows the same not-found path used by the adjacent empty-name check.\n"
        "    if (cpu.gpr[5] == 0) {\n"
        "        cpu.pc = 0x02C15ED4;\n"
        "        return;\n"
        "    }\n"
    )
    shard.write_text(text.replace(anchor, replacement, 1))
    print(
        "Patched YWW's null optional shader-name lookup to its existing "
        "not-found path.",
        flush=True,
    )


def has_yww_update_shader_resource_lookup_layout(game_cpp: Path) -> bool:
    """Recognize the v32 lookup block before applying its null-resource guard."""
    shard = game_cpp / "src" / "shard_5527.cpp"
    if not shard.is_file():
        return False
    text = shard.read_text()
    return (
        "extern \"C\" void block_02c162b4" in text and
        "cpu.gpr[5] = memory.read32(cpu.gpr[30] + "
        "static_cast<uint32_t>(24), cpu.pc);" in text and
        "cpu.gpr[0] = memory.read32(cpu.gpr[5] + "
        "static_cast<uint32_t>(208), cpu.pc);" in text and
        "nwii::runtime::ppc::bc(cpu, 0x02C16328, 4, 0, false);" in text
    )


def patch_yww_update_null_shader_resource_lookup(game_cpp: Path):
    """Treat a missing v32 shader-resource record as the existing lookup miss."""
    shard = game_cpp / "src" / "shard_5527.cpp"
    if not shard.is_file():
        raise RuntimeError(f"Expected v32 shader lookup shard is missing: {shard}")
    marker = "YWW_V32_NULL_SHADER_RESOURCE_LOOKUP"
    text = shard.read_text()
    if marker in text:
        return
    checked_replace(
        shard,
        "    cpu.gpr[5] = memory.read32(cpu.gpr[30] + "
        "static_cast<uint32_t>(24), cpu.pc);\n"
        "    cpu.pc += 4;\n"
        "    // 0x02C162B8: 0x800500D0\n",
        "    cpu.gpr[5] = memory.read32(cpu.gpr[30] + "
        "static_cast<uint32_t>(24), cpu.pc);\n"
        "    cpu.pc += 4;\n"
        "    // YWW_V32_NULL_SHADER_RESOURCE_LOOKUP: a missing nested resource\n"
        "    // uses the same -1 not-found path as an empty lookup record.\n"
        "    if (cpu.gpr[5] == 0) {\n"
        "        cpu.pc = 0x02C16328;\n"
        "        return;\n"
        "    }\n"
        "    // 0x02C162B8: 0x800500D0\n",
    )
    print(
        "Patched the v32 null shader-resource lookup to return its existing "
        "not-found result.",
        flush=True,
    )


def patch_yww_null_fetch_attribute_buffer(game_cpp: Path):
    """Use the live default heap if YWW's fetch-attribute heap returns null."""
    shard = game_cpp / "src" / "shard_5526.cpp"
    if not shard.is_file():
        raise RuntimeError(f"Expected YWW fetch-shader shard is missing: {shard}")
    checked_replace(
        shard,
        "    // 0x02C159D0: 0x907C0024\n"
        "    ++cpu.instruction_count;\n"
        "    memory.write32(cpu.gpr[28] + static_cast<uint32_t>(36), "
        "cpu.gpr[3], cpu.pc);\n",
        "    // 0x02C159D0: 0x907C0024\n"
        "    ++cpu.instruction_count;\n"
        "    // YWW_FETCH_ATTRIBUTES_DEFAULT_HEAP_FALLBACK: a missing game heap\n"
        "    // must not leave the GX2 attribute-description array at address 0.\n"
        "    if (cpu.gpr[3] == 0 && cpu.gpr[25] != 0) {\n"
        "        cpu.gpr[3] = cpu.gpr[25] << 5;\n"
        "        cpu.gpr[4] = 4;\n"
        "        cpu.lr = 0x02C159D0;\n"
        "        cpu.pc = 0xCFFF0000;\n"
        "        return;\n"
        "    }\n"
        "    memory.write32(cpu.gpr[28] + static_cast<uint32_t>(36), "
        "cpu.gpr[3], cpu.pc);\n",
    )
    print(
        "Patched YWW's null fetch-attribute allocation to retry through "
        "the live default heap.",
        flush=True,
    )


def patch_yww_null_fetch_shader_buffer(prepared: Path):
    """Allocate a missing GX2 fetch-shader program from YWW's live default heap."""
    coreinit_header = (
        prepared / "nWiiURuntime/include/runtime/cafe_coreinit.h"
    )
    gx2_source = prepared / "nWiiURuntime/src/gx2_runtime.cpp"

    checked_replace(
        coreinit_header,
        "    uint32_t base_heap(uint32_t type, uint32_t pc = 0) const;\n",
        "    uint32_t base_heap(uint32_t type, uint32_t pc = 0) const;\n"
        "    uint32_t allocate_from_default_heap(uint32_t size,\n"
        "                                        int32_t alignment,\n"
        "                                        uint32_t pc) {\n"
        "        return allocate_expanded(base_heap(1, pc), size, alignment, pc);\n"
        "    }\n",
    )
    checked_replace(
        gx2_source,
        "void init_fetch_shader(GuestMemory& memory, CPUContext& cpu) {",
        "void init_fetch_shader(GuestMemory& memory, CPUContext& cpu,\n"
        "                       Machine* machine) {",
    )
    checked_replace(
        gx2_source,
        "    const uint32_t buffer = cpu.gpr[4];",
        "    uint32_t buffer = cpu.gpr[4];",
    )
    checked_replace(
        gx2_source,
        "    const uint32_t fetch_offset = (cf_size + 15u) & ~15u;\n\n"
        "    // Preflight every guest range before any write so a fault is atomic.\n",
        "    const uint32_t fetch_offset = (cf_size + 15u) & ~15u;\n\n"
        "    // YWW's allocator helper can return a null shader buffer during\n"
        "    // startup. Allocate the required program through the live default\n"
        "    // heap, and retain it in the surrounding game object for cleanup.\n"
        "    if (buffer == 0) {\n"
        "        if (machine == nullptr) {\n"
        "            throw GuestFault(\"missing machine for null GX2 fetch-shader buffer\",\n"
        "                             0, size, pc, MemoryAccess::write);\n"
        "        }\n"
        "        buffer = machine->coreinit().allocate_from_default_heap(\n"
        "            size, 256, pc);\n"
        "        if (buffer == 0) {\n"
        "            throw GuestFault(\"could not allocate GX2 fetch-shader program buffer\",\n"
        "                             0, size, pc, MemoryAccess::write);\n"
        "        }\n"
        "        memory.write32(fetch_shader + 0x20, buffer, pc);\n"
        "        std::fprintf(stderr,\n"
        "                     \"[YWW GX2] Allocated null fetch-shader buffer \"\n"
        "                     \"at 0x%08x (%u bytes)\\n\",\n"
        "                     buffer, size);\n"
        "    }\n\n"
        "    // Preflight every guest range before any write so a fault is atomic.\n",
    )
    checked_replace(
        gx2_source,
        "            init_fetch_shader(memory_, cpu);",
        "            init_fetch_shader(memory_, cpu, machine_);",
    )
    print(
        "Patched YWW to allocate a missing GX2 fetch-shader buffer "
        "from the live default heap.",
        flush=True,
    )


def patch_yww_null_shader_bindings(prepared: Path):
    """Let GX2 clear a previously bound shader using a null pointer."""
    gx2_source = prepared / "nWiiURuntime/src/gx2_runtime.cpp"
    checked_replace(
        gx2_source,
        "            memory_.validate_range(cpu.gpr[3], 0x134, cpu.pc,\n"
        "                                   MemoryAccess::read);",
        "            if (cpu.gpr[3]) {\n"
        "                memory_.validate_range(cpu.gpr[3], 0x134, cpu.pc,\n"
        "                                       MemoryAccess::read);\n"
        "            }",
    )
    checked_replace(
        gx2_source,
        "            memory_.validate_range(cpu.gpr[3], 0xE8, cpu.pc,\n"
        "                                   MemoryAccess::read);",
        "            if (cpu.gpr[3]) {\n"
        "                memory_.validate_range(cpu.gpr[3], 0xE8, cpu.pc,\n"
        "                                       MemoryAccess::read);\n"
        "            }",
    )


def patch_synthetic_hle_dispatch(prepared: Path):
    """Dispatch registered HLE addresses even when they are not ELF imports."""
    executor = prepared / "nWiiURuntime/src/executor.cpp"
    checked_replace(
        executor,
        "        const auto import = image_.imports.find(cpu.pc);\n"
        "        if (import != image_.imports.end()) {\n"
        "            const auto handler = hle_handlers_.find(cpu.pc);\n",
        "        const auto import = image_.imports.find(cpu.pc);\n"
        "        const auto handler = hle_handlers_.find(cpu.pc);\n"
        "        if (import != image_.imports.end() ||\n"
        "            handler != hle_handlers_.end()) {\n",
    )
    checked_replace(
        executor,
        "            const size_t trace_slot =\n"
        "                trace_enter(cpu.pc, active_thread, import->second);\n",
        "            const size_t trace_slot =\n"
        "                import != image_.imports.end()\n"
        "                    ? trace_enter(cpu.pc, active_thread, import->second)\n"
        "                    : kHleTraceCapacity;\n",
    )
    print(
        "Patched the executor to dispatch registered synthetic HLE addresses.",
        flush=True,
    )


def patch_yww_factory_callback_trace(game_cpp: Path):
    """Trace the indirect factory method that rejects Gfx2 shader assets."""
    shard = game_cpp / "src/shard_5390.cpp"
    marker = "YWW_FACTORY_CALLBACK_TARGET_TRACE"
    if marker in shard.read_text():
        return
    checked_replace(
        shard,
        "    nwii::runtime::ppc::mtspr(cpu, 12, 9);\n"
        "    // 0x02BCB080: 0x7F83E378",
        "    nwii::runtime::ppc::mtspr(cpu, 12, 9);\n"
        "    // YWW_FACTORY_CALLBACK_TARGET_TRACE\n"
        "    std::fprintf(stderr,\n"
        "                 \"[YWW DEBUG] factory indirect target=%08X \"\n"
        "                 \"object=%08X vtable=%08X lr=%08X\\\\n\",\n"
        "                 cpu.gpr[12], cpu.gpr[28], cpu.gpr[11], cpu.lr);\n"
        "    // 0x02BCB080: 0x7F83E378")
    if marker not in shard.read_text():
        raise RuntimeError("YWW factory callback trace was not inserted at the expected indirect call.")


def patch_yww_null_string_fallback(game_cpp: Path):
    """Return a stable empty string when an optional YWW type name is null."""
    marker = "YWW_NULL_STRING_FALLBACK"
    source = game_cpp / "src/shard_5356.cpp"
    if not source.is_file() or 'extern "C" void block_02bb8644(' not in source.read_text():
        raise RuntimeError(
            "Expected translated YWW string accessor 0x02BB8644 in shard_5356.cpp."
        )
    if marker in source.read_text():
        return
    checked_replace(
        source,
        "    (void)memory;\n"
        "    // 0x02BB8644: 0x8003001C\n"
        "    ++cpu.instruction_count;\n"
        "    cpu.gpr[0] = memory.read32(cpu.gpr[3] + static_cast<uint32_t>(28), cpu.pc);\n",
        "    (void)memory;\n"
        "    // YWW_NULL_STRING_FALLBACK\n"
        "    if (cpu.gpr[3] == 0) {\n"
        "        // A missing optional type name is represented as an empty "
        "small string.\n"
        "        // This read-only 32-byte zeroed tail lies inside the RPX BSS.\n"
        "        cpu.gpr[3] = 0x10323420;\n"
        "        std::fprintf(stderr,\n"
        "                     \"[YWW COMPAT] null optional type name treated as "
        "empty\\\\n\");\n"
        "        return;\n"
        "    }\n"
        "    // 0x02BB8644: 0x8003001C\n"
        "    ++cpu.instruction_count;\n"
        "    cpu.gpr[0] = memory.read32(cpu.gpr[3] + static_cast<uint32_t>(28), cpu.pc);\n",
    )
    if marker not in source.read_text():
        raise RuntimeError("YWW null-string compatibility patch was not applied.")


def patch_yww_null_bson_probe(game_cpp: Path):
    """Treat a missing optional data buffer as a negative BSON magic probe."""
    source = game_cpp / "src/shard_5273.cpp"
    marker = "YWW_NULL_BSON_PROBE_GUARD"
    if not source.is_file() or "extern \"C\" void block_02b82764(" not in source.read_text():
        raise RuntimeError("Expected YWW BSON probe 0x02B82764 in shard_5273.cpp.")
    if marker in source.read_text():
        return
    checked_replace(
        source,
        "    (void)memory;\n"
        "    // 0x02B82764: 0x88040000\n"
        "    ++cpu.instruction_count;\n"
        "    nwii::runtime::ppc::lbz(cpu, memory, 0, 4, 0);\n",
        "    (void)memory;\n"
        "    // YWW_NULL_BSON_PROBE_GUARD\n"
        "    if (cpu.gpr[4] == 0) {\n"
        "        cpu.gpr[3] = 0;\n"
        "        cpu.pc = cpu.lr;\n"
        "        return;\n"
        "    }\n"
        "    // 0x02B82764: 0x88040000\n"
        "    ++cpu.instruction_count;\n"
        "    nwii::runtime::ppc::lbz(cpu, memory, 0, 4, 0);\n",
    )
    if marker not in source.read_text():
        raise RuntimeError("YWW null-BSON probe guard was not applied.")


def patch_yww_resource_state_constructor_trace(game_cpp: Path):
    """Check whether the resource-state constructor initializes the failing field."""
    shard = game_cpp / "src/shard_5563.cpp"
    marker = "YWW_RESOURCE_STATE_CONSTRUCTOR_TRACE"
    if marker in shard.read_text():
        return
    checked_replace(
        shard,
        "    memory.write32(cpu.gpr[31] + static_cast<uint32_t>(2752), cpu.gpr[31], cpu.pc);\n"
        "    cpu.pc += 4;",
        "    memory.write32(cpu.gpr[31] + static_cast<uint32_t>(2752), cpu.gpr[31], cpu.pc);\n"
        "    // YWW_RESOURCE_STATE_CONSTRUCTOR_TRACE\n"
        "    std::fprintf(stderr,\n"
        "                 \"[YWW DEBUG] resource-state ctor object=%08X value=%08X pc=%08X\\\\n\",\n"
        "                 cpu.gpr[31], cpu.gpr[31], cpu.pc);\n"
        "    cpu.pc += 4;")
    if marker not in shard.read_text():
        raise RuntimeError("YWW resource-state constructor trace was not inserted at the expected store.")


def patch_yww_factory_object_dump(game_cpp: Path):
    """Dump the guest object words around the status returned by its vtable."""
    shard = game_cpp / "src/shard_5390.cpp"
    marker = "YWW_FACTORY_OBJECT_DUMP_TRACE"
    if marker in shard.read_text():
        return
    checked_replace(
        shard,
        "    // YWW_FACTORY_CALLBACK_TARGET_TRACE\n",
        "    // YWW_FACTORY_CALLBACK_TARGET_TRACE\n"
        "    // YWW_FACTORY_OBJECT_DUMP_TRACE\n"
        "    std::fprintf(stderr, \"[YWW DEBUG] resource object=%08X head\", cpu.gpr[28]);\n"
        "    for (uint32_t offset = 0; offset < 64; offset += 4) {\n"
        "        std::fprintf(stderr, \" %08X\", memory.read32(cpu.gpr[28] + offset, cpu.pc));\n"
        "    }\n"
        "    std::fprintf(stderr, \" tail\");\n"
        "    for (uint32_t offset = 2720; offset <= 2760; offset += 4) {\n"
        "        std::fprintf(stderr, \" %08X\", memory.read32(cpu.gpr[28] + offset, cpu.pc));\n"
        "    }\n"
        "    std::fprintf(stderr, \"\\\\n\");\n")
    if marker not in shard.read_text():
        raise RuntimeError("YWW resource object dump was not inserted at the expected callback.")


def patch_yww_factory_flow_trace(game_cpp: Path):
    """Trace the resource factory's allocation, read, and parser return values."""
    shard = game_cpp / "src/shard_5390.cpp"
    marker = "YWW_FACTORY_FLOW_TRACE"
    text = shard.read_text()
    if marker in text:
        return
    traces = {
        "    // 0x02BCB088: 0x7C7E1B78\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB088 r3=%08X r28=%08X r30=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[28], cpu.gpr[30], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB088: 0x7C7E1B78\n",
        "    // 0x02BCB0A0: 0x7C7F1B79\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB0A0 alloc=%08X size=%08X r28=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[30], cpu.gpr[28], cpu.lr);\n"
            "    // 0x02BCB0A0: 0x7C7F1B79\n",
        "    // 0x02BCB0C0: 0x83810008\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB0C0 first_method=%08X r28=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[28], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB0C0: 0x83810008\n",
        "    // 0x02BCB0E4: 0x810C001C\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB0E4 r3=%08X r4=%08X r5=%08X r6=%08X r28=%08X r30=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[4], cpu.gpr[5], cpu.gpr[6], cpu.gpr[28], cpu.gpr[30], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB0E4: 0x810C001C\n",
        "    // 0x02BCB0FC: 0x813C0024\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB0FC parser_return=%08X r28=%08X r29=%08X r30=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[28], cpu.gpr[29], cpu.gpr[30], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB0FC: 0x813C0024\n",
        "    // 0x02BCB114: 0x2C1D0000\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB114 r3=%08X r29=%08X r30=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[29], cpu.gpr[30], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB114: 0x2C1D0000\n",
        "    // 0x02BCB120: 0x7FE3FB78\n":
            "    // YWW_FACTORY_FLOW_TRACE\n"
            "    std::fprintf(stderr, \"[YWW FLOW] at=02BCB120 final=%08X r29=%08X r30=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[29], cpu.gpr[30], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB120: 0x7FE3FB78\n",
    }
    for before, after in traces.items():
        checked_replace(shard, before, after)
    if marker not in shard.read_text():
        raise RuntimeError("YWW factory flow trace was not inserted at the expected blocks.")


def patch_yww_factory_return_path_trace(game_cpp: Path):
    """Trace the outer callback's success/failure branch after resource loading."""
    shard = game_cpp / "src/shard_5390.cpp"
    text = shard.read_text()
    traces = {
        "    // 0x02BCB03C: 0x7C0802A6\n":
            "    // YWW_FACTORY_RETURN_TRACE_03C\n"
            "    std::fprintf(stderr, \"[YWW RETURN] enter=02BCB03C r3=%08X r4=%08X r5=%08X r6=%08X r7=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[4], cpu.gpr[5], cpu.gpr[6], cpu.gpr[7], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB03C: 0x7C0802A6\n",
        "    // 0x02BCB018: 0x2C030000\n":
            "    // YWW_FACTORY_RETURN_TRACE_018\n"
            "    std::fprintf(stderr, \"[YWW RETURN] at=02BCB018 result=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB018: 0x2C030000\n",
        "    // 0x02BCB024: 0x887F0000\n":
            "    // YWW_FACTORY_RETURN_TRACE_024\n"
            "    std::fprintf(stderr, \"[YWW RETURN] at=02BCB024 byte_source=%08X r31=%08X lr=%08X\\n\", cpu.gpr[3], cpu.gpr[31], cpu.lr);\n"
            "    // 0x02BCB024: 0x887F0000\n",
    }
    current = shard.read_text()
    for before, after in traces.items():
        marker = after.splitlines()[0].strip().removeprefix("// ")
        if marker not in current:
            checked_replace(shard, before, after)
            current = shard.read_text()


def has_base_yww_guest_patch_layout(game_cpp: Path) -> bool:
    """The shader and factory patches below target the base RPX instruction layout."""
    shard = game_cpp / "src" / "shard_5526.cpp"
    if not shard.is_file():
        return False
    text = shard.read_text()
    return (
        "0x02C15E60: 0x80BE0018" in text and
        "0x02C159D0: 0x907C0024" in text
    )


def build(source: Path, game_cpp: Path | None = None):
    WORK.mkdir(parents=True, exist_ok=True)
    prepared = prepare_sources(source)
    instrument_rpx_parser(prepared)
    instrument_machine_constructor(prepared)
    instrument_hle_rebinding(prepared)
    patch_synthetic_hle_dispatch(prepared)
    remove_expected_guest_fault_catch(prepared)
    instrument_cafe_runtime(prepared)
    base_guest_patch_layout = (
        game_cpp is not None and has_base_yww_guest_patch_layout(game_cpp)
    )
    if game_cpp is not None:
        if base_guest_patch_layout:
            patch_yww_empty_shader_resource_name(game_cpp)
            patch_yww_null_fetch_attribute_buffer(game_cpp)
        elif has_yww_update_shader_resource_lookup_layout(game_cpp):
            patch_yww_update_null_shader_resource_lookup(game_cpp)
        else:
            print(
                "Skipped version-specific shader lookup patches because the "
                "translated code layout did not match a known YWW build.",
                flush=True,
            )
    game_source_key = (
        hashlib.sha256(str(game_cpp.resolve()).encode("utf-8")).hexdigest()[:12]
        if game_cpp is not None else None
    )
    reuse_native_shards = (
        game_cpp is not None and os.environ.get("YWW_REUSE_NATIVE_SHARDS") == "1"
    )
    reuse_native_preparation = (
        game_cpp is not None
        and os.environ.get("YWW_REUSE_NATIVE_PREPARATION") == "1"
    )
    rebuild_native_shards = {
        shard.strip()
        for shard in os.environ.get("YWW_REBUILD_NATIVE_SHARDS", "").split(",")
        if shard.strip()
    }
    cached_native_object_names = set()
    if reuse_native_shards:
        cached = list(
            (WORK / "obj" / f"native-game-{game_source_key}").glob("shard_*.o")
        )
        cached_native_object_names = {path.name for path in cached}
        if cached:
            # Only use this opt-in after a failed additive instruction build:
            # previously compiled shards cannot call a helper that was absent.
            print(
                f"Reusing {len(cached):,} existing native shards for additive instruction support.",
                flush=True,
            )
    def patch_yww_gfx2_read_diagnostics(prepared: Path):
        """Log the bytes the guest actually receives for Gfx2 shader files."""
        filesystem = prepared / "nWiiURuntime/src/cafe_filesystem.cpp"
        checked_replace(
            filesystem,
            '        file.position += transferred;\n'
            '        file.stream.clear();\n'
            '        if (transferred == 0) {\n'
            '            finish(client, kErrorEndFile, mask);\n'
            '            return kStatusOk;\n'
            '        }\n'
            '        return success(client,\n'
            '                       static_cast<int32_t>(transferred / cpu.gpr[6]));\n'
            '    });\n'
            '    bind("coreinit", "FSReadFileAsync"',
            '        if (transferred >= 4 && bytes[0] == \'G\' &&\n'
            '            bytes[1] == \'f\' && bytes[2] == \'x\' && bytes[3] == \'2\') {\n'
            '            std::fprintf(stderr,\n'
            '                         "[YWW FSReadFile] Gfx2 size=%u count=%u "\n'
            '                         "requested=%llu read=%llu result=%llu "\n'
            '                         "header=%02X%02X%02X%02X\\n",\n'
            '                         cpu.gpr[6], cpu.gpr[7],\n'
            '                         static_cast<unsigned long long>(total),\n'
            '                         static_cast<unsigned long long>(transferred),\n'
            '                         static_cast<unsigned long long>(transferred / cpu.gpr[6]),\n'
            '                         static_cast<unsigned char>(bytes[0]),\n'
            '                         static_cast<unsigned char>(bytes[1]),\n'
            '                         static_cast<unsigned char>(bytes[2]),\n'
            '                         static_cast<unsigned char>(bytes[3]));\n'
            '        }\n'
            '        file.position += transferred;\n'
            '        file.stream.clear();\n'
            '        if (transferred == 0) {\n'
            '            finish(client, kErrorEndFile, mask);\n'
            '            return kStatusOk;\n'
            '        }\n'
            '        return success(client,\n'
            '                       static_cast<int32_t>(transferred / cpu.gpr[6]));\n'
            '    });\n'
            '    bind("coreinit", "FSReadFileAsync"'
        )
        checked_replace(
            filesystem,
            '        auto& file = found->second;\n'
            '        if (!file.read) {\n',
            '        auto& file = found->second;\n'
            '        static uint32_t yww_fs_read_debug_count = 0;\n'
            '        if (yww_fs_read_debug_count++ < 256) {\n'
            '            std::fprintf(stderr,\n'
            '                         "[YWW FSReadFile] path=%s offset=%llu size=%u count=%u\\n",\n'
            '                         file.path.string().c_str(),\n'
            '                         static_cast<unsigned long long>(file.position),\n'
            '                         cpu.gpr[6], cpu.gpr[7]);\n'
            '        }\n'
            '        if (!file.read) {\n'
        )

    def patch_yww_fsread_async_semantics(prepared: Path):
        """Match Wii U FSReadFileAsync's current-position and callback contract."""
        filesystem = prepared / "nWiiURuntime/src/cafe_filesystem.cpp"
        marker = "YWW_FSREADASYNC_POSITION_FIX"
        if marker in filesystem.read_text():
            return
        checked_replace(
            filesystem,
            '        const auto handle = cpu.gpr[8];\n'
            '        const auto position = cpu.gpr[9];\n'
            '        const auto mask = cpu.gpr[10];\n'
            '        if (const auto failure = command_failure(client, command, mask)) {',
            '        const auto handle = cpu.gpr[8];\n'
            '        const auto flag = cpu.gpr[9];\n'
            '        const auto mask = cpu.gpr[10];\n'
            '        if (flag != 0) {\n'
            '            return finish(client, kErrorInvalidParam, mask);\n'
            '        }\n'
            '        if (const auto failure = command_failure(client, command, mask)) {')
        checked_replace(
            filesystem,
            '            file.position = position;\n'
            '            file.stream.clear();',
            '            // YWW_FSREADASYNC_POSITION_FIX: continue from the current file position.\n'
            '            std::fprintf(stderr,\n'
            '                         "[YWW FSReadFileAsync] path=%s position=%llu "\n'
            '                         "size=%u count=%u flag=%u\\n",\n'
            '                         file.path.string().c_str(),\n'
            '                         static_cast<unsigned long long>(file.position),\n'
            '                         element_size, count, flag);\n'
            '            file.stream.clear();')
        checked_replace(
            filesystem,
            '            if (transferred == 0) {\n'
            '                finish(client, kErrorEndFile, mask);\n'
            '            } else {\n'
            '                success(client, static_cast<int32_t>(transferred / element_size));\n'
            '            }\n'
            '        } else {\n'
            '            success(client);\n'
            '        }',
            '            if (transferred == 0) {\n'
            '                callback_status = finish(client, kErrorEndFile, mask);\n'
            '            } else {\n'
            '                callback_status = success(\n'
            '                    client, static_cast<int32_t>(transferred / element_size));\n'
            '            }\n'
            '        } else {\n'
            '            callback_status = success(client);\n'
            '        }')
        if marker not in filesystem.read_text():
            raise RuntimeError("FSReadFileAsync position fix was not inserted.")


    env = build_environment()
    if game_cpp is not None:
        patch_yww_null_fetch_shader_buffer(prepared)
        patch_yww_null_shader_bindings(prepared)
        patch_yww_gfx2_read_diagnostics(prepared)
        patch_yww_fsread_async_semantics(prepared)
        factory_trace_source = game_cpp / "src" / "shard_5390.cpp"
        if (base_guest_patch_layout and factory_trace_source.is_file() and
                "0x02BCB03C: 0x7C0802A6" in factory_trace_source.read_text()):
            patch_yww_factory_callback_trace(game_cpp)
            patch_yww_resource_state_constructor_trace(game_cpp)
            patch_yww_factory_object_dump(game_cpp)
            patch_yww_factory_flow_trace(game_cpp)
            patch_yww_factory_return_path_trace(game_cpp)
            patch_yww_null_string_fallback(game_cpp)
            patch_yww_null_bson_probe(game_cpp)
        else:
            print(
                "Skipped base-build-only factory diagnostics for this translated code version.",
                flush=True,
            )
    objects_dir = WORK / "obj"
    objects_dir.mkdir(exist_ok=True)
    DESTINATION.mkdir(parents=True, exist_ok=True)
    native_game = None
    if game_cpp is not None:
        native_game = WORK / "native-game"
        if reuse_native_preparation:
            include_root = native_game / "include"
            wrapper_root = native_game / "wrappers"
            game_wrappers = sorted(wrapper_root.glob("shard_*.cpp"))
            game_registry = native_game / "register-all.cpp"
            if (
                not include_root.is_dir()
                or not game_wrappers
                or not game_registry.is_file()
            ):
                raise RuntimeError(
                    "YWW_REUSE_NATIVE_PREPARATION=1 requires previously prepared "
                    "native-game headers, wrappers, and register-all.cpp."
                )
            if rebuild_native_shards:
                expected_shards = {wrapper.stem for wrapper in game_wrappers}
                missing_cache = {
                    f"{shard}.o" for shard in expected_shards
                } - cached_native_object_names
                unknown_rebuilds = rebuild_native_shards - expected_shards
                if missing_cache or unknown_rebuilds:
                    raise RuntimeError(
                        "Selective YWW shard reuse is unsafe: "
                        f"{len(missing_cache)} cached objects are missing; "
                        f"unknown rebuild shards: {sorted(unknown_rebuilds)[:8]}."
                    )
            metadata_path = game_cpp.parent / "metadata" / "blocks.tsv"
            with metadata_path.open(newline="") as metadata_file:
                block_count = sum(
                    1 for row in csv.DictReader(metadata_file, delimiter="\t")
                    if row.get("status") == "translated"
                )
            print(
                f"Reusing prepared YWW wrappers for {block_count:,} translated "
                f"blocks across {len(game_wrappers):,} shards.",
                flush=True,
            )
        else:
            include_root, game_wrappers, game_registry, block_count = (
                prepare_native_game(game_cpp, native_game)
            )
            print(
                f"Prepared {block_count:,} translated YWW blocks from "
                f"{len(game_wrappers):,} shards; relocated blocks will stay interpreted.",
                flush=True,
            )
    common = [
        "em++", "-std=c++20", "-O2", "-fwasm-exceptions", "-sUSE_ZLIB=1",
        "-sUSE_SDL=3",
        f"-I{prepared / 'nWiiURuntime/include'}",
        f"-I{prepared / 'nWiiUAnalyzer/include'}",
    ]
    if native_game is not None:
        common.extend([
            "-DWOOLLY_HAS_NATIVE_BLOCKS=1",
            f"-I{native_game / 'include'}",
        ])
    sources = [
        prepared / f"nWiiURuntime/src/{name}.cpp" for name in RUNTIME_UNITS
    ] + [
        prepared / "nWiiUAnalyzer/src/rpx.cpp",
        HERE / "yww-browser-runtime.cpp",
    ]
    objects = []
    for source_file in sources:
        target = objects_dir / f"{source_file.stem}.o"
        print(f"Compiling browser runtime: {source_file.name}", flush=True)
        subprocess.run(common + ["-c", str(source_file), "-o", str(target)],
                       env=env, check=True)
        objects.append(str(target))
    if native_game is not None:
        native_objects = objects_dir / f"native-game-{game_source_key}"
        native_objects.mkdir(exist_ok=True)
        runtime_headers = list((prepared / "nWiiURuntime/include").rglob("*.h"))
        analyzer_headers = list((prepared / "nWiiUAnalyzer/include").rglob("*.h"))
        shared_header_mtime = max(
            (header.stat().st_mtime for header in runtime_headers + analyzer_headers),
            default=0,
        )

        def compile_game_shard(wrapper: Path) -> Path:
            shard = wrapper.stem
            source_file = game_cpp / "src" / f"{shard}.cpp"
            local_header = include_root / shard / "generated_functions.h"
            target = native_objects / f"{shard}.o"
            depfile = native_objects / f"{shard}.d"
            if (
                reuse_native_preparation
                and rebuild_native_shards
                and shard not in rebuild_native_shards
                and target.name in cached_native_object_names
            ):
                return target
            newest_input = max(
                wrapper.stat().st_mtime,
                source_file.stat().st_mtime,
                local_header.stat().st_mtime,
                shared_header_mtime,
            )
            if (
                target.is_file()
                and target.stat().st_size > 0
                and (
                    (
                        reuse_native_shards
                        and target.stat().st_mtime >= source_file.stat().st_mtime
                    )
                    or (
                        depfile.is_file()
                        and target.stat().st_mtime >= newest_input
                    )
                )
            ):
                return target
            shard_common = common + [
                "-O1", f"-I{include_root}", f"-I{include_root / shard}"
            ]
            subprocess.run(
                shard_common
                + ["-MMD", "-MF", str(depfile), "-c", str(wrapper), "-o", str(target)],
                env=env,
                check=True,
            )
            return target

        completed = 0
        game_objects = []
        workers = min(8, os.cpu_count() or 1)
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(compile_game_shard, wrapper)
                       for wrapper in game_wrappers]
            for future in concurrent.futures.as_completed(futures):
                game_objects.append(str(future.result()))
                completed += 1
                if completed % 100 == 0 or completed == len(futures):
                    print(
                        f"Compiled or reused YWW C++ shards: "
                        f"{completed:,}/{len(futures):,}",
                        flush=True,
                    )

        registry_object = objects_dir / "yww-native-register-all.o"
        subprocess.run(
            common
            + [f"-I{include_root}", "-c", str(game_registry), "-o", str(registry_object)],
            env=env,
            check=True,
        )
        objects.extend(game_objects)
        objects.append(str(registry_object))
    subprocess.run(common + [
        # Game shards are already compiled at -O1. Keep the final optimizer at
        # -O1; the translated executable is large enough that -O2 exceeds the
        # workspace linker memory.
        "-O1",
        "--no-entry",
        "-sMIN_WEBGL_VERSION=2", "-sMAX_WEBGL_VERSION=2",
        "-sMODULARIZE=1",
        "-sEXPORT_ES6=1", "-sEXPORT_NAME=createYwwEngine", "-sENVIRONMENT=web",
        "-sFORCE_FILESYSTEM=1", "-sNO_EXIT_RUNTIME=1", "-sALLOW_MEMORY_GROWTH=1",
        # Use native Wasm exception handling with JSPI: JS-based exception
        # cleanup cannot safely unwind across a suspended JavaScript frame.
        # JSPI suspends only the host file-fetch boundary; regular Asyncify
        # rewrites the entire guest call graph and exceeds link memory.
        "-sASYNCIFY=2", "-sJSPI=1",
        '-sASYNCIFY_IMPORTS=["woolly_ensure_title_file_async"]',
        '-sJSPI_IMPORTS=["woolly_ensure_title_file_async"]',
        '-sJSPI_EXPORTS=["__wasm_call_ctors","yww_load_executable","yww_register_native_block_batch","yww_run"]',
        "-sMAXIMUM_MEMORY=2147483648", "-sSTACK_SIZE=8388608",
        '-sEXPORTED_FUNCTIONS=["_malloc","_free","_yww_load_executable","_yww_mark_executable_staged","_yww_native_shard_count","_yww_register_native_block_batch","_yww_run","_yww_get_status_json","_yww_debug_read32","_yww_debug_init_user","_yww_debug_init_table_address","_yww_debug_init_table_size","_yww_debug_sections_json","_yww_get_thread_dump","_yww_get_hle_trace","_yww_set_vpad_buttons","_yww_set_ignore_noncritical_hle","_yww_enable_file_source","_yww_reset","_yww_webgl_smoke_test"]',
        '-sEXPORTED_RUNTIME_METHODS=["UTF8ToString","writeArrayToMemory","FS","ccall"]',
        *objects, "-o", str(DESTINATION / "engine.js"),
    ], env=env, check=True)

    # Emscripten invokes C++ constructors synchronously by default. Some
    # runtime constructors call JSPI-marked imports, so the ctor export and
    # its caller must both be promised/awaited before the module becomes ready.
    engine_js_path = DESTINATION / "engine.js"
    engine_js = engine_js_path.read_text()
    for old, new in (
        ("function initRuntime() {", "async function initRuntime() {"),
        (
            "  wasmExports['__wasm_call_ctors']();",
            "  await wasmExports['__wasm_call_ctors']();",
        ),
        ("    initRuntime();", "    await initRuntime();"),
    ):
        if engine_js.count(old) != 1:
            raise RuntimeError(
                f"Unexpected Emscripten runtime glue; expected one {old!r}."
            )
        engine_js = engine_js.replace(old, new, 1)
    engine_js_path.write_text(engine_js)

    # Most indirect calls must stay synchronous, especially while Emscripten
    # runs C++ exception cleanup. If a call hits a JSPI suspension, retry only
    # that table function through WebAssembly.promising.
    table_helper = """
const ywwPromisingTableFunctions = new WeakMap();
let ywwSuspendingTableFunctions = new WeakSet();
Module.ywwResetSuspendingTableFunctions = () => {
  ywwSuspendingTableFunctions = new WeakSet();
};
function ywwGetPromisingTableEntry(wasmFunction) {
  let promisedFunction = ywwPromisingTableFunctions.get(wasmFunction);
  if (!promisedFunction) {
    promisedFunction = WebAssembly.promising(wasmFunction);
    ywwPromisingTableFunctions.set(wasmFunction, promisedFunction);
  }
  return promisedFunction;
}

function ywwHandleTableCall(index, stackPointer, ...args) {
  const wasmFunction = getWasmTableEntry(index);
  let result;
  if (Module.ywwRuntimeStarted && ywwSuspendingTableFunctions.has(wasmFunction)) {
    result = ywwGetPromisingTableEntry(wasmFunction)(...args);
  } else {
    try {
      result = wasmFunction(...args);
    } catch (error) {
      const message = String(error?.message || error);
      if (error?.name !== "SuspendError" && !message.includes("trying to suspend")) {
        throw error;
      }
      if (Module.ywwRuntimeStarted) {
        ywwSuspendingTableFunctions.add(wasmFunction);
      }
      result = ywwGetPromisingTableEntry(wasmFunction)(...args);
    }
  }
  if (result && typeof result.then === "function") {
    return result.catch((error) => {
      stackRestore(stackPointer);
      if (error !== error + 0) throw error;
      _setThrew(1, 0);
    });
  }
  return result;
}
"""
    if os.environ.get("YWW_DISABLE_JSPI_TABLE_FALLBACK") == "1":
        print("Testing without the sync-first JSPI table fallback.", flush=True)
    else:
        first_invoke = engine_js.find("function invoke_")
        if first_invoke < 0:
            print(
                "No JS exception invoke trampolines were generated; "
                "native Wasm exceptions handle guest unwinding.",
                flush=True,
            )
        else:
            engine_js = engine_js[:first_invoke] + table_helper + engine_js[first_invoke:]
            invoke_call = re.compile(
                r"(function invoke_[A-Za-z0-9_]+\([^)]*\)\s*\{[^}]*?try\s*\{\s*)"
                r"(?:return\s+)?getWasmTableEntry\(index\)(\([^;]*\))\s*;"
            )
            def replace_invoke(match):
                arguments = match.group(2)[1:-1].strip()
                suffix = f", {arguments}" if arguments else ""
                return match.group(1) + f"return ywwHandleTableCall(index, sp{suffix});"

            engine_js, wrapped_invokes = invoke_call.subn(replace_invoke, engine_js)
            if wrapped_invokes < 1:
                raise RuntimeError("Could not add retryable JSPI handling to invoke trampolines.")
            print(
                f"Added sync-first JSPI fallback to {wrapped_invokes} invoke trampolines.",
                flush=True,
            )
    engine_js_path.write_text(engine_js)

    # Corresponding runtime source; no title data or decompiled game code.
    with zipfile.ZipFile(DESTINATION / "engine-source.zip", "w",
                         compression=zipfile.ZIP_DEFLATED) as bundle:
        for file in prepared.rglob("*"):
            if file.is_file() and ".git" not in file.parts:
                bundle.write(file, file.relative_to(prepared))
        for file in (HERE / "yww-browser-runtime.cpp", HERE / "yww-startup.h",
                     HERE / "yww-cafe-services.h", HERE / "browser-si.h", HERE / "browser-drivers.h", HERE / "cafe-coreinit-additions.inc", HERE / "browser-files.h",
                     HERE / "runtime-tests.cpp", HERE / "test-runtime.py",
                     HERE / "test-build-runtime.py",
                      HERE / "build_game_native.py",
                     HERE / "filesystem-probe.cpp", HERE / "test-filesystem.py",
                     HERE / "boot-game.cpp",
                     HERE / "gx2-browser-init.inc",
                     HERE / "gx2-msaa.inc",
                     HERE / "gx2-display-list.inc",
                     HERE / "gx2-browser-controls.inc",
                     Path(__file__), HERE / "README.md"):
            bundle.write(file, f"artifacts/woollytools/native/yww/{file.name}")
        for name in ("game-source.js", "game-mount.js", "archive-input.js",
                     "game-source.test.js", "game-mount.test.js",
                     "cpu-runner.js", "cpu-runner.test.js", "debug.js", "index.html"):
            file = DESTINATION / name
            bundle.write(file, f"artifacts/woollytools/web/private/develop/ywwgme/{name}")
        bundle.write(APP / "web/gtx-extractor/COPYING", "COPYING")
        bundle.write(APP / "web/gtx-extractor/COPYING",
                     "artifacts/woollytools/web/gtx-extractor/COPYING")
        bundle.writestr(
            "README-browser-build.txt",
            "This source bundle does not include title assets or generated game shards.\n"
            "Build with Emscripten and Python from this directory:\n"
            "python3 artifacts/woollytools/native/yww/build-runtime.py --source . "
            "--game-cpp /path/to/pj023_elf_cpp/cpp\n"
            "The optional --game-cpp input compiles translated guest blocks into "
            "the generated engine.wasm.\n",
        )
    print(f"Browser debug runtime built in {DESTINATION}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True,
                        help="Extracted nWiiURecomp source root; not a game-code directory.")
    parser.add_argument(
        "--game-cpp", type=Path,
        help="Optional translated YWW cpp directory (contains src/shard_*.cpp).",
    )
    args = parser.parse_args()
    build(args.source.resolve(), args.game_cpp.resolve() if args.game_cpp else None)
