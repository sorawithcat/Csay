// 子进程专用。保留真实目录通知、文件标识、内容和长度，模拟时间精度不足的文件系统。
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { resolve } from 'node:path'

const file = resolve(new URL(import.meta.url).searchParams.get('file'))
function fixed(path, stat) {
  if (path === file && typeof stat?.mtimeNs === 'bigint') stat.ctimeNs = stat.mtimeNs = 1n
  return stat
}
const { statSync } = fs
fs.statSync = (path, ...args) => fixed(path, statSync(path, ...args))
for (const method of ['stat', 'lstat']) {
  const read = fs.promises[method]
  fs.promises[method] = async (path, ...args) => fixed(path, await read(path, ...args))
}
syncBuiltinESMExports()
