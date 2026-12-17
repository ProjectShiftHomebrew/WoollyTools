use serde_json::{Map, Number, Value};
use std::collections::HashMap;

const ROOT: u32 = 300;
const OBJECT: u32 = 301;
const ARRAY: u32 = 302;
const INTEGER: u32 = 303;
const FLOAT: u32 = 304;
const STRING: u32 = 305;
const BOOL: u32 = 306;
const NULL: u32 = 307;
const BINARY: u32 = 308;
const STRING_TABLE: u32 = 400;
const STRING_BANK: u32 = 500;
const EOF: u32 = 900;

#[derive(Clone, Copy)]
enum ByteOrder {
    Big,
    Little,
}

impl ByteOrder {
    fn read_u32(self, bytes: [u8; 4]) -> u32 {
        match self {
            Self::Big => u32::from_be_bytes(bytes),
            Self::Little => u32::from_le_bytes(bytes),
        }
    }

    fn read_i32(self, bytes: [u8; 4]) -> i32 {
        match self {
            Self::Big => i32::from_be_bytes(bytes),
            Self::Little => i32::from_le_bytes(bytes),
        }
    }

    fn read_f32(self, bytes: [u8; 4]) -> f32 {
        match self {
            Self::Big => f32::from_be_bytes(bytes),
            Self::Little => f32::from_le_bytes(bytes),
        }
    }

    fn write_u32(self, value: u32, output: &mut Vec<u8>) {
        output.extend_from_slice(&match self {
            Self::Big => value.to_be_bytes(),
            Self::Little => value.to_le_bytes(),
        });
    }

    fn write_i32(self, value: i32, output: &mut Vec<u8>) {
        output.extend_from_slice(&match self {
            Self::Big => value.to_be_bytes(),
            Self::Little => value.to_le_bytes(),
        });
    }

    fn write_f32(self, value: f32, output: &mut Vec<u8>) {
        output.extend_from_slice(&match self {
            Self::Big => value.to_be_bytes(),
            Self::Little => value.to_le_bytes(),
        });
    }

    fn put_u32(self, value: u32, output: &mut [u8]) {
        let bytes = match self {
            Self::Big => value.to_be_bytes(),
            Self::Little => value.to_le_bytes(),
        };
        output.copy_from_slice(&bytes);
    }
}

#[derive(Debug, PartialEq)]
enum Node {
    Object(Vec<(String, Node)>),
    Array(Vec<Node>),
    Integer(i32),
    Float(f32),
    String(String),
    Bool(bool),
    Null,
    Binary(Vec<u8>),
}

struct Reader<'a> {
    data: &'a [u8],
    limit: usize,
    position: usize,
    byte_order: ByteOrder,
    strings: Vec<String>,
}

