#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);

function run(script, args = rest) {
  const res = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}

if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
  console.log(`legado-forge <command> [args]

Commands:
  init <dir>        复制模板骨架到目标目录（目标必须不存在或为空）
  build [args]      模板装配（等同 node template/build.mjs）
  unbuild [args]    成品书源拆回模板（等同 node template/unbuild.mjs）
  scaffold [args]   补齐缺失骨架文件（等同 node template/scaffold.mjs）
  debug [args]      规则调试器（等同 node rule-debugger/bin/legado-debug.mjs）
  test              运行全部测试
`);
  process.exit(0);
}

if (cmd === 'init') {
  const target = rest[0];
  if (!target) {
    console.error('用法：legado-forge init <dir>');
    process.exit(2);
  }
  const dest = path.resolve(target);
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    console.error(`目标目录非空：${dest}`);
    process.exit(1);
  }
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(path.join(ROOT, 'template'), dest, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}dist`) && !src.endsWith('dist'),
  });
  console.log(`已创建书源工程：${dest}`);
  process.exit(0);
}

if (cmd === 'debug') run(path.join(ROOT, 'rule-debugger', 'bin', 'legado-debug.mjs'));
if (cmd === 'build') run(path.join(ROOT, 'template', 'build.mjs'));
if (cmd === 'unbuild') run(path.join(ROOT, 'template', 'unbuild.mjs'));
if (cmd === 'scaffold') run(path.join(ROOT, 'template', 'scaffold.mjs'));
if (cmd === 'test') {
  const testDir = path.join(ROOT, 'rule-debugger', 'test');
  const files = fs.readdirSync(testDir)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => path.join(testDir, name));
  const res = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}

console.error(`未知命令：${cmd}\n用 legado-forge --help 查看用法`);
process.exit(2);
