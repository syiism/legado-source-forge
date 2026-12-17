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
