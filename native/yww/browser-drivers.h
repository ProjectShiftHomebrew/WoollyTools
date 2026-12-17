#pragma once
#include "runtime/machine.h"
#include <algorithm>
#include <memory>
#include <string>
#include <vector>

namespace woolly::yww {

// Cafe OSDriver ABI documented by decaf's coreinit_driver.h:
// five guest callbacks, module, priority and user ID; optional UPID outputs.
// Registration invokes the real guest getName callback. Lifecycle callbacks
// are retained, not fabricated or executed as host function pointers.
struct BrowserDriver {
    uint32_t module{}, priority{}, user_id{};
    std::array<uint32_t, 5> callbacks{};
    std::string name;
};
struct PendingDriver {
    BrowserDriver driver;
    nwii::runtime::CPUContext caller;
    std::array<uint32_t, 3> outputs{};
};
struct BrowserDrivers {
    std::vector<BrowserDriver> registered;
    uint32_t registration_calls{};
    uint32_t next_continuation{0xCFFE0100};
};

inline void register_browser_drivers(nwii::runtime::Machine& machine,
                                     nwii::runtime::ExecutionImage& image) {
    using namespace nwii::runtime;
    constexpr uint32_t invalid = 0xBAD70003, duplicate = 0xBAD70005;
    const bool used = std::any_of(image.imports.begin(), image.imports.end(),
        [](const auto& item) { return item.second.module == "coreinit" &&
            item.second.symbol == "OSDriver_Register"; });
    if (!used) return;
    auto state = std::make_shared<BrowserDrivers>();
    for (const auto& [address, target] : image.imports) {
        if (target.module != "coreinit") continue;
        if (target.symbol == "OSDriver_Register") {
            machine.executor().register_hle(address,
                [state, &machine, &image](CPUContext& cpu, GuestMemory& memory) {
                    ++state->registration_calls;
                    const std::array<uint32_t, 3> outputs{cpu.gpr[7], cpu.gpr[8], cpu.gpr[9]};
                    for (const auto output : outputs)
                        if (output) memory.validate_range(output, 4, cpu.pc, MemoryAccess::write);
                    const uint32_t initial[]{0, 0, 1};
                    for (size_t i = 0; i < 3; i++)
                        if (outputs[i]) memory.write32(outputs[i], initial[i], cpu.pc);
                    if (!cpu.gpr[5]) { cpu.gpr[3] = invalid; return HleAction::return_to_lr; }
                    PendingDriver pending;
                    pending.caller = cpu;
                    pending.driver.module = cpu.gpr[3];
                    pending.driver.priority = cpu.gpr[4];
                    pending.driver.user_id = cpu.gpr[6];
                    pending.outputs = outputs;
                    memory.validate_range(cpu.gpr[5], 20, cpu.pc, MemoryAccess::read);
                    for (size_t i = 0; i < 5; i++) {
                        auto& callback = pending.driver.callbacks[i];
                        callback = memory.read32(cpu.gpr[5] + i * 4, cpu.pc);
                        if (callback) memory.validate_range(callback, 4, cpu.pc, MemoryAccess::execute);
                    }
                    if (!pending.driver.callbacks[0]) {
                        cpu.gpr[3] = invalid; return HleAction::return_to_lr;
                    }
                    const uint32_t stack = (cpu.gpr[1] - 64) & ~15u;
                    memory.validate_range(stack, 64, cpu.pc, MemoryAccess::write);
                    uint32_t name_return = state->next_continuation;
                    while (image.imports.contains(name_return))
                        name_return += 4;
                    state->next_continuation = name_return + 4;
                    if (!image.imports.emplace(name_return,
                            ImportTarget{"woolly", "OSDriverNameReturn"}).second)
                        throw std::runtime_error(
                            "OSDriver continuation address collision");
                    auto pending_state = std::make_shared<PendingDriver>(
                        std::move(pending));
                    machine.executor().register_hle(name_return,
                        [state, pending_state](CPUContext& callback_cpu,
                                               GuestMemory& callback_memory) {
                            constexpr uint32_t invalid = 0xBAD70003;
                            constexpr uint32_t duplicate = 0xBAD70005;
                            uint32_t error = invalid;
                            if (callback_cpu.gpr[3]) {
                                for (uint32_t i = 0; i < 64; i++) {
                                    const char byte = callback_memory.read8(
                                        callback_cpu.gpr[3] + i, callback_cpu.pc);
                                    if (!byte) {
                                        error = pending_state->driver.name.empty()
                                            ? invalid : 0;
                                        break;
                                    }
                                    pending_state->driver.name += byte;
                                }
                            }
                            if (!error) {
                                for (const auto& other : state->registered) {
                                    if (other.name == pending_state->driver.name) {
                                        error = duplicate;
                                        break;
                                    }
                                }
                            }
                            if (!error) {
                                state->registered.push_back(
                                    std::move(pending_state->driver));
                                // Single application process, UPID::Game = 15.
                                const uint32_t values[]{15, 15, 1};
                                for (size_t i = 0; i < 3; i++) {
                                    if (pending_state->outputs[i]) {
                                        callback_memory.write32(
                                            pending_state->outputs[i], values[i],
                                            callback_cpu.pc);
                                    }
                                }
                            }
                            const auto count = callback_cpu.instruction_count;
                            const auto history = callback_cpu.pc_history;
                            const auto cursor = callback_cpu.history_cursor;
                            const auto size = callback_cpu.history_size;
                            callback_cpu = pending_state->caller;
                            callback_cpu.instruction_count = count;
                            callback_cpu.pc_history = history;
                            callback_cpu.history_cursor = cursor;
                            callback_cpu.history_size = size;
                            callback_cpu.gpr[3] = error;
                            return HleAction::return_to_lr;
                        });
                    memory.write32(stack, cpu.gpr[1], cpu.pc);
                    cpu.gpr[1] = stack;
                    cpu.gpr[3] = pending_state->driver.user_id;
                    cpu.pc = pending_state->driver.callbacks[0];
                    cpu.lr = name_return;
                    return HleAction::reschedule;
                });
        } else if (target.symbol == "OSDriver_Deregister") {
            machine.executor().register_hle(address,
                [state](CPUContext& cpu, GuestMemory&) {
                    auto& drivers = state->registered;
                    const auto found = std::find_if(drivers.begin(), drivers.end(),
                        [&](const auto& driver) { return driver.module == cpu.gpr[3] &&
                            driver.user_id == cpu.gpr[4]; });
                    if (found == drivers.end()) cpu.gpr[3] = 0xBAD70002;
                    else { drivers.erase(found); cpu.gpr[3] = 0; }
                    return HleAction::return_to_lr;
                });
        }
    }
}

} // namespace woolly::yww
