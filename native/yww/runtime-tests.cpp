// Synthetic PPC fixtures only. No game executable or game data is required.
#include "yww-startup.h"
#include "yww-cafe-services.h"
#include "runtime/latte_surface.h"
#include <cassert>
#include <bit>
#include <iostream>
#include <fstream>
#include <chrono>

using namespace nwii::runtime;
using namespace nwiiu::analyzer;
using namespace woolly::yww;

template<class F> void must_throw(F fn) {
    bool caught = false;
    try { fn(); } catch (const std::exception&) { caught = true; }
    assert(caught);
}

void put_export(RpxImage& game, ExecutionImage& image, uint32_t address) {
    Section section;
    section.type = kShtRplExports;
    section.flags = kShfAlloc | kShfExec;
    section.address = address;
    section.decompressed_size = 64;
    game.sections.push_back(section);
    image.memory.map(address, 64, {true, true, false});
    image.memory.write32(address, 1, 0);
    image.memory.write32(address + 8, 0x02001000, 0);
    image.memory.write32(address + 12, 24, 0);
    const std::string name = "__preinit_user";
    for (size_t i = 0; i < name.size(); ++i)
        image.memory.write8(address + 24 + i, name[i], 0);
}

void test_title_filesystem() {
    const auto root = std::filesystem::temp_directory_path() /
        ("woolly-fs-" + std::to_string(
            std::chrono::steady_clock::now().time_since_epoch().count()));
    std::filesystem::create_directories(root / "content/nested");
    std::filesystem::create_directories(root / "meta");
    std::ofstream(root / "content/nested/test.bin") << "asset-bytes";
    std::ofstream(root / "meta/meta.xml") << "<menu/>";
    {
        ExecutionImage image;
        image.entry_point = 0x02000000;
        image.stack_top = 0x50000000;
        image.stack_base = image.stack_top - 0x1000;
        image.memory.map(image.stack_base, 0x1000, {true, true, false});
        image.memory.map(0x60000000, 0x1000, {true, true, false});
        image.memory.map(image.entry_point, 4, {true, false, true},
                         std::vector<uint8_t>{0x60, 0, 0, 0});
        const char* symbols[] = {"FSInit", "FSAddClient", "FSInitCmdBlock",
            "FSOpenFile", "FSReadFile", "FSCloseFile"};
        for (uint32_t i = 0; i < 6; i++)
            image.imports.emplace(0xC4000000 + i * 4, ImportTarget{"coreinit", symbols[i]});
        Machine machine(image, root, std::nullopt, std::nullopt,
                        std::map<uint32_t, std::string>{});
        auto call = [&](uint32_t index, std::initializer_list<uint32_t> args) {
            auto& cpu = machine.main_context();
            cpu.pc = 0xC4000000 + index * 4; cpu.lr = image.entry_point;
            uint32_t reg = 3;
            for (const auto value : args) cpu.gpr[reg++] = value;
            assert(machine.run(1, 1).category == StopCategory::instruction_budget);
            return int32_t(cpu.gpr[3]);
        };
        auto text = [&](uint32_t address, const std::string& value) {
            for (size_t i = 0; i <= value.size(); i++)
                image.memory.write8(address + i, i == value.size() ? 0 : value[i], 0);
        };
        constexpr uint32_t client = 0x60000010, command = 0x60000020;
        assert(call(0, {}) == 0);
        assert(call(1, {client, 0}) == 0);
        assert(call(2, {command}) == 0);
        text(0x60000200, "rb");
        for (const auto& [path, expected] : std::array{
                 std::pair{"/vol/content/nested/test.bin", "asset-bytes"},
                 std::pair{"vol/content/nested/test.bin", "asset-bytes"},
                 std::pair{"vol/meta/meta.xml", "<menu/>"},
                 std::pair{"/vol/meta/meta.xml", "<menu/>"}}) {
            text(0x60000100, path);
            assert(call(3, {client, command, 0x60000100, 0x60000200, 0x60000220, 0}) == 0);
            const auto handle = image.memory.read32(0x60000220, 0);
            const uint32_t size = std::string(expected).size();
            assert(call(4, {client, command, 0x60000300, 1, size, handle, 0, 0}) == int32_t(size));
            for (uint32_t i = 0; i < size; i++)
                assert(image.memory.read8(0x60000300 + i, 0) == uint8_t(expected[i]));
            assert(call(5, {client, command, handle, 0}) == 0);
        }
        text(0x60000100, "/vol/content/../../outside");
        assert(call(3, {client, command, 0x60000100, 0x60000200, 0x60000220, 0}) != 0);
        text(0x60000100, "/vol/meta/meta.xml");
        text(0x60000200, "wb");
        assert(call(3, {client, command, 0x60000100, 0x60000200, 0x60000220, 0}) != 0);
    }
    std::filesystem::remove_all(root);
}

void test_guest_mem1_alias() {
    GuestMemory memory;
    constexpr uint32_t guest_address = 0x81129308;
    constexpr uint32_t backing_address = 0xF5129308;
    memory.map(0xF5129000, 0x1000, {true, true, false});
    memory.write32(guest_address, 0x12345678, 0);
    assert(memory.read32(backing_address, 0) == 0x12345678);
    memory.write32(backing_address, 0xA1B2C3D4, 0);
    assert(memory.read32(guest_address, 0) == 0xA1B2C3D4);
    memory.validate_range(guest_address, 4, 0, MemoryAccess::read);
}

void test_msaa_surface_layout() {
    // R7XX: 2 pipes, 4 banks, 256-byte interleave, 2048-byte split.
    // 1280×720 RGBA8, two samples: 7,372,800 bytes, not 3,686,400.
    LatteSurfaceDescriptor s{1, 1280, 720, 1, 1, 0x1a, 1, 0x80000003, 0, 0};
    auto layout = std::get<LatteSurfaceLayout>(calculate_surface_size_and_alignment(s));
    assert(layout.image_size == 7372800);
    assert(layout.alignment == 4096 && layout.pitch == 1280);
    assert(layout.tile_mode == 4 && layout.swizzle == 0xD0000);
    assert(layout.mip_levels == 1 && layout.mipmap_size == 0);
    s.aa = 2;
    layout = std::get<LatteSurfaceLayout>(calculate_surface_size_and_alignment(s));
    assert(layout.image_size == 14745600 && layout.alignment == 8192);
    s.aa = 3;
    layout = std::get<LatteSurfaceLayout>(calculate_surface_size_and_alignment(s));
    assert(layout.image_size == 29491200 && layout.alignment == 16384);
    s.aa = 1; s.width = 17; s.height = 17; s.dim = 7; s.depth = 3;
    layout = std::get<LatteSurfaceLayout>(calculate_surface_size_and_alignment(s));
    assert(layout.pitch == 32 && layout.image_size == 32 * 32 * 4 * 2 * 3);
    s.width = UINT32_MAX;
    auto error = std::get<LatteSurfaceComputeError>(calculate_surface_size_and_alignment(s));
    assert(error.code == LatteSurfaceComputeErrorCode::overflow);
    s.width = 1280; s.aa = 4;
    error = std::get<LatteSurfaceComputeError>(calculate_surface_size_and_alignment(s));
    assert(error.code == LatteSurfaceComputeErrorCode::unsupported_aa);
    s.aa = 1; s.mip_levels = 2;
    error = std::get<LatteSurfaceComputeError>(calculate_surface_size_and_alignment(s));
    assert(error.code == LatteSurfaceComputeErrorCode::unsupported_mip_levels);
    s.mip_levels = 1; s.format = 0x31;
    error = std::get<LatteSurfaceComputeError>(calculate_surface_size_and_alignment(s));
    assert(error.code == LatteSurfaceComputeErrorCode::unsupported_format);
}

