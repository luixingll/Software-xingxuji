import { initializeLocalArchive, localArchiveReady, readLegacyEnvelope, writeLegacyEnvelope } from '../repository/local/index.ts'

export const initializeArchive = initializeLocalArchive

export function readArchive(key) {
  return localArchiveReady() ? readLegacyEnvelope(key) : localStorage.getItem(key)
}

export async function writeArchive(key, value, version) {
  if (localArchiveReady()) await writeLegacyEnvelope(key, value, version)
  else localStorage.setItem(key, value)
}
