import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HERE = import.meta.dirname;
const TEMPLATE = path.resolve(HERE, '..', '..', 'template');
const dirs = [];

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legado-template-test-'));
  fs.cpSync(TEMPLATE, dir, { recursive: true });
  dirs.push(dir);
  fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, 'src', 'meta.json'), JSON.stringify({
    bookSourceName: 'template-test',
    bookSourceUrl: 'https://example.test',
    bookSourceType: 0,
    enabled: true,
    enabledExplore: false,
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'src', 'wrappers.json'), '{}\n');
  return dir;
}

function build(dir) {
  const res = spawnSync(process.execPath, ['build.mjs'], { cwd: dir, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr + res.stdout);
  return JSON.parse(fs.readFileSync(path.join(dir, 'dist', 'template-test.json'), 'utf8'))[0];
}

test.after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

test('模板从零写源：searchUrl 裸 URL 自动按 raw 输出，不套 @js', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'searchUrl.js'), '/search?q={{key}}&page={{page}}\n');
  const book = build(dir);
  assert.equal(book.searchUrl, '/search?q={{key}}&page={{page}}');
});

test('模板从零写源：已带 @js: 前缀不二次包装', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'searchUrl.js'), '@js:\n\'/search?q=\' + key\n');
  const book = build(dir);
  assert.equal(book.searchUrl, "@js:\n'/search?q=' + key");
  assert.equal((book.searchUrl.match(/@js:/g) || []).length, 1);
});

test('模板从零写源：纯 JS 自动套 @js:；exploreUrl 裸 JSON 保持 raw', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'searchUrl.js'), "'/search?q=' + key\n");
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'exploreUrl.js'), '[{"title":"分类","url":"/list/1"}]\n');
  const book = build(dir);
  assert.equal(book.searchUrl, "@js:\n'/search?q=' + key");
  assert.equal(book.exploreUrl, '[{"title":"分类","url":"/list/1"}]');
});

function runScript(dir, script, args = [], env = {}) {
  return spawnSync(process.execPath, [path.join(dir, script), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function makeEmptyDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

test('build --check 校验类型并给出占位/兼容性警告', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'searchUrl.js'), '`/search?q=${key}`\n');
  const ok = runScript(dir, 'build.mjs', ['--check']);
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.match(ok.stdout, /✔ \[check\]/);
  assert.match(ok.stdout, /模板字符串/);
  assert.match(ok.stdout, /example 域名/);

  fs.writeFileSync(path.join(dir, 'src', 'meta.json'), JSON.stringify({
    bookSourceName: 'bad-check',
    bookSourceUrl: 'https://ok.test',
    bookSourceType: 9,
  }));
  const bad = runScript(dir, 'build.mjs', ['--check']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /bookSourceType/);
});

test('注释态 .js 原子视为未启用；jsLib 目录按序拼接；header 自动包装', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'rules', 'search', 'bookList.js'), '// 只有注释\n');
  fs.writeFileSync(path.join(dir, 'src', 'rules', 'search', 'index.mjs'),
    'export const bookList = "ul li";\nexport const name = "$.name";\n');
  fs.mkdirSync(path.join(dir, 'src', 'jslib'));
  fs.writeFileSync(path.join(dir, 'src', 'jslib', '10-a.js'), 'function a(){return 1;}\n');
  fs.writeFileSync(path.join(dir, 'src', 'jslib', '20-b.js'), 'function b(){return 2;}\n');
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'header.js'), '{"User-Agent":"X"}\n');
  let book = build(dir);
  assert.equal(book.ruleSearch.bookList, 'ul li');
  assert.equal(book.jsLib, 'function a(){return 1;}\nfunction b(){return 2;}\n');
  assert.equal(book.header, '{"User-Agent":"X"}\n');

  fs.writeFileSync(path.join(dir, 'src', 'shell', 'header.js'), 'var h = { "X-A": "1" }; h;\n');
  book = build(dir);
  assert.equal(book.header, '@js:\nvar h = { "X-A": "1" }; h;');

  fs.writeFileSync(path.join(dir, 'src', 'shell', 'header.js'), 'User-Agent: RawLiteral\n');
  book = build(dir);
  assert.equal(book.header, 'User-Agent: RawLiteral\n');
});

