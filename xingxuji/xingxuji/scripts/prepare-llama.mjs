import { readFile, writeFile, access } from 'node:fs/promises'

const moduleRoot = new URL('../node_modules/llama-cpp-capacitor/', import.meta.url)
const metadata = JSON.parse(await readFile(new URL('package.json', moduleRoot), 'utf8'))
if (metadata.version !== '0.1.5') throw new Error('Review Android prebuilt JNI configuration before updating llama-cpp-capacitor.')
await access(new URL('android/src/main/jniLibs/arm64-v8a/libllama-cpp-arm64.so', moduleRoot))
const build = new URL('android/build.gradle', moduleRoot)
const original = await readFile(build, 'utf8')
// Use the arm64 JNI binary from the pinned npm release. Keep the package's Swift build path.
const prepared = original.replace(/    externalNativeBuild \{[\s\S]*?^    \}\r?\n/m, '')
  .replace("classpath 'com.android.tools.build:gradle:8.7.2'", "classpath 'com.android.tools.build:gradle:8.13.0'")
if (prepared.includes('externalNativeBuild')) throw new Error('The Android llama build file has changed.')
if (prepared !== original) await writeFile(build, prepared)
