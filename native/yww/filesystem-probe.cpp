// Synthetic integration-test fixture; no game code or game data.
#include "browser-files.h"
#include <fstream>

bool woolly_file_source_enabled = false;

extern "C" void filesystem_probe_enable_source() {
    woolly_file_source_enabled = true;
}

extern "C" int filesystem_probe(const char* path) {
    if (!woolly_ensure_title_file(path)) return -2;
    std::ifstream file(path, std::ios::binary);
    if (!file) return -1;
    int checksum = 0;
    char byte;
    while (file.get(byte)) checksum += static_cast<unsigned char>(byte);
    return checksum;
}

extern "C" int filesystem_probe_case(int test_case) {
    switch (test_case) {
        case 0: return filesystem_probe("/yww/title/content/a.bin");
        case 1: return filesystem_probe("/yww/title/meta/meta.xml");
        case 2: return filesystem_probe("/yww/title/content/b.bin");
        case 3: return filesystem_probe("/yww/title/content/missing.bin");
        default: return -3;
    }
}