test('unbuild --verify 往返并保留非默认格式、wrapper 与 header', () => {
  const dir = makeProject();
  const source = [{
    bookSourceName: 'roundtrip',
    bookSourceUrl: 'https://rt.test',
    bookSourceType: 0,
    enabled: true,
    customOrder: 3,
    header: '@js:\n({ "X-A": "1" })',
    searchUrl: '/s?q={{key}}',
    exploreUrl: '[{"title":"全部","url":"/all"}]',
    jsLib: 'function helper(){return 1;}',
    loginUi: '@js:\nJSON.stringify([{name:"账号",type:"text",action:""}])',
    ruleSearch: { bookList: '<js>\nreturn 1;</js>ul li', name: '$.name', bookUrl: '$.url' },
    ruleBookInfo: { name: '@get:{bi_name}', init: '<js>\nreturn 1;</js>' },
    ruleToc: { chapterList: '$.chapters', chapterName: '$.name', chapterUrl: '$.url' },
    ruleContent: { content: '<js>\nreturn 1;</js>' },
  }];
  const ref = path.join(dir, 'ref.json');
  fs.writeFileSync(ref, JSON.stringify(source, null, 1));
  const res = runScript(dir, 'unbuild.mjs', ['ref.json', '--verify']);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /逐字节还原/);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'build.json'), 'utf8'));
  assert.equal(cfg.indent, 1);
  assert.equal(cfg.newline, false);
  assert.ok(Array.isArray(cfg.topOrder));
  assert.ok(cfg.ruleOrder && cfg.ruleOrder.ruleSearch);
  const wrappers = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'wrappers.json'), 'utf8'));
  assert.equal(wrappers['ruleSearch.bookList'].mode, 'js');
  assert.equal(wrappers['ruleSearch.bookList'].suffix, 'ul li');
  assert.equal(wrappers.header.mode, '@js');
  assert.match(fs.readFileSync(path.join(dir, 'src', 'rules', 'search', 'bookList.js'), 'utf8'), /return 1;/);
});

test('unbuild 支持紧凑 JSON 与转义斜杠格式回环', () => {
  const dir = makeProject();
  const source = [{
    bookSourceName: 'compact',
    bookSourceType: 0,
    bookSourceUrl: 'https://compact.test',
    ruleContent: { content: '<js>return "https://x";</js>' },
    ruleSearch: {},
    ruleToc: {},
  }];
  const raw = JSON.stringify(source).replace(/\//g, '\\/');
  fs.writeFileSync(path.join(dir, 'compact.json'), raw);
  const res = runScript(dir, 'unbuild.mjs', ['compact.json', '--verify']);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /逐字节还原/);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'build.json'), 'utf8'));
  assert.equal(cfg.compact, true);
  assert.equal(cfg.escapeSlash, true);
  assert.equal(cfg.newline, false);
});

test('unbuild 多书源支持 --list/--index，并清理过期 build.json 配置', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'build.json'), JSON.stringify({
    file: '../stale.json',
    ruleOrder: { ruleToc: ['chapterName', 'chapterList'] },
  }, null, 2) + '\n');
  const multiDir = makeEmptyDir('legado-multi-');
  const multi = path.join(multiDir, 'multi.json');
  fs.writeFileSync(multi, JSON.stringify([
    { bookSourceName: 'first', bookSourceUrl: 'https://first.test', bookSourceType: 0 },
    { bookSourceName: 'second', bookSourceUrl: 'https://second.test', bookSourceType: 0 },
  ], null, 2));

  const list = runScript(dir, 'unbuild.mjs', [multi, '--list']);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /0\tfirst/);
  assert.match(list.stdout, /1\tsecond/);

  const noIndex = runScript(dir, 'unbuild.mjs', [multi]);
  assert.notEqual(noIndex.status, 0);
  assert.match(noIndex.stderr, /--index/);

  const selected = runScript(dir, 'unbuild.mjs', [multi, '--index', '1', '--verify']);
  assert.equal(selected.status, 0, selected.stderr + selected.stdout);
  assert.match(selected.stdout, /跳过整文件逐字节回环/);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'meta.json'), 'utf8'));
  assert.equal(meta.bookSourceName, 'second');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'build.json'), 'utf8'));
  assert.equal(cfg.file, undefined);
  assert.equal(cfg.ruleOrder, undefined);
  assert.ok(fs.existsSync(path.join(dir, 'dist', 'second.json')));
});

test('scaffold --refresh 追加缺失字段并补 debug.json', () => {
  const dir = makeProject();
  fs.rmSync(path.join(dir, 'src', 'debug.json'), { force: true });
  fs.writeFileSync(path.join(dir, 'src', 'rules', 'search', 'index.mjs'),
    'export const bookList = "ul li";\n');
  const res = runScript(dir, 'scaffold.mjs', ['--refresh']);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  const index = fs.readFileSync(path.join(dir, 'src', 'rules', 'search', 'index.mjs'), 'utf8');
  assert.match(index, /export const bookList = "ul li";/);
  assert.match(index, /export const name = null;/);
  assert.ok(fs.existsSync(path.join(dir, 'src', 'debug.json')));
  const again = runScript(dir, 'scaffold.mjs', ['--refresh']);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /骨架已完整/);
});

