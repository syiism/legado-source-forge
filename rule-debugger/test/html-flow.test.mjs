import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Cassette } from '../lib/net/cassette.mjs';

const HERE = import.meta.dirname;
const BIN = path.join(HERE, '..', 'bin', 'legado-debug.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legado-html-flow-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function entry(url, body) {
  return {
    key: Cassette.key('GET', url, ''),
    method: 'GET',
    url,
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    finalUrl: url,
    body,
  };
}

test('HTML 书源 --flow：@CSS:/默认选择器、HTML 列表、replaceRegex', () => {
  const sourceFile = path.join(dir, 'html-source.json');
  fs.writeFileSync(sourceFile, JSON.stringify([{
    bookSourceName: 'html-flow',
    bookSourceUrl: 'https://html.test',
    searchUrl: '/search?keyword={{key}}&page={{page}}',
    ruleSearch: {
      bookList: '@CSS:.book-item',
      name: '@CSS:.book-title@text',
      author: '@CSS:.book-author@text##^作者[:：]\\s*##',
      bookUrl: '@CSS:.book-title@href',
      coverUrl: '@CSS:.book-cover@data-src||.book-cover@src',
    },
    ruleBookInfo: {
      name: 'h1.book-name@text',
    },
    ruleToc: {
      chapterList: 'class.chapter',
      chapterName: 'tag.a@text',
      chapterUrl: 'tag.a@href',
      nextTocUrl: '@CSS:.next-page@href',
    },
    ruleContent: {
      content: '@CSS:#content@html',
      replaceRegex: '##<div class="ad">[\\s\\S]*?</div>|<script[\\s\\S]*?</script>##',
    },
  }]));

  const searchUrl = 'https://html.test/search?keyword=test&page=1';
  const detailUrl = 'https://html.test/book/1';
  const chapterUrl = 'https://html.test/chapter/1';
  const cassetteFile = path.join(dir, 'cassette.json');
  fs.writeFileSync(cassetteFile, JSON.stringify({
    v: 1,
    entries: [
      entry(searchUrl, '<div class="book-item"><a class="book-title" href="/book/1">示例书</a><span class="book-author">作者：作者甲</span><img class="book-cover" data-src="/cover.jpg"></div>'),
      entry(detailUrl, '<h1 class="book-name">示例书</h1><div class="chapter"><a href="/chapter/1">第一章</a></div><a class="next-page" href="https://html.test/toc/2">下一页</a>'),
      entry(chapterUrl, '<div id="content"><p>正文第一段</p><div class="ad">广告</div><script>taint()</script></div>'),
    ],
  }, null, 2));

  const res = spawnSync(process.execPath, [
    BIN, '--source', sourceFile, '--flow', '--key', 'test',
    '--offline', '--cassette', cassetteFile, '--json',
  ], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr + res.stdout);
  const report = JSON.parse(res.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.flow.book.name, '示例书');
  assert.equal(report.flow.chapter.title, '第一章');
  assert.equal(report.flow.toc.nextTocUrl, 'https://html.test/toc/2');
  assert.equal(report.flow.content.chars > 0, true);
  const contentStep = report.steps.find((s) => s.label === 'ruleContent.content');
  assert.match(contentStep.result.text, /正文第一段/);
  const replaceStep = report.steps.find((s) => s.label === 'ruleContent.replaceRegex');
  assert.ok(replaceStep, 'flow 应执行 content.replaceRegex');
  assert.doesNotMatch(replaceStep.result.text, /广告|taint/);
  assert.match(replaceStep.result.text, /正文第一段/);
});

test('HTML 书源 --flow：nextContentUrl 合并同章后续页', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'legado-html-flow-next-'));
  try {
    const sourceFile = path.join(d, 'source.json');
    fs.writeFileSync(sourceFile, JSON.stringify([{
      bookSourceName: 'html-next-page',
      bookSourceUrl: 'https://html.test',
      searchUrl: '/search?keyword={{key}}&page={{page}}',
      ruleSearch: {
        bookList: '@CSS:.item',
        name: '@CSS:.title@text',
        bookUrl: '@CSS:.title@href',
      },
      ruleBookInfo: { name: 'h1@text' },
      ruleToc: {
        chapterList: 'class.chapter',
        chapterName: 'tag.a@text',
        chapterUrl: 'tag.a@href',
      },
      ruleContent: {
        content: '@CSS:#content@text',
        nextContentUrl: '@CSS:.next@href',
      },
    }]));
    const searchUrl = 'https://html.test/search?keyword=test&page=1';
    const detailUrl = 'https://html.test/book/1';
    const p1 = 'https://html.test/chapter/1';
    const p2 = 'https://html.test/chapter/1_2';
    const cassetteFile = path.join(d, 'cassette.json');
    fs.writeFileSync(cassetteFile, JSON.stringify({
      v: 1,
      entries: [
        entry(searchUrl, '<div class="item"><a class="title" href="/book/1">分页书</a></div>'),
        entry(detailUrl, '<h1>分页书</h1><div class="chapter"><a href="/chapter/1">第一章</a></div>'),
        entry(p1, '<div id="content">第一页正文</div><a class="next" href="/chapter/1_2">下一页</a>'),
        entry(p2, '<div id="content">第二页正文</div>'),
      ],
    }, null, 2));
    const res = spawnSync(process.execPath, [
      BIN, '--source', sourceFile, '--flow', '--key', 'test',
      '--offline', '--cassette', cassetteFile, '--json',
    ], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr + res.stdout);
    const report = JSON.parse(res.stdout);
    assert.equal(report.ok, true);
    const replaceStep = report.steps.find((s) => s.label === 'ruleContent.content');
    assert.ok(replaceStep);
    assert.match(replaceStep.result.text, /第一页正文/);
    // 第二页由 content.content 再次执行，最终正文应包含两页
    const contentSteps = report.steps.filter((s) => s.label === 'ruleContent.content');
    assert.equal(contentSteps.length, 2);
    assert.match(contentSteps[1].result.text, /第二页正文/);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});