void test_alarm_dispatch() {
    ExecutionImage image;
    image.entry_point = 0x02000000;
    image.stack_top = 0x50000000;
    image.stack_base = image.stack_top - 0x1000;
    image.memory.map(image.stack_base, 0x1000, {true, true, false});
    image.memory.map(0x60000000, 0x1000, {true, true, false});

    std::vector<uint8_t> code(0x200);
    auto instruction = [&](uint32_t offset, uint32_t word) {
        for (int byte = 0; byte < 4; ++byte)
            code[offset + byte] = word >> (24 - byte * 8);
    };
    instruction(0x00, 0x48000000); // main thread: wait in a branch loop
    instruction(0x100, 0x3C806000); // lis r4, 0x6000
    instruction(0x104, 0x60840020); // ori r4, r4, 0x20
    instruction(0x108, 0x38A0002A); // li r5, 42
    instruction(0x10C, 0x90A40000); // stw r5, 0(r4)
    instruction(0x110, 0x4E800020); // return through OSExitThread
    image.memory.map(image.entry_point, code.size(), {true, false, true}, code);
    image.imports.emplace(0xC5000000,
                          ImportTarget{"coreinit", "OSCreateAlarm"});
    image.imports.emplace(0xC5000004,
                          ImportTarget{"coreinit", "OSSetAlarm"});
    image.imports.emplace(0xC5000008,
                          ImportTarget{"coreinit", "OSExitThread"});

    Machine machine(image, {}, std::nullopt, std::nullopt,
                    std::map<uint32_t, std::string>{});
    constexpr uint32_t alarm = 0x60000100;
    auto call = [&](uint32_t address, std::initializer_list<uint32_t> args) {
        auto& cpu = machine.main_context();
        cpu.pc = address;
        cpu.lr = image.entry_point;
        uint32_t reg = 3;
        for (const uint32_t value : args) cpu.gpr[reg++] = value;
        const auto stop = machine.run(1, 1);
        if (stop.category != StopCategory::instruction_budget) {
            std::cerr << "Alarm HLE call 0x" << std::hex << address
                      << " stopped as " << static_cast<int>(stop.category)
                      << ": " << stop.reason << " pc=0x" << stop.pc
                      << " fault=0x" << stop.fault_address
                      << " width=0x" << stop.fault_width << '\n';
        }
        assert(stop.category == StopCategory::instruction_budget);
    };

    call(0xC5000000, {alarm});
    call(0xC5000004,
         {alarm, 0, 100, image.entry_point + 0x100});
    assert(machine.coreinit().ticks() < 100);
    assert(machine.run(200, 4).category == StopCategory::instruction_budget);
    assert(image.memory.read32(0x60000020, image.entry_point) == 42);
    assert(image.memory.read32(alarm + abi::kAlarmStateOffset,
                               image.entry_point) == 0);
}

void test_lfdu_instruction() {
    ExecutionImage image;
    image.entry_point = 0x02000000;
    const std::vector<uint8_t> instruction{0xCC, 0x03, 0x00, 0x08}; // lfdu f0,8(r3)
    image.memory.map(image.entry_point, instruction.size(),
                     {true, false, true}, instruction);
    image.memory.map(0x60000000, 0x1000, {true, true, false});
    constexpr uint64_t value = 0x3FF0000000000000;
    image.memory.write64(0x60000008, value, image.entry_point);

    Executor executor(image);
    CPUContext cpu{};
    initialize_cpu(image, cpu);
    cpu.gpr[3] = 0x60000000;
    const auto stop = executor.run(cpu, 1);
    assert(stop.category == StopCategory::instruction_budget);
    assert(cpu.fpr[0][0] == value);
    assert(cpu.gpr[3] == 0x60000008);
    assert(cpu.pc == image.entry_point + 4);
}

void test_lfdx_instruction() {
    ExecutionImage image;
    image.entry_point = 0x02000000;
    const std::vector<uint8_t> instruction{0x7C, 0x23, 0x24, 0xAE}; // lfdx f1,r3,r4
    image.memory.map(image.entry_point, instruction.size(),
                     {true, false, true}, instruction);
    image.memory.map(0x60000000, 0x1000, {true, true, false});
    constexpr uint64_t value = 0x3FF0000000000000;
    image.memory.write64(0x60000008, value, image.entry_point);

    Executor executor(image);
    CPUContext cpu{};
    initialize_cpu(image, cpu);
    cpu.gpr[3] = 0x60000000;
    cpu.gpr[4] = 8;
    const auto stop = executor.run(cpu, 1);
    assert(stop.category == StopCategory::instruction_budget);
    assert(cpu.fpr[1][0] == value);
    assert(cpu.gpr[3] == 0x60000000);
    assert(cpu.gpr[4] == 8);
    assert(cpu.pc == image.entry_point + 4);
}

void test_subfme_instruction() {
    const auto instruction_bytes = [](uint32_t xo) {
        const uint32_t word = (31u << 26) | (5u << 21) | (3u << 16) | (xo << 1);
        return std::vector<uint8_t>{
            static_cast<uint8_t>(word >> 24),
            static_cast<uint8_t>(word >> 16),
            static_cast<uint8_t>(word >> 8),
            static_cast<uint8_t>(word),
        };
    };

    ExecutionImage image;
    image.entry_point = 0x02000000;
    const auto instruction = instruction_bytes(232); // subfme r5,r3
    image.memory.map(image.entry_point, instruction.size(),
                     {true, false, true}, instruction);
    Executor executor(image);
    CPUContext cpu{};
    initialize_cpu(image, cpu);
    cpu.gpr[3] = 0;
    cpu.xer = 0;
    auto stop = executor.run(cpu, 1);
    assert(stop.category == StopCategory::instruction_budget);
    assert(cpu.gpr[5] == 0xFFFFFFFE);
    assert((cpu.xer & (1u << 29)) != 0); // carry out
    assert(cpu.pc == image.entry_point + 4);

    ExecutionImage overflow_image;
    overflow_image.entry_point = 0x02000000;
    const auto overflow_instruction = instruction_bytes(744); // subfmeo r5,r3
    overflow_image.memory.map(overflow_image.entry_point,
                              overflow_instruction.size(),
                              {true, false, true}, overflow_instruction);
    Executor overflow_executor(overflow_image);
    CPUContext overflow_cpu{};
    initialize_cpu(overflow_image, overflow_cpu);
    overflow_cpu.gpr[3] = 0x7FFFFFFF;
    overflow_cpu.xer = 0;
    stop = overflow_executor.run(overflow_cpu, 1);
    assert(stop.category == StopCategory::instruction_budget);
    assert(overflow_cpu.gpr[5] == 0x7FFFFFFF);
    assert((overflow_cpu.xer & (1u << 29)) != 0);
    assert((overflow_cpu.xer & (1u << 30)) != 0); // signed overflow
    assert(overflow_cpu.pc == overflow_image.entry_point + 4);
}

