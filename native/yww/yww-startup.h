#pragma once

#include "nwiiu/analyzer/rpx.h"
#include "runtime/machine.h"
#include <optional>
#include <string_view>
#if defined(__EMSCRIPTEN__)
#include <emscripten.h>
#endif

namespace woolly::yww {

inline uint32_t bind_cafe_data_exports(nwiiu::analyzer::RpxImage& game) {
    uint32_t bound = 0;
    for (const auto& module : game.imports) {
        if (module.name != "coreinit") continue;
        for (const auto index : module.data_symbols) {
            const auto& symbol = game.symbols.at(index);
            if (symbol.name != "_iob") continue;
            // _iob is a FILE array, not a pointer variable. A dynamic loader
            // relocates references to the exported array's storage. Writing a
            // pointer into the small import slot does not fix array indexing.
            for (auto& relocation : game.relocations) {
                if (relocation.symbol_index != index) continue;
                const int64_t target = int64_t(nwii::runtime::abi::kGhsIob) + relocation.addend;
                if (target < 0 || target > UINT32_MAX)
                    throw std::runtime_error("Cafe data relocation overflow.");
                relocation.target_address = static_cast<uint32_t>(target);
                ++bound;
            }
        }
    }
    return bound;
}

// Resolve the actual RPL export table, not its synthetic ".fexports" symbol.
inline std::optional<uint32_t> find_function_export(
    const nwiiu::analyzer::RpxImage& game,
    nwii::runtime::ExecutionImage& image, std::string_view wanted) {
    std::optional<uint32_t> result;
    for (const auto& section : game.sections) {
        if (section.type != nwiiu::analyzer::kShtRplExports ||
            !(section.flags & nwiiu::analyzer::kShfExec)) continue;
        const uint32_t size = section.decompressed_size;
        if (size < 8) throw std::runtime_error("Truncated RPL function export table.");
        const auto count = image.memory.read32(section.address, 0);
        if (count > (size - 8) / 8)
            throw std::runtime_error("Invalid RPL function export count.");
        for (uint32_t i = 0; i < count; ++i) {
            const auto entry = section.address + 8 + i * 8;
            const auto name_offset = image.memory.read32(entry + 4, 0);
            if (name_offset < 8 + count * 8 || name_offset >= size)
                throw std::runtime_error("Invalid RPL export name offset.");
            if (wanted.size() + 1 > size - name_offset) continue;
            bool matches = true;
            for (size_t j = 0; j <= wanted.size(); ++j) {
                const auto actual = image.memory.read8(section.address + name_offset + j, 0);
                const auto expected = j == wanted.size() ? 0 : uint8_t(wanted[j]);
                if (actual != expected) { matches = false; break; }
            }
            if (!matches) continue;
            const auto target = image.memory.read32(entry, 0);
            if (!target || target % 4) throw std::runtime_error("Invalid RPL export target.");
            image.memory.fetch32(target); // Must be mapped executable guest code.
            if (result) throw std::runtime_error("Duplicate RPL startup export.");
            result = target;
        }
    }
    return result;
}

class StartupSequence {
public:
    static constexpr uint32_t kReturnToLoader = 0x00FFF000;
    static constexpr uint32_t kHeapArguments = 0x01020000;
    static constexpr uint32_t kStartupArguments = 0x01021000;
    static constexpr uint32_t kDynloadAllocationOutput = kHeapArguments + 0x100;
    static constexpr uint32_t kApplicationModuleHandle = 0x00001000;
    std::optional<uint32_t> preinit_address;
    bool pending = false;
    bool completed = false;
    bool preinit_completed = false;
    bool module_entry_required = false;
    bool module_entry_completed = false;
    uint64_t instructions = 0;
    uint64_t preinit_instructions = 0;
    uint64_t module_entry_instructions = 0;

    const char* phase_name() const {
        switch (stage_) {
        case Stage::preinit: return "preinit_user";
        case Stage::dynload_alloc: return "dynload_allocator_alloc";
        case Stage::dynload_free: return "dynload_allocator_free";
        case Stage::module_entry: return "module_entry";
        case Stage::none: return "main_entry";
        }
        return "unknown";
    }

