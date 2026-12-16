// 可选的阶段耗时只走标准错误流，避免混入程序输出或语言服务协议。
const enabled = process.env.CSAY_TIMINGS === '1'

export function startTiming(stage: string) {
  if (!enabled) return
  const start = performance.now()
  return (details?: Record<string, number | boolean | string>) => {
    const ms = Math.round((performance.now() - start) * 1000) / 1000
    process.stderr.write(JSON.stringify({ csay: stage, ms, ...details }) + '\n')
  }
}
