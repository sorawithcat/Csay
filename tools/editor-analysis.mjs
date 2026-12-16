import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkSyntaxChange, diagnoseSource, invalidateEditorSource } from '../src/loader.ts'
import { sameSourceStat } from '../src/source-cache.ts'
import { projectPathKey } from '../src/project-paths.ts'
import { collectProgramSources, editorVariableTable, variableTable } from './符号索引.mjs'
import { diskEvents, diskMonitor } from './editor-disk.mjs'
import { startTiming } from '../src/timings.ts'
import { UNITY_ALIAS_FILE } from '../src/unity-aliases.ts'
import { validateEditorRepairs } from './editor-repairs.mjs'
import { findUnityAssetProject, usesUnitySource } from './editor-workspace.mjs'

// 诊断和补全共享同一次加载的源码快照，不跨请求保留语义标注或泛型展开后的语法树。
const recent = new Map()
const budget = 4 * 1024 * 1024
let retained = 0
let nextSourceVersion = 0
let nextDocumentVersion = 0

diskEvents.on('change', file => {
  invalidateEditorSource(file)
  const key = projectPathKey(file)
  for (const item of recent.values()) {
    // 继续接受基于原文档版本的增量编辑和未保存缓冲区，只重算依赖它的诊断。
    if (item.diskPaths?.has(key)) item.stale = true
  }
})

function diskVersion(path) {
  try { return statSync(path, { bigint: true, throwIfNoEntry: false }) }
  catch { return null }
}

function isCurrent(versions, sourceOverride) {
  for (const [path, previous] of versions) {
    const buffer = sourceOverride?.(path)
    if (buffer !== undefined || typeof previous === 'string') {
      if (buffer !== previous) return false
      continue
    }
    const current = diskVersion(path)
    if (current === null || previous === null) return false
    if (previous === undefined ? current !== undefined : !current || !sameSourceStat(previous, current)) return false
  }
  return true
}

export function analyzeDocument(file, text, sourceOverride, collectVariables) {
  const elapsed = startTiming('editor-check')
  const entry = resolve(file)
  const project = findUnityAssetProject(entry)
  const unity = usesUnitySource(entry, project)
  const aliasFile = project && join(project.assets, UNITY_ALIAS_FILE)
  const previous = recent.get(entry)
  if (previous) {
    recent.delete(entry)
    if (!previous.stale && previous.text === text && previous.collectVariables === collectVariables && previous.unity === unity && previous.aliasFile === aliasFile &&
        isCurrent(previous.versions, sourceOverride)) {
      recent.set(entry, previous)
      elapsed?.({ hit: true, files: previous.result.files.length })
      return previous.result
    }
    retained -= previous.size
  }

  const versions = new Map()
  if (aliasFile) versions.set(aliasFile, diskVersion(aliasFile))
  const inputs = new Set([entry])
  const importSites = collectVariables ? undefined : new Map()
  let size = text.length
  let variables, probeEdit
  const sources = collectVariables && collectProgramSources(entry, previous?.layers)
  const loaded = diagnoseSource(entry, text, {
    unity, detectUnityBehaviour: true, sourceOverride,
    onSource: sources?.visit,
    onEntryRecovery(probe) { probeEdit = probe },
    onEntryScopes: collectVariables && ((unit, scopes) => { variables = collectVariables(unit, scopes) }),
    onDependency(path, version, from, directive) {
      // 传递依赖的错误指向入口里引入它的那条指令。
      const { line, col, range } = directive
      importSites?.set(path, from === entry ? { line, col, range } : importSites.get(from))
      inputs.add(path)
      versions.set(path, version)
      size += path.length + (typeof version === 'string' ? version.length : 0)
    },
  })
  const diags = validateEditorRepairs(loaded.diags, path => {
    if (!path || path === entry) return text
    try { return sourceOverride?.(path) ?? readFileSync(path, 'utf8') }
    catch { return undefined }
  }, checkSyntaxChange, probeEdit && ((path, edit) => path === entry ? probeEdit(edit) : undefined))
  // 使用读取依赖时的版本。检查结束后重新 stat 会把分析期间发生的修改误记为已处理。
  const diskInputs = []
  let diskPaths
  for (const [path, version] of versions) {
    if (typeof version === 'string') continue
    diskPaths ??= new Set()
    diskPaths.add(projectPathKey(path))
    diskInputs.push([path, diskMonitor.stamp(path, version)])
    size += 128 + path.length
  }
  const result = { diags, files: [...inputs], unitySource: loaded.unitySource, diskInputs }
  if (sources) {
    const snapshot = sources.finish()
    const old = previous?.result.sources
    const indices = new Map(previous?.layers?.map((layer, index) => [layer, index]))
    const reused = sources.files.map(layer => indices.get(layer) ?? -1)
    const same = old && old.unityAliasSource === snapshot.unityAliasSource &&
      old.files.length === reused.length && reused.every((prior, index) => prior === index)
    result.sources = same ? old : { ...snapshot, version: ++nextSourceVersion, base: old?.version, reused }
    size += snapshot.unityAliasSource?.length ?? 0
    for (const layer of sources.files) {
      if (typeof versions.get(layer.path) !== 'string') size += layer.text.length
      if (layer.text !== layer.exported) size += layer.exported.length
      size += (layer.hidden.length + layer.globals.length) * 32
    }
  } else result.importSites = importSites
  if (variables) {
    result.variables = variables
    size += variableTable(variables).size
  }
  size += diags.length * 256
  if (size <= budget) {
    for (const [key, item] of recent) {
      if (recent.size < 128 && retained + size <= budget) break
      recent.delete(key)
      retained -= item.size
    }
    recent.set(entry, { text, unity, aliasFile, versions, diskPaths, result, size, collectVariables, layers: sources?.files,
      version: ++nextDocumentVersion })
    retained += size
  }
  elapsed?.({ hit: false, files: result.files.length })
  return result
}

