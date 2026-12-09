use std::{env, fs, path::{Component, Path, PathBuf}};
#[path = "../safe_gfa.rs"]
mod safe_gfa;

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().collect();
    if args.len() != 3 {
        return Err("Usage: gfa-extract <input.gfa> <output-directory>; BIN entries are excluded".into());
    }
    let input = fs::read(&args[1])?;
    let entries = safe_gfa::extract(&input)?;
    let root = PathBuf::from(&args[2]);
    fs::create_dir_all(&root)?;
    let mut written = 0;
    let mut excluded = 0;
    for (name, data) in entries {
        let normalized = name.replace('\\', "/");
        let relative = Path::new(&normalized);
        if relative.components().any(|part| !matches!(part, Component::Normal(_))) {
            return Err(format!("Unsafe archive path: {name}").into());
        }
        if relative.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("bin")) {
            excluded += 1;
            continue;
        }
        let output = root.join(relative);
        if let Some(parent) = output.parent() { fs::create_dir_all(parent)?; }
        fs::write(output, data)?;
        written += 1;
    }
    println!("Extracted {written} non-BIN entries; excluded {excluded} BIN entries.");
    Ok(())
}
