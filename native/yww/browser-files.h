#pragma once

#ifdef __EMSCRIPTEN__
#include <emscripten.h>

// C++ global constructors run before the browser mounts its file source.
// Keep this native flag false until the host explicitly enables lazy reads.
extern bool woolly_file_source_enabled;

// Defined once in cafe_filesystem.cpp so every translation unit can call it
// without emitting duplicate JSPI bridge symbols.
extern "C" int woolly_ensure_title_file_async(const char* path);

inline int woolly_ensure_title_file(const char* path) {
    if (!woolly_file_source_enabled) return 1;
    return woolly_ensure_title_file_async(path);
}
#else
inline int woolly_ensure_title_file(const char*) { return 1; }
#endif
