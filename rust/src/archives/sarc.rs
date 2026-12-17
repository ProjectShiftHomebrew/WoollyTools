const MAX_SARC_BYTES: usize = 512 * 1024 * 1024;

pub struct SarcEntry {
    pub name: String,
    pub data: Vec<u8>,
    pub alignment: Option<u32>,
}

struct PreparedEntry {
    name: String,
    name_bytes: Vec<u8>,
    data: Vec<u8>,
    hash: u32,
    alignment: usize,
    name_units: usize,
    data_start: usize,
    data_end: usize,
}

fn align(value: usize, alignment: usize) -> Result<usize, String> {
    value
        .checked_add(alignment - 1)
        .map(|aligned| aligned & !(alignment - 1))
        .ok_or_else(|| "SARC archive offsets overflow.".to_string())
}

fn valid_alignment(value: u32) -> bool {
    (4..=0x2000).contains(&value) && value.is_power_of_two()
}

fn name_hash(name: &[u8]) -> u32 {
    name.iter().fold(0u32, |hash, byte| {
        hash.wrapping_mul(0x65).wrapping_add(u32::from(*byte))
    })
}

/// Build a big-endian SARC with Nintendo-compatible hash sorting and data alignment.
pub fn encode(entries: Vec<SarcEntry>, default_alignment: u32) -> Result<Vec<u8>, String> {
    if entries.len() > u16::MAX as usize {
        return Err("SARC file table is invalid or too large.".into());
    }
    if !valid_alignment(default_alignment) {
        return Err("SARC default alignment must be a power of two from 4 through 0x2000.".into());
    }

    let mut seen = std::collections::HashSet::with_capacity(entries.len());
    let mut prepared = Vec::with_capacity(entries.len());
    for entry in entries {
        let name = entry.name.replace('\\', "/");
        if name.is_empty()
            || name.starts_with('/')
            || name.as_bytes().get(1) == Some(&b':') && name.as_bytes()[0].is_ascii_alphabetic()
            || name.contains('\0')
            || name
                .split('/')
                .any(|part| part == ".." || part == "." || part.is_empty())
        {
            return Err("SARC entry paths must be safe relative paths.".into());
        }
        if !seen.insert(name.clone()) {
            return Err(format!("SARC contains duplicate path {name}."));
        }
        let alignment = entry.alignment.unwrap_or(default_alignment);
        if !valid_alignment(alignment) {
            return Err(format!(
                "SARC entry {name} has an invalid alignment; use a power of two from 4 through 0x2000."
            ));
        }
        let name_bytes = name.as_bytes().to_vec();
        prepared.push(PreparedEntry {
            hash: name_hash(&name_bytes),
            name,
            name_bytes,
            data: entry.data,
            alignment: alignment as usize,
            name_units: 0,
            data_start: 0,
            data_end: 0,
        });
    }
    prepared.sort_by(|left, right| {
        left.hash
            .cmp(&right.hash)
            .then_with(|| left.name.cmp(&right.name))
    });

    let mut string_bytes_length = 0usize;
    for entry in &mut prepared {
        string_bytes_length = align(string_bytes_length, 4)?;
        entry.name_units = string_bytes_length / 4;
        string_bytes_length = string_bytes_length
            .checked_add(entry.name_bytes.len() + 1)
            .ok_or_else(|| "SARC name table size overflows.".to_string())?;
    }
    let sfat_start = 0x14usize;
    let node_start = sfat_start + 0x0c;
    let sfnt_start = node_start
        .checked_add(prepared.len() * 16)
        .ok_or_else(|| "SARC node table size overflows.".to_string())?;
    let string_start = sfnt_start + 8;
    let data_alignment = prepared
        .iter()
        .map(|entry| entry.alignment)
        .fold(0x20usize.max(default_alignment as usize), usize::max);
    let data_offset = align(
        string_start
            .checked_add(string_bytes_length)
            .ok_or_else(|| "SARC name table offset overflows.".to_string())?,
        data_alignment,
    )?;
    let mut data_length = 0usize;
    for entry in &mut prepared {
        data_length = align(data_length, entry.alignment)?;
        entry.data_start = data_length;
        data_length = data_length
            .checked_add(entry.data.len())
            .ok_or_else(|| "SARC data pool size overflows.".to_string())?;
        entry.data_end = data_length;
    }
    let total_size = data_offset
        .checked_add(data_length)
        .filter(|size| *size <= MAX_SARC_BYTES && *size <= u32::MAX as usize)
        .ok_or_else(|| "Rebuilt SARC exceeds the browser archive size limit.".to_string())?;
    let mut output = vec![0; total_size];
    output[..4].copy_from_slice(b"SARC");
    output[4..6].copy_from_slice(&0x14u16.to_be_bytes());
    output[6..8].copy_from_slice(&0xfeffu16.to_be_bytes());
    output[8..12].copy_from_slice(&(total_size as u32).to_be_bytes());
    output[12..16].copy_from_slice(&(data_offset as u32).to_be_bytes());
    output[16..18].copy_from_slice(&0x0100u16.to_be_bytes());

    output[sfat_start..sfat_start + 4].copy_from_slice(b"SFAT");
    output[sfat_start + 4..sfat_start + 6].copy_from_slice(&0x0cu16.to_be_bytes());
    output[sfat_start + 6..sfat_start + 8].copy_from_slice(&(prepared.len() as u16).to_be_bytes());
    output[sfat_start + 8..sfat_start + 12].copy_from_slice(&0x65u32.to_be_bytes());
    output[sfnt_start..sfnt_start + 4].copy_from_slice(b"SFNT");
    output[sfnt_start + 4..sfnt_start + 6].copy_from_slice(&8u16.to_be_bytes());

    for (index, entry) in prepared.iter().enumerate() {
        if entry.name_units > 0x00ff_ffff {
            return Err(format!("SARC entry path {} is too long.", entry.name));
        }
        let node = node_start + index * 16;
        output[node..node + 4].copy_from_slice(&entry.hash.to_be_bytes());
        output[node + 4..node + 8]
            .copy_from_slice(&(0x0100_0000 | entry.name_units as u32).to_be_bytes());
        output[node + 8..node + 12].copy_from_slice(&(entry.data_start as u32).to_be_bytes());
        output[node + 12..node + 16].copy_from_slice(&(entry.data_end as u32).to_be_bytes());

        let name_offset = string_start + entry.name_units * 4;
        output[name_offset..name_offset + entry.name_bytes.len()]
            .copy_from_slice(&entry.name_bytes);
        output[name_offset + entry.name_bytes.len()] = 0;
        let data_start = data_offset + entry.data_start;
        output[data_start..data_start + entry.data.len()].copy_from_slice(&entry.data);
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{encode, name_hash, SarcEntry};

    fn entry(name: &str, data: &[u8], alignment: Option<u32>) -> SarcEntry {
        SarcEntry {
            name: name.into(),
            data: data.to_vec(),
            alignment,
        }
    }

    #[test]
    fn writes_sorted_sarc_entries_with_per_file_alignment() {
        let entries = vec![
            entry("z-last.bin", &[9, 8, 7], None),
            entry("romfs/Pack.bntx", &[1, 2, 3, 4], Some(0x2000)),
            entry("romfs/UI.bflim", &[5, 6], Some(0x80)),
            entry("a-first.msbt", &[0xaa], Some(0x10)),
        ];
        let bytes = encode(entries, 4).unwrap();
        assert_eq!(&bytes[..4], b"SARC");
        let read_u32 =
            |offset: usize| u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap());
        let data_offset = read_u32(0x0c) as usize;
        assert_eq!(data_offset % 0x2000, 0);
        assert_eq!(u16::from_be_bytes(bytes[0x1a..0x1c].try_into().unwrap()), 4);
        let node_start = 0x20;
        let sfnt_start = node_start + 4 * 16;
        let string_start = sfnt_start + 8;
        let mut last_hash = None;
        let mut decoded_names = Vec::new();
        for index in 0..4 {
            let node = node_start + index * 16;
            let hash = read_u32(node);
            if let Some(previous) = last_hash {
                assert!(hash >= previous);
            }
            last_hash = Some(hash);
            let attrs = read_u32(node + 4);
            let name_offset = string_start + ((attrs & 0x00ff_ffff) as usize) * 4;
            let end = bytes[name_offset..]
                .iter()
                .position(|byte| *byte == 0)
                .unwrap()
                + name_offset;
            let name = std::str::from_utf8(&bytes[name_offset..end])
                .unwrap()
                .to_owned();
            assert_eq!(hash, name_hash(name.as_bytes()));
            let data_start = data_offset + read_u32(node + 8) as usize;
            let data_end = data_offset + read_u32(node + 12) as usize;
            let alignment = match name.as_str() {
                "romfs/Pack.bntx" => 0x2000,
                "romfs/UI.bflim" => 0x80,
                "a-first.msbt" => 0x10,
                _ => 4,
            };
            assert_eq!(data_start % alignment, 0);
            decoded_names.push((name, bytes[data_start..data_end].to_vec()));
        }
        assert_eq!(decoded_names.len(), 4);
        assert!(decoded_names
            .iter()
            .any(|(name, data)| name == "romfs/Pack.bntx" && data == &[1, 2, 3, 4]));
        assert!(decoded_names
            .iter()
            .any(|(name, data)| name == "z-last.bin" && data == &[9, 8, 7]));
    }

    #[test]
    fn rejects_unsafe_paths_duplicate_names_and_invalid_alignment() {
        assert!(encode(vec![entry("../x.bin", &[], None)], 4).is_err());
        assert!(encode(vec![entry("./x.bin", &[], None)], 4).is_err());
        assert!(encode(vec![entry("C:/x.bin", &[], None)], 4).is_err());
        assert!(encode(vec![entry("folder/\0x.bin", &[], None)], 4).is_err());
        assert!(encode(vec![entry("x.bin", &[], Some(3))], 4).is_err());
        assert!(encode(
            vec![entry("x.bin", &[], None), entry("x.bin", &[], None)],
            4
        )
        .is_err());
    }
}
