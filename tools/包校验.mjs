// 检查 ZIP 的文件路径与暂存目录一致。
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { execFile, execFileSync } from 'node:child_process'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const packedAsset = /\.(?:gz|zip|7z|rar|png|jpe?g|webp|gif|mp4|m4v|mp3|opus|ogg|flac|webm|pdf|apk|vsix)$/i
const zipSetup = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem;"
const createStandardZip = '[IO.Compression.ZipFile]::CreateFromDirectory($env:CSAY_PACKAGE_STAGE, $env:CSAY_PACKAGE_ZIP, [IO.Compression.CompressionLevel]::Optimal, $false);'
const readEntries = String.raw`
$zip = [IO.Compression.ZipFile]::OpenRead($env:CSAY_PACKAGE_ZIP)
try {
    foreach ($entry in $zip.Entries) { if ($entry.Name -ne '') { $entry.FullName } }
} finally { $zip.Dispose() }
`
const createZip = String.raw`
function Test-CompressedAsset([IO.FileInfo] $file) {
    if ($file.Length -lt 131072 -or $file.Extension -notmatch $env:CSAY_PACKAGE_PACKED_ASSET) { return $false }

    $block = 8192
    $sample = [byte[]]::new($block * 3)
    $stream = $file.OpenRead()
    try {
        $offsets = @(0, [long]($file.Length / 2), ($file.Length - $block))
        for ($i = 0; $i -lt $offsets.Length; $i++) {
            $null = $stream.Seek($offsets[$i], [IO.SeekOrigin]::Begin)
            if ($stream.Read($sample, ($i * $block), $block) -ne $block) { return $false }
        }
    } finally { $stream.Dispose() }

    $buffer = [IO.MemoryStream]::new()
    try {
        $deflate = [IO.Compression.DeflateStream]::new($buffer, [IO.Compression.CompressionLevel]::Fastest, $true)
        try { $deflate.Write($sample, 0, $sample.Length) }
        finally { $deflate.Dispose() }
        return $buffer.Length -ge ($sample.Length * 0.98)
    } finally { $buffer.Dispose() }
}
$root = [IO.Path]::GetFullPath($env:CSAY_PACKAGE_STAGE).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
$archive = [IO.Compression.ZipFile]::Open($env:CSAY_PACKAGE_ZIP, [IO.Compression.ZipArchiveMode]::Create)
try {
    $pending = [Collections.Generic.Stack[string]]::new()
    $pending.Push($root)
    while ($pending.Count -gt 0) {
        $directory = $pending.Pop()
        $empty = $true
        foreach ($item in [IO.DirectoryInfo]::new($directory).EnumerateFileSystemInfos()) {
            $empty = $false
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw ('暂存目录包含链接：' + $item.FullName)
            }
            if ($item -is [IO.DirectoryInfo]) {
                $pending.Push($item.FullName)
                continue
            }
            $name = $item.FullName.Substring($root.Length).Replace('\', '/')
            $level = [IO.Compression.CompressionLevel]::Optimal
            if (Test-CompressedAsset $item) { $level = [IO.Compression.CompressionLevel]::NoCompression }
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $item.FullName, $name, $level)
        }
        if ($empty -and $directory -ne $root) {
            $null = $archive.CreateEntry($directory.Substring($root.Length).Replace('\', '/') + '/')
        }
    }
} finally { $archive.Dispose() }
`

function normalize(p) {
  return String(p).replace(/\\/g, '/').replace(/^\.\//, '')
}

function archiveOptions(zipPath, stage) {
  return {
    encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, CSAY_PACKAGE_ZIP: zipPath,
      ...(stage === undefined ? {} : { CSAY_PACKAGE_STAGE: stage, CSAY_PACKAGE_PACKED_ASSET: packedAsset.source }) },
  }
}

function entryNames(text) {
  return text.split(/\r?\n/).map(normalize).filter(Boolean).sort()
}

export async function createAndVerifyPackage(zipPath, stage) {
  const expected = packageFiles(stage, true)
  const adaptive = expected.some(file =>
    packedAsset.test(file) && statSync(join(stage, file), { throwIfNoEntry: false })?.size >= 131072)
  let stdout
  try {
    ({ stdout } = await execFileAsync('powershell.exe',
      ['-NoProfile', '-Command', zipSetup + (adaptive ? createZip : createStandardZip) + readEntries], archiveOptions(zipPath, stage)))
  } catch (error) {
    throw new Error(error.stderr?.trim() || error.message, { cause: error })
  }
  return verifyEntries(expected, entryNames(stdout))
}

export function createAndVerifyWindowsInstaller(zipPath, stage) {
  const file = join(stage, 'package.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...manifest, name: 'csay' }, null, 2) + '\n')
  return createAndVerifyPackage(zipPath, stage)
}

export function packageFiles(root, rejectLinks = false) {
  const out = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.push(normalize(relative(root, full)))
      else if (rejectLinks && entry.isSymbolicLink()) throw new Error('暂存目录包含链接：' + full)
    }
  }
  walk(root)
  return out.sort()
}

export function zipFiles(zipPath) {
  const text = execFileSync('powershell.exe',
    ['-NoProfile', '-Command', zipSetup + readEntries], archiveOptions(zipPath))
  return entryNames(text)
}

export function verifyPackage(zipPath, stage, actual = zipFiles(zipPath)) {
  return verifyEntries(packageFiles(stage), actual)
}

function verifyEntries(expected, actual) {
  const expectedFiles = new Set(expected)
  const archivedFiles = new Set()
  const duplicates = new Set()
  for (const file of actual) {
    if (archivedFiles.has(file)) duplicates.add(file)
    archivedFiles.add(file)
  }
  const missing = expected.filter((f) => !archivedFiles.has(f))
  const extra = actual.filter((f) => !expectedFiles.has(f))
  if (missing.length || extra.length || duplicates.size) {
    const parts = []
    if (missing.length) parts.push('缺少：' + missing.join('、'))
    if (extra.length) parts.push('多出：' + extra.join('、'))
    if (duplicates.size) parts.push('重复：' + [...duplicates].join('、'))
    throw new Error('安装包内容校验失败：' + parts.join('；'))
  }
  return { files: expected.length }
}
