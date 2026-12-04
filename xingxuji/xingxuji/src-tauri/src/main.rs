#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{Connection, SqliteConnection};
use std::{io::Write, path::PathBuf, sync::Mutex, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_sql::{Migration, MigrationKind};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;
mod smart_entry;

const DATABASE: &str = "xingxuji.db";
const DAV: &str = "https://dav.jianguoyun.com/dav/xingxuji/";

fn name_error<E: std::fmt::Display>(error: E) -> String { error.to_string() }

async fn connection(app: &AppHandle) -> Result<SqliteConnection, String> {
    let root = app.path().app_config_dir().map_err(name_error)?;
    let options = SqliteConnectOptions::new().filename(root.join(DATABASE))
        .journal_mode(SqliteJournalMode::Wal).busy_timeout(Duration::from_secs(5));
    SqliteConnection::connect_with(&options).await.map_err(name_error)
}

#[derive(Deserialize)]
struct SqlWrite {
    sql: String,
    params: Vec<Value>,
}

#[tauri::command]
async fn archive_write_batch(app: AppHandle, items: Vec<SqlWrite>, attached: Option<String>) -> Result<(), String> {
    let mut connection = connection(&app).await?;
    if let Some(target) = &attached {
        let path = PathBuf::from(target);
        let parent = app.path().app_data_dir().map_err(name_error)?.join(".archive-tmp");
        if path.parent() != Some(parent.as_path()) || path.extension().and_then(|v| v.to_str()) != Some("db") || !path.is_file() {
            return Err("Invalid attached snapshot".into());
        }
        sqlx::query("ATTACH DATABASE ? AS snap").bind(target).execute(&mut connection).await.map_err(name_error)?;
    }
    let mut tx = connection.begin().await.map_err(name_error)?;
    for item in items {
        let mut query = sqlx::query(&item.sql);
        for value in item.params {
            query = match value {
                Value::Null => query.bind(None::<String>),
                Value::String(text) => query.bind(text),
                Value::Number(number) => if let Some(integer) = number.as_i64() { query.bind(integer) }
                    else { query.bind(number.as_f64().ok_or_else(|| "Invalid SQL parameter".to_string())?) },
                _ => return Err("Invalid SQL parameter".into()),
            };
        }
        query.execute(&mut *tx).await.map_err(name_error)?;
    }
    tx.commit().await.map_err(name_error)?;
    if attached.is_some() { let _ = sqlx::query("DETACH DATABASE snap").execute(&mut connection).await; }
    Ok(())
}

#[tauri::command]
async fn archive_vacuum(app: AppHandle, target: String) -> Result<(), String> {
    let path = PathBuf::from(&target);
    let parent = app.path().app_data_dir().map_err(name_error)?.join(".archive-tmp");
    let safe = path.file_name().and_then(|name| name.to_str()).is_some_and(|name| {
        name.strip_suffix(".db").is_some_and(|value| value.len() == 36
            && value.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-'))
    });
    if path.parent() != Some(parent.as_path()) || !safe || path.exists() {
        return Err("Invalid snapshot target".to_string());
    }
    let mut db = connection(&app).await?;
    let busy: (i64, i64, i64) = sqlx::query_as("PRAGMA wal_checkpoint(TRUNCATE)")
        .fetch_one(&mut db).await.map_err(name_error)?;
    if busy.0 != 0 { return Err("数据库仍在使用，请稍后重试。".into()); }
    sqlx::query("VACUUM INTO ?").bind(target).execute(&mut db).await.map_err(name_error)?;
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct Credential { username: String, password: String }

fn credential_item() -> Result<keyring::Entry, String> {
    keyring::Entry::new("com.xingxuji.app", "nutstore-webdav").map_err(name_error)
}

#[tauri::command]
fn archive_dav_secret(action: String, credential: Option<Credential>) -> Result<Option<Credential>, String> {
    let item = credential_item()?;
    match action.as_str() {
        "get" => match item.get_password() {
            Ok(value) => serde_json::from_str(&value).map(Some).map_err(name_error),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(name_error(error)),
        },
        "set" => {
            let value = credential.ok_or_else(|| "Missing credentials".to_string())?;
            let data = serde_json::to_string(&value).map_err(name_error)?;
            item.set_password(&data).map_err(name_error)?;
            Ok(None)
        }
        "remove" => {
            match item.delete_credential() {
                Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
                Err(error) => Err(name_error(error)),
            }
        }
        _ => Err("Invalid credential operation".into()),
    }
}

fn snapshot_name(name: &str) -> bool {
    let Some(stem) = name.strip_prefix("xingxuji_backup_").and_then(|value| value.strip_suffix(".zip")) else { return false; };
    let parts: Vec<_> = stem.split('_').collect();
    (parts.len() == 2 || parts.len() == 3) && parts[0].len() == 8 && parts[1].len() == 4
        && parts.iter().all(|part| !part.is_empty() && part.len() <= 8 && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn photo_path(path: &str) -> bool {
    let bare = path.strip_prefix("trash/").unwrap_or(path);
    let parts: Vec<_> = bare.split('/').collect();
    if parts.len() != 3 || parts[0] != "photos" || parts[1].len() != 4
        || !parts[1].bytes().all(|byte| byte.is_ascii_digit()) { return false; }
    parts[2].strip_suffix("_origin.webp").or_else(|| parts[2].strip_suffix("_thumb.webp"))
        .is_some_and(|uuid| uuid.len() == 36 && uuid.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-'))
}

fn snapshot_database_path(path: &str) -> bool {
    path.strip_prefix(".archive-tmp/").and_then(|value| value.strip_suffix(".db"))
        .is_some_and(|uuid| uuid.len() == 36 && uuid.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-'))
}

#[tauri::command]
async fn archive_sha256(app: AppHandle, path: String) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    if !snapshot_database_path(&path) { return Err("Invalid snapshot database path".into()); }
    let path = app.path().app_data_dir().map_err(name_error)?.join(path);
    let mut file = tokio::fs::File::open(path).await.map_err(name_error)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    loop {
        let count = file.read(&mut buffer).await.map_err(name_error)?;
        if count == 0 { break; }
        digest.update(&buffer[..count]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

#[tauri::command]
async fn archive_stream_zip(app: AppHandle, database: String, photos: Vec<String>, target: String, meta: String) -> Result<(), String> {
    let valid_db = snapshot_database_path(&database);
    let valid_zip = target.strip_prefix("backups/").and_then(|value| value.strip_suffix(".part"))
        .is_some_and(|name| snapshot_name(name.strip_prefix("pre_restore_").unwrap_or(name)));
    if !valid_db || !valid_zip || meta.len() > 262144 || photos.iter().any(|photo| !photo_path(photo)) {
        return Err("Invalid snapshot ZIP paths".into());
    }
    let root = app.path().app_data_dir().map_err(name_error)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let file = std::fs::File::create(root.join(target)).map_err(name_error)?;
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("xingxuji.db", options.compression_method(zip::CompressionMethod::Deflated)).map_err(name_error)?;
        std::io::copy(&mut std::fs::File::open(root.join(database)).map_err(name_error)?, &mut writer).map_err(name_error)?;
        for photo in photos {
            writer.start_file(&photo, options.compression_method(zip::CompressionMethod::Stored)).map_err(name_error)?;
            std::io::copy(&mut std::fs::File::open(root.join(&photo)).map_err(name_error)?, &mut writer).map_err(name_error)?;
        }
        writer.start_file("meta.json", options.compression_method(zip::CompressionMethod::Stored)).map_err(name_error)?;
        writer.write_all(meta.as_bytes()).map_err(name_error)?;
        writer.finish().map_err(name_error)?.sync_all().map_err(name_error)
    }).await.map_err(name_error)?
}

#[derive(Serialize)]
struct DavResponse { status: u16, body: String }

#[tauri::command]
async fn archive_dav_request(app: AppHandle, method: String, name: String, local: Option<String>) -> Result<DavResponse, String> {
    let relative = match method.as_str() {
        "MKCOL" | "PROPFIND" if name.is_empty() && local.is_none() => None,
        "DELETE" if snapshot_name(&name) && local.is_none() => None,
        "PUT" if snapshot_name(&name) && local.as_deref() == Some(&format!("backups/{name}.thumb-upload")) => local,
        "GET" if snapshot_name(&name) && local.as_deref() == Some(&format!("backups/{name}.download")) => local,
        _ => return Err("Invalid snapshot operation".into()),
    };
    let account = archive_dav_secret("get".into(), None)?.ok_or_else(|| "请先设置坚果云应用密码。".to_string())?;
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(600)).redirect(reqwest::redirect::Policy::none()).build().map_err(name_error)?;
    let request_method = reqwest::Method::from_bytes(method.as_bytes()).map_err(name_error)?;
    let mut request = client.request(request_method, format!("{DAV}{name}")).basic_auth(account.username, Some(account.password));
    let root = app.path().app_data_dir().map_err(name_error)?;
    let path = relative.map(|path| root.join(path));
    if method == "PROPFIND" { request = request.header("Depth", "1"); }
    if method == "PUT" {
        let file = tokio::fs::File::open(path.as_ref().unwrap()).await.map_err(name_error)?;
        let length = file.metadata().await.map_err(name_error)?.len();
        request = request.header("Content-Type", "application/zip").header("Content-Length", length)
            .body(reqwest::Body::wrap_stream(ReaderStream::new(file)));
    }
    let response = request.send().await.map_err(name_error)?;
    let status = response.status().as_u16();
    let mut stream = response.bytes_stream();
    let mut data = Vec::new();
    if method == "GET" && status == 200 {
        let mut target = tokio::fs::File::create(path.unwrap()).await.map_err(name_error)?;
        while let Some(chunk) = stream.next().await { target.write_all(&chunk.map_err(name_error)?).await.map_err(name_error)?; }
        target.flush().await.map_err(name_error)?;
    } else if method == "PROPFIND" {
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(name_error)?;
            if data.len() + chunk.len() > 2_000_000 { return Err("Remote directory is too large".into()); }
            data.extend_from_slice(&chunk);
        }
    }
    Ok(DavResponse { status, body: String::from_utf8_lossy(&data).into_owned() })
}

#[tauri::command]
fn present_archive_reminder(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    app.notification().builder().title(title).body(body).show().map_err(name_error)
}

#[derive(Default)]
struct StudyDeadline(Mutex<Option<tauri::async_runtime::JoinHandle<()>>>);

#[tauri::command]
fn study_deadline(app: AppHandle, state: tauri::State<'_, StudyDeadline>, deadline: Option<u64>) -> Result<(), String> {
    let mut task = state.0.lock().map_err(name_error)?;
    if let Some(prior) = task.take() { prior.abort(); }
    let Some(deadline) = deadline else { return Ok(()); };
    *task = Some(tauri::async_runtime::spawn(async move {
        loop {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            let remaining = deadline.saturating_sub(now);
            if remaining == 0 { break; }
            tokio::time::sleep(Duration::from_millis(remaining.min(60_000))).await;
        }
        let _ = app.emit("study-deadline", deadline);
    }));
    Ok(())
}

fn main() {
    let migration = Migration { version: 1, description: "archive_schema",
        sql: include_str!("../../src/repository/local/migrations/001_archive.sql"), kind: MigrationKind::Up };
    tauri::Builder::default()
        .manage(StudyDeadline::default())
        .manage(smart_entry::Inference::default())
        .manage(smart_entry::Voice::default())
        .manage(smart_entry::ModelDownload::default())
        .plugin(tauri_plugin_sql::Builder::default().add_migrations("sqlite:xingxuji.db", vec![migration]).build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![archive_write_batch, archive_vacuum, archive_stream_zip, archive_sha256, archive_dav_secret,
            archive_dav_request, present_archive_reminder, study_deadline, smart_entry::smart_entry_capacity, smart_entry::smart_entry_parse,
            smart_entry::smart_entry_model_download, smart_entry::smart_entry_model_pause, smart_entry::smart_entry_model_hash,
            smart_entry::smart_entry_cancel, smart_entry::smart_entry_voice_available, smart_entry::smart_entry_voice_start,
            smart_entry::smart_entry_voice_stop])
        .run(tauri::generate_context!())
        .expect("failed to start Xingxuji");
}
