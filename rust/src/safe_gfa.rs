use std::borrow::Cow;
use std::collections::HashSet;

/// Validate table ranges and normalize the meaningless offsets of empty files.
/// gfarch subtracts the GFCP base even for zero-length entries; some shipped
/// archives give those entries offsets below that base, which otherwise panic.
pub fn prepare(input: &[u8]) -> Result<Cow<'_, [u8]>, String> {
    if input.len() < 0x30 || &input[..4] != b"GFAC" {
        return Err("Invalid or truncated GFAC header".into());
    }
    let word =
        |offset: usize| u32::from_le_bytes(input[offset..offset + 4].try_into().unwrap()) as usize;
    let count = word(0x2c);
    let base = word(0x14);
    let end = count
        .checked_mul(16)
        .and_then(|size| size.checked_add(0x30))
        .ok_or("GFA file-table size overflow")?;
    if end > input.len() || base > input.len() || base < end {
        return Err("GFA file table or payload offset is out of bounds".into());
    }
    let mut result = Cow::Borrowed(input);
    for index in 0..count {
        let record = 0x30 + index * 16;
        let name = word(record + 4) & 0x00ff_ffff;
        let size = word(record + 8);
        let offset = word(record + 12);
        if name >= base || !input[name..base].contains(&0) {
            return Err(format!("GFA entry {index} has an invalid filename offset"));
        }
        if offset < base {
            if size != 0 {
                return Err(format!(
                    "GFA entry {index} has nonempty data before the payload base"
                ));
            }
            result.to_mut()[record + 12..record + 16].copy_from_slice(&(base as u32).to_le_bytes());
        }
    }
    Ok(result)
}

pub fn extract(input: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let prepared = prepare(input)?;
    let mut entries = gfarch::extract(&prepared).map_err(|error| error.to_string())?;
    let mut output = Vec::new();
    let mut visited = HashSet::new();
    let mut names = HashSet::new();
    if !entries.is_empty() {
        walk(
            input,
            &mut entries,
            0,
            "",
            0,
            &mut visited,
            &mut names,
            &mut output,
        )?;
    }
    if visited.len() != entries.len() {
        return Err(
            "GFA contains unreachable directory-table entries; refusing to drop them".into(),
        );
    }
    Ok(output)
}

