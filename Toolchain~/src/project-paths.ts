import { isAbsolute, relative, sep } from 'node:path'

export const reservedOnWindows = /[. ]$|^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])\s*(?:\.|$)/i

export function cleanFileName(value: unknown): string {
  const name = String(value ?? '').trim()
  if (!name || name === '.' || name === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(name)) return ''
  return process.platform === 'win32' && reservedOnWindows.test(name) ? '' : name
}

export function projectRelativePath(project: string, file: string): string {
  const path = relative(project, file)
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path) ? '' : path
}
