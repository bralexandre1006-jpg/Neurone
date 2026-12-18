#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use tauri::Manager;

const KEEP: usize = 8;

#[tauri::command]
fn backup_save(app: tauri::AppHandle, day: String, data: String) -> Result<String, String> {
    if day.len() != 10 || !day.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("date invalide".into());
    }
    serde_json::from_str::<serde_json::Value>(&data).map_err(|e| e.to_string())?;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("neurone-{day}.json"));
    let tmp = dir.join(format!("neurone-{day}.tmp"));
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
    let mut olds: Vec<_> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map_or(false, |n| n.starts_with("neurone-") && n.ends_with(".json"))
        })
        .collect();
    olds.sort();
    while olds.len() > KEEP {
        let _ = fs::remove_file(olds.remove(0));
    }
    Ok(dir.to_string_lossy().into_owned())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![backup_save])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Neurone");
}
