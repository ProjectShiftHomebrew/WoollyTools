// Native diagnostic runner for the same browser interpreter; no embedded game.
#include "yww-browser-runtime.cpp"
#include <iostream>
#include <cstdlib>

int main(int argc, char** argv) {
    if (argc < 3) {
        std::cerr << "Usage: boot-game <title.rpx|decompiled.elf> <title-root> [instruction-limit]\n";
        return 2;
    }
    try {
        game = std::make_unique<RpxImage>(
            nwiiu::analyzer::load_rpx(argv[1], nwiiu::analyzer::kAnyTitle));
        if (std::getenv("NWIIU_YWW_DUMP_IMPORTS")) {
            for (const auto& module : game->imports) {
                std::cout << "IMPORT_MODULE " << module.name << '\n';
                const auto dump_symbols = [&](const auto& indices,
                                              const char* kind) {
                    for (const uint32_t index : indices) {
                        const auto& symbol = game->symbols.at(index);
                        std::cout << "IMPORT " << kind << ' '
                                  << module.name << "::" << symbol.name
                                  << " slot=0x" << std::hex << symbol.value
                                  << " info=0x"
                                  << static_cast<unsigned>(symbol.info)
                                  << std::dec << '\n';
                    }
                };
                dump_symbols(module.function_symbols, "function");
                dump_symbols(module.data_symbols, "data");
            }
        }
        cafe_data_bindings = woolly::yww::bind_cafe_data_exports(*game);
        execution = std::make_unique<ExecutionImage>(
            nwii::runtime::make_execution_image(*game));
        if (std::getenv("NWIIU_YWW_EXPAND_STACK") &&
            apply_yww_stack_frame_expansion(execution->memory)) {
            std::cout << "YWW_COMPAT_PATCH applied oversized parser stack frame expansion.\n";
        }
        machine = std::make_unique<Machine>(*execution, argv[2], std::nullopt,
            std::nullopt, std::map<uint32_t, std::string>{});
        woolly::yww::reset_browser_service_state();
        woolly::yww::register_browser_services(*machine, *execution, *game);
        const std::string_view input_path = argv[1];
        startup.configure(*game, *execution, *machine,
                          input_path.ends_with(".rpx"));
        for (const auto* name : {"MEMAllocFromDefaultHeap",
                                "MEMAllocFromDefaultHeapEx", "MEMFreeToDefaultHeap"}) {
            const auto exported = woolly::yww::find_function_export(*game, *execution, name);
            if (exported) std::cout << "ALLOCATOR " << name << "=0x" << std::hex
                                   << *exported << std::dec << '\n';
        }
        machine->executor().set_trace_enabled(true);
        const uint64_t limit = argc > 3 ? std::stoull(argv[3]) : 20000000;
        bool reported_heaps = false;
        auto dump_threads = [&] {
            std::cout << "THREAD_DUMP_BEGIN\n";
            machine->dump_threads(std::cout);
            std::cout << "THREAD_DUMP_END\n";
        };
        while (total_instructions < limit) {
            const auto stop = startup.run(*machine,
                std::min<uint64_t>(1000000, limit - total_instructions));
            total_instructions += stop.instruction_count;
            set_stop_status(stop);
            std::cout << status_json << std::endl;
            if (startup.completed && !reported_heaps) {
                reported_heaps = true;
                for (uint32_t index = 0; index < 3; ++index) {
                    const uint32_t cell =
                        woolly::yww::StartupSequence::kHeapArguments + index * 4;
                    const uint32_t handle =
                        execution->memory.read32(cell, machine->main_context().pc);
                    std::cout << "LOADER_HEAP index=" << index << " cell=0x"
                              << std::hex << cell << " handle=0x" << handle;
                    if (handle >= 0x1000) {
                        std::cout << " tag=0x"
                                  << execution->memory.read32(handle,
                                      machine->main_context().pc);
                    }
                    std::cout << std::dec << '\n';
                }
            }
            if (total_instructions == limit &&
                stop.category ==
                    nwii::runtime::StopCategory::instruction_budget) {
                const auto& cpu = machine->main_context();
                std::cout << "PPCSTATE pc=0x" << std::hex << cpu.pc
                          << " lr=0x" << cpu.lr << " ctr=0x" << cpu.ctr
                          << " cr0=0x"
                          << static_cast<unsigned>(cpu.cr[0]);
                for (uint32_t reg = 3; reg <= 10; ++reg)
                    std::cout << " r" << reg << "=0x" << cpu.gpr[reg];
                std::cout << std::dec << '\n';
                dump_threads();
            }
            if (stop.category != nwii::runtime::StopCategory::instruction_budget) {
                const auto& cpu = machine->main_context();
                std::cout << "PPCREGS" << std::hex;
                for (uint32_t reg = 0; reg < 32; ++reg)
                    std::cout << " r" << reg << "=0x" << cpu.gpr[reg];
                std::cout << std::dec << '\n';
                if (stop.active_thread != 0 &&
                    machine->has_thread(stop.active_thread)) {
                    const auto& active = machine->context(stop.active_thread);
                    std::cout << "ACTIVE_THREAD address=0x" << std::hex
                              << stop.active_thread << " pc=0x" << active.pc
                              << " lr=0x" << active.lr
                              << " ctr=0x" << active.ctr
                              << " instruction_count=" << std::dec
                              << active.instruction_count << std::hex;
                    for (uint32_t reg = 0; reg < 32; ++reg)
                        std::cout << " r" << reg << "=0x" << active.gpr[reg];
                    std::cout << std::dec << '\n';
                }
                dump_threads();
                if (stop.category == nwii::runtime::StopCategory::missing_hle) {
                    auto dump_words = [&](const char* label, uint32_t address,
                                          uint32_t length) {
                        std::cout << label << " @0x" << std::hex << address;
                        for (uint32_t offset = 0; offset < length; offset += 4) {
                            std::cout << " +" << offset << "=0x"
                                      << execution->memory.read32(
                                             address + offset, cpu.pc);
                        }
                        std::cout << std::dec << '\n';
                    };
                    dump_words("PPCSTACK", cpu.gpr[1], 0x40);
                    dump_words("FSCLIENT", cpu.gpr[3], 0x30);
                    dump_words("FSCMDBLOCK", cpu.gpr[4], 0x40);
                    const auto context =
                        execution->memory.read32(cpu.gpr[1] + 8, cpu.pc);
                    if (context >= 0x1000) {
                        dump_words("FSASYNCCTX", context, 0x40);
                    }
                }
                if (stop.category == nwii::runtime::StopCategory::guest_fault &&
                    cpu.gpr[3]) {
                    std::cout << "FAULTOBJECT" << std::hex;
                    for (uint32_t offset = 0; offset < 0x80; offset += 4)
                        std::cout << " +" << offset << "=0x"
                                  << execution->memory.read32(
                                         cpu.gpr[3] + offset, cpu.pc);
                    std::cout << std::dec << '\n';
                }
                if (stop.category == nwii::runtime::StopCategory::guest_fault &&
                    cpu.gpr[27]) {
                    std::cout << "PPCFRAME_R27 @0x" << std::hex << cpu.gpr[27];
                    for (uint32_t offset = 0; offset < 0x50; offset += 4)
                        std::cout << " +" << offset << "=0x"
                                  << execution->memory.read32(
                                         cpu.gpr[27] + offset, cpu.pc);
                    std::cout << std::dec << '\n';
                }
                if (stop.category == nwii::runtime::StopCategory::guest_fault &&
                    cpu.gpr[26] >= cpu.gpr[1] &&
                    cpu.gpr[26] - cpu.gpr[1] < 0x1000) {
                    std::cout << "PPCBUFFER_R26 @0x" << std::hex << cpu.gpr[26]
                              << " length=0x" << cpu.gpr[28] << " bytes=";
                    for (uint32_t offset = 0; offset < 0x80; ++offset) {
                        const auto value = execution->memory.read8(
                            cpu.gpr[26] + offset, cpu.pc);
                        std::cout << std::setw(2) << std::setfill('0')
                                  << static_cast<unsigned>(value);
                    }
                    std::cout << std::dec << std::setfill(' ') << '\n';
                    const uint32_t length = std::min(cpu.gpr[28], 0x500u);
                    const uint32_t tail = length > 0x80 ? length - 0x80 : 0;
                    std::cout << "PPCBUFFER_TAIL offset=0x" << std::hex << tail
                              << " bytes=";
                    for (uint32_t offset = tail; offset < length; ++offset) {
                        const auto value = execution->memory.read8(
                            cpu.gpr[26] + offset, cpu.pc);
                        std::cout << std::setw(2) << std::setfill('0')
                                  << static_cast<unsigned>(value);
                    }
                    std::cout << std::dec << std::setfill(' ') << '\n';
                }
                if (stop.category == nwii::runtime::StopCategory::guest_fault &&
                    cpu.gpr[4]) {
                    std::cout << "FAULTARG r4=\"";
                    bool ended = false;
                    for (uint32_t offset = 0; offset < 128 && !ended;
                         offset += 4) {
                        const uint32_t word = execution->memory.read32(
                            cpu.gpr[4] + offset, cpu.pc);
                        for (int shift = 24; shift >= 0; shift -= 8) {
                            const char value =
                                static_cast<char>((word >> shift) & 0xff);
                            if (!value) {
                                ended = true;
                                break;
                            }
                            std::cout << (value >= 32 && value <= 126
                                              ? value
                                              : '.');
                        }
                    }
                    std::cout << "\"\n";
                }
                std::cout << "ARGUMENTS" << std::hex;
                for (uint32_t reg = 3; reg <= 10; reg++)
                    std::cout << " r" << reg << "=0x" << cpu.gpr[reg];
                std::cout << std::dec << '\n';
                if (stop.symbol == "GX2CopyDisplayList") {
                    std::cout << "PM4";
                    for (uint32_t offset = 0; offset + 4 <= std::min(cpu.gpr[4], 64u); offset += 4)
                        std::cout << " " << std::hex
                                  << execution->memory.read32(cpu.gpr[3] + offset, cpu.pc);
                    std::cout << std::dec << '\n';
                }
                if (stop.reason.find("command buffer pool") != std::string::npos) {
                    std::cout << "Loader heaps";
                    for (uint32_t i = 0; i < 3; i++)
                        std::cout << " " << std::hex << execution->memory.read32(
                            woolly::yww::StartupSequence::kHeapArguments + i * 4, cpu.pc);
                    std::cout << std::dec << '\n';
                    std::cout << "GX2 attributes";
                    for (uint32_t i = 0; i < 16; i++)
                        std::cout << " " << std::hex
                                  << execution->memory.read32(cpu.gpr[3] + i * 4, cpu.pc);
                    std::cout << std::dec << '\n';
                }
                break;
            }
        }
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