fn walk(
    input: &[u8],
    entries: &mut [(String, Vec<u8>)],
    start: usize,
    parent: &str,
    depth: usize,
    visited: &mut HashSet<usize>,
    names: &mut HashSet<String>,
    output: &mut Vec<(String, Vec<u8>)>,
) -> Result<(), String> {
    if depth > 128 {
        return Err("GFA directory nesting exceeds 128 levels".into());
    }
    for index in start..entries.len() {
        if !visited.insert(index) {
            return Err(format!("GFA directory table revisits entry {index}"));
        }
        let record = 0x30 + index * 16;
        let flags = input[record + 7];
        if flags & !0x81 != 0 {
            return Err(format!(
                "GFA entry {index} has unsupported flags 0x{flags:02x}"
            ));
        }
        let name = entries[index].0.replace('\\', "/");
        if name.is_empty()
            || name.starts_with('/')
            || name.split('/').any(|part| part == ".." || part == ".")
        {
            return Err(format!("Unsafe GFA entry path: {name}"));
        }
        let name = if parent.is_empty() {
            name
        } else {
            format!("{parent}/{name}")
        };
        if flags & 1 != 0 {
            let offset =
                u32::from_le_bytes(input[record + 12..record + 16].try_into().unwrap()) as usize;
            if offset < 0x30 || (offset - 0x30) % 16 != 0 || (offset - 0x30) / 16 >= entries.len() {
                return Err(format!(
                    "GFA directory {name} has an invalid child-table pointer"
                ));
            }
            walk(
                input,
                entries,
                (offset - 0x30) / 16,
                &name,
                depth + 1,
                visited,
                names,
                output,
            )?;
        } else {
            if !names.insert(name.clone()) {
                return Err(format!("Duplicate GFA output path: {name}"));
            }
            output.push((name, std::mem::take(&mut entries[index].1)));
        }
        if flags & 0x80 != 0 {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::prepare;
    fn fixture(size: u32) -> Vec<u8> {
        let mut data = vec![0; 96];
        data[..4].copy_from_slice(b"GFAC");
        data[44..48].copy_from_slice(&1u32.to_le_bytes());
        data[20..24].copy_from_slice(&80u32.to_le_bytes());
        data[52..56].copy_from_slice(&64u32.to_le_bytes());
        data[56..60].copy_from_slice(&size.to_le_bytes());
        data[60..64].copy_from_slice(&12u32.to_le_bytes());
        data
    }
    #[test]
    fn empty_offsets_are_normalized_without_modifying_input() {
        let source = fixture(0);
        let prepared = prepare(&source).unwrap();
        assert_eq!(u32::from_le_bytes(prepared[60..64].try_into().unwrap()), 80);
        assert_eq!(u32::from_le_bytes(source[60..64].try_into().unwrap()), 12);
    }
    #[test]
    fn tree_layout_round_trips_nested_folders() {
        let files = vec![
            ("b/x.txt".to_string(), b"xx".to_vec()),
            ("root.txt".to_string(), b"r".to_vec()),
            ("a/deep/z.bin".to_string(), b"zzz".to_vec()),
            ("a/y.txt".to_string(), b"y".to_vec()),
            ("b/deep/x.txt".to_string(), b"same basename".to_vec()),
        ];
        let rows = super::tree_layout(&files).unwrap();
        let flat: Vec<(String, Vec<u8>)> = rows
            .iter()
            .map(|row| (row.0.clone(), row.1.clone()))
            .collect();
        let names: Vec<&str> = flat.iter().map(|row| row.0.as_str()).collect();
        assert_eq!(
            names,
            vec!["a", "b", "root.txt", "deep", "y.txt", "z.bin", "deep", "x.txt", "x.txt"]
        );
        let mut archive = gfarch::pack_from_files(
            &flat,
            gfarch::Version::V3_1,
            gfarch::CompressionType::None,
            gfarch::GFCPOffset::Custom(0x200),
            gfarch::Alignment::Custom(0x80),
        );
        super::apply_tree_flags(&mut archive, &rows);
        let mut extracted = super::extract(&archive).unwrap();
        extracted.sort();
        let mut expected = files.clone();
        expected.sort();
        assert_eq!(extracted, expected);
        assert!(super::tree_layout(&[("a".into(), vec![]), ("a/b".into(), vec![])]).is_err());
    }
    #[test]
    fn rebuilt_yww_data_gfa_has_the_original_directory_table() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../generated-artifacts/yww-extracted/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/data.gfa");
        let Ok(original) = std::fs::read(path) else {
            return;
        };
        let files = super::extract(&original).unwrap();
        let rows = super::tree_layout(&files).unwrap();
        let flat: Vec<(String, Vec<u8>)> = rows
            .iter()
            .map(|row| (row.0.clone(), row.1.clone()))
            .collect();
        let mut rebuilt = gfarch::pack_from_files(
            &flat,
            gfarch::Version::V3_1,
            gfarch::CompressionType::None,
            gfarch::GFCPOffset::Custom(0x8000),
            gfarch::Alignment::Custom(0x2000),
        );
        super::apply_tree_flags(&mut rebuilt, &rows);
        let count = u32::from_le_bytes(original[0x2c..0x30].try_into().unwrap()) as usize;
        assert_eq!(rows.len(), count);
        // Hash, name/flags, size and offset of every record match the shipped table.
        for index in 0..count {
            let record = 0x30 + index * 16;
            assert_eq!(
                &rebuilt[record..record + 16],
                &original[record..record + 16],
                "table record {index} ({})",
                rows[index].0
            );
        }
        let names_end =
            u32::from_le_bytes(original[0x10..0x14].try_into().unwrap()) as usize + 0x2c;
        assert_eq!(&rebuilt[0x30..names_end], &original[0x30..names_end]);
    }
    #[test]
    fn nonempty_invalid_offsets_are_rejected() {
        assert!(prepare(&fixture(4)).is_err());
    }
    #[test]
    fn directory_entries_restore_paths_instead_of_overwriting_names() {
        let mut data = vec![0; 132];
        data[..4].copy_from_slice(b"GFAC");
        data[44..48].copy_from_slice(&2u32.to_le_bytes());
        data[20..24].copy_from_slice(&128u32.to_le_bytes());
        data[52..56].copy_from_slice(&(0x81000000u32 | 80).to_le_bytes());
        data[60..64].copy_from_slice(&64u32.to_le_bytes());
        data[68..72].copy_from_slice(&(0x80000000u32 | 88).to_le_bytes());
        data[72..76].copy_from_slice(&4u32.to_le_bytes());
        data[76..80].copy_from_slice(&128u32.to_le_bytes());
        data[80..87].copy_from_slice(b"parent\0");
        data[88..97].copy_from_slice(b"leaf.txt\0");
        data[128..].copy_from_slice(b"abcd");
        let entries = super::extract(&data).unwrap();
        assert_eq!(entries, vec![("parent/leaf.txt".into(), b"abcd".to_vec())]);
    }

    #[test]
    fn malformed_directory_flags_pointers_and_unreachable_records_are_rejected() {
        let files = vec![("folder/file.bin".to_string(), b"data".to_vec())];
        let rows = super::tree_layout(&files).unwrap();
        let flat: Vec<(String, Vec<u8>)> = rows
            .iter()
            .map(|row| (row.0.clone(), row.1.clone()))
            .collect();
        let mut valid = gfarch::pack_from_files(
            &flat,
            gfarch::Version::V3_1,
            gfarch::CompressionType::None,
            gfarch::GFCPOffset::Custom(0x200),
            gfarch::Alignment::Custom(0x10),
        );
        super::apply_tree_flags(&mut valid, &rows);

        let mut bad_flags = valid.clone();
        bad_flags[0x30 + 7] |= 0x40;
        assert!(super::extract(&bad_flags)
            .unwrap_err()
            .contains("unsupported flags"));

        let mut bad_pointer = valid.clone();
        bad_pointer[0x30 + 12..0x30 + 16].copy_from_slice(&0x30u32.to_le_bytes());
        assert!(super::extract(&bad_pointer)
            .unwrap_err()
            .contains("revisits entry"));

        let flat_files = vec![
            ("first.bin".to_string(), vec![1]),
            ("second.bin".to_string(), vec![2]),
        ];
        let mut unreachable = gfarch::pack_from_files(
            &flat_files,
            gfarch::Version::V3_1,
            gfarch::CompressionType::None,
            gfarch::GFCPOffset::Custom(0x200),
            gfarch::Alignment::Custom(0x10),
        );
        unreachable[0x30 + 7] |= 0x80;
        assert!(super::extract(&unreachable)
            .unwrap_err()
            .contains("unreachable directory-table entries"));
    }
}

/// Lay out slash-separated paths as GfArch directory tables, matching the
/// shipped Yoshi's Woolly World layout: every directory's children form one
/// contiguous block (subdirectories first, then files, each sorted
/// case-insensitively by uppercase ASCII, as the shipped tables are), the last entry of a block carries flag 0x80, a
/// directory entry carries flag 0x01 and points at its child block, and child
/// blocks are placed depth-first right after their parent's block.
/// Returns (basename, data, is_directory, child_block_index, ends_block) rows.
pub fn tree_layout(
    files: &[(String, Vec<u8>)],
) -> Result<Vec<(String, Vec<u8>, bool, usize, bool)>, String> {
    #[derive(Default)]
    struct Dir {
        dirs: Vec<(String, Dir)>,
        files: Vec<(String, usize)>,
    }
    let mut root = Dir::default();
    let mut seen = HashSet::new();
    for (index, (path, _)) in files.iter().enumerate() {
        let path = path.replace('\\', "/");
        let parts: Vec<&str> = path.split('/').collect();
        if parts
            .iter()
            .any(|part| part.is_empty() || *part == "." || *part == "..")
        {
            return Err(format!("Unsafe GFA path: {path}"));
        }
        if !seen.insert(path.to_lowercase()) {
            return Err(format!("Duplicate GFA path: {path}"));
        }
        let mut dir = &mut root;
        for part in &parts[..parts.len() - 1] {
            if dir
                .files
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case(part))
            {
                return Err(format!("GFA path {path} uses a file name as a folder"));
            }
            let position = match dir.dirs.iter().position(|(name, _)| name == part) {
                Some(position) => position,
                None => {
                    dir.dirs.push((part.to_string(), Dir::default()));
                    dir.dirs.len() - 1
                }
            };
            dir = &mut dir.dirs[position].1;
        }
        let leaf = parts[parts.len() - 1];
        if dir
            .dirs
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case(leaf))
        {
            return Err(format!("GFA path {path} uses a folder name as a file"));
        }
        dir.files.push((leaf.to_string(), index));
    }
    fn sort(dir: &mut Dir) {
        dir.dirs
            .sort_by(|a, b| a.0.to_ascii_uppercase().cmp(&b.0.to_ascii_uppercase()));
        dir.files
            .sort_by(|a, b| a.0.to_ascii_uppercase().cmp(&b.0.to_ascii_uppercase()));
        for (_, child) in dir.dirs.iter_mut() {
            sort(child);
        }
    }
    sort(&mut root);
    let mut rows: Vec<(String, Vec<u8>, bool, usize, bool)> = Vec::new();
    fn place(
        dir: &Dir,
        files: &[(String, Vec<u8>)],
        rows: &mut Vec<(String, Vec<u8>, bool, usize, bool)>,
    ) {
        let start = rows.len();
        let count = dir.dirs.len() + dir.files.len();
        for (name, _) in &dir.dirs {
            rows.push((name.clone(), Vec::new(), true, 0, false));
        }
        for (name, index) in &dir.files {
            rows.push((name.clone(), files[*index].1.clone(), false, 0, false));
        }
        if count > 0 {
            rows[start + count - 1].4 = true;
        }
        for (offset, (_, child)) in dir.dirs.iter().enumerate() {
            rows[start + offset].3 = rows.len();
            place(child, files, rows);
        }
    }
    place(&root, files, &mut rows);
    Ok(rows)
}

/// Patch a flat-packed archive's table into directory records (see `tree_layout`).
pub fn apply_tree_flags(archive: &mut [u8], rows: &[(String, Vec<u8>, bool, usize, bool)]) {
    for (index, (_, _, is_dir, child, ends)) in rows.iter().enumerate() {
        let record = 0x30 + index * 16;
        let mut flags = 0u8;
        if *is_dir {
            flags |= 0x01;
        }
        if *ends {
            flags |= 0x80;
        }
        archive[record + 7] = flags;
        if *is_dir {
            archive[record + 12..record + 16]
                .copy_from_slice(&((0x30 + child * 16) as u32).to_le_bytes());
        }
    }
}