impl<'a> Reader<'a> {
    fn take(&mut self, length: usize, end: usize) -> Result<&'a [u8], String> {
        let next = self
            .position
            .checked_add(length)
            .ok_or_else(|| "BSON offset overflow.".to_string())?;
        if next > end || next > self.limit {
            return Err(format!(
                "Truncated BSON data at byte {} (needed {length} bytes).",
                self.position
            ));
        }
        let bytes = &self.data[self.position..next];
        self.position = next;
        Ok(bytes)
    }

    fn read_u32(&mut self, end: usize) -> Result<u32, String> {
        let bytes = self.take(4, end)?;
        Ok(self.byte_order.read_u32(bytes.try_into().unwrap()))
    }

    fn read_string_ref(&self, index: u32) -> Result<&str, String> {
        self.strings
            .get(index as usize)
            .map(String::as_str)
            .ok_or_else(|| {
                format!(
                    "Invalid BSON string index {index}; the string table has {} entries.",
                    self.strings.len()
                )
            })
    }

    fn load_strings(&mut self, position: usize) -> Result<(), String> {
        self.position = position;
        let table_type = self.read_u32(self.limit)?;
        if table_type != STRING_TABLE {
            return Err(format!(
                "Expected BSON string table node {STRING_TABLE}, found {table_type}."
            ));
        }
        let table_size = self.read_u32(self.limit)? as usize;
        if table_size % 8 != 0 {
            return Err("Malformed BSON string table: entry size is not divisible by 8.".into());
        }
        let table_end = self
            .position
            .checked_add(table_size)
            .ok_or_else(|| "BSON string table offset overflow.".to_string())?;
        if table_end > self.limit {
            return Err("Malformed BSON string table: entries exceed the file size.".into());
        }
        let mut entries = Vec::with_capacity(table_size / 8);
        while self.position < table_end {
            entries.push((self.read_u32(table_end)?, self.read_u32(table_end)?));
        }

        let bank_type = self.read_u32(self.limit)?;
        if bank_type != STRING_BANK {
            return Err(format!(
                "Expected BSON string bank node {STRING_BANK}, found {bank_type}."
            ));
        }
        let bank_size = self.read_u32(self.limit)? as usize;
        let bank = self.take(bank_size, self.limit)?;
        self.strings.clear();
        for (offset, length) in entries {
            if length == 0 {
                return Err(
                    "Malformed BSON string table: string lengths must include a terminator.".into(),
                );
            }
            let start = offset as usize;
            let end = start
                .checked_add(length as usize)
                .ok_or_else(|| "BSON string range overflow.".to_string())?;
            let slice = bank.get(start..end).ok_or_else(|| {
                "Malformed BSON string table: a string extends beyond the string bank.".to_string()
            })?;
            if slice.last() != Some(&0) {
                return Err(
                    "Malformed BSON string table: a string is missing its terminator.".into(),
                );
            }
            self.strings
                .push(String::from_utf8_lossy(&slice[..slice.len() - 1]).into_owned());
        }

        let eof_type = self.read_u32(self.limit)?;
        let eof_size = self.read_u32(self.limit)?;
        if eof_type != EOF || eof_size != 0 {
            return Err("Malformed BSON file: expected the end-of-file marker.".into());
        }
        Ok(())
    }

    fn read_node(&mut self, parent_end: usize, depth: usize) -> Result<(String, Node), String> {
        if depth > 256 {
            return Err("BSON nesting exceeds the safe limit of 256 levels.".into());
        }
        let node_start = self.position;
        let node_type = self.read_u32(parent_end)?;
        let node_size = self.read_u32(parent_end)? as usize;
        let node_end = self
            .position
            .checked_add(node_size)
            .ok_or_else(|| "BSON node size overflow.".to_string())?;
        if node_end > parent_end || node_end > self.limit {
            return Err(format!(
                "BSON node at byte {node_start} extends beyond its containing node."
            ));
        }

        let key_index = self.read_u32(node_end)?;
        let key = self.read_string_ref(key_index)?.to_owned();
        let node = match node_type {
            OBJECT | ARRAY => {
                let count = self.read_u32(node_end)? as usize;
                let available = node_end.saturating_sub(self.position);
                if count > available / 12 {
                    return Err(format!(
                        "Malformed BSON container at byte {node_start}: child count exceeds its node size."
                    ));
                }
                if node_type == OBJECT {
                    let mut children = Vec::with_capacity(count);
                    let mut names = std::collections::HashSet::with_capacity(count);
                    for _ in 0..count {
                        let (name, child) = self.read_node(node_end, depth + 1)?;
                        if !names.insert(name.clone()) {
                            return Err(format!("Duplicate BSON object key {name:?}."));
                        }
                        children.push((name, child));
                    }
                    Node::Object(children)
                } else {
                    let mut children = Vec::with_capacity(count);
                    for _ in 0..count {
                        children.push(self.read_node(node_end, depth + 1)?.1);
                    }
                    Node::Array(children)
                }
            }
            INTEGER => {
                let bytes = self.take(4, node_end)?;
                Node::Integer(self.byte_order.read_i32(bytes.try_into().unwrap()))
            }
            FLOAT => {
                let bytes = self.take(4, node_end)?;
                let value = self.byte_order.read_f32(bytes.try_into().unwrap());
                if !value.is_finite() {
                    return Err(format!("BSON float at byte {node_start} is not finite."));
                }
                Node::Float(value)
            }
            STRING => {
                let value_index = self.read_u32(node_end)?;
                Node::String(self.read_string_ref(value_index)?.to_owned())
            }
            BOOL => match self.read_u32(node_end)? {
                0 => Node::Bool(false),
                1 => Node::Bool(true),
                value => {
                    return Err(format!(
                        "Invalid BSON boolean value {value} at byte {node_start}; expected 0 or 1."
                    ));
                }
            },
            NULL => Node::Null,
            BINARY => {
                let length = self.read_u32(node_end)? as usize;
                Node::Binary(self.take(length, node_end)?.to_vec())
            }
            unknown => {
                return Err(format!(
                    "Unsupported Good-Feel BSON node type {unknown} at byte {node_start}."
                ));
            }
        };
        if self.position != node_end {
            return Err(format!(
                "Malformed BSON node at byte {node_start}: its declared size does not match its contents."
            ));
        }
        Ok((key, node))
    }
}

