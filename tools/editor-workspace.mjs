import { existsSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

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
  if (!project) return null
  const withinAssets = relative(project.assets, asset)
  return withinAssets === '..' || withinAssets.startsWith('..' + sep) || isAbsolute(withinAssets) ? null : project
}
