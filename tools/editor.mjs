// Csay 编辑器启动器：复用同一版本的工作区服务，程序文件更新时接续同一端口。

import { fork, spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findUnityProject } from './editor-workspace.mjs'
import { editorPosition, findRunningEditor, readEditorBuild, reuseEditor, sameEditorBuild } from './editor-startup.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const background = args.includes('--background')
const wantsBackground = background || (process.platform === 'win32' && !noOpen)
const startArg = args.find((a) => !a.startsWith('--'))

let FILE = null
let WORKSPACE = ROOT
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
let build = readEditorBuild()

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
for (;;) {
  const workerArgs = port ? [FILE || WORKSPACE, '--no-open', '--editor-port=' + port] : args
  if (port && background) workerArgs.push('--background')
  if (port && !noOpen) workerArgs.push('--open-on-port-change')
  const workerOptions = background ? { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] } : {}
  const worker = fork(new URL('./editor-server.mjs', import.meta.url), workerArgs, workerOptions)
  let ready = false
  let restarting = false
  let pendingBuild = null
  worker.on('message', (listeningPort) => {
    if (listeningPort === 'idle') {
      restarting = false
      return
    }
    port = listeningPort
    ready = true
    if (process.connected) process.send('ready')
  })
  const check = setInterval(() => {
    if (!ready || restarting || !worker.connected) return
    let latest
    try { latest = readEditorBuild() } catch {
      // 覆盖安装或恢复备份时，程序目录可能正在替换。
      pendingBuild = null
      return
    }
    if (sameEditorBuild(build, latest)) {
      pendingBuild = null
      return
    }
    if (!pendingBuild || !sameEditorBuild(pendingBuild, latest)) {
      pendingBuild = latest
      return
    }
    restarting = true
    build = latest
    console.log('检测到 Csay 程序更新，正在重启编辑器服务。')
    worker.send('restart')
  }, 2000)
  const exitCode = await new Promise((done) => {
    worker.once('error', (error) => { console.error(error.message); done(1) })
    worker.once('exit', (code) => done(code ?? 1))
  })
  clearInterval(check)
  if (!restarting || exitCode !== 0) {
    process.exitCode = exitCode
    break
  }
}
