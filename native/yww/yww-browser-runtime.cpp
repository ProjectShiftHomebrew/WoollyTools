#include "nwiiu/analyzer/rpx.h"
#include "runtime/cafe_abi.h"
#include "runtime/execution_image.h"
#include "runtime/machine.h"
#if defined(__EMSCRIPTEN__)
#include "runtime/wwhd_renderer.h"
#include <emscripten.h>
#endif
#include "yww-startup.h"
#include "yww-cafe-services.h"
#if defined(WOOLLY_HAS_NATIVE_BLOCKS)
#include "yww-native-blocks.h"
#endif

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <cstdint>
#include <array>
#include <memory>
#include <map>
#include <sstream>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

#if defined(__EMSCRIPTEN__)
bool woolly_file_source_enabled = false;
EM_JS(void, yww_console_stage, (const char* message), {
    console.info("[YWW C++] " + UTF8ToString(message));
});
#else
static void yww_console_stage(const char*) {}
#endif

namespace nwiiu::analyzer {
namespace {
constexpr std::array<uint32_t, 64> kSha256Round{
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};

constexpr uint32_t rotr(uint32_t value, unsigned bits) {
    return (value >> bits) | (value << (32 - bits));
}

std::array<uint8_t, 32> digest(std::span<const uint8_t> input) {
    std::array<uint32_t, 8> state{
        0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
        0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    std::vector<uint8_t> data(input.begin(), input.end());
    const uint64_t bit_length = static_cast<uint64_t>(data.size()) * 8;
    data.push_back(0x80);
    while (data.size() % 64 != 56) data.push_back(0);
    for (int shift = 56; shift >= 0; shift -= 8)
        data.push_back(static_cast<uint8_t>(bit_length >> shift));

    for (size_t offset = 0; offset < data.size(); offset += 64) {
        uint32_t words[64]{};
        for (unsigned i = 0; i < 16; ++i) {
            const auto j = offset + i * 4;
            words[i] = (uint32_t(data[j]) << 24) |
                       (uint32_t(data[j + 1]) << 16) |
                       (uint32_t(data[j + 2]) << 8) | data[j + 3];
        }
        for (unsigned i = 16; i < 64; ++i) {
            const auto s0 = rotr(words[i - 15], 7) ^ rotr(words[i - 15], 18) ^
                            (words[i - 15] >> 3);
            const auto s1 = rotr(words[i - 2], 17) ^ rotr(words[i - 2], 19) ^
                            (words[i - 2] >> 10);
            words[i] = words[i - 16] + s0 + words[i - 7] + s1;
        }
        auto [a, b, c, d, e, f, g, h] = state;
        for (unsigned i = 0; i < 64; ++i) {
            const auto s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const auto choice = (e & f) ^ (~e & g);
            const auto t1 = h + s1 + choice + kSha256Round[i] + words[i];
            const auto s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const auto majority = (a & b) ^ (a & c) ^ (b & c);
            const auto t2 = s0 + majority;
            h = g; g = f; f = e; e = d + t1;
            d = c; c = b; b = a; a = t1 + t2;
        }
        state[0] += a; state[1] += b; state[2] += c; state[3] += d;
        state[4] += e; state[5] += f; state[6] += g; state[7] += h;
    }
    std::array<uint8_t, 32> result{};
    for (unsigned i = 0; i < 8; ++i)
        for (unsigned j = 0; j < 4; ++j)
            result[i * 4 + j] = static_cast<uint8_t>(state[i] >> (24 - j * 8));
    return result;
}
} // namespace

std::string sha256(std::span<const uint8_t> bytes) {
    constexpr char hex[] = "0123456789abcdef";
    const auto hash = digest(bytes);
    std::string result;
    result.reserve(64);
    for (const auto byte : hash) {
        result.push_back(hex[byte >> 4]);
        result.push_back(hex[byte & 0x0f]);
    }
    return result;
}
} // namespace nwiiu::analyzer

namespace {
using nwiiu::analyzer::RpxImage;
using nwii::runtime::ExecutionImage;
using nwii::runtime::ExecutionStop;
using nwii::runtime::Machine;

std::unique_ptr<RpxImage> game;
std::unique_ptr<ExecutionImage> execution;
std::unique_ptr<Machine> machine;
std::string status_json = R"({"state":"idle"})";
uint32_t cpp_shard_count = 0;
bool executable_staged_by_browser = false;
uint64_t total_instructions = 0;
woolly::yww::StartupSequence startup;
uint32_t cafe_data_bindings = 0;
uint32_t native_blocks_registered = 0;
std::vector<uint32_t> native_relocation_sources;
std::size_t native_shard_cursor = 0;
bool yww_stack_frame_expanded = false;
bool browser_renderer_attached = false;
uint32_t browser_rendered_frames = 0;
#if defined(__EMSCRIPTEN__)
std::unique_ptr<nwii::runtime::WwhdRenderer> renderer;
#endif

std::string json_escape(const std::string& value) {
    std::string out;
    out.reserve(value.size() + 8);
    for (const unsigned char ch : value) {
        switch (ch) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (ch < 0x20) {
                constexpr char hex[] = "0123456789abcdef";
                out += "\\u00";
                out.push_back(hex[ch >> 4]);
                out.push_back(hex[ch & 0x0f]);
            } else {
                out.push_back(static_cast<char>(ch));
            }
        }
    }
    return out;
}

const char* category_name(nwii::runtime::StopCategory category) {
    using nwii::runtime::StopCategory;
    switch (category) {
    case StopCategory::input_error: return "input_error";
    case StopCategory::guest_fault: return "guest_fault";
    case StopCategory::missing_hle: return "missing_hle";
    case StopCategory::instruction_budget: return "instruction_budget";
    case StopCategory::guest_exit: return "guest_exit";
    case StopCategory::deadlock: return "deadlock";
    }
    return "unknown";
}

void set_error(const std::string& message) {
    status_json = "{\"state\":\"error\",\"error\":\"" +
                  json_escape(message) + "\"}";
}

bool apply_yww_stack_frame_expansion(nwii::runtime::GuestMemory& memory) {
    // This startup parser copies 0x443 bytes into an 0x438-byte stack frame.
    // Move its saved registers/LR above the buffer and enlarge the frame by 128.
    struct GuestPatch {
        uint32_t address;
        uint32_t expected;
        uint32_t replacement;
    };
    constexpr GuestPatch patches[] = {
        {0x02BBB21C, 0x9421FBC8, 0x9421FB48}, // stwu r1,-1208(r1)
        {0x02BBB220, 0xBE810408, 0xBE810488}, // save r20-r31
        {0x02BBB230, 0x9001043C, 0x900104BC}, // save LR
        {0x02BBB790, 0xBA810408, 0xBA810488}, // restore r20-r31
        {0x02BBB794, 0x8001043C, 0x800104BC}, // restore LR
        {0x02BBB79C, 0x38210438, 0x382104B8}, // addi r1,r1,1208
    };
    try {
        for (const auto& patch : patches) {
            if (memory.fetch32(patch.address) != patch.expected) return false;
        }
        for (const auto& patch : patches) {
            memory.patch32(patch.address, patch.replacement);
        }
    } catch (...) {
        return false;
    }
    return true;
}

std::string status_hex(uint64_t value) {
    static constexpr char digits[] = "0123456789abcdef";
    char buffer[16];
    size_t cursor = sizeof(buffer);
    do {
        buffer[--cursor] = digits[value & 0x0f];
        value >>= 4;
    } while (value != 0);
    return std::string(buffer + cursor, buffer + sizeof(buffer));
}

void append_status_number(std::string& out, const char* key, uint64_t value) {
    out += ",\"";
    out += key;
    out += "\":";
    char buffer[20];
    size_t cursor = sizeof(buffer);
    do {
        buffer[--cursor] = static_cast<char>('0' + (value % 10));
        value /= 10;
    } while (value != 0);
    out.append(buffer + cursor, buffer + sizeof(buffer));
}

void append_status_hex(std::string& out, const char* key, uint64_t value) {
    out += ",\"";
    out += key;
    out += "\":\"0x";
    out += status_hex(value);
    out += '"';
}

void append_status_bool(std::string& out, const char* key, bool value) {
    out += ",\"";
    out += key;
    out += "\":";
    out += value ? "true" : "false";
}

void set_loaded_status() {
    yww_console_stage("Loaded status: direct string serializer started.");
    std::string out;
    out.reserve(1024);
    out += "{\"state\":\"loaded\",\"sha256\":\"";
    out.append(game->sha256.data(), std::min<size_t>(game->sha256.size(), 64));
    out += '"';
    append_status_hex(out, "entryPoint", execution->entry_point);
    append_status_number(out, "sections", game->sections.size());
    append_status_number(out, "relocations", game->relocations.size());
    append_status_number(out, "imports", execution->imports.size());
    append_status_number(out, "translatedCppShards", cpp_shard_count);
    append_status_number(out, "cafeDataBindings", cafe_data_bindings);
    append_status_number(out, "nativeBlocksRegistered", native_blocks_registered);
    append_status_number(out, "nativeBlocksExecuted",
                        machine->executor().native_dispatch_count());
    append_status_hex(out, "pc", machine->main_context().pc);
    out += ",\"startupPhase\":\"";
    out.append(startup.phase_name());
    out += '"';
    append_status_bool(out, "preinitRequired",
                       static_cast<bool>(startup.preinit_address));
    append_status_bool(out, "preinitCompleted", startup.preinit_completed);
    append_status_number(out, "preinitInstructions", startup.preinit_instructions);
    append_status_bool(out, "moduleEntryRequired", startup.module_entry_required);
    append_status_bool(out, "moduleEntryCompleted", startup.module_entry_completed);
    append_status_number(out, "moduleEntryInstructions",
                         startup.module_entry_instructions);
    append_status_bool(out, "ywwStackFrameExpanded", yww_stack_frame_expanded);
    append_status_bool(out, "browserRendererAttached", browser_renderer_attached);
    append_status_number(out, "browserRenderedFrames", browser_rendered_frames);
    out += '}';
    status_json.swap(out);
    yww_console_stage("Loaded status: direct string serializer completed.");
}

void set_stop_status(const ExecutionStop& stop) {
    std::string out;
    out.reserve(2048);
    out += "{\"state\":\"stopped\",\"category\":\"";
    out += category_name(stop.category);
    out += "\",\"reason\":\"";
    out += json_escape(stop.reason);
    out += '"';
    append_status_hex(out, "pc", stop.pc);
    append_status_hex(out, "lr", stop.lr);
    append_status_hex(out, "entryPoint", execution->entry_point);
    append_status_number(out, "instructions", total_instructions);
    append_status_number(out, "stepInstructions", stop.instruction_count);
    out += ",\"module\":\"";
    out += json_escape(std::string(stop.module));
    out += "\",\"symbol\":\"";
    out += json_escape(std::string(stop.symbol));
    out += '"';
    append_status_hex(out, "faultAddress", stop.fault_address);
    append_status_number(out, "faultWidth", stop.fault_width);
    append_status_number(out, "translatedCppShards", cpp_shard_count);
    append_status_number(out, "nativeBlocksRegistered", native_blocks_registered);
    append_status_number(out, "nativeBlocksExecuted",
                        machine->executor().native_dispatch_count());
    append_status_bool(out, "browserRendererAttached", browser_renderer_attached);
    append_status_number(out, "browserRenderedFrames", browser_rendered_frames);
    const uint32_t active_thread = machine->diagnostic_last_active_thread();
    if (active_thread != 0 && machine->has_thread(active_thread)) {
        const auto& active_cpu = machine->context(active_thread);
        out += ",\"gpr\":[";
        for (size_t index = 0; index < active_cpu.gpr.size(); ++index) {
            if (index != 0) out += ',';
            out += "\"0x";
            out += status_hex(active_cpu.gpr[index]);
            out += '"';
        }
        out += ']';
    }
    append_status_number(
        out, "mainThreadState",
        nwii::runtime::abi::read_u8(
            execution->memory, machine->main_thread_address(),
            nwii::runtime::abi::kOsThreadStateOffset, stop.pc));
    append_status_number(out, "schedulerMainState",
                         machine->diagnostic_main_state());
    append_status_hex(out, "schedulerWaitObject",
                      machine->diagnostic_main_wait_object());
    append_status_number(out, "schedulerAffinity",
                         machine->diagnostic_main_affinity());
    append_status_number(out, "schedulerPinnedCore",
                         machine->diagnostic_main_pinned_core());
    append_status_number(out, "schedulerSlot",
                         machine->diagnostic_scheduler_slot());
    append_status_number(out, "schedulerThreadCount",
                         machine->diagnostic_thread_count());
    append_status_hex(out, "schedulerCurrentThread",
                      machine->diagnostic_current_thread());
    append_status_hex(out, "schedulerLastActiveThread",
                      machine->diagnostic_last_active_thread());
    append_status_number(out, "schedulerLastSliceCategory",
                         machine->diagnostic_last_slice_category());
    append_status_number(out, "schedulerLastSliceDelta",
                         machine->diagnostic_last_slice_delta());
    append_status_hex(out, "schedulerLastSlicePc",
                      machine->diagnostic_last_slice_pc());
    append_status_number(out, "schedulerRunEntries",
                         machine->diagnostic_run_entry_count());
    append_status_bool(out, "stopPcHasHleHandler",
                       machine->executor().has_hle_handler(stop.pc));
    out += ",\"pcHistory\":[";
    for (size_t i = 0; i < stop.history_size; ++i) {
        if (i != 0) out += ',';
        out += "\"0x";
        out += status_hex(stop.history[i]);
        out += '"';
    }
    out += "],\"hleTrace\":[";
    for (size_t i = 0; i < stop.hle_call_count; ++i) {
        if (i != 0) out += ',';
        const auto& call = stop.hle_calls[i];
        out += "{\"address\":\"0x";
        out += status_hex(call.address);
        out += "\",\"module\":\"";
        out += json_escape(std::string(call.module));
        out += "\",\"symbol\":\"";
        out += json_escape(std::string(call.symbol));
        out += "\",\"returned\":";
        out += call.returned ? "true" : "false";
        out += '}';
    }
    out += "],\"startupPhase\":\"";
    out.append(startup.phase_name());
    out += '"';
    append_status_bool(out, "preinitCompleted", startup.preinit_completed);
    append_status_number(out, "preinitInstructions", startup.preinit_instructions);
    append_status_bool(out, "moduleEntryRequired", startup.module_entry_required);
    append_status_bool(out, "moduleEntryCompleted", startup.module_entry_completed);
    append_status_number(out, "moduleEntryInstructions",
                         startup.module_entry_instructions);
    append_status_number(out, "startupInstructions", startup.instructions);
    if (stop.raw_instruction) {
        append_status_hex(out, "rawInstruction", *stop.raw_instruction);
    }
    out += '}';
    status_json.swap(out);
}
} // namespace

