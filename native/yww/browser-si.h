#pragma once

#include "runtime/memory.h"
#include <array>

namespace woolly::yww {

// Four absent legacy GameCube ports, not the Wii U GamePad. Register layout
// and W1C status semantics: wiibrew.org/wiki/Hardware/Serial_Interface and
// Dolphin's SI/SI.h. Never report a successful response from a missing device.
struct BrowserSerialInterface {
    std::array<uint32_t, 12> channels{};
    std::array<uint32_t, 32> communication{};
    uint32_t poll{};
    uint32_t control{};
    uint32_t status{};
    uint32_t clock_lock{};

    [[noreturn]] static void unsupported(uint32_t reg, uint32_t pc,
                                        nwii::runtime::MemoryAccess access) {
        throw nwii::runtime::GuestFault("unmodeled SI register",
            0x0D006400u + reg * 4u, 4, pc, access);
    }

    uint32_t read(uint32_t reg, uint32_t pc) {
        if (reg < channels.size()) return channels[reg];
        if (reg == 12) return poll;
        if (reg == 13) return control;
        if (reg == 14) return status;
        if (reg == 15) return clock_lock;
        if (reg >= 32 && reg < 64) return communication[reg - 32];
        unsupported(reg, pc, nwii::runtime::MemoryAccess::read);
    }

    void write(uint32_t reg, uint32_t value, uint32_t pc) {
        if (reg < channels.size()) {
            channels[reg] = value;
            if (reg % 3 == 0) status |= 0x10000000u >> ((reg / 3) * 8);
            return;
        }
        if (reg == 12) { poll = value; return; }
        if (reg == 13) {
            constexpr uint32_t latched = 0xB0000000;
            constexpr uint32_t acknowledge = 0x90000000;
            constexpr uint32_t configuration = 0x4F7F7FC6;
            control = (control & latched & ~(value & acknowledge)) |
                      (value & configuration);
            if (value & 1) {
                const auto channel = (value >> 1) & 3;
                // Synchronous no-device timeout: transfer finished, COMERR
                // and TCINT set, TSTART clear. Guest can acknowledge both
                // latched status registers normally.
                control |= 0xA0000000;
                status |= 0x08000000u >> (channel * 8);
                channels[channel * 3 + 1] |= 0xC0000000;
            }
            return;
        }
        if (reg == 14) {
            status &= ~(value & 0x0F0F0F0F);
            if (value & 0x80000000) {
                status &= ~0x10101010u;
                status |= 0x08080808; // polling commands have no responders
            }
            return;
        }
        if (reg == 15) { clock_lock = value; return; }
        if (reg >= 32 && reg < 64) { communication[reg - 32] = value; return; }
        unsupported(reg, pc, nwii::runtime::MemoryAccess::write);
    }
};

inline BrowserSerialInterface& browser_si() {
    static BrowserSerialInterface state;
    return state;
}

} // namespace woolly::yww
