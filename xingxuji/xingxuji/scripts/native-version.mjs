import { readFile, writeFile } from 'node:fs/promises'

const file = new URL('../.env', import.meta.url)
const source = await readFile(file, 'utf8')
const version = process.env.VITE_APP_VERSION || source.match(/^VITE_APP_VERSION=(.+)$/m)?.[1].trim()
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('VITE_APP_VERSION must contain three version numbers')
const [major, minor, patch] = version.split('.').map(Number)
const code = major * 1_000_000 + minor * 1_000 + patch
const edit = async (name, transform) => {
  const url = new URL('../' + name, import.meta.url)
  let content
  try { content = await readFile(url, 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  await writeFile(url, transform(content))
}
await Promise.all([
  edit('src-tauri/tauri.conf.json', content => {
    const config = JSON.parse(content)
    config.version = version
    const publicKey = process.env.TAURI_UPDATER_PUBLIC_KEY
    const endpoint = process.env.TAURI_UPDATER_ENDPOINT
    if ((publicKey || endpoint) && (!publicKey || !endpoint || !/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/(?:latest\/download|download\/[^/]+)\/latest\.json$/.test(endpoint))) {
      throw new Error('Configure both the updater public key and a GitHub Releases latest.json endpoint')
    }
    if (publicKey && endpoint) config.plugins = { ...config.plugins, updater: { pubkey: publicKey, endpoints: [endpoint] } }
    return JSON.stringify(config, null, 2) + '\n'
  }),
  edit('android/app/build.gradle', content => content.replace(/versionCode \d+/, 'versionCode ' + code)
    .replace(/versionName "[^"]*"/, 'versionName "' + version + '"')),
  edit('ios/App/App.xcodeproj/project.pbxproj', content => content.replace(/CURRENT_PROJECT_VERSION = [^;]*;/g, 'CURRENT_PROJECT_VERSION = ' + code + ';')
    .replace(/MARKETING_VERSION = [^;]*;/g, 'MARKETING_VERSION = ' + version + ';')),
])
