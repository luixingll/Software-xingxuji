use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{io::Write, path::PathBuf, process::Stdio, sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::{AsyncBufReadExt,AsyncReadExt,AsyncWriteExt,BufReader}, process::Command, sync::oneshot};

#[derive(Deserialize)]
struct ModelManifest {
    models: Vec<ModelEntry>,
}
#[derive(Deserialize)]
struct ModelEntry {
    id: String,
    file_size_bytes: u64,
    sha256: String,
    download_url: String,
    android_download_url: String,
}

fn model_entry(model_id: &str) -> Result<ModelEntry,String> {
    let manifest: ModelManifest=serde_json::from_str(include_str!("../../public/model-manifest.json"))
        .map_err(|_|"无法读取模型清单。".to_string())?;
    manifest.models.into_iter().find(|entry|entry.id==model_id)
        .ok_or_else(||"请选择支持的本地模型。".to_string())
}

#[derive(Default)]
struct Operation(Mutex<Option<Option<oneshot::Sender<()>>>>);

impl Operation {
    fn start(&self) -> Result<oneshot::Receiver<()>,String> {
        let mut active=self.0.lock().map_err(|_|"无法读取本机操作状态。".to_string())?;
        if active.is_some() { return Err("上一条操作尚未结束，请稍候。".into()); }
        let (tx,rx)=oneshot::channel();
        *active=Some(Some(tx));
        Ok(rx)
    }

    fn cancel(&self) {
        if let Ok(mut active)=self.0.lock() {
            if let Some(tx)=active.as_mut().and_then(Option::take) { let _=tx.send(()); }
        }
    }

    fn finish(&self) {
        if let Ok(mut active)=self.0.lock() { *active=None; }
    }
}

#[derive(Default)]
pub struct Inference(Operation);
#[derive(Default)]
pub struct Voice(Operation);
#[derive(Default)]
pub struct ModelDownload(Operation);

fn directory(app: &AppHandle) -> Result<PathBuf,String> {
    app.path().app_local_data_dir().map(|path|path.join("archive-models")).map_err(|err|err.to_string())
}