test('build 支持 {{ENV:...}} / {{SECRET:...}} 注入并检测缺失', () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'src', 'secrets.local.json'), JSON.stringify({ apiKey: 'sec-123' }));
  fs.writeFileSync(path.join(dir, 'src', 'shell', 'searchUrl.js'),
    '/s?q={{key}}&t={{ENV:SMOKE_TOKEN}}&k={{SECRET:apiKey}}\n');
  const ok = runScript(dir, 'build.mjs', [], { SMOKE_TOKEN: 'env-456' });
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  const book = JSON.parse(fs.readFileSync(path.join(dir, 'dist', 'template-test.json'), 'utf8'))[0];
  assert.equal(book.searchUrl, '/s?q={{key}}&t=env-456&k=sec-123');

  const missingEnv = runScript(dir, 'build.mjs', [], { SMOKE_TOKEN: '' });
  assert.notEqual(missingEnv.status, 0);
  assert.match(missingEnv.stderr, /ENV:SMOKE_TOKEN/);
});

test('legado-forge CLI：init 复制完整工程，build --project 构建指定工程', () => {
  const dest = path.join(makeEmptyDir('legado-init-'), 'proj');
  const cli = path.resolve(HERE, '..', '..', 'bin', 'legado-forge.mjs');
  const init = spawnSync(process.execPath, [cli, 'init', dest], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr + init.stdout);
  assert.ok(fs.existsSync(path.join(dest, 'package.json')));
  assert.ok(fs.existsSync(path.join(dest, '.gitignore')));
  fs.writeFileSync(path.join(dest, 'src', 'meta.json'), JSON.stringify({
    bookSourceName: 'cli-project',
    bookSourceUrl: 'https://cli.test',
    bookSourceType: 0,
    enabled: true,
    enabledExplore: false,
  }, null, 2) + '\n');
  const built = spawnSync(process.execPath, [cli, 'build', '--project', dest], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr + built.stdout);
  assert.ok(fs.existsSync(path.join(dest, 'dist', 'cli-project.json')));
});

test('legado-forge init --minimal 生成轻量工程，可构建后再 scaffold 扩展', () => {
  const dest = path.join(makeEmptyDir('legado-init-min-'), 'proj');
  const cli = path.resolve(HERE, '..', '..', 'bin', 'legado-forge.mjs');
  const init = spawnSync(process.execPath, [cli, 'init', '--minimal', dest], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr + init.stdout);

  for (const file of [
    'build.mjs', 'layout.mjs', 'scaffold.mjs', 'unbuild.mjs', 'smoke.mjs', 'package.json', '.gitignore',
    'src/meta.json', 'src/build.json', 'src/shell/searchUrl.js',
    'src/rules/search/index.mjs', 'src/rules/bookinfo/index.mjs',
    'src/rules/toc/index.mjs', 'src/rules/content/index.mjs',
  ]) {
    assert.ok(fs.existsSync(path.join(dest, file)), '缺少 ' + file);
  }
  for (const file of [
    'src/wrappers.json', 'src/jslib.js', 'src/debug.json', 'src/optional',
    'src/rules/explore', 'src/rules/review', 'src/rules/content/callBackJs.js',
  ]) {
    assert.ok(!fs.existsSync(path.join(dest, file)), '轻量工程不应生成 ' + file);
  }

  const meta = JSON.parse(fs.readFileSync(path.join(dest, 'src', 'meta.json'), 'utf8'));
  meta.bookSourceName = 'minimal-project';
  meta.bookSourceUrl = 'https://minimal.test';
  fs.writeFileSync(path.join(dest, 'src', 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  const built = runScript(dest, 'build.mjs', ['--check']);
  assert.equal(built.status, 0, built.stderr + built.stdout);
  const book = JSON.parse(fs.readFileSync(path.join(dest, 'dist', 'minimal-project.json'), 'utf8'))[0];
  assert.equal(book.ruleSearch.bookList, undefined);
  assert.equal(book.ruleExplore, undefined);
  assert.equal(book.bookSourceUrl, 'https://minimal.test');

  const refresh = runScript(dest, 'scaffold.mjs', ['--refresh']);
  assert.equal(refresh.status, 0, refresh.stderr + refresh.stdout);
  for (const file of [
    'src/wrappers.json', 'src/jslib.js', 'src/debug.json', 'src/optional/coverDecodeJs.js',
    'src/rules/explore/index.mjs', 'src/rules/review/index.mjs', 'src/rules/content/callBackJs.js',
  ]) {
    assert.ok(fs.existsSync(path.join(dest, file)), '扩展后缺少 ' + file);
  }
  const index = fs.readFileSync(path.join(dest, 'src', 'rules', 'search', 'index.mjs'), 'utf8');
  assert.match(index, /export const bookList = null;/);
  assert.match(index, /export const checkKeyWord = null;/);
});