extern "C" {

void yww_mark_executable_staged() {
    executable_staged_by_browser = true;
}

int yww_load_executable(const uint8_t* bytes, uint32_t length,
                        uint32_t translated_cpp_shards,
                        uint32_t rpx_input) {
#if defined(__EMSCRIPTEN__)
    renderer.reset();
#endif
    machine.reset();
    execution.reset();
    game.reset();
    cpp_shard_count = translated_cpp_shards;
    total_instructions = 0;
    startup = {};
    cafe_data_bindings = 0;
    native_blocks_registered = 0;
    native_relocation_sources.clear();
    native_shard_cursor = 0;
    yww_stack_frame_expanded = false;
    browser_renderer_attached = false;
    browser_rendered_frames = 0;
    woolly::yww::reset_browser_service_state();
    const bool staged_by_browser = executable_staged_by_browser;
    executable_staged_by_browser = false;
    try {
        if (bytes == nullptr || length == 0) {
            throw std::invalid_argument("The selected executable is empty.");
        }
        const std::filesystem::path executable_path{
            rpx_input ? "/yww-input.rpx" : "/yww-input.elf"};
        if (staged_by_browser) {
            yww_console_stage("Using executable bytes staged in browser WASM memory.");
        } else {
            yww_console_stage("Staging executable bytes through the C++ filesystem.");
            std::ofstream output(executable_path, std::ios::binary | std::ios::trunc);
            if (!output) {
                throw std::runtime_error("Could not create the temporary WASM input file.");
            }
            output.write(reinterpret_cast<const char*>(bytes),
                         static_cast<std::streamsize>(length));
            output.close();
            if (!output) {
                throw std::runtime_error("Could not stage the executable in WASM memory.");
            }
        }

        yww_console_stage("Parsing RPX sections and relocations.");
        if (staged_by_browser) {
            game = std::make_unique<RpxImage>(nwiiu::analyzer::load_rpx(
                std::span<const uint8_t>(bytes, length),
                nwiiu::analyzer::kAnyTitle));
        } else {
            game = std::make_unique<RpxImage>(nwiiu::analyzer::load_rpx(
                executable_path, nwiiu::analyzer::kAnyTitle));
        }
        yww_console_stage("RPX parsing complete.");
        yww_console_stage("Binding Wii U data exports.");
        cafe_data_bindings = woolly::yww::bind_cafe_data_exports(*game);
        yww_console_stage("Building guest execution image.");
        execution = std::make_unique<ExecutionImage>(
            nwii::runtime::make_execution_image(*game));
        yww_console_stage("Guest memory image ready.");
        yww_stack_frame_expanded =
            apply_yww_stack_frame_expansion(execution->memory);
        yww_console_stage("Guest stack setup complete.");
        std::filesystem::create_directories("/yww/title");
        std::filesystem::create_directories("/yww/save");
        yww_console_stage("Creating Wii U machine.");
        try {
            machine = std::make_unique<Machine>(
                *execution, "/yww/title", std::filesystem::path("/yww/save"),
                std::nullopt,
                std::map<uint32_t, std::string>{});
        } catch (const std::exception& error) {
            yww_console_stage(error.what());
            throw;
        }
        yww_console_stage("Registering Wii U browser services.");
        woolly::yww::register_browser_services(*machine, *execution, *game);
        yww_console_stage("Wii U browser services ready.");
#if defined(WOOLLY_HAS_NATIVE_BLOCKS)
        yww_console_stage("Collecting relocation addresses.");
        native_relocation_sources.clear();
        native_relocation_sources.reserve(game->relocations.size());
        for (const auto& relocation : game->relocations) {
            native_relocation_sources.push_back(relocation.source_address);
        }
        std::sort(native_relocation_sources.begin(),
                  native_relocation_sources.end());
        native_relocation_sources.erase(
            std::unique(native_relocation_sources.begin(),
                        native_relocation_sources.end()),
            native_relocation_sources.end());
        native_shard_cursor = 0;
        yww_console_stage("Relocation addresses ready.");
#endif
        yww_console_stage("Configuring RPX startup.");
        startup.configure(*game, *execution, *machine, rpx_input != 0);
        for (const auto& [address, target] : execution->imports) {
            const bool file_init =
                target.module == "coreinit" && target.symbol == "FSInit";
            const bool add_file_client =
                target.module == "coreinit" && target.symbol == "FSAddClient";
            const bool save_init =
                target.module == "nn_save" && target.symbol == "SAVEInit";
            if (!file_init && !add_file_client && !save_init)
                continue;
            if (machine->executor().has_hle_handler(address)) continue;
            machine->executor().register_hle(address,
                [runtime = machine.get(), save_init, add_file_client](
                    nwii::runtime::CPUContext& cpu,
                    nwii::runtime::GuestMemory&) {
                    if (add_file_client) {
                        cpu.gpr[3] = runtime->filesystem().add_client(
                            static_cast<uint32_t>(cpu.gpr[3]),
                            static_cast<uint32_t>(cpu.gpr[4]));
                    } else if (save_init) {
                        runtime->filesystem().initialize_save();
                        cpu.gpr[3] = 0;
                    } else {
                        runtime->filesystem().initialize();
                        cpu.gpr[3] = 0;
                    }
                    return nwii::runtime::HleAction::return_to_lr;
                });
            yww_console_stage(save_init
                ? "Installed the browser SAVEInit fallback."
                : add_file_client
                    ? "Installed the browser FSAddClient fallback."
                    : "Installed the browser FSInit fallback.");
        }
        yww_console_stage("RPX startup configured.");
#if defined(__EMSCRIPTEN__)
        yww_console_stage("Creating browser renderer.");
        renderer = std::make_unique<nwii::runtime::WwhdRenderer>(
            *execution, machine->cafe_runtime());
        browser_renderer_attached = true;
        yww_console_stage("Browser renderer attached.");
#endif
        yww_console_stage("Recording loaded executable status.");
        set_loaded_status();
        yww_console_stage("Loaded executable status recorded.");
        return 1;
    } catch (const std::exception& error) {
        set_error(error.what());
#if defined(__EMSCRIPTEN__)
        renderer.reset();
#endif
        machine.reset();
        execution.reset();
        game.reset();
        return 0;
    } catch (...) {
        set_error("Unknown error while loading the Wii U executable.");
#if defined(__EMSCRIPTEN__)
        renderer.reset();
#endif
        machine.reset();
        execution.reset();
        game.reset();
        return 0;
    }
}

uint32_t yww_native_shard_count() {
#if defined(WOOLLY_HAS_NATIVE_BLOCKS)
    return static_cast<uint32_t>(register_yww_native_shard_count());
#else
    return 0;
#endif
}

uint32_t yww_register_native_block_batch(uint32_t max_shards) {
    if (!machine) return 0;
#if defined(WOOLLY_HAS_NATIVE_BLOCKS)
    const std::size_t total = register_yww_native_shard_count();
    const std::size_t batch_size = std::max<std::size_t>(1, max_shards);
    const std::size_t end = std::min(total, native_shard_cursor + batch_size);
    for (; native_shard_cursor < end; ++native_shard_cursor) {
        native_blocks_registered += static_cast<uint32_t>(
            register_yww_native_shard(
                machine->executor(), native_relocation_sources,
                native_shard_cursor));
    }
    if (native_shard_cursor == total) set_loaded_status();
#else
    (void)max_shards;
#endif
    return static_cast<uint32_t>(native_shard_cursor);
}

int yww_run(uint32_t instruction_budget) {
#if defined(__EMSCRIPTEN__)
    static uint32_t debug_run_calls = 0;
    const uint32_t debug_run_call = ++debug_run_calls;
    if (debug_run_call <= 6) {
        EM_ASM({ console.info("[YWW run] entered " + $0); }, debug_run_call);
    }
#endif
    if (!machine) {
        set_error("Load a game executable before running the CPU.");
        return 0;
    }
    try {
#if defined(__EMSCRIPTEN__)
        if (renderer) {
            if (debug_run_call <= 6) {
                EM_ASM({ console.info("[YWW run] before renderer pump " + $0); },
                       debug_run_call);
            }
            renderer->pump_events();
            if (debug_run_call <= 6) {
                EM_ASM({ console.info("[YWW run] after renderer pump " + $0); },
                       debug_run_call);
            }
        }
#endif
        machine->executor().set_trace_enabled(true);
#if defined(__EMSCRIPTEN__)
        if (debug_run_call <= 6) {
            EM_ASM({ console.info("[YWW run] before startup sequence " + $0); },
                   debug_run_call);
        }
#endif
        const auto stop = startup.run(*machine, instruction_budget);
#if defined(__EMSCRIPTEN__)
        if (debug_run_call <= 6) {
            EM_ASM({ console.info("[YWW run] after startup sequence " + $0); },
                   debug_run_call);
        }
        browser_rendered_frames =
            renderer ? renderer->rendered_frames() : 0;
#endif
        total_instructions += stop.instruction_count;
        set_stop_status(stop);
        return 1;
    } catch (const std::exception& error) {
        set_error(error.what());
        return 0;
    } catch (...) {
        set_error("Unknown error while executing guest code.");
        return 0;
    }
}

int yww_webgl_smoke_test() {
#if defined(__EMSCRIPTEN__)
    if (!renderer) {
        return 0;
    }
    try {
        return renderer->webgl_smoke_test() ? 1 : 0;
    } catch (const std::exception& error) {
        set_error(error.what());
        return 0;
    } catch (...) {
        set_error("Unknown WebGL2 renderer smoke-test failure.");
        return 0;
    }
#else
    return 0;
#endif
}

const char* yww_get_status_json() {
    return status_json.c_str();
}

uint32_t yww_debug_read32(uint32_t address) {
    if (!execution) return 0xFFFFFFFFu;
    try {
        return execution->memory.read32(address, execution->entry_point);
    } catch (...) {
        return 0xFFFFFFFFu;
    }
}

uint32_t yww_debug_init_user() {
    if (!game || !execution) return 0xFFFFFFFFu;
    try {
        const auto address =
            woolly::yww::find_function_export(*game, *execution, "__init_user");
        return address.value_or(0xFFFFFFFFu);
    } catch (...) {
        return 0xFFFFFFFFu;
    }
}

uint32_t yww_debug_init_table_address() {
    if (!game) return 0xFFFFFFFFu;
    for (const auto& section : game->sections) {
        const bool startup_table =
            section.type == 14 ||
            section.name.find("init_array") != std::string::npos ||
            section.name.find("preinit_array") != std::string::npos ||
            section.name.find("ctors") != std::string::npos;
        if (startup_table) return section.address;
    }
    return 0xFFFFFFFFu;
}

uint32_t yww_debug_init_table_size() {
    if (!game) return 0;
    for (const auto& section : game->sections) {
        const bool startup_table =
            section.type == 14 ||
            section.name.find("init_array") != std::string::npos ||
            section.name.find("preinit_array") != std::string::npos ||
            section.name.find("ctors") != std::string::npos;
        if (startup_table) return section.decompressed_size;
    }
    return 0;
}

const char* yww_debug_sections_json() {
    static std::string result;
    if (!game) {
        result = "[]";
        return result.c_str();
    }

    std::ostringstream out;
    out << '[';
    bool first = true;
    for (const auto& section : game->sections) {
        if (!first) out << ',';
        first = false;
        out << "{\"name\":\"";
        for (const unsigned char character : section.name) {
            if (character == '"' || character == '\\') out << '\\';
            if (character >= 0x20) out << static_cast<char>(character);
        }
        out << "\",\"type\":" << section.type
            << ",\"flags\":" << section.flags
            << ",\"address\":\"0x" << std::hex << section.address << std::dec
            << "\",\"size\":" << section.decompressed_size << '}';
    }
    out << ']';
    result = out.str();
    return result.c_str();
}

const char* yww_get_thread_dump() {
    static std::string thread_dump;
    if (!machine) {
        thread_dump = "No guest machine is loaded.\n";
        return thread_dump.c_str();
    }
    std::ostringstream output;
    machine->dump_threads(output);
    thread_dump = output.str();
    return thread_dump.c_str();
}

const char* yww_get_hle_trace() {
    static std::string hle_dump;
    if (!machine) {
        hle_dump = "No guest machine is loaded.\n";
        return hle_dump.c_str();
    }
    nwii::runtime::ExecutionStop snapshot;
    machine->executor().snapshot_trace(snapshot, 0);
    std::ostringstream output;
    for (size_t i = 0; i < snapshot.hle_call_count; ++i) {
        const auto& call = snapshot.hle_calls[i];
        output << "HLE address=0x" << std::hex << call.address
               << " thread=0x" << call.thread_id << " "
               << call.module << ":" << call.symbol
               << " returned=" << (call.returned ? "yes" : "no") << '\n';
    }
    hle_dump = output.str();
    return hle_dump.c_str();
}

void yww_set_vpad_buttons(uint32_t buttons) {
    if (machine) machine->cafe_runtime().set_vpad_buttons(buttons);
}

void yww_set_ignore_noncritical_hle(uint32_t enabled) {
    if (machine) machine->executor().set_ignore_noncritical_hle(enabled != 0);
}

void yww_enable_file_source() {
#if defined(__EMSCRIPTEN__)
    ::woolly_file_source_enabled = true;
#endif
}

void yww_reset() {
#if defined(__EMSCRIPTEN__)
    ::woolly_file_source_enabled = false;
    renderer.reset();
#endif
    machine.reset();
    execution.reset();
    game.reset();
    cpp_shard_count = 0;
    total_instructions = 0;
    startup = {};
    cafe_data_bindings = 0;
    native_blocks_registered = 0;
    native_relocation_sources.clear();
    native_shard_cursor = 0;
    executable_staged_by_browser = false;
    browser_renderer_attached = false;
    browser_rendered_frames = 0;
    woolly::yww::reset_browser_service_state();
    status_json = R"({"state":"idle"})";
}

} // extern "C"
