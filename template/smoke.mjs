// smoke.mjs · 用 rule-debugger 跑当前工程冒烟流程
// 用法：node smoke.mjs（或 npm run smoke）
// 配置：src/debug.json { keyword, bookIndex, chapterIndex, offline, strictApi, cassette }
// 调试器位置可通过环境变量 LEGADO_FORGE_HOME 或 LEGADO_DEBUGGER 指定。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const DEBUG_FILE = 'src/debug.json';

function fail(msg) {
  console.error('✘ ' + msg);
  process.exit(1);
}

function findDebugger() {
  const candidates = [];
  if (process.env.LEGADO_DEBUGGER) candidates.push(process.env.LEGADO_DEBUGGER);
  if (process.env.LEGADO_FORGE_HOME) {
    candidates.push(path.join(process.env.LEGADO_FORGE_HOME, 'rule-debugger', 'bin', 'legado-debug.mjs'));
  }
  candidates.push(path.resolve(ROOT, '..', 'rule-debugger', 'bin', 'legado-debug.mjs'));
  candidates.push(path.resolve(ROOT, '..', 'legado-source-forge', 'rule-debugger', 'bin', 'legado-debug.mjs'));
  for (const file of candidates) {
    if (file && fs.existsSync(file)) return file;
  }
  fail('找不到 rule-debugger：请设置 LEGADO_FORGE_HOME 指向 legado-source-forge 仓库');
}

const debugPath = path.join(ROOT, DEBUG_FILE);
if (!fs.existsSync(debugPath)) fail('缺少 src/debug.json，请先运行 node scaffold.mjs');
const cfg = JSON.parse(fs.readFileSync(debugPath, 'utf8'));
if (!cfg.keyword || !String(cfg.keyword).trim()) {
  fail('请在 src/debug.json 中填写 keyword（搜索关键词）后再运行 smoke');
}

const args = [
  '--project', ROOT,
  '--flow',
  '--key', String(cfg.keyword),
  '--book-index', String(cfg.bookIndex ?? 0),
  '--chapter-index', String(cfg.chapterIndex ?? 0),
];
if (cfg.offline) args.push('--offline');
if (cfg.strictApi) args.push('--strict-api');
if (cfg.cassette) args.push('--cassette', path.resolve(ROOT, cfg.cassette));

const res = spawnSync(process.execPath, [findDebugger(), ...args], { stdio: 'inherit', cwd: ROOT });
process.exit(res.status ?? 1);
