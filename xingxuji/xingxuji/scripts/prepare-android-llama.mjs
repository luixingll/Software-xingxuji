import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdtemp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

const version = 'b9723'
const expected = '651d41159ad2362801f24787b7b0075ba3cce619b17f32859d0f246d938c62af'
const cache = fileURLToPath(new URL('../android/app/build/archive-engine/', import.meta.url))
const archive = join(cache, 'llama-android.tar.gz')
const nativeDir = join(cache, 'jni/arm64-v8a')
const vendor = 'https://github.com/ggml-org/llama.cpp/releases/download'
const library = /^(libggml(?:-base|-cpu-.+)?|libllama(?:-common|-completion-impl)?)\.so$/
const required = ['libllama.so','libllama-common.so','libllama-completion-impl.so','libggml.so','libggml-base.so']

await mkdir(cache, { recursive:true })
async function hash(path) {
  try {
    const digest = createHash('sha256')
    for await (const data of createReadStream(path)) digest.update(data)
    return digest.digest('hex')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return ''
  }
}
const supplied = process.env.XINGXUJI_ANDROID_LLAMA_ARCHIVE
if (supplied) {
  if (await hash(supplied) !== expected) throw new Error('Local Android llama.cpp archive checksum mismatch.')
  await copyFile(supplied,archive)
}
if (await hash(archive) !== expected) {
  const response = await fetch(`${vendor}/${version}/llama-${version}-bin-android-arm64.tar.gz?download=true`,
    { signal:AbortSignal.timeout(600_000) })
  if (!response.ok || !response.body) throw new Error(`Failed to download Android llama.cpp: ${response.status}`)
  const pending = archive + '.part'
  try {
    await pipeline(Readable.fromWeb(response.body),createWriteStream(pending))
    if (await hash(pending) !== expected) throw new Error('Downloaded Android llama.cpp checksum mismatch.')
    await rename(pending,archive)
  } finally { await rm(pending,{force:true}) }
}
const staging = await mkdtemp(join(tmpdir(),'xingxuji-llama-'))
try {
  execFileSync('tar',['-xzf',archive,'-C',staging])
  const unpacked = join(staging,'llama-' + version)
  const names = await readdir(unpacked)
  if (!required.every(file=>names.includes(file)) || !names.some(file=>/^libggml-cpu-/.test(file))) {
    throw new Error('Incomplete Android llama.cpp runtime.')
  }
  await mkdir(nativeDir,{recursive:true})
  await copyFile(join(unpacked,'llama-completion'),join(nativeDir,'libarchive-engine.so'))
  for (const name of names.filter(name=>library.test(name))) {
    await copyFile(join(unpacked,name),join(nativeDir,name))
  }
  await writeFile(join(cache,'revision'),version+'\n')
} finally { await rm(staging,{recursive:true,force:true}) }
