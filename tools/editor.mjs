// Csay 编辑器启动器：先检查同一工作区是否已有编辑器，再决定是否加载完整服务。
// 这样重复启动时不必加载解析器、代码生成器和文档模块。

import { existsSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import { findUnityProject } from './editor-workspace.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DEFAULT_PORT = 8124

const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const startArg = args.find((a) => !a.startsWith('--'))

let FILE = null
let WORKSPACE = ROOT
let canProbe = true

if (startArg) {
  const start = resolve(startArg)
  if (existsSync(start) && statSync(start).isDirectory()) {
    WORKSPACE = start
  } else if (existsSync(start) && extname(start) === '.csay') {
    FILE = start
    WORKSPACE = dirname(start)
  } else {
    canProbe = false
  }
}

const unityProject = findUnityProject(WORKSPACE)
if (unityProject) WORKSPACE = unityProject.assets

function editorUrl(port) {
  const query = FILE ? '&file=' + encodeURIComponent(FILE)
    : unityProject ? '&workspace=' + encodeURIComponent(WORKSPACE) : ''
  return 'http://127.0.0.1:' + port + '/?v=' + Date.now() + query
}

function openEditor(url) {
  if (noOpen) return
  try {
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } catch {}
}

function probeRunningEditor() {
  return new Promise((resolveProbe) => {
    const req = http.get({ host: '127.0.0.1', port: DEFAULT_PORT, path: '/api/health', timeout: 800 }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        try {
          const info = JSON.parse(body)
          resolveProbe(info && info.app === 'csay-editor' ? info : null)
        } catch {
          resolveProbe(null)
        }
      })
    })
    req.on('timeout', () => { req.destroy(); resolveProbe(null) })
    req.on('error', () => resolveProbe(null))
  })
}

if (canProbe) {
  const running = await probeRunningEditor()
  if (running && resolve(String(running.workspace)).toLowerCase() === resolve(WORKSPACE).toLowerCase()) {
    const url = editorUrl(DEFAULT_PORT)
    console.log((noOpen ? '编辑器已在运行：' : '编辑器已在运行，打开现有窗口：') + url)
    openEditor(url)
    process.exit(0)
  }
}

await import('./editor-server.mjs')