fn input_byte_order(input: &[u8]) -> Result<(u32, ByteOrder), String> {
    if input.len() < 16 || &input[..4] != b"BSON" {
        return Err("This is not a valid Good-Feel BSON file.".into());
    }
    let big_version = u32::from_be_bytes(input[4..8].try_into().unwrap());
    let little_version = u32::from_le_bytes(input[4..8].try_into().unwrap());
    if matches!(big_version, 2 | 3) {
        Ok((big_version, ByteOrder::Big))
    } else if matches!(little_version, 2 | 3) {
        Ok((little_version, ByteOrder::Little))
    } else {
        Err(format!(
            "Good-Feel BSON version {big_version} is not supported."
        ))
    }
}

fn node_to_json(node: Node) -> Value {
    match node {
        Node::Object(entries) => {
            let mut object = Map::new();
            for (key, value) in entries {
                object.insert(key, node_to_json(value));
            }
            Value::Object(object)
        }
        Node::Array(entries) => Value::Array(entries.into_iter().map(node_to_json).collect()),
        Node::Integer(value) => Value::Number(Number::from(value)),
        Node::Float(value) => Number::from_f64(value as f64)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        Node::String(value) => Value::String(value),
        Node::Bool(value) => Value::Bool(value),
        Node::Null => Value::Null,
        Node::Binary(bytes) => {
            let mut object = Map::new();
            object.insert("$gfBsonType".into(), Value::String("binary".into()));
            object.insert("base64".into(), Value::String(base64_encode(&bytes)));
            Value::Object(object)
        }
    }
}

pub fn decode(input: &[u8], pretty: bool) -> Result<String, String> {
    let (version, byte_order) = input_byte_order(input)?;
    let header_size = byte_order.read_u32(input[12..16].try_into().unwrap()) as usize;
    // Shipped version-2 files commonly leave this field at zero.
    let declared_size = if version == 2 && header_size == 0 {
        input.len()
    } else {
        header_size
    };
    if declared_size < 16 || declared_size > input.len() {
        return Err(
            "Malformed BSON header: declared file size is outside the input buffer.".into(),
        );
    }
    let mut reader = Reader {
        data: input,
        limit: declared_size,
        position: 0,
        byte_order,
        strings: Vec::new(),
    };
    let root_offset = byte_order.read_u32(input[8..12].try_into().unwrap()) as usize;
    if root_offset < 16
        || root_offset
            .checked_add(8)
            .is_none_or(|end| end > declared_size)
    {
        return Err("Malformed BSON header: root node offset is outside the file.".into());
    }
    reader.position = root_offset;
    let root_type = reader.read_u32(declared_size)?;
    if root_type != ROOT {
        return Err(format!(
            "Expected Good-Feel BSON root node {ROOT}, found {root_type}."
        ));
    }
    let root_size = reader.read_u32(declared_size)? as usize;
    let root_end = reader
        .position
        .checked_add(root_size)
        .ok_or_else(|| "BSON root node size overflow.".to_string())?;
    if root_end > declared_size {
        return Err("Malformed BSON root node: declared size exceeds the file.".into());
    }
    reader.load_strings(root_end)?;
    reader.position = root_offset + 8;
    let root_node = reader.read_node(root_end, 0)?;
    if reader.position != root_end {
        return Err("Malformed BSON root node: declared size does not match its contents.".into());
    }
    if root_node.0 != "" {
        return Err("Malformed BSON root node: the root object key must be empty.".into());
    }
    let value = match root_node.1 {
        node @ Node::Object(_) => node_to_json(node),
        _ => return Err("Malformed BSON root node: the document must be an object.".into()),
    };
    if pretty {
        serde_json::to_string_pretty(&value).map_err(|error| error.to_string())
    } else {
        serde_json::to_string(&value).map_err(|error| error.to_string())
    }
}