    void configure(const nwiiu::analyzer::RpxImage& game,
                   nwii::runtime::ExecutionImage& image,
                   nwii::runtime::Machine& machine,
                   bool rpx_input = true) {
        *this = {};
        // Cemu calls __preinit_user only for an RPX application. A converted
        // ELF follows ELF_LoadFromMemory and must not receive RPX lifecycle
        // callbacks.
        preinit_address = rpx_input
            ? find_function_export(game, image, "__preinit_user")
            : std::nullopt;
        preinit_completed = !preinit_address;
        module_entry_required = rpx_input;
        memory_ = &image.memory;
        saved_entry_ = machine.main_context();
        // The callback's return address must stay mapped. A self-branch gives
        // the scheduler a safe boundary to reach before the host resumes boot.
        image.memory.map(kReturnToLoader, 0x1000, {true, true, true});
        image.memory.write32(kReturnToLoader, 0x48000000, 0);
        // Cemu's coreinit_start passes argc/argv to the title entry point.
        // Keep the argv storage alive for the whole guest run.
        image.memory.map(kStartupArguments, 0x1000, {true, true, false});
        constexpr uint32_t argv = kStartupArguments;
        constexpr uint32_t executable_path = kStartupArguments + 0x100;
        constexpr char rpx_name[] = "pj023.rpx";
        constexpr char elf_name[] = "pj023.elf";
        const char* path = rpx_input ? rpx_name : elf_name;
        const size_t path_size = rpx_input ? sizeof(rpx_name) : sizeof(elf_name);
        image.memory.write32(argv, executable_path, 0);
        image.memory.write32(argv + 4, 0, 0);
        for (uint32_t index = 0; index < path_size; ++index) {
            image.memory.write8(executable_path + index,
                                static_cast<uint8_t>(path[index]), 0);
        }
        saved_entry_.gpr[3] = 1;
        saved_entry_.gpr[4] = argv;
        if (rpx_input) {
            image.memory.map(kHeapArguments, 0x1000, {true, true, false});
            constexpr uint32_t heaps[]{
                nwii::runtime::abi::kMem1Heap, nwii::runtime::abi::kFgHeap,
                nwii::runtime::abi::kMem2Heap};
            for (uint32_t i = 0; i < 3; ++i) {
                image.memory.write32(kHeapArguments + i * 4, heaps[i], 0);
            }
            machine.coreinit().bind_loader_heaps(kHeapArguments);
        }
        if (preinit_address) {
            auto callback = saved_entry_;
            callback.pc = *preinit_address;
            callback.lr = kReturnToLoader;
            for (uint32_t i = 0; i < 3; ++i) {
                callback.gpr[3 + i] = kHeapArguments + i * 4;
            }
            machine.main_context() = callback;
            stage_ = Stage::preinit;
            pending = true;
            return;
        }
        if (module_entry_required) {
            begin_dynload_alloc(machine);
        } else {
            machine.main_context() = saved_entry_;
            completed = true;
        }
    }