// 只接受同一服务、同一路径最后确认的源码版本。多窗口交错或缓存淘汰时由客户端重发全文。
export function readEditorDocument(file, body, makeOverride, instance) {
  const entry = resolve(file)
  const prior = recent.get(entry)
  const matched = prior && body.documentVersion === instance + '/' + prior.version
  let text
  if (body.edit !== undefined) {
    if (!matched) return null
    const { start, end, insert } = body.edit ?? {}
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
        end > prior.text.length || typeof insert !== 'string') {
      throw Object.assign(new Error('源码修改范围无效，请重新检查。'), { status: 400 })
    }
    text = start === end && !insert ? prior.text : prior.text.slice(0, start) + insert + prior.text.slice(end)
  } else text = String(body.text ?? '')

  let buffers = body.buffers
  if (body.bufferVersions) {
    buffers = Object.assign(Object.create(null), buffers)
    for (const [path, version] of Object.entries(body.bufferVersions)) {
      const buffer = recent.get(resolve(path))
      if (!buffer || version !== instance + '/' + buffer.version) return null
      buffers[path] = buffer.text
    }
  }
  return { entry, text, sourceOverride: makeOverride(buffers), matched }
}

export function checkEditorDocument(file, body, makeOverride, instance) {
  const snapshot = readEditorDocument(file, body, makeOverride, instance)
  if (!snapshot) return null
  const { entry, text, sourceOverride, matched } = snapshot
  const versioned = typeof body.documentVersion === 'string'
  const { sources, ...checked } = analyzeDocument(entry, text, sourceOverride, editorVariableTable)
  const saved = recent.get(entry)
  if (versioned && saved) {
    checked.documentVersion = instance + '/' + saved.version
    const table = variableTable(checked.variables)
    if (table) {
      checked.variableVersion = instance + '/' + table.id
      const base = matched && body.variableVersion
      if (base === checked.variableVersion || (table.delta && base === instance + '/' + table.delta.base)) {
        delete checked.variables
        checked.variableEdit = base === checked.variableVersion ? null : table.delta
      }
    }
  }
  if (checked.variables) checked.variables = checked.variables.toArray()
  if (sources && typeof body.sourceVersion === 'string') {
    const version = instance + '/' + sources.version
    if (body.sourceVersion !== version) {
      const delta = sources.base !== undefined && body.sourceVersion === instance + '/' + sources.base
      const files = delta ? sources.files.map((file, i) => sources.reused[i] < 0 ? file : sources.reused[i]) : sources.files
      checked.sources = { files, unityAliasSource: sources.unityAliasSource, version }
    }
  }
  return checked
}
