// node tests/输入输出.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile, findCompiler } from '../src/compiler.ts'
import { generate } from '../src/codegen.ts'
import { generateCSharp } from '../src/csharp.ts'
import { loadProgramSource } from '../src/loader.ts'

const dir = mkdtempSync(join(tmpdir(), 'csay-io-'))
try {
  const path = join(dir, '主.csay')
  for (const call of ['输入(1)', '询问()', '询问(1)', '断言(1)', '退出("错")', '命令行参数(1)', '打印(1, 断言(真))']) {
    const { diags } = loadProgramSource(path, call + ';')
    assert.ok(diags.some(d => d.message.includes(call.split('(')[0])), call)
  }
  const { unit, diags } = loadProgramSource(path, `
列表<文本> 参数 = 命令行参数();
打印(参数.数量, 参数[0], 参数[1], 参数[2], 参数[3]);
打印();
打印("一行");
列表<文本> 清单 = 新 列表<文本>();
清单.追加("茶");
表<文本, 整数> 库存 = 新 表<文本, 整数>();
库存["茶"] = 5;
打印(清单, 库存);
整数[] 编号 = [3, 7];
打印(编号);
任意 装箱 = 编号;
打印(装箱);
打印(装箱, 真);
打印(命令行参数().数量);
整数 轮次 = 0;
整数 下一次() { 轮次 += 1; 返回 轮次; }
打印(下一次(), 下一次(), 轮次);
文本 首行 = 输入();
打印(首行, 真, 42, 空);
打印(输入("姓名"));
输入();
文本 下一行 = 询问("提示");
断言(下一行 == "", "询问读到文件末尾");
断言(输入() == "", "输入读到文件末尾");
打印("结束");
退出();
`)
  assert.deepEqual(diags, [])
  const run = (exe, args, input = '') => execFileSync(exe, args, { cwd: dir, input,
    env: { ...process.env, CSAY_NO_PAUSE: '1' }, windowsHide: true, encoding: 'utf8', timeout: 90000 })
    .replaceAll('\r\n', '\n')
  const args = ['甲', '乙 丙', '', '🐉']
  const input = '中文\r\n小明\n跳过\n'
  const expected = '4 甲 乙 丙  🐉\n\n一行\n["茶"] {"茶":5}\n[3,7]\n[3,7]\n[3,7] 真\n4\n1 2 2\n中文 真 42 空\n姓名小明\n提示结束\n'
  const c = join(dir, 'IO.c')
  const exe = join(dir, process.platform === 'win32' ? 'IO.exe' : 'IO')
  writeFileSync(c, generate(unit, path).code)
  compile(findCompiler(), c, exe, dir)
  assert.equal(run(exe, args, input), expected)
  writeFileSync(join(dir, 'IO.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>')
  writeFileSync(join(dir, 'IO.cs'), generateCSharp(unit))
  run('dotnet', ['build', '-c', 'Release'])
  assert.equal(run('dotnet', ['bin/Release/net9.0/IO.dll', ...args], input), expected)
  console.log('原生与 C# 的参数、空行、多值打印、求值顺序、输入结束和默认退出码通过')
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
