import { existsSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const unityExamples = fileURLToPath(new URL('../examples/Unity/', import.meta.url))
const unityHotExamples = join(unityExamples, '热重载')

function isWithin(directory, path) {
  const fromDirectory = relative(directory, path)
  return fromDirectory !== '..' && !fromDirectory.startsWith('..' + sep) && !isAbsolute(fromDirectory)
}

function unityProjectAt(root) {
  if (!existsSync(join(root, 'ProjectSettings', 'ProjectVersion.txt'))) return null
  const assets = join(root, 'Assets')
  if (!statSync(assets, { throwIfNoEntry: false })?.isDirectory()) return null
  return { name: basename(root), root, assets }
}

export function findUnityProject(directory) {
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

export function findUnityAssetProject(path) {
  const asset = resolve(path)
  const project = findUnityProject(dirname(asset))
  return project && isWithin(project.assets, asset) ? project : null
}

export function usesUnitySource(file, project = findUnityAssetProject(file)) {
  return !!project || (isWithin(unityExamples, file) && !isWithin(unityHotExamples, file))
}
