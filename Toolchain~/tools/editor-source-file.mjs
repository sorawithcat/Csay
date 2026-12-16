import { closeSync, openSync, readFileSync, writeFileSync, renameSync, statSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export function replaceSourceFile(path, previous, next) {
  const expected = Buffer.isBuffer(previous) ? previous : Buffer.from(previous, 'utf8')
  const temporary = join(dirname(path), `.csay-${randomUUID()}.tmp`)
  const fd = openSync(temporary, 'wx', statSync(path).mode)
  let staged = true
  try {
    try { writeFileSync(fd, next, 'utf8') } finally { closeSync(fd) }
    // Windows 的读取句柄可能短暂阻止替换。每次提交前都要重新比对，包括暂存期间发生的外部保存。
    for (let delay = 4; ; delay *= 2) {
      const actual = readFileSync(path)
      if (!actual.equals(expected)) {
        throw Object.assign(new Error(`文件已在其他窗口修改：${path}`), { status: 409 })
      }
      try {
        renameSync(temporary, path)
        staged = false
        return
      } catch (error) {
        if (process.platform !== 'win32' || delay > 16 || !['EPERM', 'EBUSY'].includes(error.code)) throw error
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay)
      }
    }
  } finally {
    if (staged) rmSync(temporary, { force: true })
  }
}