    nwii::runtime::ExecutionStop run(nwii::runtime::Machine& machine, uint32_t budget) {
#if defined(__EMSCRIPTEN__)
        const bool diagnose = diagnostic_run_calls_++ < 6;
        if (diagnose) {
            EM_ASM({
                console.info("[YWW startup] entered; pending=" + $0 +
                             ", budget=" + $1);
            }, pending ? 1 : 0, budget);
        }
#endif
        if (!budget) throw std::invalid_argument("CPU instruction budget must be positive.");
        uint64_t consumed = 0;
        nwii::runtime::ExecutionStop stop{};
        while (pending && consumed < budget) {
            // Run scheduler-sized batches, then poll the mapped return marker.
            // One-instruction calls here made long title preinitializers
            // needlessly slow and prevented worker threads from helping.
            const auto batch = std::min<uint64_t>(
                nwii::runtime::kSchedulerQuantum, budget - consumed);
#if defined(__EMSCRIPTEN__)
            if (diagnose) EM_ASM({ console.info("[YWW startup] before preinit machine.run"); });
#endif
            stop = machine.run(batch, nwii::runtime::kSchedulerQuantum);
#if defined(__EMSCRIPTEN__)
            if (diagnose) {
                EM_ASM({
                    console.info("[YWW startup] after preinit machine.run; instructions=" +
                                 $0);
                }, static_cast<double>(stop.instruction_count));
            }
#endif
            consumed += stop.instruction_count;
            instructions += stop.instruction_count;
            if (stop.category != nwii::runtime::StopCategory::instruction_budget) {
                if (stage_ == Stage::preinit) {
                    preinit_instructions += stop.instruction_count;
                } else if (stage_ == Stage::dynload_alloc) {
                    dynload_alloc_instructions += stop.instruction_count;
                } else if (stage_ == Stage::dynload_free) {
                    dynload_free_instructions += stop.instruction_count;
                } else if (stage_ == Stage::module_entry) {
                    module_entry_instructions += stop.instruction_count;
                }
                stop.instruction_count = consumed;
                return stop;
            }
            if (stage_ == Stage::preinit) {
                preinit_instructions += stop.instruction_count;
            } else if (stage_ == Stage::dynload_alloc) {
                dynload_alloc_instructions += stop.instruction_count;
            } else if (stage_ == Stage::dynload_free) {
                dynload_free_instructions += stop.instruction_count;
            } else if (stage_ == Stage::module_entry) {
                module_entry_instructions += stop.instruction_count;
            }
            auto& cpu = machine.main_context();
            if (cpu.pc == kReturnToLoader) {
                const auto count = cpu.instruction_count;
                if (stage_ == Stage::preinit) {
                    preinit_completed = true;
                    if (module_entry_required) {
                        begin_dynload_alloc(machine);
                        stop.pc = machine.main_context().pc;
                        stop.lr = machine.main_context().lr;
                    } else {
                        restore_main_entry(machine, count);
                        stop.pc = machine.main_context().pc;
                        stop.lr = machine.main_context().lr;
                    }
                    stop.history_size = 0;
                } else if (stage_ == Stage::dynload_alloc) {
                    const uint32_t allocation =
                        memory_->read32(kDynloadAllocationOutput, cpu.pc);
                    const uint32_t free_callback =
                        machine.coreinit().dynload_allocator_free();
                    if (cpu.gpr[3] == 0 && allocation && free_callback) {
                        begin_dynload_free(machine, allocation);
                    } else {
                        begin_module_entry(machine);
                    }
                    stop.pc = machine.main_context().pc;
                    stop.lr = machine.main_context().lr;
                    stop.history_size = 0;
                } else if (stage_ == Stage::dynload_free) {
                    begin_module_entry(machine);
                    stop.pc = machine.main_context().pc;
                    stop.lr = machine.main_context().lr;
                    stop.history_size = 0;
                } else if (stage_ == Stage::module_entry) {
                    module_entry_completed = true;
                    restore_main_entry(machine, count);
                    stop.pc = machine.main_context().pc;
                    stop.lr = machine.main_context().lr;
                    stop.history_size = 0;
                }
            }
        }
        if (consumed < budget) {
#if defined(__EMSCRIPTEN__)
            if (diagnose) EM_ASM({ console.info("[YWW startup] before main machine.run"); });
#endif
            stop = machine.run(budget - consumed, 10000);
#if defined(__EMSCRIPTEN__)
            if (diagnose) {
                EM_ASM({
                    console.info("[YWW startup] after main machine.run; instructions=" +
                                 $0);
                }, static_cast<double>(stop.instruction_count));
            }
#endif
            consumed += stop.instruction_count;
        }
        stop.instruction_count = consumed;
        return stop;
    }

private:
    enum class Stage { none, preinit, dynload_alloc, dynload_free, module_entry };

    void begin_dynload_alloc(nwii::runtime::Machine& machine) {
        const uint32_t allocator =
            machine.coreinit().dynload_allocator_alloc();
        if (!allocator) {
            begin_module_entry(machine);
            return;
        }
        memory_->write32(kDynloadAllocationOutput, 0, 0);
        auto callback = machine.main_context();
        callback.pc = allocator;
        callback.lr = kReturnToLoader;
        callback.gpr[3] = 0x500; // Cemu's allocator warm-up size.
        callback.gpr[4] = 4;
        callback.gpr[5] = kDynloadAllocationOutput;
        machine.main_context() = callback;
        stage_ = Stage::dynload_alloc;
        pending = true;
    }

    void begin_dynload_free(nwii::runtime::Machine& machine,
                            uint32_t allocation) {
        auto callback = machine.main_context();
        callback.pc = machine.coreinit().dynload_allocator_free();
        callback.lr = kReturnToLoader;
        callback.gpr[3] = allocation;
        machine.main_context() = callback;
        stage_ = Stage::dynload_free;
        pending = true;
    }

    void begin_module_entry(nwii::runtime::Machine& machine) {
        auto callback = saved_entry_;
        callback.lr = kReturnToLoader;
        callback.gpr[3] = kApplicationModuleHandle;
        callback.gpr[4] = 1; // RPL entry reason: loaded
        machine.main_context() = callback;
        stage_ = Stage::module_entry;
        pending = true;
    }

    void restore_main_entry(nwii::runtime::Machine& machine,
                            uint64_t instruction_count) {
        auto& cpu = machine.main_context();
        cpu = saved_entry_;
        cpu.instruction_count = instruction_count;
        pending = false;
        completed = true;
        stage_ = Stage::none;
    }

    nwii::runtime::CPUContext saved_entry_;
    nwii::runtime::GuestMemory* memory_{};
    Stage stage_ = Stage::none;
    uint32_t diagnostic_run_calls_ = 0;
    uint64_t dynload_alloc_instructions{};
    uint64_t dynload_free_instructions{};
};
} // namespace woolly::yww