void test_ps_div_instruction() {
    const uint32_t word = (4u << 26) | (14u << 21) | (12u << 16) |
                          (13u << 11) | (18u << 1);
    const std::vector<uint8_t> instruction{
        static_cast<uint8_t>(word >> 24),
        static_cast<uint8_t>(word >> 16),
        static_cast<uint8_t>(word >> 8),
        static_cast<uint8_t>(word),
    };
    ExecutionImage image;
    image.entry_point = 0x02000000;
    image.memory.map(image.entry_point, instruction.size(),
                     {true, false, true}, instruction);
    Executor executor(image);
    CPUContext cpu{};
    initialize_cpu(image, cpu);
    cpu.fpr[12][0] = std::bit_cast<uint64_t>(2.0);
    cpu.fpr[12][1] = std::bit_cast<uint64_t>(9.0);
    cpu.fpr[13][0] = std::bit_cast<uint64_t>(8.0);
    cpu.fpr[13][1] = std::bit_cast<uint64_t>(3.0);
    const auto stop = executor.run(cpu, 1);
    assert(stop.category == StopCategory::instruction_budget);
    assert(std::bit_cast<double>(cpu.fpr[14][0]) == 0.25);
    assert(std::bit_cast<double>(cpu.fpr[14][1]) == 3.0);
    assert(cpu.pc == image.entry_point + 4);
}

void test_rpx_module_entry_callback() {
    ExecutionImage image;
    image.entry_point = 0x02000000;
    image.stack_top = 0x50000000;
    image.stack_base = image.stack_top - 0x1000;
    image.memory.map(image.stack_base, 0x1000, {true, true, false});
    image.memory.map(0x60000000, 0x1000, {true, true, false});
    const std::vector<uint8_t> code{
        0x38, 0x60, 0x00, 0x07, // li r3,7
        0x3C, 0xC0, 0x60, 0x00, // lis r6,0x6000
        0x90, 0x66, 0x00, 0x00, // stw r3,0(r6)
        0x4E, 0x80, 0x00, 0x20, // blr
    };
    image.memory.map(image.entry_point, code.size(), {true, false, true}, code);
    Machine machine(image, std::filesystem::temp_directory_path(),
                    std::nullopt, std::nullopt,
                    std::map<uint32_t, std::string>{});
    initialize_cpu(image, machine.main_context());
    const std::vector<uint8_t> allocator_code{
        0x3C, 0xC0, 0x60, 0x00, // lis r6,0x6000
        0x38, 0xC6, 0x01, 0x00, // addi r6,r6,0x100
        0x90, 0xC5, 0x00, 0x00, // stw r6,0(r5): allocator output pointer
        0x38, 0x60, 0x00, 0x00, // li r3,0
        0x4E, 0x80, 0x00, 0x20, // blr
    };
    const std::vector<uint8_t> free_code{
        0x3C, 0xA0, 0x60, 0x00, // lis r5,0x6000
        0x38, 0xA5, 0x01, 0x04, // addi r5,r5,0x104
        0x90, 0x65, 0x00, 0x00, // stw r3,0(r5): observe freed pointer
        0x4E, 0x80, 0x00, 0x20, // blr
    };
    image.memory.map(0x02001000, allocator_code.size(),
                     {true, false, true}, allocator_code);
    image.memory.map(0x02002000, free_code.size(),
                     {true, false, true}, free_code);
    machine.coreinit().set_dynload_allocator(0x02001000, 0x02002000);

    RpxImage game;
    StartupSequence startup;
    startup.configure(game, image, machine, true);
    assert(startup.pending &&
           startup.phase_name() == std::string_view("dynload_allocator_alloc"));
    auto stop = startup.run(machine, 100);
    for (uint32_t attempt = 0; attempt < 10 && !startup.completed; ++attempt) {
        stop = startup.run(machine, 100);
    }
    assert(stop.category == StopCategory::instruction_budget);
    if (!startup.completed) {
        std::cerr << "Allocator startup stopped in " << startup.phase_name()
                  << " at pc=0x" << std::hex << machine.main_context().pc
                  << " lr=0x" << machine.main_context().lr
                  << " output=0x"
                  << image.memory.read32(
                         StartupSequence::kDynloadAllocationOutput, 0)
                  << std::dec << "\n";
    }
    assert(startup.completed && startup.module_entry_required);
    assert(startup.module_entry_completed && !startup.pending);
    assert(image.memory.read32(0x60000000, 0) == 7);
    assert(image.memory.read32(StartupSequence::kDynloadAllocationOutput, 0) ==
           0x60000100);
    assert(image.memory.read32(0x60000104, 0) == 0x60000100);
    assert(machine.main_context().pc == image.entry_point);
    assert(machine.main_context().gpr[3] == 1);
    assert(machine.main_context().gpr[4] == StartupSequence::kStartupArguments);

    ExecutionImage elf;
    elf.entry_point = 0x03000000;
    elf.stack_top = 0x50000000;
    elf.stack_base = elf.stack_top - 0x1000;
    elf.memory.map(elf.stack_base, 0x1000, {true, true, false});
    elf.memory.map(elf.entry_point, 4, {true, false, true},
                   std::vector<uint8_t>{0x60, 0, 0, 0});
    Machine elf_machine(elf, std::filesystem::temp_directory_path(),
                       std::nullopt, std::nullopt,
                       std::map<uint32_t, std::string>{});
    initialize_cpu(elf, elf_machine.main_context());
    RpxImage invalid_rpx_exports;
    Section export_section;
    export_section.type = kShtRplExports;
    export_section.flags = kShfAlloc | kShfExec;
    export_section.address = 0x70000000; // Unmapped: ELF startup must skip RPX exports.
    export_section.decompressed_size = 64;
    invalid_rpx_exports.sections.push_back(export_section);
    StartupSequence elf_startup;
    elf_startup.configure(invalid_rpx_exports, elf, elf_machine, false);
    assert(elf_startup.completed && !elf_startup.pending);
    assert(elf_startup.preinit_completed && !elf_startup.preinit_address);
    assert(!elf_startup.module_entry_required &&
           !elf_startup.module_entry_completed);
}

