import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, sep } from 'node:path'

export const defaultProjectFile = '项目.csayproj'

export function projectTarget(target: { name?: string; entry?: string; output?: string }, defaultOutput?: string) {
  const entry = String(target?.entry ?? '').trim()
  const output = String(target?.output ?? '').trim() || (defaultOutput ?? basename(entry).replace(/\.csay$/i, ''))
  return { entry, output, name: String(target?.name ?? '').trim() || output }
}

/** 目录入口优先使用约定名称，只有一个自定义项目时也能从目录构建。 */
export function projectFile(dir: string): string {
  const standard = join(dir, defaultProjectFile)
  if (existsSync(standard) || !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return standard
  const files = readdirSync(dir, { withFileTypes: true }).filter(file => file.isFile() && /\.csayproj$/i.test(file.name))
  if (files.length > 1) throw new Error('目录中有多个项目，请指定 .csayproj 文件或将默认项目命名为项目.csayproj：' + dir)
  return files.length ? join(dir, files[0].name) : standard
}

export const reservedOnWindows = /[. ]$|^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])\s*(?:\.|$)/i

export function cleanFileName(value: unknown): string {
  const name = String(value ?? '').trim()
  if (!name || name === '.' || name === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(name)) return ''
  return process.platform === 'win32' && reservedOnWindows.test(name) ? '' : name
}

export const projectPathKey = (name: string): string => process.platform === 'win32' ? name.toLowerCase() : name

/** 资源也可能是目录下的文件，例如 “应用.exe/数据”。 */
export function conflictingResource(resources: string[], outputs: Iterable<string>): string | undefined {
  const names = new Set(Array.from(outputs, projectPathKey))
  return resources.find(resource => names.has(projectPathKey(resource.split('/', 1)[0])))
}

export function projectRelativePath(project: string, file: string): string {
  const path = relative(project, file)
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path) ? '' : path
}
