import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile, findCompiler } from '../src/compiler.ts'

export const cTimer = `
static double now_ms(void) {
#ifdef _WIN32
    int64_t ticks, freq;
    QueryPerformanceCounter(&ticks);
    QueryPerformanceFrequency(&freq);
    return (double)ticks * 1000 / freq;
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000.0 + t.tv_nsec / 1000000.0;
#endif
}
`

export function runTextPrograms(native, cs, cBody, csBody, report) {
  const dir = mkdtempSync(join(tmpdir(), 'csay-text-'))
  try {
    const run = (cmd, args = []) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 90000,
      env: { ...process.env, CSAY_NO_PAUSE: '1', DOTNET_TieredCompilation: '0' } })
    const file = join(dir, 'text.c')
    const exe = join(dir, process.platform === 'win32' ? 'text.exe' : 'text')
    const cc = findCompiler()
    writeFileSync(file, native.replace('int main(', cTimer + 'int main(').replace('g_csay_argv = argv;', '$&' + cBody))
    compile(cc, file, exe, dir)
    report(cc.name, run(exe))
    writeFileSync(join(dir, 'Text.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>')
    writeFileSync(join(dir, 'Text.cs'), cs.replace(/public static void Main\(\)\s*\{/, '$&' + csBody))
    run('dotnet', ['build', '-c', 'Release'])
    report('C#', run('dotnet', ['bin/Release/net9.0/Text.dll']))
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
