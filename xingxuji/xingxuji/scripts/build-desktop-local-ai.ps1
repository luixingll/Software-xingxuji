$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (![Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
  throw 'This full desktop build packages the Windows x64 inference runtime.'
}
$archive = Join-Path $project 'src-tauri/resources/llama-b9723.zip'
$runtime = Join-Path $project 'src-tauri/resources/llama'
$sha = '7E06B256252A799C3DC1E9DB97C8D79E1903A12F43EC6E18F1502BB5673551BD'
if (!(Test-Path -LiteralPath $archive)) {
  New-Item -ItemType Directory -Path (Split-Path -Parent $archive) -Force | Out-Null
  $pending = "$archive.part"
  Invoke-WebRequest -Uri 'https://github.com/ggml-org/llama.cpp/releases/download/b9723/llama-b9723-bin-win-cpu-x64.zip' -OutFile $pending
  if ((Get-FileHash -LiteralPath $pending).Hash -ne $sha) { throw 'Invalid llama.cpp release checksum.' }
  Move-Item -LiteralPath $pending -Destination $archive
}
if ((Get-FileHash -LiteralPath $archive).Hash -ne $sha) { throw 'Invalid llama.cpp release checksum.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
  New-Item -ItemType Directory -Path $runtime -Force | Out-Null
  foreach ($entry in $zip.Entries) {
    if ($entry.FullName -cmatch '^(llama-completion\.exe|[A-Za-z0-9_.-]+\.dll|LICENSE)$') {
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $runtime $entry.Name), $true)
    }
  }
} finally { $zip.Dispose() }
if (!(Test-Path -LiteralPath (Join-Path $runtime 'llama-completion.exe'))) { throw 'Missing offline inference runtime.' }

Push-Location $project
try {
  $env:VITE_TAURI_LOCAL_ARCHIVE = 'true'
  & ./node_modules/.bin/tauri.cmd build --config src-tauri/tauri.local-ai.conf.json
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally { Pop-Location }