fn executable(app: &AppHandle) -> Result<PathBuf,String> {
    let name=if cfg!(windows) { "llama-completion.exe" } else { "llama-completion" };
    app.path().resource_dir().map(|path|path.join("llama").join(name)).map_err(|err|err.to_string())
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct Capacity {
    directory: PathBuf,
    free_bytes: u64,
    supported: bool,
}

#[tauri::command]
pub fn smart_entry_capacity(app: AppHandle) -> Result<Capacity,String> {
    let dir=directory(&app)?;
    let supported=executable(&app)?.is_file();
    let free_bytes=if supported {
        std::fs::create_dir_all(&dir).map_err(|error|error.to_string())?;
        fs2::available_space(&dir).map_err(|error|error.to_string())?
    } else { 0 };
    Ok(Capacity{directory:dir,free_bytes,supported})
}

const MODEL_BLOCK: usize = 64 * 1024;

async fn hash_prefix(path: &PathBuf, length: u64, digest: &mut Sha256, mut progress: impl FnMut(u64)) -> Result<(),std::io::Error> {
    if length == 0 { return Ok(()); }
    let mut input = tokio::fs::File::open(path).await?;
    let mut buffer = vec![0; MODEL_BLOCK];
    let mut offset = 0;
    let mut reported = 0;
    while offset < length {
        let count = (length - offset).min(MODEL_BLOCK as u64) as usize;
        input.read_exact(&mut buffer[..count]).await?;
        digest.update(&buffer[..count]);
        offset += count as u64;
        if offset - reported >= 4 * 1024 * 1024 || offset == length {
            progress(offset);
            reported = offset;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn smart_entry_model_hash(app: AppHandle, model_id: String) -> Result<String,String> {
    let entry = model_entry(&model_id)?;
    let path = directory(&app)?.join(format!("{model_id}.gguf"));
    let error = || "无法校验模型文件，请重新下载。".to_string();
    if tokio::fs::metadata(&path).await.map_err(|_|error())?.len() != entry.file_size_bytes { return Err(error()); }
    let mut digest = Sha256::new();
    hash_prefix(&path, entry.file_size_bytes, &mut digest, |bytes| {
        let _ = app.emit("smart-entry-model-hash", serde_json::json!({"modelId":model_id,"bytes":bytes}));
    }).await.map_err(|_|error())?;
    Ok(format!("{:x}",digest.finalize()))
}

async fn download_model(path: PathBuf, entry: ModelEntry, mut stop: oneshot::Receiver<()>) -> Result<Option<String>,String> {
    let error = || "暂时无法连接模型下载源，请检查网络后重试。".to_string();
    let mut offset = match tokio::fs::metadata(&path).await {
        Ok(file) => file.len(),
        Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => 0,
        Err(_) => return Err("无法读取模型下载缓存。".into()),
    };
    let total = entry.file_size_bytes;
    if offset > total { return Err("模型下载缓存大小无效。".into()); }
    let mut digest = Sha256::new();
    tokio::select! {
        _ = &mut stop => return Ok(None),
        result = hash_prefix(&path,offset,&mut digest,|_| {}) => result.map_err(|_|error())?,
    }
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(12)).read_timeout(Duration::from_secs(15))
        .build().map_err(|_|error())?;
    for url in [&entry.android_download_url, &entry.download_url] {
        if offset == total { break; }
        let request = client.get(url).header("Range",format!("bytes={offset}-")).header("Accept-Encoding","identity");
        let response = tokio::select! {
            _ = &mut stop => return Ok(None),
            result = request.send() => result,
        };
        let Ok(mut response) = response else { continue; };
        let range = format!("bytes {offset}-{}/{total}",total-1);
        if !(response.status() == 206 && response.headers().get("Content-Range").and_then(|v|v.to_str().ok()) == Some(range.as_str())
            || response.status() == 200 && offset == 0) { continue; }
        let mut file = tokio::fs::OpenOptions::new().create(true).append(true).open(&path).await.map_err(|_|"无法写入模型下载缓存。")?;
        while let Ok(Some(bytes)) = tokio::select! {
            _ = &mut stop => { file.flush().await.map_err(|_|error())?; return Ok(None); },
            result = response.chunk() => result,
        } {
            if offset + bytes.len() as u64 > total { return Err("下载的模型大小与清单不符。".into()); }
            for block in bytes.chunks(MODEL_BLOCK) {
                file.write_all(block).await.map_err(|_|"无法写入模型下载缓存。")?;
                digest.update(block);
                offset += block.len() as u64;
            }
            if offset == total { break; }
        }
        file.flush().await.map_err(|_|error())?;
    }
    if offset != total { return Err(error()); }
    Ok(Some(format!("{:x}",digest.finalize())))
}

#[tauri::command]
pub async fn smart_entry_model_download(app: AppHandle,state: State<'_,ModelDownload>,model_id:String) -> Result<Option<String>,String> {
    let entry = model_entry(&model_id)?;
    let path = directory(&app)?.join(format!("{model_id}.gguf.part"));
    let stop = state.0.start()?;
    let result = download_model(path,entry,stop).await;
    state.0.finish();
    result
}

#[tauri::command]
pub fn smart_entry_model_pause(state: State<'_,ModelDownload>) { state.0.cancel(); }

#[tauri::command]
pub fn smart_entry_cancel(state: State<'_,Inference>) {
    state.0.cancel()
}

#[tauri::command]
pub async fn smart_entry_parse(app: AppHandle,state:State<'_,Inference>,model_id:String,prompt:String,enable_thinking:bool) -> Result<String,String> {
    if enable_thinking || prompt.is_empty() || prompt.len()>32_000 {
        return Err("拾录输入参数无效。".into());
    }
    let dir=directory(&app)?;
    let entry=model_entry(&model_id)?;
    let filename=format!("{}.gguf",entry.id);
    let model=dir.join(&filename);
    let signature=format!("{}:{}",entry.sha256,entry.file_size_bytes);
    let exe=executable(&app)?;
    if !exe.is_file() { return Err("本机推理运行时不可用。".into()); }
    if std::fs::metadata(&model).map(|meta|meta.len()).ok()!=Some(entry.file_size_bytes) ||
        std::fs::read_to_string(dir.join(format!("{filename}.verified"))).ok().as_deref()!=Some(signature.as_str()) {
        return Err("请先校验模型文件。".into());
    }
    let rx=state.0.start()?;
    let result=run_inference(&exe,&model,&prompt,rx).await;
    state.0.finish();
    result
}

#[cfg(windows)]
fn voice_command(script:&str) -> Result<Command,String> {
    let root=std::env::var_os("SystemRoot").ok_or_else(||"找不到系统语音运行时。".to_string())?;
    let shell=PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let mut command=Command::new(shell);
    command.args(["-NoProfile","-NonInteractive","-Command",script])
        .creation_flags(0x08000000)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    Ok(command)
}

#[tauri::command]
pub async fn smart_entry_voice_available() -> bool {
    #[cfg(windows)]
    {
        let Ok(mut cmd)=voice_command(
            "Add-Type -AssemblyName System.Speech -ErrorAction Stop; if (![System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers().Where({$_.Culture.Name -eq 'zh-CN'}).Count) { exit 1 }"
        ) else { return false; };
        matches!(tokio::time::timeout(Duration::from_secs(8),cmd.status()).await,Ok(Ok(status)) if status.success())
    }
    #[cfg(not(windows))]
    { false }
}

#[tauri::command]
pub fn smart_entry_voice_stop(state: State<'_,Voice>) {
    state.0.cancel();
}

#[tauri::command]
pub async fn smart_entry_voice_start(state: State<'_,Voice>) -> Result<String,String> {
    #[cfg(windows)]
    {
        let cancel=state.0.start()?;
        let result=listen_windows(cancel).await;
        state.0.finish();
        result
    }
    #[cfg(not(windows))]
    {
        let _=state;
        Err("设备的离线语音识别不可用。".into())
    }
}

#[cfg(windows)]
async fn listen_windows(mut cancel:oneshot::Receiver<()>) -> Result<String,String> {
    let mut child=voice_command(include_str!("smart_entry_voice.ps1"))?.spawn()
        .map_err(|_|"无法打开本机语音识别。".to_string())?;
    let output=child.stdout.take().ok_or_else(||"无法读取转写结果。".to_string())?;
    let mut lines=BufReader::new(output).lines();
    let deadline=tokio::time::sleep(Duration::from_secs(60));
    tokio::pin!(deadline);
    let mut transcript=String::new();
    loop {
        tokio::select! {
            _=&mut cancel=>break,
            _=&mut deadline=>break,
            result=lines.next_line()=>match result.map_err(|_|"无法读取转写结果。".to_string())? {
                Some(line) if line=="DENIED"=>return Err("麦克风权限未开启".into()),
                Some(line) if line=="UNAVAILABLE"=>return Err("中文离线语音识别不可用。".into()),
                Some(line) if line.starts_with("TEXT:")=>transcript=line[5..].to_owned(),
                Some(_)=>{},
                None=>break,
            }
        }
    }
    Ok(transcript)
}

async fn run_inference(exe:&PathBuf,model:&PathBuf,prompt:&str,mut cancel:oneshot::Receiver<()>) -> Result<String,String> {
    let mut input=tempfile::NamedTempFile::new().map_err(|_|"无法创建临时输入。".to_string())?;
    input.write_all(prompt.as_bytes()).and_then(|_|input.flush()).map_err(|_|"无法读取拾录输入。".to_string())?;
    let mut cmd=Command::new(exe);
    cmd.args(["--offline","--no-conversation","--no-display-prompt","--simple-io"])
        .arg("--model").arg(model).arg("--file").arg(input.path())
        .args(["--ctx-size","4096","--threads","4","--n-predict","512","--temp","0.1","--top-p","0.9","--n-gpu-layers","0",
            "--reasoning","off","--json-schema",r#"{"type":"object"}"#])
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    if let Some(path)=exe.parent() { cmd.current_dir(path); }
    for (key,_) in std::env::vars_os() {
        if key.to_string_lossy().starts_with("LLAMA_ARG_") || key.to_string_lossy().starts_with("GGML_") {
            cmd.env_remove(key);
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let child=cmd.spawn().map_err(|_|"无法启动本机推理运行时。".to_string())?;
    let output=tokio::select! {
        _=&mut cancel=>return Err("解析已取消。".into()),
        result=tokio::time::timeout(Duration::from_secs(180),child.wait_with_output())=>{
            result.map_err(|_|"本机解析超时，请尝试缩短输入。".to_string())?
                .map_err(|_|"本机模型解析失败。".to_string())?
        }
    };
    if !output.status.success() { return Err("本机模型解析失败，请检查模型及可用内存。".into()); }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}
