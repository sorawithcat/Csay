// Csay 编辑器启动器：复用同一版本的工作区服务，程序文件更新时接续同一端口。

import { fork, spawn } from 'node:child_process'
import { statSync, watch } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { findUnityProject } from './editor-workspace.mjs'
import { editorPosition, findRunningEditor, readEditorBuild, readEditorStartupBuild, reuseEditor, sameEditorBuild } from './editor-startup.mjs'
import { editorReleaseInstalling } from './editor-release.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const background = args.includes('--background')
const wantsBackground = background || (process.platform === 'win32' && !noOpen)
const startArg = args.find((a) => !a.startsWith('--'))

let FILE = null
let WORKSPACE = process.cwd()
let canProbe = true

if (startArg) {
  const start = resolve(startArg)
  const entry = statSync(start, { throwIfNoEntry: false })
  if (entry?.isDirectory()) {
    WORKSPACE = start
  } else if (entry?.isFile()) {
    FILE = start
    WORKSPACE = dirname(start)
  } else {
    canProbe = false
  }
}

const unityProject = findUnityProject(WORKSPACE)
if (unityProject) WORKSPACE = unityProject.assets
let build = readEditorStartupBuild()

if (canProbe) {
  const running = await findRunningEditor(WORKSPACE, !!unityProject, build, wantsBackground)
  if (running) {
    await reuseEditor(running, FILE, unityProject?.assets, editorPosition(args), noOpen)
    process.exit(0)
  }
}

if (canProbe && wantsBackground && !background) {
  const command = [...process.execArgv, fileURLToPath(import.meta.url), ...args, '--background']
  const supervisor = spawn(process.execPath, command, {
    env: { ...process.env, CSAY_EDITOR_STARTUP_BUILD: JSON.stringify(build) },
    detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const exitCode = await new Promise((done) => {
    supervisor.once('error', (error) => { console.error(error.message); done(1) })
    supervisor.once('exit', (code) => done(code ?? 1))
    supervisor.once('message', () => {
      supervisor.disconnect()
      supervisor.unref()
      done(0)
    })
  })
  if (exitCode !== 0) console.error('无法启动 Csay 编辑器。')
  process.exit(exitCode)
}

let port = 0
let recoveryAttempts = 0
for (;;) {
  const entry = FILE && statSync(FILE, { throwIfNoEntry: false })?.isFile() ? FILE : WORKSPACE
  const workerArgs = port ? [entry, '--no-open', '--editor-port=' + port] : args
  if (port && background) workerArgs.push('--background')
  if (port && !noOpen) workerArgs.push('--open-on-port-change')
  const workerOptions = background ? { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] } : {}
  const worker = fork(new URL('./editor-server.mjs', import.meta.url), workerArgs, {
    ...workerOptions,
    env: { ...process.env, CSAY_EDITOR_STARTUP_BUILD: JSON.stringify(build) },
  })
  let ready = false
  let readyAt = 0
  let stopRequested = false
  let restarting = false
  let pendingBuild = null
  let confirmBuildAfter = 0
  let fullBuildCheck = true
  let watchUnavailable = false
  let lastFullBuildCheck = 0
  let buildCheckTimer
  const changedFiles = new Set()
  const watchers = []
  function scheduleBuildCheck(wait) {
    clearTimeout(buildCheckTimer)
    buildCheckTimer = setTimeout(() => {
      buildCheckTimer = undefined
      checkBuildUpdate()
    }, wait).unref()
  }
  const markChanged = (directory, file) => {
    if (!file) fullBuildCheck = true
    else changedFiles.add(join(directory, file))
    scheduleBuildCheck(200)
  }
  try {
    watchers.push(watch(ROOT, { persistent: false }, (_, file) => {
      if (!file || ['package.json', 'tools', 'src'].includes(file)) markChanged('', file)
    }))
    for (const name of ['tools', 'src']) {
      watchers.push(watch(join(ROOT, name), { recursive: true, persistent: false }, (_, file) => markChanged(name, file)))
    }
  } catch { watchUnavailable = true }
  for (const watcher of watchers) watcher.on('error', () => { watchUnavailable = true })
  worker.on('message', (listeningPort) => {
    if (listeningPort === 'idle') {
      stopRequested = true
      return
    }
    if (!Number.isInteger(listeningPort)) return
    port = listeningPort
    ready = true
    readyAt = Date.now()
    if (process.connected) process.send('ready')
    scheduleBuildCheck(200)
  })
  function checkBuildUpdate() {
    if (!ready || restarting || !worker.connected) return
    const now = Date.now()
    const scanAll = watchUnavailable || fullBuildCheck || now - lastFullBuildCheck >= 30_000
    if (!scanAll && changedFiles.size === 0 && !pendingBuild) return
    let latest
    try {
      if (editorReleaseInstalling(ROOT)) {
        pendingBuild = null
        fullBuildCheck = true
        scheduleBuildCheck(2000)
        return
      }
      latest = readEditorBuild(scanAll ? undefined : changedFiles)
      if (scanAll) lastFullBuildCheck = now
    } catch {
      // 覆盖安装或恢复备份时，程序目录可能正在替换。
      pendingBuild = null
      fullBuildCheck = true
      scheduleBuildCheck(2000)
      return
    }
    if (sameEditorBuild(build, latest)) {
      pendingBuild = null
      fullBuildCheck = false
      changedFiles.clear()
      return
    }
    if (!pendingBuild || !sameEditorBuild(pendingBuild, latest)) {
      pendingBuild = latest
      confirmBuildAfter = Date.now() + 2000
      // 如果版本变化由全量检查发现，再做一次全量检查确认写入已结束。
      fullBuildCheck = scanAll
      scheduleBuildCheck(2000)
      return
    }
    if (Date.now() < confirmBuildAfter) {
      scheduleBuildCheck(confirmBuildAfter - Date.now())
      return
    }
    restarting = true
    const previous = build
    build = latest
    console.log('检测到 Csay 程序更新，正在重启编辑器服务。')
    worker.send('restart', (error) => {
      if (error) {
        build = previous
        restarting = false
        scheduleBuildCheck(2000)
      }
    })
  }
  const check = setInterval(() => {
    if (watchUnavailable || Date.now() - lastFullBuildCheck >= 30_000) checkBuildUpdate()
  }, 2000)
  const exitCode = await new Promise((done) => {
    worker.once('error', (error) => { console.error(error.message); done(1) })
    worker.once('exit', (code) => done(code ?? 1))
  })
  clearInterval(check)
  clearTimeout(buildCheckTimer)
  for (const watcher of watchers) watcher.close()
  if (stopRequested || !port) {
    process.exitCode = exitCode
    break
  }
  if (restarting && exitCode === 0) continue

  if (readyAt && Date.now() - readyAt >= 30_000) recoveryAttempts = 0
  if (recoveryAttempts >= 3) {
    console.error('无法恢复 Csay 编辑器服务。')
    process.exitCode = exitCode || 1
    break
  }
  // 保留已经打开的浏览器地址，短暂启动失败时在原端口重试。
  await delay(1_000 * ++recoveryAttempts)
}
