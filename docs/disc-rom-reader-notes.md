# Disc and ROM reader notes

## Switch Toolbox source comparison

This comparison was made against `attached_assets/Switch-Toolbox-master_*.zip`.

- **GameCube ISO/GCM:** The supplied source archive has no GameCube disc-image or ISO filesystem reader. It includes GameCube texture decoding and import tools, which are separate operations.
- **NCSD:** Switch Toolbox recognizes `NCSD` at `0x100`, reads the little-endian media-unit header, and opens only partition 0 as `GameData.cxi`. Other partition names are known, but the loader does not expose their contents. Its archive interface is read-only.
- **NCCH:** Switch Toolbox recognizes `NCCH` at `0x100`, reads its RomFS offset and size in `0x200`-byte media units, then opens that region as RomFS. It does not inspect the NCCH crypto flags or request a key before passing bytes to the RomFS reader.
- **RomFS:** Switch Toolbox recognizes the `IVFC` signature and traverses level-3 directory and file metadata. File reads seek to the stored data offsets. The archive interface is read-only; the source does not provide decryption, integrity verification, or a writer.

## WoollyTools behavior

- **GameCube ISO/GCM:** The local reader parses the big-endian FST and returns read-only file entries with their original relative paths. It checks the declared FST, entry count, name table, directory indexes, and each file range. It supports Shift-JIS names and rejects unsafe path components. The current workbench still limits each input file to 512 MiB.
- **3DS NCSD:** The reader validates the declared image size, all eight media-unit partition ranges, and partition overlap. It lists partition metadata and follows partition 0 only when it contains a valid NCCH.
- **3DS NCCH:** Metadata is read from the NCCH header. Only an NCCH explicitly marked no-crypto is eligible for ExeFS or RomFS access. Encrypted NCCH input fails with a clear message; no key is bundled, requested, or bypassed.
- **ExeFS:** The reader validates the plaintext 0x200-byte header and all ten fixed file-table slots before listing files. It preserves exact ASCII names as top-level paths, checks data bounds and overlap, rejects unsafe/duplicate names and malformed empty slots, and exposes bytes read-only.
- **RomFS:** Standalone IVFC RomFS and RomFS embedded in an eligible NCCH are listed read-only. The reader bounds-checks level-3 metadata and file-data ranges, limits tables and record counts, detects cyclic metadata chains, validates UTF-16 paths, and preserves directory structure.
- **Excluded:** NCCH decryption, unencrypted interpretation of encrypted content, non-primary NCSD partition extraction, and GameCube disc-image editing are not implemented. Switch Toolbox's lack of a GameCube ISO reader means no GameCube behavior could be compared beyond its separate texture tools.

Synthetic tests cover valid GameCube and 3DS headers, Shift-JIS and nested paths, malformed and oversized tables, out-of-range data, unsafe ExeFS names and section ranges, encrypted NCCH refusal, unsupported NCSD content, directory cycles, and non-mutating read-only inspection. No commercial game image or key was used.
