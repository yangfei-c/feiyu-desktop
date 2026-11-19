'use strict';

const { existsSync, mkdirSync, statSync } = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const source = path.resolve(__dirname, '../src/native/foreground.cs');
const binary = path.resolve(__dirname, '../.cache/native/foreground.exe');

if (process.platform !== 'win32') throw new Error('飞羽桌面助手目前仅支持 Windows。');
if (!existsSync(binary) || statSync(source).mtimeMs > statSync(binary).mtimeMs) {
  const compiler = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!existsSync(compiler)) throw new Error('没有找到 Windows 的 .NET Framework C# 编译器。');
  mkdirSync(path.dirname(binary), { recursive: true });
  const result = spawnSync(compiler, ['/nologo', '/optimize+', '/target:exe', '/out:' + binary, source], {
    stdio: 'inherit', windowsHide: true
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
