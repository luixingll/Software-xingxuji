$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$engine = $null
try {
  Add-Type -AssemblyName System.Speech
  $recognizer = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
    Where-Object {$_.Culture.Name -eq 'zh-CN'} | Select-Object -First 1
  if (!$recognizer) { [Console]::WriteLine('UNAVAILABLE'); exit }
  $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($recognizer)
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  try { $engine.SetInputToDefaultAudioDevice() }
  catch { [Console]::WriteLine('DENIED'); exit }
  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(7)
  $null = Register-ObjectEvent $engine SpeechHypothesized -SourceIdentifier partial
  $null = Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier result
  $null = Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier finished
  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Single)
  do {
    $event = Wait-Event -Timeout 1
    if (!$event) { continue }
    $done = $event.SourceIdentifier -eq 'finished'
    $text = $event.SourceEventArgs.Result.Text
    if ($text) { [Console]::WriteLine('TEXT:' + ($text -replace '[\r\n]',' ')) }
    Remove-Event -EventIdentifier $event.EventIdentifier
  } until ($done)
} catch {
  [Console]::WriteLine('UNAVAILABLE')
} finally {
  if ($engine) { $engine.Dispose() }
}
