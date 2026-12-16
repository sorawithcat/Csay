import { existsSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export function isWithinUnityDirectory(directory: string, path: string): boolean {
  const fromDirectory = relative(directory, path)
  return fromDirectory !== '..' && !fromDirectory.startsWith('..' + sep) && !isAbsolute(fromDirectory)
}

function unityProjectAt(root: string) {
  if (!existsSync(join(root, 'ProjectSettings', 'ProjectVersion.txt'))) return null
  const assets = join(root, 'Assets')
  if (!statSync(assets, { throwIfNoEntry: false })?.isDirectory()) return null
  return { name: basename(root), root, assets }
}

export function findUnityProject(directory: string) {
  const start = resolve(directory)
  const direct = unityProjectAt(start)
  if (direct) return direct
  for (let dir = start; dirname(dir) !== dir; dir = dirname(dir)) {
    if (basename(dir).toLowerCase() !== 'assets') continue
    const project = unityProjectAt(dirname(dir))
    if (project) return project
  }
  return null
}

export function findUnityAssetProject(path: string) {
  const asset = resolve(path)
  // 普通文件不可能位于 Unity 的 Assets 下，避免每次键入都访问 ProjectSettings。
  if (!/[\\/]assets(?:[\\/]|$)/i.test(asset)) return null
  const project = findUnityProject(dirname(asset))
  return project && isWithinUnityDirectory(project.assets, asset) ? project : null
}
