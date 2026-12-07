import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const externalEditorConfigPath = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Csay', 'editor', 'external-editors.json')

export function readExternalEditorConfig() {
  try { return JSON.parse(readFileSync(externalEditorConfigPath, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error }
}

export function saveExternalEditorConfig(config) {
  mkdirSync(dirname(externalEditorConfigPath), { recursive: true })
  const temporary = `${externalEditorConfigPath}.${randomUUID()}.tmp`
  writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n')
  renameSync(temporary, externalEditorConfigPath)
}
