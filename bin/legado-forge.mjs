#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DEFAULT_META, META_KEYS, RULES } from '../template/layout.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);

function run(script, args = rest, cwd = process.cwd()) {
  const res = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', cwd });
  process.exit(res.status ?? 1);
}

function fail(msg, code = 1) {
  console.error('✘ ' + msg);
  process.exit(code);
}

function hasSrc(dir) {
  const src = path.join(dir, 'src');
  return fs.existsSync(src) && fs.statSync(src).isDirectory();
}

function splitProjectArg(list) {
  let project = null;
  const args = [];
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    if (a === '--project') {
      project = list[++i];
      if (!project) fail('--project 缺少目录参数', 2);
    } else if (a.startsWith('--project=')) {
      project = a.slice('--project='.length);
    } else {
      args.push(a);
    }
  }
  return { project, args };
}

function resolveProject(rawArgs, scriptName) {
  const { project, args } = splitProjectArg(rawArgs);
  if (project) {
    const dir = path.resolve(project);
    const script = path.join(dir, scriptName);
    if (!fs.existsSync(script)) fail(`项目缺少 ${scriptName}: ${dir}（请确认这是用 legado-forge init 创建的工程）`);
    return { dir, script, args };
  }
  const cwd = process.cwd();
  if (hasSrc(cwd) && fs.existsSync(path.join(cwd, scriptName))) {
    return { dir: cwd, script: path.join(cwd, scriptName), args };
  }
  const dir = path.join(ROOT, 'template');
  return { dir, script: path.join(dir, scriptName), args };
}

function absolutizeUnbuildArgs(list, projectDir) {
  const out = [];
  let sawSource = false;
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    if (a === '--index') {
      out.push(a);
      if (list[i + 1] !== undefined) out.push(list[++i]);
      continue;
    }
    if (a.startsWith('--')) {
      out.push(a);
      continue;
    }
    if (!sawSource) {
      sawSource = true;
      const fromCwd = path.resolve(process.cwd(), a);
      out.push(fs.existsSync(fromCwd) ? fromCwd : path.resolve(projectDir, a));
    } else {
      out.push(a);
    }
  }
  return out;
}

if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
  console.log(`legado-forge <command> [args]

Commands:
  init <dir> [--minimal]        复制模板骨架到目标目录（--minimal 只生成基础规则组）
  build [--project <dir>] ...   装配当前/指定工程（等同项目内 node build.mjs）
  unbuild <json> [--index n]    成品书源拆回工程（支持 --project、--verify、--list）
  scaffold [--project <dir>]    补齐缺失骨架（--refresh 追加缺失字段导出）
  debug [args]                  规则调试器（支持 --project 等调试器参数）
  test                          运行全部测试

未指定 --project 时：当前目录含 src/ 则操作当前工程，否则回退到仓库内 template/。`);
  process.exit(0);
}

if (cmd === 'init') {
  const minimal = rest.includes('--minimal');
  const target = rest.find((a) => !a.startsWith('--'));
  if (!target) fail('用法：legado-forge init <dir> [--minimal]', 2);
  const dest = path.resolve(target);
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) fail(`目标目录非空：${dest}`);
  fs.mkdirSync(dest, { recursive: true });
  const templateDir = path.join(ROOT, 'template');
  if (!minimal) {
    fs.cpSync(templateDir, dest, {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}dist`) && !src.endsWith('dist') && !src.includes(`${path.sep}node_modules`),
    });
    console.log(`已创建书源工程：${dest}`);
    console.log('下一步：');
    console.log(`  cd ${path.relative(process.cwd(), dest) || '.'}`);
    console.log('  npm run scaffold');
    console.log('  npm run build');
    console.log('  npm run check');
    process.exit(0);
  }

  // 轻量模式：核心脚本 + meta/build + searchUrl + 四组常用规则字段；
  // 不生成 wrappers.json / jslib.js / optional / explore / review / 空 .js 原子。
  const coreFiles = ['build.mjs', 'layout.mjs', 'unbuild.mjs', 'scaffold.mjs', 'smoke.mjs', 'package.json', '.gitignore'];
  for (const file of coreFiles) fs.copyFileSync(path.join(templateDir, file), path.join(dest, file));
  const src = path.join(dest, 'src');
  fs.mkdirSync(path.join(src, 'shell'), { recursive: true });
  const meta = {};
  for (const k of META_KEYS) meta[k] = DEFAULT_META[k];
  meta.enabledExplore = false;
  fs.writeFileSync(path.join(src, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  fs.writeFileSync(path.join(src, 'build.json'), '{}\n');
  fs.writeFileSync(path.join(src, 'shell', 'searchUrl.js'),
    '// searchUrl：可写裸 URL、/path、{{}} 模板或 @js: 代码\n' +
    '// 当前仅注释 = 未启用；替换下面任意一行后参与构建\n' +
    '// /search?q={{key}}&page={{page}}\n' +
    '// @js:\n' +
    "// '/search?q=' + key\n");

  const minimalGroups = new Set(['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent']);
  for (const g of RULES) {
    if (!minimalGroups.has(g.key)) continue;
    fs.mkdirSync(path.join(src, 'rules', g.dir.replace(/^src\/rules\//, '')), { recursive: true });
    let textOut = `// ${g.key} 非代码字段（完整规则文本；null = 未启用）\n`;
    for (const f of g.fields) {
      if (f.kind === 'text' || f.kind === 'both') textOut += `\nexport const ${f.name} = null; // 未启用\n`;
    }
    fs.writeFileSync(path.join(src, g.dir.replace(/^src\//, ''), 'index.mjs'), textOut);
  }
  console.log(`已创建轻量书源工程：${dest}`);
  console.log('下一步：');
  console.log(`  cd ${path.relative(process.cwd(), dest) || '.'}`);
  console.log('  # 编辑 src/meta.json、src/shell/searchUrl.js 与 src/rules/{search,bookinfo,toc,content}/index.mjs');
  console.log('  npm run build');
  console.log('  npm run check');
  console.log('  npm run scaffold -- --refresh   # 需要完整六组骨架时再扩展');
  process.exit(0);
}

if (cmd === 'debug') run(path.join(ROOT, 'rule-debugger', 'bin', 'legado-debug.mjs'));

if (cmd === 'build') {
  const p = resolveProject(rest, 'build.mjs');
  run(p.script, p.args, p.dir);
}

if (cmd === 'scaffold') {
  const p = resolveProject(rest, 'scaffold.mjs');
  run(p.script, p.args, p.dir);
}

if (cmd === 'unbuild') {
  const p = resolveProject(rest, 'unbuild.mjs');
  run(p.script, absolutizeUnbuildArgs(p.args, p.dir), p.dir);
}

if (cmd === 'test') {
  const testDir = path.join(ROOT, 'rule-debugger', 'test');
  const files = fs.readdirSync(testDir)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => path.join(testDir, name));
  const res = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}

fail(`未知命令：${cmd}\n用 legado-forge --help 查看用法`, 2);