fn json_to_node(value: Value, path: &str) -> Result<Node, String> {
    match value {
        Value::Null => Ok(Node::Null),
        Value::Bool(value) => Ok(Node::Bool(value)),
        Value::Number(number) => {
            if number.is_i64() || number.is_u64() {
                let integer = number.as_i64().ok_or_else(|| {
                    format!("{path}: integer values must fit in a signed 32-bit field.")
                })?;
                let value = i32::try_from(integer).map_err(|_| {
                    format!("{path}: integer values must fit in a signed 32-bit field.")
                })?;
                Ok(Node::Integer(value))
            } else {
                let original = number
                    .as_f64()
                    .ok_or_else(|| format!("{path}: invalid floating-point value."))?;
                let value = original as f32;
                if !value.is_finite() || (original != 0.0 && value == 0.0) {
                    return Err(format!(
                        "{path}: floating-point values must fit in a 32-bit field."
                    ));
                }
                Ok(Node::Float(value))
            }
        }
        Value::String(value) => Ok(Node::String(value)),
        Value::Array(values) => values
            .into_iter()
            .enumerate()
            .map(|(index, value)| json_to_node(value, &format!("{path}[{index}]")))
            .collect::<Result<Vec<_>, _>>()
            .map(Node::Array),
        Value::Object(mut object) => {
            if object.contains_key("$gfBsonType") {
                if object.len() != 2
                    || object.get("$gfBsonType") != Some(&Value::String("binary".into()))
                    || !object.get("base64").is_some_and(Value::is_string)
                {
                    return Err(format!(
                        "{path}: $gfBsonType is reserved for a binary value with exactly $gfBsonType and base64 fields."
                    ));
                }
                let encoded = object
                    .remove("base64")
                    .and_then(|value| value.as_str().map(str::to_owned))
                    .unwrap();
                return base64_decode(&encoded)
                    .map(Node::Binary)
                    .map_err(|error| format!("{path}: {error}"));
            }
            object
                .into_iter()
                .map(|(key, value)| {
                    json_to_node(value, &format!("{path}.{}", key)).map(|node| (key, node))
                })
                .collect::<Result<Vec<_>, _>>()
                .map(Node::Object)
        }
    }
}

struct Writer {
    byte_order: ByteOrder,
    output: Vec<u8>,
    strings: Vec<String>,
    indices: HashMap<String, u32>,
}

impl Writer {
    fn new(byte_order: ByteOrder) -> Self {
        Self {
            byte_order,
            output: Vec::new(),
            strings: Vec::new(),
            indices: HashMap::new(),
        }
    }

    fn add_string(&mut self, value: &str) -> Result<(), String> {
        if self.indices.contains_key(value) {
            return Ok(());
        }
        let index = u32::try_from(self.strings.len())
            .map_err(|_| "BSON has too many strings.".to_string())?;
        self.indices.insert(value.to_owned(), index);
        self.strings.push(value.to_owned());
        Ok(())
    }

    fn collect_strings(&mut self, key: &str, node: &Node) -> Result<(), String> {
        self.add_string(key)?;
        match node {
            Node::Object(entries) => {
                for (name, child) in entries {
                    self.collect_strings(name, child)?;
                }
            }
            Node::Array(entries) => {
                for child in entries {
                    self.collect_strings("", child)?;
                }
            }
            Node::String(value) => self.add_string(value)?,
            _ => {}
        }
        Ok(())
    }

    fn write_node(&mut self, key: &str, node: &Node) -> Result<(), String> {
        let start = self.output.len();
        let node_type = match node {
            Node::Object(_) => OBJECT,
            Node::Array(_) => ARRAY,
            Node::Integer(_) => INTEGER,
            Node::Float(_) => FLOAT,
            Node::String(_) => STRING,
            Node::Bool(_) => BOOL,
            Node::Null => NULL,
            Node::Binary(_) => BINARY,
        };
        self.byte_order.write_u32(node_type, &mut self.output);
        self.byte_order.write_u32(0, &mut self.output);
        let key_index = *self
            .indices
            .get(key)
            .ok_or_else(|| "BSON writer could not find a node key.".to_string())?;
        self.byte_order.write_u32(key_index, &mut self.output);
        match node {
            Node::Object(entries) => {
                self.byte_order.write_u32(
                    u32::try_from(entries.len())
                        .map_err(|_| "BSON object has too many children.".to_string())?,
                    &mut self.output,
                );
                for (name, child) in entries {
                    self.write_node(name, child)?;
                }
            }
            Node::Array(entries) => {
                self.byte_order.write_u32(
                    u32::try_from(entries.len())
                        .map_err(|_| "BSON array has too many children.".to_string())?,
                    &mut self.output,
                );
                for child in entries {
                    self.write_node("", child)?;
                }
            }
            Node::Integer(value) => self.byte_order.write_i32(*value, &mut self.output),
            Node::Float(value) => self.byte_order.write_f32(*value, &mut self.output),
            Node::String(value) => {
                let index = *self
                    .indices
                    .get(value)
                    .ok_or_else(|| "BSON writer could not find a string value.".to_string())?;
                self.byte_order.write_u32(index, &mut self.output);
            }
            Node::Bool(value) => self
                .byte_order
                .write_u32(u32::from(*value), &mut self.output),
            Node::Null => {}
            Node::Binary(bytes) => {
                self.byte_order.write_u32(
                    u32::try_from(bytes.len())
                        .map_err(|_| "BSON binary value is too large.".to_string())?,
                    &mut self.output,
                );
                self.output.extend_from_slice(bytes);
            }
        }
        let size = self
            .output
            .len()
            .checked_sub(start + 8)
            .and_then(|size| u32::try_from(size).ok())
            .ok_or_else(|| "BSON node is too large.".to_string())?;
        self.byte_order
            .put_u32(size, &mut self.output[start + 4..start + 8]);
        Ok(())
    }

