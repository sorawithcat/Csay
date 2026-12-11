import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findUnityAssetProject, findUnityProject, isWithinUnityDirectory } from '../src/unity-project.ts'

export { findUnityAssetProject, findUnityProject }

const unityExamples = fileURLToPath(new URL('../examples/Unity/', import.meta.url))
const unityHotExamples = join(unityExamples, '热重载')

export function usesUnitySource(file, project = findUnityAssetProject(file)) {
  return !!project || (isWithinUnityDirectory(unityExamples, file) && !isWithinUnityDirectory(unityHotExamples, file))
}