int main() {
    test_msaa_surface_layout();
    test_title_filesystem();
    test_guest_mem1_alias();
    test_alarm_dispatch();
    test_lfdu_instruction();
    test_lfdx_instruction();
    test_subfme_instruction();
    test_ps_div_instruction();
    test_rpx_module_entry_callback();
    {
        BrowserSerialInterface si;
        assert(si.read(13, 0) == 0);
        si.write(13, 0x40000105, 0); // channel 2, one-byte response, start
        assert((si.read(13, 0) & 0xA0000001) == 0xA0000000);
        assert(si.read(14, 0) & 0x00000800);
        assert(si.read(7, 0) == 0xC0000000);
        si.write(13, 0xC0000104, 0); // acknowledge TCINT, preserve mask/config
        assert((si.read(13, 0) & 0x80000001) == 0);
        assert(si.read(13, 0) & 0x40000000);
        si.write(14, 0x00000800, 0);
        assert(si.read(14, 0) == 0);
        si.write(32, 0x12345678, 0);
        assert(si.read(32, 0) == 0x12345678);
        must_throw([&] { si.read(16, 0); });
        must_throw([&] { si.write(64, 0, 0); });
    }
    ExecutionImage image;
    image.entry_point = 0x02000000;
    image.stack_top = 0x50000000;
    image.stack_base = image.stack_top - 0x1000;
    image.memory.map(image.stack_base, 0x1000, {true, true, false});
    image.memory.map(0x60000000, 0x1000, {true, true, false});
    std::vector<uint8_t> code(0x2000);
    auto instruction = [&](uint32_t offset, uint32_t word) {
        for (int i = 0; i < 4; ++i) code[offset + i] = word >> (24 - i * 8);
    };
    instruction(0, 0x60000000); // NOP: main entry
    instruction(4, 0x4E800020); // Return from the RPX module callback
    instruction(0x1000, 0x3CC06000); // lis r6,0x6000
    instruction(0x1004, 0x38E0002A); // li r7,42
    instruction(0x1008, 0x90E60000); // stw r7,0(r6)
    instruction(0x100C, 0x4E800020); // blr: real return to loader
    instruction(0x1100, 0x3C606000); // driver getName: lis r3,0x6000
    instruction(0x1104, 0x38630080); // addi r3,r3,0x80
    instruction(0x1108, 0x4E800020); // blr to the HLE continuation
    image.memory.map(image.entry_point, code.size(), {true, false, true}, code);
    RpxImage game;
    constexpr uint32_t table = 0x60001000;
    put_export(game, image, table);
    assert(find_function_export(game, image, "__preinit_user") == 0x02001000);
    assert(!find_function_export(game, image, "missing"));
    image.memory.write32(table, UINT32_MAX, 0);
    must_throw([&] { find_function_export(game, image, "__preinit_user"); });
    image.memory.write32(table, 1, 0);
    image.memory.write32(table + 12, 64, 0);
    must_throw([&] { find_function_export(game, image, "__preinit_user"); });
    image.memory.write32(table + 12, 24, 0);

    RpxImage imports;
    Symbol iob;
    iob.name = "_iob"; iob.value = 0xC0006008;
    imports.symbols.push_back(iob);
    ImportModule module;
    module.name = "coreinit"; module.data_symbols.push_back(0);
    imports.imports.push_back(module);
    Relocation relocation;
    relocation.symbol_index = 0; relocation.addend = 16;
    relocation.target_address = 0xC0006018;
    imports.relocations.push_back(relocation);
    assert(bind_cafe_data_exports(imports) == 1);
    assert(imports.relocations[0].target_address == abi::kGhsIob + 16);
    assert(imports.symbols[0].value == 0xC0006008);
    imports.relocations[0].addend = -0x02000000;
    must_throw([&] { bind_cafe_data_exports(imports); });

    CPUContext query;
    query.gpr[3] = 0x60000000; query.gpr[4] = 0x60000004;
    foreground_bucket(query, image.memory);
    assert(query.gpr[3] == 1);
    assert(image.memory.read32(0x60000000, 0) == abi::kFgHeap);
    assert(image.memory.read32(0x60000004, 0) == abi::kFgEnd - abi::kFgHeap);
    query.gpr[3] = query.gpr[4] = 0;
    foreground_bucket(query, image.memory);
    assert(query.gpr[3] == 1);
    image.memory.write32(0x60000000, 123, 0);
    query.gpr[3] = 0x60000000; query.gpr[4] = 0x70000000;
    must_throw([&] { foreground_bucket(query, image.memory); });
    assert(image.memory.read32(0x60000000, 0) == 123);

    const char* names[]{
        "MEMAllocFromFrmHeapEx", "MEMFreeToFrmHeap",
        "MEMGetAllocatableSizeForFrmHeapEx", "MEMGetAllocatableSizeForExpHeapEx",
        "MEMAllocFromExpHeapEx", "__ghs_mtx_init"};
    for (uint32_t i = 0; i < 6; ++i)
        image.imports.emplace(0xC1000000 + i * 4, ImportTarget{"coreinit", names[i]});
    const char* cross_names[]{
        "VPADSetCrossStickEmulationParamsL", "VPADGetCrossStickEmulationParamsL",
        "VPADSetCrossStickEmulationParamsR", "VPADGetCrossStickEmulationParamsR"};
    for (uint32_t i = 0; i < 4; ++i)
        image.imports.emplace(0xC2000000 + i * 4, ImportTarget{"vpad", cross_names[i]});
    image.imports.emplace(0xC3000000,
                           ImportTarget{"padscore", "WPADRegisterAllocator"});
    image.imports.emplace(0xC3000004, ImportTarget{"padscore", "KPADInit"});
    image.imports.emplace(0xC3000040, ImportTarget{"coreinit", "OSDriver_Register"});
    image.imports.emplace(0xC3000044, ImportTarget{"coreinit", "OSDriver_Deregister"});
    image.imports.emplace(0xC3000050, ImportTarget{"gx2", "GX2Init"});
    image.imports.emplace(0xC3000054, ImportTarget{"gx2", "GX2Shutdown"});
    image.imports.emplace(0xC3000058, ImportTarget{"gx2", "GX2GetSystemTVScanMode"});
    image.imports.emplace(0xC300005C, ImportTarget{"gx2", "GX2GetSystemDRCMode"});
    image.imports.emplace(0xC3000060, ImportTarget{"gx2", "GX2InitColorBufferRegs"});
    image.imports.emplace(0xC3000064, ImportTarget{"gx2", "GX2InitDepthBufferRegs"});
    image.imports.emplace(0xC3000068, ImportTarget{"gx2", "GX2BeginDisplayListEx"});
    image.imports.emplace(0xC300006C, ImportTarget{"gx2", "GX2EndDisplayList"});
    image.imports.emplace(0xC3000070, ImportTarget{"gx2", "GX2CopyDisplayList"});
    image.imports.emplace(0xC3000074, ImportTarget{"gx2", "GX2SetScissor"});
    image.imports.emplace(0xC3000078, ImportTarget{"gx2", "GX2SetCullOnlyControl"});
    image.imports.emplace(0xC300007C, ImportTarget{"gx2", "GX2SetPolygonControl"});
    image.imports.emplace(0xC3000080, ImportTarget{"gx2", "GX2SetDepthOnlyControl"});
    image.imports.emplace(0xC3000084, ImportTarget{"gx2", "GX2SetDebugMode"});
    image.imports.emplace(0xC3000088, ImportTarget{"nn_save", "SAVEGetSharedDataTitlePath"});
    image.imports.emplace(0xC300008C, ImportTarget{"coreinit", "OSTicksToCalendarTime"});
    image.imports.emplace(0xC3000090, ImportTarget{
        "nn_act", "GetTransferableIdEx__Q2_2nn3actFPULUiUc"});
    image.imports.emplace(0xC3000098, ImportTarget{
        "nn_act", "Finalize__Q2_2nn3actFv"});
    image.imports.emplace(0xC300009C, ImportTarget{
        "gx2", "GX2SetVertexShader"});
    image.imports.emplace(0xC30000A0, ImportTarget{
        "gx2", "GX2SetPixelShader"});
    image.imports.emplace(0xC30000A4, ImportTarget{"coreinit", "MCP_Open"});
    image.imports.emplace(0xC30000A8, ImportTarget{"coreinit", "COSWarn"});
    image.imports.emplace(0xC30000AC, ImportTarget{"coreinit", "MCP_Close"});
    image.imports.emplace(0xC3000100, ImportTarget{
        "coreinit", "MCP_GetSysProdSettings"});
    image.imports.emplace(0xC30000D0, ImportTarget{"coreinit", "OSGetMemBound"});
    image.imports.emplace(0xC30000D4, ImportTarget{"coreinit", "OSBlockThreadsOnExit"});
    image.imports.emplace(0xC30000D8, ImportTarget{"coreinit", "OSGetDefaultThread"});
    image.imports.emplace(0xC30000DC, ImportTarget{"padscore", "WPADControlMotor"});
    image.imports.emplace(0xC30000E0, ImportTarget{
        "coreinit", "MEMAllocFromDefaultHeap"});
    image.imports.emplace(0xC30000E4, ImportTarget{
        "coreinit", "MEMFreeToDefaultHeap"});
    image.imports.emplace(0xC30000E8, ImportTarget{
        "coreinit", "MEMAllocFromDefaultHeapEx"});
    image.imports.emplace(0xC30000B0, ImportTarget{"proc_ui", "ProcUIInitEx"});
    image.imports.emplace(0xC30000B4, ImportTarget{"proc_ui", "ProcUIIsRunning"});
    image.imports.emplace(0xC30000B8, ImportTarget{"proc_ui", "ProcUIInForeground"});
    image.imports.emplace(0xC30000BC, ImportTarget{"proc_ui", "ProcUIInShutdown"});
    image.imports.emplace(0xC30000C0, ImportTarget{"proc_ui", "ProcUIShutdown"});
    image.imports.emplace(0xC30000C4, ImportTarget{"proc_ui", "ProcUIProcessMessages"});
    image.imports.emplace(0xC30000C8, ImportTarget{"proc_ui", "ProcUISetMEM1Storage"});
    image.imports.emplace(0xC3000110, ImportTarget{"proc_ui", "ProcUIInit"});
    image.imports.emplace(0xC3000008, ImportTarget{"padscore", "KPADEnableDPD"});
    image.imports.emplace(0xC300000C, ImportTarget{"padscore", "KPADDisableDPD"});
    image.imports.emplace(0xC3000010, ImportTarget{"padscore", "KPADDisableMpls"});
    image.imports.emplace(0xC3000014, ImportTarget{"padscore", "KPADEnableMpls"});
    image.imports.emplace(0xC3000018, ImportTarget{"padscore", "KPADResetMpls"});
    image.imports.emplace(0xC300001C, ImportTarget{"padscore", "KPADGetMplsStatus"});
    image.imports.emplace(0xC3000020, ImportTarget{"padscore", "KPADSetConnectCallback"});
    image.imports.emplace(0xC3000024, ImportTarget{"coreinit", "OSReadRegister16"});
    image.imports.emplace(0xC3000028, ImportTarget{"coreinit", "bspGetHardwareVersion"});
    image.imports.emplace(0xC300002C, ImportTarget{"coreinit", "__OSReadRegister32Ex"});
    image.imports.emplace(0xC3000030, ImportTarget{"coreinit", "__OSWriteRegister32Ex"});
    image.imports.emplace(0xC3000034, ImportTarget{"coreinit", "OSEnforceInorderIO"});
    image.imports.emplace(0xC3000038, ImportTarget{"coreinit", "__OSReadRegister32Ex"});
    image.imports.emplace(0xC300003C, ImportTarget{"coreinit", "__OSWriteRegister32Ex"});
    image.imports.emplace(0xC3000120, ImportTarget{"coreinit", "OSDynLoad_Acquire"});
    image.imports.emplace(0xC3000124, ImportTarget{"coreinit", "OSDynLoad_FindExport"});
    const auto dynamic_symbol = static_cast<uint32_t>(game.symbols.size());
    game.symbols.push_back(Symbol{dynamic_symbol, "OSGetDefaultThread",
                                  0xC30000D8, 4, 0, 0, 0});
    game.imports.push_back(ImportModule{
        "coreinit", std::vector<uint32_t>{dynamic_symbol}, {}});
    Machine machine(image, std::filesystem::current_path(), std::nullopt,
                    std::nullopt, std::map<uint32_t, std::string>{});
    register_browser_services(machine, image, game);
    auto& cpu = machine.main_context();
    const auto write_test_string = [&](uint32_t address, const char* text) {
        for (uint32_t index = 0; text[index]; ++index) {
            image.memory.write8(address + index,
                                static_cast<uint8_t>(text[index]), 0);
        }
        image.memory.write8(address + static_cast<uint32_t>(
                                std::char_traits<char>::length(text)), 0, 0);
    };
    write_test_string(0x60000200, "COREINIT.rpl");
    cpu.pc = 0xC3000120; cpu.lr = image.entry_point;
    cpu.gpr[3] = 0x60000200; cpu.gpr[4] = 0x60000220;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    const auto coreinit_handle = image.memory.read32(0x60000220, 0);
    assert(coreinit_handle != 0);
    write_test_string(0x60000240, "OSGetDefaultThread");
    cpu.pc = 0xC3000124; cpu.lr = image.entry_point;
    cpu.gpr[3] = coreinit_handle; cpu.gpr[4] = 0;
    cpu.gpr[5] = 0x60000240; cpu.gpr[6] = 0x60000260;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    assert(image.memory.read32(0x60000260, 0) == 0xC30000D8);
    for (uint32_t core = 0; core < 3; ++core) {
        cpu.pc = 0xC30000D8; cpu.lr = image.entry_point; cpu.gpr[3] = core;
        assert(machine.run(1, 1).category == StopCategory::instruction_budget);
        const uint32_t default_thread =
            0x01001000 + core * nwii::runtime::abi::kOsThreadSize;
        assert(cpu.gpr[3] == default_thread);
        if (default_thread == machine.main_thread_address()) {
            assert(image.memory.read32(
                       default_thread + nwii::runtime::abi::kOsThreadTagOffset,
                       0) == nwii::runtime::abi::kOsThreadTag);
            assert(image.memory.read8(
                       default_thread + nwii::runtime::abi::kOsThreadStateOffset,
                       0) == nwii::runtime::abi::kThreadReady);
        } else {
            assert(image.memory.read32(default_thread, 0) == 0);
        }
    }
    cpu.pc = 0xC30000D8; cpu.lr = image.entry_point; cpu.gpr[3] = 3;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC30000B0; cpu.lr = image.entry_point;
    cpu.gpr[3] = 0; cpu.gpr[4] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000B4;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 1);
    cpu.pc = 0xC30000B8;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 1);
    cpu.pc = 0xC30000C4;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0); // PROCUI_STATUS_IN_FOREGROUND
    cpu.pc = 0xC30000C0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC3000110; cpu.gpr[3] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    auto call = [&](uint32_t which, uint32_t r3, uint32_t r4 = 0, uint32_t r5 = 0) {
        cpu.pc = 0xC1000000 + which * 4; cpu.lr = image.entry_point;
        cpu.gpr[3] = r3; cpu.gpr[4] = r4; cpu.gpr[5] = r5;
        const auto stop = machine.run(1, 1);
        assert(stop.category == StopCategory::instruction_budget);
        return cpu.gpr[3];
    };
    auto call_cross_stick = [&](uint32_t which, uint32_t channel, float rotation,
                                float range, float radius,
                                uint32_t out_rotation = 0x60000020,
                                uint32_t out_range = 0x60000024,
                                uint32_t out_radius = 0x60000028) {
        auto& cpu = machine.main_context();
        cpu.pc = 0xC2000000 + which * 4;
        cpu.lr = image.entry_point;
        cpu.gpr[3] = channel;
        cpu.gpr[4] = out_rotation;
        cpu.gpr[5] = out_range;
        cpu.gpr[6] = out_radius;
        cpu.fpr[1][0] = std::bit_cast<uint64_t>(double(rotation));
        cpu.fpr[2][0] = std::bit_cast<uint64_t>(double(range));
        cpu.fpr[3][0] = std::bit_cast<uint64_t>(double(radius));
        return machine.run(1, 1);
    };
    const auto valid_set = call_cross_stick(0, 0, 45.0f, 30.0f, 0.75f);
    assert(valid_set.category == StopCategory::instruction_budget);
    const auto get = call_cross_stick(1, 0, 0, 0, 0);
    assert(get.category == StopCategory::instruction_budget);
    assert(std::bit_cast<float>(image.memory.read32(0x60000020, 0)) == 45.0f);
    assert(std::bit_cast<float>(image.memory.read32(0x60000024, 0)) == 30.0f);
    assert(std::bit_cast<float>(image.memory.read32(0x60000028, 0)) == 0.75f);
    call_cross_stick(0, 0, 15.0f, 91.0f, 0.25f);
    call_cross_stick(1, 0, 0, 0, 0);
    assert(std::bit_cast<float>(image.memory.read32(0x60000020, 0)) == 45.0f);
    const auto available = call(2, abi::kFgHeap, 4);
    const auto head = call(0, abi::kFgHeap, 64, 4);
    call(0, abi::kFgHeap, 64, uint32_t(-4));
    assert(call(2, abi::kFgHeap, 4) == available - 128);
    call(1, abi::kFgHeap, 1);
    assert(call(2, abi::kFgHeap, 4) == available - 64);
    assert(call(0, abi::kFgHeap, 64, 4) == head);
    call(1, abi::kFgHeap, 3);
    assert(call(2, abi::kFgHeap, 4) == available);
    const auto mem2_available = call(3, abi::kMem2Heap, 8);
    const auto entire_mem2 = call(4, abi::kMem2Heap, mem2_available, 8);
    assert(entire_mem2);
    assert(call(3, abi::kMem2Heap, 8) == 0);
    call(5, 0x60000010);
    const auto mutex = image.memory.read32(0x60000010, 0);
    assert(mutex && !(mutex >= abi::kMem2Start && mutex < abi::kMem2End));
    machine.coreinit().free_expanded(abi::kMem2Heap, entire_mem2, 0);

    initialize_cpu(image, machine.main_context());
    StartupSequence startup;
    startup.configure(game, image, machine);
    assert(startup.pending);
    auto stop = startup.run(machine, 4);
    assert(stop.category == StopCategory::instruction_budget);
    assert(stop.instruction_count == 4);
    assert(stop.pc == image.entry_point);
    assert(!startup.completed && startup.pending &&
           startup.phase_name() == std::string_view("module_entry"));
    assert(startup.instructions == 4);
    assert(startup.preinit_completed && startup.preinit_instructions == 4);
    assert(image.memory.read32(0x60000000, 0) == 42);
    assert(image.memory.read32(StartupSequence::kHeapArguments + 4, 0) == abi::kFgHeap);
    assert(startup.run(machine, 2).pc == image.entry_point);
    assert(startup.completed && !startup.pending &&
           startup.module_entry_completed);
    assert(machine.main_context().gpr[3] == 1);
    assert(machine.main_context().gpr[4] == StartupSequence::kStartupArguments);
    assert(image.memory.read32(StartupSequence::kStartupArguments, 0) ==
           StartupSequence::kStartupArguments + 0x100);
    assert(image.memory.read8(StartupSequence::kStartupArguments + 0x100, 0) ==
           'p');
    must_throw([&] { startup.run(machine, 0); });
    cpu.pc = 0xC3000000;
    cpu.lr = image.entry_point;
    cpu.gpr[3] = 0x02001000;
    cpu.gpr[4] = 0x02001010;
    const auto allocator_set = machine.run(1, 1);
    assert(allocator_set.category == StopCategory::instruction_budget);
    assert(wpad_allocator_state() ==
           (WpadAllocatorState{0x02001000, 0x02001010}));
    cpu.pc = 0xC3000004;
    const auto kpad_init = machine.run(1, 1);
    assert(kpad_init.category == StopCategory::instruction_budget);
    assert(kpad_is_initialized());
    cpu.pc = 0xC3000008;
    cpu.gpr[3] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(kpad_dpd_state()[0]);
    cpu.pc = 0xC300000C;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(!kpad_dpd_state()[0]);
    cpu.pc = 0xC3000014;
    cpu.gpr[4] = 5;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(kpad_mpls_state()[0].requested_mode == 5);
    cpu.pc = 0xC300001C;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    const auto write_guest_text = [&](uint32_t address, const char* text) {
        for (uint32_t i = 0; text[i]; ++i)
            image.memory.write8(address + i, static_cast<uint8_t>(text[i]), 0);
        image.memory.write8(address + static_cast<uint32_t>(std::char_traits<char>::length(text)),
                            0, 0);
    };
    cpu.pc = 0xC300009C; cpu.lr = image.entry_point; cpu.gpr[3] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.cafe_runtime().gx2().state().vertex_shader_address == 0);
    cpu.pc = 0xC300009C; cpu.lr = image.entry_point; cpu.gpr[3] = 0x60000A00;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.cafe_runtime().gx2().state().vertex_shader_address ==
           0x60000A00);
    cpu.pc = 0xC30000A0; cpu.lr = image.entry_point; cpu.gpr[3] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.cafe_runtime().gx2().state().pixel_shader_address == 0);
    cpu.pc = 0xC30000A0; cpu.lr = image.entry_point; cpu.gpr[3] = 0x60000A00;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.cafe_runtime().gx2().state().pixel_shader_address ==
           0x60000A00);
    cpu.pc = 0xC30000A4; cpu.lr = image.entry_point;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 3);
    write_guest_text(0x60000E00, "MCP startup probe");
    cpu.pc = 0xC30000A8; cpu.lr = image.entry_point;
    cpu.gpr[3] = 1; cpu.gpr[4] = 0x60000E00;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000AC; cpu.lr = image.entry_point;
    cpu.gpr[3] = 3;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC30000AC; cpu.lr = image.entry_point;
    cpu.gpr[3] = 99;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == static_cast<uint32_t>(-28));
    cpu.pc = 0xC3000100; cpu.lr = image.entry_point;
    cpu.gpr[3] = 3; cpu.gpr[4] = 0x60000E20;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    assert(image.memory.read32(0x60000E20, 0) == 2);
    assert(image.memory.read32(0x60000E28, 0) == 2);
    assert(image.memory.read8(0x60000E30, 0) == 'N');
    assert(image.memory.read8(0x60000E31, 0) == 'T');
    assert(image.memory.read8(0x60000E32, 0) == 'S');
    assert(image.memory.read8(0x60000E33, 0) == 'C');
    image.memory.write32(0x60000E00, 0xFFFFFFFF, 0);
    image.memory.write32(0x60000E04, 0xFFFFFFFF, 0);
    cpu.pc = 0xC30000D0; cpu.lr = image.entry_point;
    cpu.gpr[3] = 1; cpu.gpr[4] = 0x60000E00; cpu.gpr[5] = 0x60000E04;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    assert(image.memory.read32(0x60000E00, 0) == nwii::runtime::abi::kMem1Heap);
    assert(image.memory.read32(0x60000E04, 0) ==
           nwii::runtime::abi::kMem1End - nwii::runtime::abi::kMem1Heap);
    cpu.pc = 0xC30000D0; cpu.gpr[3] = 7;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == static_cast<uint32_t>(-1));
    assert(image.memory.read32(0x60000E00, 0) == 0);
    assert(image.memory.read32(0x60000E04, 0) == 0);
    cpu.pc = 0xC30000D4; cpu.lr = image.entry_point;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000D8; cpu.gpr[3] = 1;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] ==
           0x01001000 + nwii::runtime::abi::kOsThreadSize);
    cpu.pc = 0xC30000D8; cpu.gpr[3] = 3;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC30000DC; cpu.gpr[3] = 2; cpu.gpr[4] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000B0; cpu.lr = image.entry_point;
    cpu.gpr[3] = image.entry_point; cpu.gpr[4] = 0x60000F00;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000B4;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 1);
    cpu.pc = 0xC30000B8;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 1);
    cpu.pc = 0xC30000BC;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC30000C4; cpu.gpr[3] = 1;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC30000C8; cpu.gpr[3] = nwii::runtime::abi::kMem2Heap + 0x1000;
    cpu.gpr[4] = 0x1000;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000C0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC30000B4;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    const auto free_before_gx2 = machine.coreinit().expanded_allocatable(abi::kMem2Heap, 256, 0);
    cpu.pc = 0xC3000050; cpu.lr = image.entry_point; cpu.gpr[3] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    const auto& graphics = machine.cafe_runtime().gx2().state();
    assert(graphics.initialized && graphics.command_buffer_base != 0);
    assert((graphics.command_buffer_base & 255) == 0);
    assert(graphics.command_buffer_size == 0x400000 - 0x1000);
    cpu.pc = 0xC3000054;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(!machine.cafe_runtime().gx2().state().initialized);
    assert(machine.coreinit().expanded_allocatable(abi::kMem2Heap, 256, 0) == free_before_gx2);
    const auto child_block = machine.coreinit().allocate_expanded(abi::kMem2Heap, 0x800000, 256, 0);
    assert(child_block);
    const auto child = machine.coreinit().create_expanded_heap(child_block, 0x800000, 0, 0);
    image.memory.write32(StartupSequence::kHeapArguments + 8, child, 0);
    assert(machine.coreinit().base_heap(1) == child);
    const auto child_free = machine.coreinit().expanded_allocatable(child, 256, 0);
    cpu.pc = 0xC30000E0; cpu.gpr[3] = 0x100;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    const auto default_heap_allocation = cpu.gpr[3];
    assert(default_heap_allocation > child);
    assert(machine.coreinit().expanded_allocatable(child, 256, 0) < child_free);
    cpu.pc = 0xC30000E4; cpu.gpr[3] = default_heap_allocation;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.coreinit().expanded_allocatable(child, 256, 0) == child_free);
    cpu.pc = 0xC30000E8; cpu.gpr[3] = 0x180; cpu.gpr[4] = 256;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    const auto aligned_default_heap_allocation = cpu.gpr[3];
    assert(aligned_default_heap_allocation > child);
    assert((aligned_default_heap_allocation & 255) == 0);
    assert(machine.coreinit().expanded_allocatable(child, 256, 0) < child_free);
    cpu.pc = 0xC30000E4; cpu.gpr[3] = aligned_default_heap_allocation;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.coreinit().expanded_allocatable(child, 256, 0) == child_free);
    cpu.pc = 0xC3000050; cpu.gpr[3] = 0;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.cafe_runtime().gx2().state().command_buffer_base > child);
    // Free the command pool to its owning heap even if loader defaults change.
    image.memory.write32(StartupSequence::kHeapArguments + 8, abi::kMem2Heap, 0);
    cpu.pc = 0xC3000054;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.coreinit().expanded_allocatable(child, 256, 0) == child_free);
    machine.coreinit().destroy_expanded_heap(child, 0);
    machine.coreinit().free_expanded(abi::kMem2Heap, child_block, 0);
    cpu.pc = 0xC3000058;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 4);
    cpu.pc = 0xC300005C;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 1);
    const uint32_t msaa_buffer = 0x60000300;
    const auto setup_msaa_buffer = [&](uint32_t format, uint32_t use) {
        for (uint32_t offset = 0; offset < 0xB0; offset += 4)
            image.memory.write32(msaa_buffer + offset, 0, 0);
        for (const auto& [offset, value] :
             std::initializer_list<std::pair<uint32_t, uint32_t>>{
                 {0, 1}, {4, 1280}, {8, 720}, {0xC, 1}, {0x10, 1},
                 {0x14, format}, {0x18, 1}, {0x1C, use},
                 {0x20, 7372800}, {0x30, 4}, {0x3C, 1280}, {0x7C, 1}})
            image.memory.write32(msaa_buffer + offset, value, 0);
    };
    setup_msaa_buffer(0x1A, 3);
    cpu.pc = 0xC3000060; cpu.gpr[3] = msaa_buffer;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    const uint32_t expected_msaa_size = 159u | (14399u << 10);
    assert(image.memory.read32(msaa_buffer + 0x88, 0) == expected_msaa_size);
    assert(((image.memory.read32(msaa_buffer + 0x8C, 0) >> 18) & 3) == 2);
    setup_msaa_buffer(0x11, 4);
    cpu.pc = 0xC3000064; cpu.gpr[3] = msaa_buffer;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(image.memory.read32(msaa_buffer + 0x90, 0) == expected_msaa_size);
    const auto gx2_call = [&](uint32_t pc, uint32_t a, uint32_t b = 0,
                              uint32_t c = 0, uint32_t d = 0) {
        cpu.pc = pc; cpu.lr = image.entry_point;
        cpu.gpr[3] = a; cpu.gpr[4] = b; cpu.gpr[5] = c; cpu.gpr[6] = d;
        assert(machine.run(1, 1).category == StopCategory::instruction_budget);
        return cpu.gpr[3];
    };
    const uint32_t list_a = 0x60000500, list_b = 0x60000600;
    gx2_call(0xC3000068, list_a, 0x100);
    gx2_call(0xC3000074, 10, 20, 30, 40);
    gx2_call(0xC3000074, 50, 60, 70, 80);
    assert(gx2_call(0xC300006C, list_a) == 8);
    gx2_call(0xC3000068, list_b, 0x100);
    gx2_call(0xC3000070, list_a, 4);
    assert(gx2_call(0xC300006C, list_b) == 4);
    // Rebuilding A must not change the commands already copied into B.
    gx2_call(0xC3000068, list_a, 0x100);
    gx2_call(0xC3000074, 90, 1, 2, 3);
    gx2_call(0xC3000074, 100, 4, 5, 6);
    assert(gx2_call(0xC300006C, list_a) == 8);
    gx2_call(0xC3000070, list_b, 4);
    assert(machine.cafe_runtime().gx2().state().scissor.args[0] == 10);
    gx2_call(0xC3000070, list_a, 4);
    assert(machine.cafe_runtime().gx2().state().scissor.args[0] == 90);
    cpu.pc = 0xC300007C;
    const std::array<uint32_t, 8> polygon_args{1, 0, 0, 1, 2, 2, 1, 0};
    for (uint32_t i = 0; i < polygon_args.size(); i++) cpu.gpr[3 + i] = polygon_args[i];
    image.memory.write32(cpu.gpr[1] + 40, 1, 0);
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    const auto previous_polygon = machine.cafe_runtime().gx2().state().polygon_control.args;
    gx2_call(0xC3000078, 0, 1, 0);
    const auto polygon = machine.cafe_runtime().gx2().state().polygon_control;
    assert(polygon.valid && polygon.args[0] == 0 && polygon.args[1] == 1 && polygon.args[2] == 0);
    for (uint32_t i = 3; i < previous_polygon.size(); i++) assert(polygon.args[i] == previous_polygon[i]);
    cpu.pc = 0xC3000080; cpu.lr = image.entry_point;
    cpu.gpr[3] = 1; cpu.gpr[4] = 1; cpu.gpr[5] = 3;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    const auto depth_control = machine.cafe_runtime().gx2().state().depth_stencil;
    assert(depth_control.valid && depth_control.args[0] == 1 &&
           depth_control.args[1] == 1 && depth_control.args[2] == 3);
    cpu.pc = 0xC3000084; cpu.lr = image.entry_point; cpu.gpr[3] = 0x40;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(machine.cafe_runtime().gx2().state().debug_mode == 0x40);
    write_guest_text(0x60000A00, "shared");
    cpu.pc = 0xC3000088; cpu.lr = image.entry_point;
    cpu.gpr[3] = 0x0005001B; cpu.gpr[4] = 0x10056000;
    cpu.gpr[5] = 0x60000A00; cpu.gpr[6] = 0x60000B00;
    cpu.gpr[7] = 256;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    const std::string shared_title_path = "/vol/storage_mlc01/sys/title/0005001b/10056000/content/shared";
    for (size_t i = 0; i <= shared_title_path.size(); ++i)
        assert(image.memory.read8(0x60000B00 + i, 0) ==
               static_cast<uint8_t>(shared_title_path[i]));
    image.memory.write8(0x60000B00, 0x5A, 0);
    cpu.pc = 0xC3000088; cpu.lr = image.entry_point;
    cpu.gpr[3] = 0x0005001B; cpu.gpr[4] = 0x10056000;
    cpu.gpr[5] = 0x60000A00; cpu.gpr[6] = 0x60000B00; cpu.gpr[7] = 8;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == UINT32_MAX);
    assert(image.memory.read8(0x60000B00, 0) == 0x5A);
    cpu.pc = 0xC300008C; cpu.lr = image.entry_point;
    const uint64_t cafe_clock =
        image.memory.read32(nwii::runtime::abi::kOsSystemInfo, 0) / 4u;
    assert(cafe_clock != 0);
    const uint64_t ticks_per_hour = cafe_clock * 3600ull;
    // OSTime begins at the Cafe epoch (2000-01-01), not at Unix time.
    const uint64_t calendar_test_ticks = ticks_per_hour + cafe_clock - 1;
    cpu.gpr[3] = static_cast<uint32_t>(calendar_test_ticks >> 32);
    cpu.gpr[4] = static_cast<uint32_t>(calendar_test_ticks);
    cpu.gpr[5] = 0x60000C00;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    constexpr std::array<uint32_t, 10> expected_calendar{
        0, 0, 1, 1, 0, 2000, 6, 0, 999, 999};
    for (uint32_t i = 0; i < expected_calendar.size(); ++i)
        assert(image.memory.read32(0x60000C00 + i * 4, 0) ==
               expected_calendar[i]);
    image.memory.write64(0x60000D00, 0x1122334455667788ull, 0);
    cpu.pc = 0xC3000090; cpu.lr = image.entry_point;
    cpu.gpr[3] = 0x60000D00; cpu.gpr[4] = 0x4A0; cpu.gpr[5] = 0xFF;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0xA071F480);  // ACT account not found
    assert(image.memory.read64(0x60000D00, 0) == 0x1122334455667788ull);
    cpu.pc = 0xC3000090; cpu.lr = image.entry_point;
    cpu.gpr[3] = 0; cpu.gpr[4] = 0x4A0; cpu.gpr[5] = 0xFF;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0xC0712C80);  // ACT invalid pointer
    cpu.pc = 0xC3000098; cpu.lr = image.entry_point;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC300002C;
    cpu.gpr[3] = 3;
    cpu.gpr[4] = 2;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC3000024;
    cpu.gpr[3] = 0;
    cpu.gpr[4] = 0x6C;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC3000030;
    cpu.gpr[3] = 3;
    cpu.gpr[4] = 2;
    cpu.gpr[5] = 0x44;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC300002C;
    cpu.gpr[3] = 3;
    cpu.gpr[4] = 2;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0x44);
    cpu.pc = 0xC300002C;
    cpu.gpr[3] = 3;
    cpu.gpr[4] = 3;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC3000030;
    cpu.gpr[3] = 3;
    cpu.gpr[4] = 3;
    cpu.gpr[5] = 1;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC300002C;
    cpu.gpr[3] = 3;
    cpu.gpr[4] = 3;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 1);
    cpu.pc = 0xC3000038;
    cpu.gpr[3] = 6;
    cpu.gpr[4] = 12;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC300003C;
    cpu.gpr[3] = 6;
    cpu.gpr[4] = 12;
    cpu.gpr[5] = 0x00F60200;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    cpu.pc = 0xC3000038;
    cpu.gpr[3] = 6;
    cpu.gpr[4] = 12;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0x00F60200);
    cpu.pc = 0xC3000034;
    cpu.gpr[3] = 0x1234;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0x1234);
    cpu.pc = 0xC3000028;
    cpu.gpr[3] = 0x6000002C;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    assert(image.memory.read32(0x6000002C, 0) == 0x11000000);
    cpu.pc = 0xC3000010;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(kpad_mpls_state()[0].requested_mode == 0);
    cpu.pc = 0xC3000020;
    cpu.gpr[3] = 0;
    cpu.gpr[4] = 0x02001000;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    cpu.pc = 0xC3000020;
    cpu.gpr[3] = 0;
    cpu.gpr[4] = 0x02001010;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0x02001000);
    assert(kpad_connect_callbacks()[0] == 0x02001010);
    cpu.pc = 0xC3000024;
    cpu.gpr[3] = 0;
    cpu.gpr[4] = 2;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    reset_browser_service_state();
    assert(!kpad_is_initialized());
    assert((wpad_allocator_state() == WpadAllocatorState{}));
    assert((kpad_mpls_state() == KpadMplsState{}));
    assert((kpad_connect_callbacks() == KpadConnectCallbacks{}));
    assert(acr_vi_control() == 0);
    assert(acr_vi_address() == 0);
    assert(si_poll_register() == 0);
    // The real PPC getName callback executes, its stack is isolated, outputs
    // follow the Cafe ABI, and duplicate registration is rejected by name.
    const std::string driver_name = "SyntheticController";
    for (size_t i = 0; i <= driver_name.size(); i++)
        image.memory.write8(0x60000080 + i, i == driver_name.size() ? 0 : driver_name[i], 0);
    for (uint32_t i = 0; i < 5; i++)
        image.memory.write32(0x60000100 + i * 4, i == 0 ? 0x02001100 : 0, 0);
    auto register_driver = [&] {
        cpu.pc = 0xC3000040; cpu.lr = image.entry_point;
        cpu.gpr[3] = 7; cpu.gpr[4] = 250; cpu.gpr[5] = 0x60000100; cpu.gpr[6] = 1;
        cpu.gpr[7] = 0x60000140; cpu.gpr[8] = 0x60000144; cpu.gpr[9] = 0x60000148;
        const auto sp = cpu.gpr[1];
        assert(machine.run(1, 1).category == StopCategory::instruction_budget);
        // HLE dispatch costs no PPC instructions, so the first callback
        // instruction consumes this one-instruction budget.
        assert(cpu.pc == 0x02001104);
        assert(machine.run(3, 3).category == StopCategory::instruction_budget);
        assert(cpu.pc == image.entry_point + 4 && cpu.gpr[1] == sp);
        return cpu.gpr[3];
    };
    assert(register_driver() == 0);
    assert(image.memory.read32(0x60000140, 0) == 15);
    assert(image.memory.read32(0x60000148, 0) == 1);
    assert(register_driver() == 0xBAD70005);
    cpu.pc = 0xC3000044; cpu.gpr[3] = 7; cpu.gpr[4] = 1;
    assert(machine.run(1, 1).category == StopCategory::instruction_budget);
    assert(cpu.gpr[3] == 0);
    const auto bad_output = call_cross_stick(1, 0, 0, 0, 0, 0x70000000);
    assert(bad_output.category == StopCategory::guest_fault);
    std::cout << "PASS: export validation, data binding, foreground queries, heap reclamation, system mutexes, cross-stick settings, WPAD/KPAD callbacks and state, Cafe register/BSP services, I/O ordering, and PPC startup sequencing.\n";
}