    fn write(mut self, version: u32, root: &Node) -> Result<Vec<u8>, String> {
        self.collect_strings("", root)?;
        self.output.extend_from_slice(b"BSON");
        self.byte_order.write_u32(version, &mut self.output);
        self.byte_order.write_u32(16, &mut self.output);
        self.byte_order.write_u32(0, &mut self.output);
        self.byte_order.write_u32(ROOT, &mut self.output);
        self.byte_order.write_u32(0, &mut self.output);
        self.write_node("", root)?;
        let root_size = u32::try_from(self.output.len() - 24)
            .map_err(|_| "BSON root object is too large.".to_string())?;
        self.byte_order.put_u32(root_size, &mut self.output[20..24]);

        self.byte_order.write_u32(STRING_TABLE, &mut self.output);
        let table_size = self
            .strings
            .len()
            .checked_mul(8)
            .and_then(|size| u32::try_from(size).ok())
            .ok_or_else(|| "BSON string table is too large.".to_string())?;
        self.byte_order.write_u32(table_size, &mut self.output);
        let mut bank = Vec::new();
        for value in &self.strings {
            let offset = u32::try_from(bank.len())
                .map_err(|_| "BSON string bank is too large.".to_string())?;
            let length = u32::try_from(value.len() + 1)
                .map_err(|_| "BSON string is too large.".to_string())?;
            self.byte_order.write_u32(offset, &mut self.output);
            self.byte_order.write_u32(length, &mut self.output);
            bank.extend_from_slice(value.as_bytes());
            bank.push(0);
        }
        while bank.len() % 4 != 0 {
            bank.push(0);
        }
        self.byte_order.write_u32(STRING_BANK, &mut self.output);
        self.byte_order.write_u32(
            u32::try_from(bank.len()).map_err(|_| "BSON string bank is too large.".to_string())?,
            &mut self.output,
        );
        self.output.extend_from_slice(&bank);
        self.byte_order.write_u32(EOF, &mut self.output);
        self.byte_order.write_u32(0, &mut self.output);
        let total_size =
            u32::try_from(self.output.len()).map_err(|_| "BSON file is too large.".to_string())?;
        self.byte_order
            .put_u32(total_size, &mut self.output[12..16]);
        Ok(self.output)
    }
}

