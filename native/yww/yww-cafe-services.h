#pragma once

#include "runtime/machine.h"
#include "browser-si.h"
#include "browser-drivers.h"
#include <algorithm>
#include <array>
#include <bit>
#include <cctype>
#include <cstdio>
#include <ctime>
#include <map>
#include <span>
#include <string>
#include <unordered_map>

namespace woolly::yww {
namespace {

constexpr uint32_t kBrowserDefaultThreadBase = 0x01001000;

struct CrossStickParameters {
    float rotation{};
    float range{};
    float radius{};
};

using VpadCrossStickState =
    std::array<std::array<CrossStickParameters, 2>, 2>;
using WpadAllocatorState = std::array<uint32_t, 2>;
using KpadDpdState = std::array<bool, 4>;
using KpadConnectCallbacks = std::array<uint32_t, 4>;
struct KpadMplsController {
    uint32_t requested_mode{};
    bool operator==(const KpadMplsController&) const = default;
};
using KpadMplsState = std::array<KpadMplsController, 4>;

inline uint32_t& acr_vi_control() {
    static uint32_t value = 0;
    return value;
}

inline uint32_t& acr_vi_address() {
    static uint32_t value = 0;
    return value;
}

inline uint32_t& si_poll_register() {
    return browser_si().poll;
}

inline uint32_t check_acr_vi_register_access(
    nwii::runtime::CPUContext& cpu) {
    const uint32_t register_id = cpu.gpr[4];
    if (cpu.gpr[3] == 3 &&
        (register_id == 0 || register_id == 2 || register_id == 3))
        return register_id;
    const uint32_t address = cpu.gpr[3] == 3
        ? 0x0D00021Cu + register_id * 4u
        : cpu.gpr[3];
    throw nwii::runtime::GuestFault(
        "unmodeled Cafe system register", address, sizeof(uint32_t), cpu.pc,
        nwii::runtime::MemoryAccess::read);
}

inline VpadCrossStickState& vpad_cross_stick_state() {
    static VpadCrossStickState state{};
    return state;
}

inline WpadAllocatorState& wpad_allocator_state() {
    static WpadAllocatorState state{};
    return state;
}

inline bool& kpad_is_initialized() {
    static bool initialized = false;
    return initialized;
}

inline KpadDpdState& kpad_dpd_state() {
    static KpadDpdState state{};
    return state;
}

inline KpadConnectCallbacks& kpad_connect_callbacks() {
    static KpadConnectCallbacks callbacks{};
    return callbacks;
}

inline KpadMplsState& kpad_mpls_state() {
    static KpadMplsState state{};
    return state;
}

inline size_t kpad_channel(nwii::runtime::CPUContext& cpu) {
    const size_t channel = cpu.gpr[3];
    if (channel >= kpad_dpd_state().size())
        throw nwii::runtime::GuestFault(
            "unsupported KPAD channel", cpu.gpr[3], sizeof(uint32_t), cpu.pc,
            nwii::runtime::MemoryAccess::read);
    return channel;
}

inline void set_kpad_dpd(nwii::runtime::CPUContext& cpu, bool enabled) {
    kpad_dpd_state()[kpad_channel(cpu)] = enabled;
}

inline float fpr_float(const nwii::runtime::CPUContext& cpu, size_t reg) {
    return static_cast<float>(
        std::bit_cast<double>(cpu.fpr.at(reg).at(0)));
}

inline void check_vpad_channel(nwii::runtime::CPUContext& cpu) {
    if (cpu.gpr[3] >= vpad_cross_stick_state().size())
        throw nwii::runtime::GuestFault(
            "unsupported VPAD channel", cpu.gpr[3], sizeof(uint32_t), cpu.pc,
            nwii::runtime::MemoryAccess::read);
}

inline void register_cross_stick_api(
    nwii::runtime::Machine& machine, uint32_t address,
    const std::string& symbol) {
    using namespace nwii::runtime;
    const bool right = symbol.ends_with('R');
    const bool getter = symbol.starts_with("VPADGet");
    machine.executor().register_hle(
        address, [right, getter](CPUContext& cpu, GuestMemory& memory) {
            check_vpad_channel(cpu);
            constexpr size_t kRotation = 0;
            constexpr size_t kRange = 1;
            constexpr size_t kRadius = 2;
            auto& params = vpad_cross_stick_state()[cpu.gpr[3]][right];
            if (getter) {
                const std::array<uint32_t, 3> outputs{
                    cpu.gpr[4], cpu.gpr[5], cpu.gpr[6]};
                for (const auto pointer : outputs)
                    memory.validate_range(pointer, sizeof(uint32_t), cpu.pc,
                                          MemoryAccess::write);
                memory.write32(
                    outputs[kRotation],
                    std::bit_cast<uint32_t>(params.rotation), cpu.pc);
                memory.write32(outputs[kRange],
                               std::bit_cast<uint32_t>(params.range), cpu.pc);
                memory.write32(outputs[kRadius],
                               std::bit_cast<uint32_t>(params.radius), cpu.pc);
            } else {
                // The Cafe ABI supplies scalar float arguments in FPR1-FPR3.
                const CrossStickParameters requested{
                    fpr_float(cpu, 1), fpr_float(cpu, 2), fpr_float(cpu, 3)};
                // Match the documented VPAD range checks: invalid range or
                // radius leaves the existing settings unchanged.
                if (requested.range < 0.0f || requested.range > 90.0f ||
                    requested.radius < 0.0f || requested.radius > 1.0f)
                    return HleAction::return_to_lr;
                params = requested;
            }
            return HleAction::return_to_lr;
        });
}

} // namespace

inline void reset_browser_service_state() {
    vpad_cross_stick_state() = {};
    wpad_allocator_state() = {};
    kpad_is_initialized() = false;
    kpad_dpd_state() = {};
    kpad_mpls_state() = {};
    kpad_connect_callbacks() = {};
    acr_vi_control() = 0;
    acr_vi_address() = 0;
    browser_si() = {};
}

// WUT coreinit/memory.h: BOOL queries with optional address/size outputs.
// Report the memory actually mapped by this runtime, not a fictitious buffer.
inline nwii::runtime::HleAction foreground_bucket(
    nwii::runtime::CPUContext& cpu, nwii::runtime::GuestMemory& memory,
    bool free_area = false) {
    using namespace nwii::runtime;
    const uint32_t address = free_area ? abi::kFgStart : abi::kFgHeap;
    for (int i : {3, 4}) {
        if (cpu.gpr[i]) memory.validate_range(cpu.gpr[i], 4, cpu.pc, MemoryAccess::write);
    }
    if (cpu.gpr[3]) memory.write32(cpu.gpr[3], address, cpu.pc);
    if (cpu.gpr[4]) memory.write32(cpu.gpr[4], abi::kFgEnd - address, cpu.pc);
    cpu.gpr[3] = 1;
    return HleAction::return_to_lr;
}

struct BrowserDynamicLoader {
    std::unordered_map<std::string, uint32_t> handles_by_name;
    std::map<std::pair<uint32_t, std::string>, uint32_t> functions;
    std::map<std::pair<uint32_t, std::string>, uint32_t> data;
};

inline std::string normalize_rpl_name(std::string name) {
    const auto slash = name.find_last_of("/\\");
    if (slash != std::string::npos) name.erase(0, slash + 1);
    std::transform(name.begin(), name.end(), name.begin(),
                   [](unsigned char value) {
                       return static_cast<char>(std::tolower(value));
                   });
    if (name.ends_with(".rpl")) name.resize(name.size() - 4);
    return name;
}

inline std::string read_guest_string(nwii::runtime::GuestMemory& memory,
                                     uint32_t address, uint32_t pc) {
    if (!address) {
        throw nwii::runtime::GuestFault(
            "null dynamic-loader name", 0, 1, pc,
            nwii::runtime::MemoryAccess::read);
    }
    std::string value;
    value.reserve(32);
    for (uint32_t offset = 0; offset < 256; ++offset) {
        const char byte = static_cast<char>(memory.read8(address + offset, pc));
        if (!byte) return value;
        value.push_back(byte);
    }
    throw nwii::runtime::GuestFault(
        "unterminated dynamic-loader name", address, 256, pc,
        nwii::runtime::MemoryAccess::read);
}

inline std::shared_ptr<BrowserDynamicLoader> make_browser_dynamic_loader(
    const nwiiu::analyzer::RpxImage& game,
    const nwii::runtime::ExecutionImage& image) {
    auto state = std::make_shared<BrowserDynamicLoader>();
    uint32_t next_handle = 0x2000;
    for (const auto& module : game.imports) {
        const auto module_name = normalize_rpl_name(module.name);
        if (module_name.empty()) continue;
        auto [position, inserted] =
            state->handles_by_name.emplace(module_name, next_handle);
        if (inserted) next_handle += 0x10;
        const uint32_t handle = position->second;
        const auto bind_symbols = [&](const std::vector<uint32_t>& indices,
                                      bool is_data) {
            auto& exports = is_data ? state->data : state->functions;
            for (const auto index : indices) {
                if (index >= game.symbols.size()) continue;
                const auto& symbol = game.symbols[index];
                uint32_t address = symbol.value;
                for (const auto& [candidate, target] : image.imports) {
                    if (target.module == module.name &&
                        target.symbol == symbol.name) {
                        address = candidate;
                        break;
                    }
                }
                if (address) {
                    exports.emplace(std::make_pair(handle, symbol.name),
                                    address);
                }
            }
        };
        bind_symbols(module.function_symbols, false);
        bind_symbols(module.data_symbols, true);
    }
    // Preserve the two tiny synthetic modules already exposed by CafeCoreinit.
    state->handles_by_name.try_emplace("erreula", 0x45525245);
    state->handles_by_name.try_emplace("swkbd", 0x53574B42);
    return state;
}

inline void register_browser_services(nwii::runtime::Machine& machine,
                                      nwii::runtime::ExecutionImage& image,
                                      const nwiiu::analyzer::RpxImage& game) {
    register_browser_drivers(machine, image);
    const auto dynamic_loader = make_browser_dynamic_loader(game, image);
    for (const auto& [address, target] : image.imports) {
        if (target.module != "coreinit") continue;
        if (target.symbol == "OSDynLoad_Acquire") {
            machine.executor().register_hle(
                address, [dynamic_loader](auto& cpu, auto& memory) {
                    constexpr uint32_t invalid_name_pointer = 0xBAD1000F;
                    constexpr uint32_t invalid_handle_pointer = 0xBAD10011;
                    constexpr uint32_t module_not_found = 0xBAD10023;
                    if (!cpu.gpr[4]) {
                        cpu.gpr[3] = invalid_handle_pointer;
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    if (!cpu.gpr[3]) {
                        cpu.gpr[3] = invalid_name_pointer;
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    memory.validate(cpu.gpr[4], 4, cpu.pc,
                                    nwii::runtime::MemoryAccess::write);
                    const auto name = normalize_rpl_name(
                        read_guest_string(memory, cpu.gpr[3], cpu.pc));
                    const auto found =
                        dynamic_loader->handles_by_name.find(name);
                    if (found == dynamic_loader->handles_by_name.end()) {
                        memory.write32(cpu.gpr[4], 0, cpu.pc);
                        cpu.gpr[3] = module_not_found;
                        std::fprintf(stderr,
                                     "[YWW dynload] module not present: %s\n",
                                     name.c_str());
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    memory.write32(cpu.gpr[4], found->second, cpu.pc);
                    cpu.gpr[3] = 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
        } else if (target.symbol == "OSDynLoad_FindExport") {
            machine.executor().register_hle(
                address, [dynamic_loader](auto& cpu, auto& memory) {
                    constexpr uint32_t invalid_argument = 0xBAD1000F;
                    constexpr uint32_t export_not_found = 0xBAD10028;
                    if (!cpu.gpr[6]) {
                        cpu.gpr[3] = invalid_argument;
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    memory.validate(cpu.gpr[6], 4, cpu.pc,
                                    nwii::runtime::MemoryAccess::write);
                    if (!cpu.gpr[5]) {
                        memory.write32(cpu.gpr[6], 0, cpu.pc);
                        cpu.gpr[3] = export_not_found;
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    const auto handle = cpu.gpr[3];
                    const auto name = read_guest_string(memory, cpu.gpr[5], cpu.pc);
                    const auto& exports =
                        cpu.gpr[4] ? dynamic_loader->data
                                   : dynamic_loader->functions;
                    const auto found = exports.find({handle, name});
                    if (found == exports.end()) {
                        if (cpu.gpr[4] == 0 && !name.empty() &&
                            (handle == 0x45525245 || handle == 0x53574B42)) {
                            memory.write32(cpu.gpr[6], 0xC1000000, cpu.pc);
                            cpu.gpr[3] = 0;
                            return nwii::runtime::HleAction::return_to_lr;
                        }
                        memory.write32(cpu.gpr[6], 0, cpu.pc);
                        cpu.gpr[3] = export_not_found;
                        std::fprintf(stderr,
                                     "[YWW dynload] export not present: "
                                     "module=0x%08x name=%s\n",
                                     handle, name.c_str());
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    memory.write32(cpu.gpr[6], found->second, cpu.pc);
                    cpu.gpr[3] = 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
        }
    }
    // Reserved browser-only HLE used by the YWW fetch-attribute fallback.
    // Its guest caller sets r3=size, r4=alignment, and lr=the resume address.
    machine.executor().register_hle(
        0xCFFF0000, [&machine](auto& cpu, auto&) {
            const uint32_t size = cpu.gpr[3];
            const int32_t alignment = static_cast<int32_t>(cpu.gpr[4]);
            const uint32_t result =
                machine.coreinit().allocate_from_default_heap(
                    size, alignment, cpu.pc);
            if (result == 0) {
                throw nwii::runtime::GuestFault(
                    "YWW fetch-attribute fallback allocation failed", 0, size,
                    cpu.pc, nwii::runtime::MemoryAccess::write);
            }
            std::fprintf(stderr,
                         "[YWW compatibility] Allocated fetch attributes "
                         "%u bytes at 0x%08x (alignment %d)\\n",
                         size, result, alignment);
            cpu.gpr[3] = result;
            return nwii::runtime::HleAction::return_to_lr;
        });
    for (const auto& [address, target] : image.imports) {
        if (target.module == "coreinit" &&
            target.symbol == "MEMGetAllocatableSizeForExpHeapEx") {
            // YWW queries the live default expanded heap during __preinit_user.
            // Bind the browser import directly to the same allocator state
            // used by MEMAllocFromExpHeapEx, so the answer reflects actual
            // free blocks instead of a guessed fixed memory amount.
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().expanded_allocatable(
                        cpu.gpr[3], static_cast<int32_t>(cpu.gpr[4]), cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            (target.symbol == "MEMAllocFromDefaultHeap" ||
             target.symbol == "MEMAllocFromDefaultHeapEx")) {
            const bool has_alignment =
                target.symbol == "MEMAllocFromDefaultHeapEx";
            machine.executor().register_hle(
                address, [&machine, has_alignment](auto& cpu, auto&) {
                    const int32_t alignment =
                        has_alignment ? static_cast<int32_t>(cpu.gpr[4]) : 8;
                    const uint32_t heap =
                        machine.coreinit().base_heap(1, cpu.pc);
                    const uint32_t requested = cpu.gpr[3];
                    const uint32_t result = machine.coreinit().allocate_expanded(
                        heap, requested, alignment, cpu.pc);
                    if (cpu.lr >= 0x02BBF2D8 &&
                        cpu.lr <= 0x02BBF400) {
                        std::fprintf(stderr,
                                     "[YWW DEBUG] default-heap allocation "
                                     "size=%u alignment=%d heap=%08X "
                                     "result=%08X pc=%08X lr=%08X\n",
                                     requested, alignment, heap, result,
                                     cpu.pc, cpu.lr);
                    }
                    cpu.gpr[3] = result;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMFreeToDefaultHeap") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    if (cpu.gpr[3] != 0) {
                        const uint32_t heap =
                            machine.coreinit().base_heap(1, cpu.pc);
                        machine.coreinit().free_expanded(
                            heap, cpu.gpr[3], cpu.pc);
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMCreateExpHeapEx") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().create_expanded_heap(
                        cpu.gpr[3], cpu.gpr[4], cpu.gpr[5], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMDestroyExpHeap") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().destroy_expanded_heap(
                        cpu.gpr[3], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMAllocFromExpHeapEx") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().allocate_expanded(
                        cpu.gpr[3], cpu.gpr[4],
                        static_cast<int32_t>(cpu.gpr[5]), cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMFreeToExpHeap") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    if (cpu.gpr[4] != 0) {
                        machine.coreinit().free_expanded(
                            cpu.gpr[3], cpu.gpr[4], cpu.pc);
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMGetTotalFreeSizeForExpHeap") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().expanded_total_free(
                        cpu.gpr[3], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMGetBaseHeapHandle") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().base_heap(
                        cpu.gpr[3], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMCreateFrmHeapEx") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().create_frame_heap(
                        cpu.gpr[3], cpu.gpr[4], cpu.gpr[5], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMDestroyFrmHeap") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().destroy_frame_heap(
                        cpu.gpr[3], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMAllocFromFrmHeapEx") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().allocate_frame(
                        cpu.gpr[3], cpu.gpr[4],
                        static_cast<int32_t>(cpu.gpr[5]), cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMGetAllocatableSizeForFrmHeapEx") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().frame_allocatable(
                        cpu.gpr[3], static_cast<int32_t>(cpu.gpr[4]), cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MEMFreeToFrmHeap") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_free_frame(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "OSInitMutex") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_os_init_mutex(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "OSLockMutex") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_os_lock_mutex(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSTryLockMutex") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_os_try_lock_mutex(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSUnlockMutex") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_os_unlock_mutex(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSDynLoad_SetAllocator") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    if (cpu.gpr[3] == 0 || cpu.gpr[4] == 0) {
                        cpu.gpr[3] = 0xBAD10017;
                    } else {
                        machine.coreinit().set_dynload_allocator(
                            cpu.gpr[3], cpu.gpr[4]);
                        cpu.gpr[3] = 0;
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSGetCurrentThread") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = machine.coreinit().main_thread_address();
                    std::fprintf(stderr,
                                 "[YWW DEBUG] OSGetCurrentThread pc=%08X "
                                 "lr=%08X result=%08X\n",
                                 cpu.pc, cpu.lr, cpu.gpr[3]);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSGetSystemInfo") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    cpu.gpr[3] = nwii::runtime::abi::kOsSystemInfo;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            (target.symbol == "OSGetSystemTime" ||
             target.symbol == "OSGetTime")) {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    const uint64_t ticks = machine.current_time_ticks();
                    cpu.gpr[3] = static_cast<uint32_t>(ticks >> 32);
                    cpu.gpr[4] = static_cast<uint32_t>(ticks);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSGetTick") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] = static_cast<uint32_t>(
                        machine.current_time_ticks());
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSDisableInterrupts") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] =
                        machine.coreinit().browser_os_disable_interrupts(
                            cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSEnableInterrupts") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] =
                        machine.coreinit().browser_os_enable_interrupts(
                            cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSRestoreInterrupts") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    cpu.gpr[3] =
                        machine.coreinit().browser_os_restore_interrupts(
                            cpu.gpr[3], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSIsDebuggerInitialized") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    cpu.gpr[3] = 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "__ghsLock") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_ghs_lock(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "__ghsUnlock") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_ghs_unlock(cpu);
                });
            continue;
        }
        if (target.module == "padscore" &&
            (target.symbol == "WPADEnableURCC" ||
             target.symbol == "WPADEnableWiiRemote")) {
            const bool enable_urcc = target.symbol == "WPADEnableURCC";
            machine.executor().register_hle(
                address, [&machine, enable_urcc](auto& cpu, auto&) {
                    if (enable_urcc) {
                        machine.cafe_runtime().padscore().set_urcc_enabled(
                            cpu.gpr[3] != 0);
                    } else {
                        machine.cafe_runtime().padscore().set_wiiremote_enabled(
                            cpu.gpr[3] != 0);
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__gh_set_errno") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto& memory) {
                    return machine.coreinit().browser_gh_set_errno(cpu, memory);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_flock_destroy") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_ghs_flock_destroy(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_flock_file") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_ghs_flock_file(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_flock_ptr") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_ghs_flock_ptr(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_funlock_file") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto&) {
                    return machine.coreinit().browser_ghs_funlock_file(cpu);
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "__ghs_mtx_dst") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto& memory) {
                    return machine.coreinit().browser_ghs_mtx_dst(cpu, memory);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_mtx_init") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto& memory) {
                    return machine.coreinit().browser_ghs_mtx_init(cpu, memory);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_mtx_lock") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto& memory) {
                    return machine.coreinit().browser_ghs_mtx_lock(cpu, memory);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__ghs_mtx_unlock") {
            machine.executor().register_hle(
                address, [&machine](auto& cpu, auto& memory) {
                    return machine.coreinit().browser_ghs_mtx_unlock(
                        cpu, memory);
                });
            continue;
        }
        if (target.module == "coreinit" &&
            (target.symbol == "OSBlockSet" || target.symbol == "memset")) {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    const uint32_t destination = cpu.gpr[3];
                    const uint8_t value = static_cast<uint8_t>(cpu.gpr[4]);
                    const uint32_t count = cpu.gpr[5];
                    memory.validate_range(
                        destination, count, cpu.pc,
                        nwii::runtime::MemoryAccess::write);
                    for (uint32_t index = 0; index < count; ++index) {
                        memory.write8(destination + index, value, cpu.pc);
                    }
                    cpu.gpr[3] = destination;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            (target.symbol == "OSBlockMove" || target.symbol == "memcpy" ||
             target.symbol == "memmove")) {
            const bool allow_overlap = target.symbol != "memcpy";
            machine.executor().register_hle(
                address, [allow_overlap](auto& cpu, auto& memory) {
                    const uint32_t destination = cpu.gpr[3];
                    const uint32_t source = cpu.gpr[4];
                    const uint32_t count = cpu.gpr[5];
                    memory.validate_range(
                        source, count, cpu.pc,
                        nwii::runtime::MemoryAccess::read);
                    memory.validate_range(
                        destination, count, cpu.pc,
                        nwii::runtime::MemoryAccess::write);
                    std::array<uint8_t, 4096> buffer{};
                    if (allow_overlap && destination > source &&
                        destination - source < count) {
                        uint32_t remaining = count;
                        while (remaining != 0) {
                            const uint32_t amount = std::min<uint32_t>(
                                static_cast<uint32_t>(buffer.size()), remaining);
                            remaining -= amount;
                            const std::span chunk(buffer.data(), amount);
                            memory.read_bytes(source + remaining, chunk, cpu.pc);
                            memory.write_bytes(destination + remaining, chunk,
                                               cpu.pc);
                        }
                    } else {
                        for (uint32_t copied = 0; copied < count;) {
                            const uint32_t amount = std::min<uint32_t>(
                                static_cast<uint32_t>(buffer.size()),
                                count - copied);
                            const std::span chunk(buffer.data(), amount);
                            memory.read_bytes(source + copied, chunk, cpu.pc);
                            memory.write_bytes(destination + copied, chunk,
                                               cpu.pc);
                            copied += amount;
                        }
                    }
                    cpu.gpr[3] = destination;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSGetMemBound") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    const uint32_t address_out = cpu.gpr[4];
                    const uint32_t size_out = cpu.gpr[5];
                    if (address_out)
                        memory.validate_range(address_out, 4, cpu.pc,
                                              nwii::runtime::MemoryAccess::write);
                    if (size_out)
                        memory.validate_range(size_out, 4, cpu.pc,
                                              nwii::runtime::MemoryAccess::write);
                    if (address_out) memory.write32(address_out, 0, cpu.pc);
                    if (size_out) memory.write32(size_out, 0, cpu.pc);

                    uint32_t base = 0, size = 0;
                    switch (cpu.gpr[3]) {
                    case 1:  // OS_MEM1
                        base = nwii::runtime::abi::kMem1Heap;
                        size = nwii::runtime::abi::kMem1End - base;
                        break;
                    case 2:  // OS_MEM2
                        base = nwii::runtime::abi::kMem2Heap;
                        size = nwii::runtime::abi::kMem2End - base;
                        break;
                    default:
                        cpu.gpr[3] = static_cast<uint32_t>(-1);
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    if (address_out) memory.write32(address_out, base, cpu.pc);
                    if (size_out) memory.write32(size_out, size, cpu.pc);
                    cpu.gpr[3] = 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSBlockThreadsOnExit") {
            machine.executor().register_hle(
                address, [](auto&, auto&) {
                    // Browser termination closes the whole guest instance;
                    // there is no separate console process-exit thread phase.
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSGetDefaultThread") {
            bool default_threads_initialized = false;
            machine.executor().register_hle(
                address, [default_threads_initialized, &machine](auto& cpu,
                                                                 auto& memory) mutable {
                    // Cemu exposes three distinct, zero-initialized default
                    // OSThread records in coreinit static storage. They are
                    // not aliases for the title's main thread.
                    const uint32_t requested_core = cpu.gpr[3];
                    if (!default_threads_initialized) {
                        for (uint32_t core = 0; core < 3; ++core) {
                            const uint32_t thread =
                                kBrowserDefaultThreadBase +
                                core * nwii::runtime::abi::kOsThreadSize;
                            // The scheduler's boot context is Cemu's
                            // default thread for core 1. Machine already
                            // initialized that OSThread with the live stack;
                            // clearing it here would invalidate the running
                            // guest thread.
                            if (thread == machine.main_thread_address()) continue;
                            for (uint32_t offset = 0;
                                 offset < nwii::runtime::abi::kOsThreadSize;
                                 offset += 4) {
                                nwii::runtime::abi::write_u32(
                                    memory, thread, offset, 0, cpu.pc);
                            }
                        }
                        default_threads_initialized = true;
                    }
                    const uint32_t result = requested_core < 3
                        ? kBrowserDefaultThreadBase +
                              requested_core *
                                  nwii::runtime::abi::kOsThreadSize
                        : 0;
                    std::fprintf(stderr,
                                 "[YWW DEBUG] OSGetDefaultThread pc=%08X "
                                 "lr=%08X core=%u result=%08X\n",
                                 cpu.pc, cpu.lr, requested_core, result);
                    cpu.gpr[3] = result;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "padscore" &&
            target.symbol == "WPADControlMotor") {
            machine.executor().register_hle(
                address, [](auto&, auto&) {
                    // The browser port has no WPAD rumble-device bridge;
                    // vibration is optional and does not change input state.
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "MCP_Open") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    // The game only uses MCP_Open as a presence check during
                    // early startup. Give it a stable virtual descriptor so
                    // the browser can continue without IOSU.
                    cpu.gpr[3] = 3;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "MCP_Close") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    // Release the one virtual MCP descriptor accepted above.
                    cpu.gpr[3] = cpu.gpr[3] == 3
                                     ? 0
                                     : static_cast<uint32_t>(-28);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "MCP_GetSysProdSettings") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    static bool logged = false;
                    if (!logged) {
                        std::fprintf(
                            stderr,
                            "YWW browser MCP_GetSysProdSettings(handle=%u, "
                            "out=%08X)\n",
                            cpu.gpr[3], cpu.gpr[4]);
                        logged = true;
                    }
                    constexpr uint32_t kVirtualMcpHandle = 3;
                    constexpr uint32_t kSettingsSize = 0x46;
                    const uint32_t settings = cpu.gpr[4];
                    if (cpu.gpr[3] != kVirtualMcpHandle || !settings) {
                        cpu.gpr[3] = static_cast<uint32_t>(-6);
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    for (uint32_t offset = 0; offset < kSettingsSize; ++offset)
                        memory.write8(settings + offset, 0, cpu.pc);
                    // Yoshi's Woolly World is the USA build. MCP supplies the
                    // console region and video standard before title startup.
                    memory.write32(settings, 0x02, cpu.pc);      // product_area
                    memory.write32(settings + 0x08, 0x02, cpu.pc); // game_region
                    constexpr char kNtscPal[] = "NTSC";
                    for (uint32_t i = 0; i < sizeof(kNtscPal) - 1; ++i)
                        memory.write8(settings + 0x10 + i,
                                      static_cast<uint8_t>(kNtscPal[i]), cpu.pc);
                    memory.write8(settings + 0x15, 'U', cpu.pc);
                    memory.write8(settings + 0x16, 'S', cpu.pc);
                    cpu.gpr[3] = 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" && target.symbol == "COSWarn") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    std::string message;
                    const uint32_t format = cpu.gpr[4];
                    if (format) {
                        constexpr uint32_t kMaxWarningBytes = 512;
                        for (uint32_t i = 0; i < kMaxWarningBytes; ++i) {
                            if (i > UINT32_MAX - format)
                                throw nwii::runtime::GuestFault(
                                    "COSWarn format string overflow", format,
                                    kMaxWarningBytes, cpu.pc,
                                    nwii::runtime::MemoryAccess::read);
                            const char byte = static_cast<char>(
                                memory.read8(format + i, cpu.pc));
                            if (!byte) break;
                            message.push_back(byte);
                            if (i + 1 == kMaxWarningBytes)
                                message += " [truncated]";
                        }
                    }
                    std::fprintf(stderr, "COSWarn module %u: %s\n",
                                 cpu.gpr[3], format ? message.c_str() : "(null)");
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "nn_act" &&
            target.symbol == "Finalize__Q2_2nn3actFv") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    // The Cafe initialization import is handled by the
                    // runtime's existing nn_act module. This finalizer only
                    // releases its stateless browser-side service.
                    cpu.gpr[3] = 0;  // nn::ResultSuccess
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "nn_act" &&
            target.symbol ==
                "GetTransferableIdEx__Q2_2nn3actFPULUiUc") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    // NN::act::Result: level, module, description.
                    constexpr uint32_t kActModule = 7;
                    constexpr auto result = [](int32_t level,
                                               uint32_t description) {
                        return (static_cast<uint32_t>(level) & 0x7u) << 29 |
                               kActModule << 20 |
                               (description & 0xFFFFFu);
                    };
                    if (!cpu.gpr[3]) {
                        cpu.gpr[3] = result(-2, 0x12C80);  // InvalidPointer
                    } else {
                        // Browser sessions currently have no Wii U account
                        // database. Match ACT's explicit not-found result
                        // rather than fabricating an online transferable ID.
                        cpu.gpr[3] = result(-3, 0x1F480);  // AccountNotFound
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "nn_save" &&
            target.symbol == "SAVEGetSharedDataTitlePath") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    const uint32_t directory_address = cpu.gpr[5];
                    const uint32_t output_address = cpu.gpr[6];
                    const uint32_t output_size = cpu.gpr[7];
                    constexpr uint32_t kMaxDirectoryBytes = 1024;
                    if (!directory_address || !output_address ||
                        !output_size || output_size > 0x10000u) {
                        cpu.gpr[3] = UINT32_MAX;  // SAVE_STATUS_FATAL_ERROR
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    std::string directory;
                    for (uint32_t i = 0; i < kMaxDirectoryBytes; ++i) {
                        if (i > UINT32_MAX - directory_address)
                            throw nwii::runtime::GuestFault(
                                "SAVE shared-data path overflow",
                                directory_address, kMaxDirectoryBytes,
                                cpu.pc, nwii::runtime::MemoryAccess::read);
                        const uint8_t byte =
                            memory.read8(directory_address + i, cpu.pc);
                        if (!byte) break;
                        directory.push_back(static_cast<char>(byte));
                        if (i + 1 == kMaxDirectoryBytes)
                            throw nwii::runtime::GuestFault(
                                "unterminated SAVE directory",
                                directory_address, kMaxDirectoryBytes,
                                cpu.pc, nwii::runtime::MemoryAccess::read);
                    }
                    const auto title_id =
                        (static_cast<uint64_t>(cpu.gpr[3]) << 32) | cpu.gpr[4];
                    std::array<char, 2048> path{};
                    const int length = std::snprintf(
                        path.data(), path.size(),
                        "/vol/storage_mlc01/sys/title/%08x/%08x/content/%s",
                        static_cast<uint32_t>(title_id >> 32),
                        static_cast<uint32_t>(title_id), directory.c_str());
                    if (length < 0 ||
                        static_cast<uint32_t>(length) >= output_size) {
                        cpu.gpr[3] = UINT32_MAX;
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    memory.validate_range(output_address,
                        static_cast<uint32_t>(length) + 1, cpu.pc,
                        nwii::runtime::MemoryAccess::write);
                    for (int i = 0; i <= length; ++i)
                        memory.write8(output_address + static_cast<uint32_t>(i),
                            static_cast<uint8_t>(path[static_cast<size_t>(i)]),
                            cpu.pc);
                    cpu.gpr[3] = 0;  // SAVE_STATUS_OK
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSTicksToCalendarTime") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    const uint64_t ticks =
                        (static_cast<uint64_t>(cpu.gpr[3]) << 32) | cpu.gpr[4];
                    const uint32_t clock_rate =
                        memory.read32(nwii::runtime::abi::kOsSystemInfo,
                                      cpu.pc) / 4u;
                    if (!clock_rate)
                        throw nwii::runtime::GuestFault(
                            "invalid Cafe timer frequency",
                            nwii::runtime::abi::kOsSystemInfo,
                            4, cpu.pc, nwii::runtime::MemoryAccess::read);
                    constexpr uint64_t kUnixSecondsAtCafeEpoch = 946684800;
                    const uint64_t whole_seconds = ticks / clock_rate;
                    if (whole_seconds >
                        static_cast<uint64_t>(std::numeric_limits<int64_t>::max()) -
                            kUnixSecondsAtCafeEpoch)
                        throw nwii::runtime::GuestFault(
                            "OSTime is outside the calendar range", cpu.gpr[4],
                            sizeof(ticks), cpu.pc,
                            nwii::runtime::MemoryAccess::read);
                    const uint64_t remainder = ticks % clock_rate;
                    const auto unix_time = static_cast<std::time_t>(
                        kUnixSecondsAtCafeEpoch + whole_seconds);
                    const std::tm* date = std::gmtime(&unix_time);
                    if (!date)
                        throw nwii::runtime::GuestFault(
                            "Cafe OSTime cannot be converted to a calendar date",
                            cpu.gpr[4], sizeof(ticks), cpu.pc,
                            nwii::runtime::MemoryAccess::read);
                    const uint32_t output = cpu.gpr[5];
                    memory.validate_range(output, 0x28, cpu.pc,
                                          nwii::runtime::MemoryAccess::write);
                    const std::array<uint32_t, 10> fields{
                        static_cast<uint32_t>(date->tm_sec),
                        static_cast<uint32_t>(date->tm_min),
                        static_cast<uint32_t>(date->tm_hour),
                        static_cast<uint32_t>(date->tm_mday),
                        static_cast<uint32_t>(date->tm_mon),
                        static_cast<uint32_t>(date->tm_year + 1900),
                        static_cast<uint32_t>(date->tm_wday),
                        static_cast<uint32_t>(date->tm_yday),
                        static_cast<uint32_t>((remainder * 1000000ull) /
                                              clock_rate / 1000ull),
                        static_cast<uint32_t>((remainder * 1000000ull) /
                                              clock_rate % 1000ull),
                    };
                    for (uint32_t i = 0; i < fields.size(); ++i)
                        memory.write32(output + i * 4, fields[i], cpu.pc);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "gx2" &&
            (target.symbol == "GX2GetSystemTVScanMode" ||
             target.symbol == "GX2GetSystemTVAspectRatio" ||
             target.symbol == "GX2GetSystemDRCScanMode" ||
             target.symbol == "GX2GetSystemDRCMode")) {
            // Virtual display configuration, not a claim that any pixels
            // have rendered: 720p widescreen TV and one DRC render surface.
            // Values are the WUT GX2TVScanMode/AspectRatio/DrcRenderMode ABI.
            const uint32_t mode = target.symbol == "GX2GetSystemTVScanMode" ? 4 : 1;
            machine.executor().register_hle(address, [mode](auto& cpu, auto&) {
                cpu.gpr[3] = mode;
                return nwii::runtime::HleAction::return_to_lr;
            });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSReadRegister16") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    // Interface 0 is Cafe's legacy VI register window. It has
                    // no emulated 16-bit MMIO handlers, so those reads have
                    // the no-device value zero. Other interfaces and
                    // unaligned accesses are still reported as unsupported.
                    constexpr uint32_t base = 0x0C1E0000u;
                    if (cpu.gpr[3] != 0 || (cpu.gpr[4] & 1) != 0 ||
                        cpu.gpr[4] > UINT32_MAX - base)
                        throw nwii::runtime::GuestFault(
                            "unmodeled Cafe 16-bit hardware register",
                            cpu.gpr[3] == 0 ? base + cpu.gpr[4] : cpu.gpr[3],
                            sizeof(uint16_t), cpu.pc,
                            nwii::runtime::MemoryAccess::read);
                    cpu.gpr[3] = 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "bspGetHardwareVersion") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto& memory) {
                    constexpr uint32_t kGenericCafeHardwareVersion = 0x11000000;
                    memory.validate_range(cpu.gpr[3], sizeof(uint32_t), cpu.pc,
                                          nwii::runtime::MemoryAccess::write);
                    memory.write32(cpu.gpr[3], kGenericCafeHardwareVersion,
                                   cpu.pc);
                    cpu.gpr[3] = 0; // BSP_ERROR_OK
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__OSReadRegister32Ex") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    if (cpu.gpr[3] == 6) {
                        cpu.gpr[3] = browser_si().read(cpu.gpr[4], cpu.pc);
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    const uint32_t register_id =
                        check_acr_vi_register_access(cpu);
                    cpu.gpr[3] = register_id == 2
                        ? acr_vi_address()
                        : register_id == 3 ? acr_vi_control() : 0;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "__OSWriteRegister32Ex") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    if (cpu.gpr[3] == 6) {
                        browser_si().write(cpu.gpr[4], cpu.gpr[5], cpu.pc);
                        return nwii::runtime::HleAction::return_to_lr;
                    }
                    const uint32_t register_id =
                        check_acr_vi_register_access(cpu);
                    if (register_id == 2) acr_vi_address() = cpu.gpr[5];
                    if (register_id == 3) acr_vi_control() = cpu.gpr[5];
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "coreinit" &&
            target.symbol == "OSEnforceInorderIO") {
            machine.executor().register_hle(address, [](auto&, auto&) {
                // All emulated memory and MMIO effects complete synchronously
                // on the browser's single execution thread, so no pending
                // device writes can overtake this ordering barrier.
                return nwii::runtime::HleAction::return_to_lr;
            });
            continue;
        }
        if (target.module == "padscore" && target.symbol == "KPADInit") {
            machine.executor().register_hle(address, [](auto&, auto&) {
                // KPADInit is specified as KPADInitEx(NULL, 0).
                kpad_is_initialized() = true;
                return nwii::runtime::HleAction::return_to_lr;
            });
            continue;
        }
        if (target.module == "padscore" &&
            (target.symbol == "KPADDisableDPD" ||
             target.symbol == "KPADEnableDPD")) {
            const bool enable = target.symbol == "KPADEnableDPD";
            machine.executor().register_hle(
                address, [enable](auto& cpu, auto&) {
                    set_kpad_dpd(cpu, enable);
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "padscore" &&
            (target.symbol == "KPADEnableMpls" ||
             target.symbol == "KPADDisableMpls" ||
             target.symbol == "KPADResetMpls" ||
             target.symbol == "KPADGetMplsStatus")) {
            const std::string symbol = target.symbol;
            machine.executor().register_hle(
                address, [symbol](auto& cpu, auto&) {
                    auto& controller = kpad_mpls_state()[kpad_channel(cpu)];
                    if (symbol == "KPADEnableMpls") {
                        const uint32_t requested = cpu.gpr[4];
                        if (requested != 0 && requested != 4 &&
                            requested != 5 && requested != 7)
                            throw nwii::runtime::GuestFault(
                                "invalid KPAD MotionPlus mode", requested,
                                sizeof(uint32_t), cpu.pc,
                                nwii::runtime::MemoryAccess::read);
                        controller.requested_mode = requested;
                    } else if (symbol == "KPADGetMplsStatus") {
                        // No MotionPlus device is emulated; Cafe reports the
                        // disabled mode until hardware actually connects.
                        cpu.gpr[3] = 0;
                    } else {
                        controller.requested_mode = 0;
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "padscore" &&
            target.symbol == "KPADSetConnectCallback") {
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    auto& callback = kpad_connect_callbacks()[kpad_channel(cpu)];
                    const uint32_t previous = callback;
                    callback = cpu.gpr[4];
                    cpu.gpr[3] = previous;
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "padscore" &&
            target.symbol == "WPADRegisterAllocator") {
            // WUT padscore/wpad.h declares this as
            // void (const void *allocFunc, const void *freeFunc).
            machine.executor().register_hle(
                address, [](auto& cpu, auto&) {
                    wpad_allocator_state() = {cpu.gpr[3], cpu.gpr[4]};
                    return nwii::runtime::HleAction::return_to_lr;
                });
            continue;
        }
        if (target.module == "vpad" && target.symbol == "VPADInit") {
            machine.executor().register_hle(address, [&machine](auto&, auto&) {
                // Connect the runtime's emulated GamePad in its neutral state.
                // VPADRead consumes this same state; this is not a fake read.
                machine.cafe_runtime().set_vpad_buttons(0);
                return nwii::runtime::HleAction::return_to_lr;
            });
            continue;
        }
        if (target.module == "vpad" &&
            (target.symbol == "VPADSetCrossStickEmulationParamsL" ||
             target.symbol == "VPADSetCrossStickEmulationParamsR" ||
             target.symbol == "VPADGetCrossStickEmulationParamsL" ||
             target.symbol == "VPADGetCrossStickEmulationParamsR")) {
            register_cross_stick_api(machine, address, target.symbol);
            continue;
        }
        if (target.module != "coreinit") continue;
        if (target.symbol == "OSGetForegroundBucket") {
            machine.executor().register_hle(address, [](auto& cpu, auto& memory) {
                return foreground_bucket(cpu, memory);
            });
        } else if (target.symbol == "OSGetForegroundBucketFreeArea") {
            machine.executor().register_hle(address, [](auto& cpu, auto& memory) {
                return foreground_bucket(cpu, memory, true);
            });
        }
    }
}
} // namespace woolly::yww