pub fn encode(input: &str, version: u32, byte_order: &str) -> Result<Vec<u8>, String> {
    if version != 2 && version != 3 {
        return Err("Only Good-Feel BSON versions 2 and 3 can be rebuilt.".into());
    }
    let byte_order = match byte_order {
        "big-endian" => ByteOrder::Big,
        "little-endian" => ByteOrder::Little,
        _ => return Err("Choose a valid BSON byte order.".into()),
    };
    let value: Value = serde_json::from_str(input)
        .map_err(|error| format!("Edited BSON JSON is invalid: {error}"))?;
    let root = match value {
        Value::Object(_) => json_to_node(value, "$")?,
        _ => return Err("The BSON root must be a JSON object.".into()),
    };
    let Node::Object(_) = root else {
        return Err("The BSON root must be a JSON object.".into());
    };
    Writer::new(byte_order).write(version, &root)
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0];
        let second = *chunk.get(1).unwrap_or(&0);
        let third = *chunk.get(2).unwrap_or(&0);
        output.push(BASE64[(first >> 2) as usize] as char);
        output.push(BASE64[(((first & 0x03) << 4) | (second >> 4)) as usize] as char);
        output.push(if chunk.len() > 1 {
            BASE64[(((second & 0x0f) << 2) | (third >> 6)) as usize] as char
        } else {
            '='
        });
        output.push(if chunk.len() > 2 {
            BASE64[(third & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    output
}

fn base64_decode(value: &str) -> Result<Vec<u8>, String> {
    let input = value.as_bytes();
    if input.len() % 4 != 0 {
        return Err("BSON binary base64 must be valid padded base64.".into());
    }
    let mut output = Vec::with_capacity(input.len() / 4 * 3);
    for (chunk_index, chunk) in input.chunks(4).enumerate() {
        let last = chunk_index + 1 == input.len() / 4;
        let a = base64_value(chunk[0]).ok_or_else(base64_error)?;
        let b = base64_value(chunk[1]).ok_or_else(base64_error)?;
        let c = if chunk[2] == b'=' {
            if !last || chunk[3] != b'=' || b & 0x0f != 0 {
                return Err(base64_error());
            }
            None
        } else {
            Some(base64_value(chunk[2]).ok_or_else(base64_error)?)
        };
        let d = if chunk[3] == b'=' {
            if !last || c.is_none_or(|digit| digit & 0x03 != 0) {
                return Err(base64_error());
            }
            None
        } else {
            Some(base64_value(chunk[3]).ok_or_else(base64_error)?)
        };
        output.push((a << 2) | (b >> 4));
        if let Some(c) = c {
            output.push((b << 4) | (c >> 2));
            if let Some(d) = d {
                output.push((c << 6) | d);
            }
        }
    }
    Ok(output)
}

fn base64_value(byte: u8) -> Option<u8> {
    BASE64
        .iter()
        .position(|candidate| *candidate == byte)
        .map(|i| i as u8)
}

fn base64_error() -> String {
    "BSON binary base64 must be valid padded base64.".into()
}

#[cfg(test)]
mod tests {
    use super::{decode, encode};
    use serde_json::Value;

    fn round_trip(version: u32, byte_order: &str) {
        let source = r#"{"title":"Yoshi","empty":null,"blob":{"$gfBsonType":"binary","base64":"AP8Q"},"nested":{"values":[null,{"$gfBsonType":"binary","base64":""},-7,2.5]}}"#;
        let mut bytes = encode(source, version, byte_order).unwrap();
        if version == 2 {
            bytes[12..16].fill(0);
        }
        let decoded = decode(&bytes, false).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&decoded).unwrap(),
            serde_json::from_str::<Value>(source).unwrap()
        );
        let rebuilt = encode(&decoded, version, byte_order).unwrap();
        let reopened = decode(&rebuilt, false).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&reopened).unwrap(),
            serde_json::from_str::<Value>(source).unwrap()
        );
    }

    #[test]
    fn round_trips_null_and_binary_in_both_byte_orders_and_versions() {
        round_trip(2, "big-endian");
        round_trip(3, "big-endian");
        round_trip(3, "little-endian");
    }

    #[test]
    fn unknown_node_types_and_malformed_data_are_errors() {
        let mut bytes = encode(r#"{"value":null}"#, 3, "big-endian").unwrap();
        bytes[40..44].copy_from_slice(&999u32.to_be_bytes());
        assert!(decode(&bytes, false)
            .unwrap_err()
            .contains("Unsupported Good-Feel BSON node type 999"));

        let bytes = encode(
            r#"{"value":{"$gfBsonType":"binary","base64":"AQID"}}"#,
            3,
            "big-endian",
        )
        .unwrap();
        assert!(decode(&bytes[..bytes.len() - 2], false).is_err());

        let mut bytes = encode(r#"{"value":null}"#, 3, "big-endian").unwrap();
        bytes[12..16].copy_from_slice(&u32::MAX.to_be_bytes());
        assert!(decode(&bytes, false)
            .unwrap_err()
            .contains("declared file size"));

        assert!(encode(
            r#"{"value":{"$gfBsonType":"binary","base64":"AB=="}}"#,
            3,
            "big-endian"
        )
        .unwrap_err()
        .contains("valid padded base64"));
        assert!(encode(
            r#"{"value":{"$gfBsonType":"binary","base64":"invalid"}}"#,
            3,
            "big-endian"
        )
        .is_err());
    }
}
