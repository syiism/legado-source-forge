
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectIn, selectChain, evaluateSelector } from '../lib/analyze/html.mjs';
import { evaluateRuleString, evaluateRuleList } from '../lib/rule.mjs';

const HTML = [
  '<div id=\"wrap\">',
  '  <ul class=\"toc\" style=\"color:red\">',
  '    <li class=\"item\"><a href=\"/c/1\">第一章</a></li>',
  '    <li class=\"item\"><a href=\"/c/2\">第二章</a></li>',
  '  </ul>',
  '  <meta property=\"og:title\" content=\"My Book\" />',
  '  <p class=\"note\">hello <b>world</b></p>',
  '</div>'
].join('\n');

test('selectIn finds nested anchors', () => {
  const els = selectIn(HTML, '#wrap li a');
  assert.equal(els.size(), 2);
  assert.equal(els.first().text(), '第一章');
  assert.equal(els.first().attr('href'), '/c/1');
});

test('selectChain follows legado at-segments and index', () => {
  const els = selectChain(HTML, '#wrap@ul.0@li@a');
  assert.equal(els.size(), 2);
  assert.equal(els.last().text(), '第二章');
});

test('evaluateSelector reads meta content attr', () => {
  assert.equal(evaluateSelector(HTML, 'meta[property=og:title]@content'), 'My Book');
});

test('evaluateSelector default returns text', () => {
  assert.equal(evaluateSelector(HTML, 'p.note'), 'hello world');
});

test('evaluateRuleString applies selector on HTML content', () => {
  assert.equal(evaluateRuleString(HTML, 'p.note'), 'hello world');
});

test('evaluateRuleList returns all matches from HTML', () => {
  const list = evaluateRuleList(HTML, 'li.item>a@text');
  assert.deepEqual(list, ['第一章', '第二章']);
});

test('selectIn 支持 Legado 的 .N 索引后缀', () => {
  const els = selectIn(HTML, 'li.item.1');
  assert.equal(els.size(), 1);
  assert.equal(els.first().text(), '第二章');
  assert.equal(evaluateSelector(HTML, 'li.item.1@text'), '第二章');
});

test('selectIn 中剩余的 @ 作为链式选择器分隔符', () => {
  assert.equal(evaluateSelector(HTML, '#wrap@ul.toc@li.0@a@text'), '第一章');
});

const RICH = [
  '<div class="wrap">',
  '  <div class="inner"><p id="deep">deep</p></div>',
  '  <p id="child" title="hello world">child</p>',
  '  <p class="ent">&nbsp;A &amp; B&#33;</p>',
  '  <ul class="list"><li>one<li>two</ul>',
  '  <div class="article-title">Title</div>',
  '  <div class="cover shadow-cover"><img src="/x.jpg"></div>',
  '</div>',
  '<section id="sec"><a class="link" href="/b/1">Book A</a><a class="link" href="/b/2">Book B</a></section>'
].join('\n');

test('@CSS: 前缀、默认 class./tag./id./text./children 选择器', () => {
  assert.equal(evaluateSelector(RICH, '@CSS:.article-title@text'), 'Title');
  assert.equal(evaluateSelector(RICH, 'class.article-title@text'), 'Title');
  assert.equal(evaluateSelector(RICH, '@class.article-title@text'), 'Title');
  assert.equal(evaluateSelector(RICH, 'class.cover shadow-cover@img@src'), '/x.jpg');
  assert.equal(evaluateSelector(RICH, 'id.sec@tag.a.1@href'), '/b/2');
  assert.equal(evaluateSelector(RICH, 'tag.a.0@text'), 'Book A');
  assert.equal(evaluateSelector(RICH, 'text.Title@text'), 'Title');
  assert.equal(evaluateSelector(RICH, 'children.0@tag.p.0@text'), 'deep');
});

test('CSS 组合器、属性空格与 HTML 实体', () => {
  assert.deepEqual(evaluateSelector(RICH, '.wrap > p@text', true), ['child', 'A & B!']);
  assert.equal(evaluateSelector(RICH, 'p[title="hello world"]@text'), 'child');
  assert.equal(evaluateSelector(RICH, 'p.ent@text'), 'A & B!');
  assert.deepEqual(evaluateSelector(RICH, '#sec > a.link@href', true), ['/b/1', '/b/2']);
});

test('未闭合 li / 常见伪类与 :not/:has/:contains', () => {
  assert.deepEqual(evaluateSelector(RICH, 'ul.list > li@text', true), ['one', 'two']);
  assert.equal(evaluateSelector(RICH, '.wrap p:nth-child(2)@text'), 'child');
  assert.equal(evaluateSelector(RICH, 'p:contains(A & B)@text'), 'A & B!');
  assert.equal(evaluateSelector(RICH, '#sec a:first-child@text'), 'Book A');
  assert.equal(evaluateSelector(RICH, '#sec a:last-child@text'), 'Book B');
  assert.equal(evaluateSelector(RICH, 'div:has(> img)@img@src'), '/x.jpg');
  assert.deepEqual(evaluateSelector(RICH, '.wrap > p:not(:first-child)@text', true), ['child', 'A & B!']);
});

test('规则组合 || / && 与默认链式选择器', () => {
  assert.equal(evaluateSelector(RICH, '@CSS:.missing@text||.article-title@text'), 'Title');
  assert.deepEqual(evaluateSelector(RICH, 'class.article-title@text&&tag.a.1@text', true), ['Title', 'Book B']);
  assert.equal(evaluateSelector(RICH, 'section@a.link.1@text'), 'Book B');
});

test('XPath 显式报错而不是静默返回空', () => {
  assert.throws(() => evaluateSelector(RICH, '@XPath://div'), (err) => err.name === 'UnsupportedSelectorError');
  assert.throws(() => evaluateSelector(RICH, '//div'), (err) => err.name === 'UnsupportedSelectorError');
});

test('evaluateRuleString 对非 HTML 文本也应用 ## 正则替换', () => {
  assert.equal(evaluateRuleString('a\nb', '##\\n##|'), 'a|b');
});

test('列表项裸 text / 属性规则（Legado getResultLast 语义）', () => {
  const item = '<a href="/c/1">第一章<i class="red"> [免费]</i></a>';
  assert.equal(evaluateSelector(item, 'text'), '第一章 [免费]');
  assert.equal(evaluateSelector(item, 'href'), '/c/1');
  assert.equal(evaluateSelector(item, '@href'), '/c/1');
  assert.equal(evaluateRuleString(item, 'text##\\s*\\[免费\\]##'), '第一章');
  assert.equal(evaluateRuleString(item, 'href##^/##https://x.test/'), 'https://x.test/c/1');
  // 非片段页面下，裸 href 仍按 Legado 的属性语义返回空，而不是误当标签选择器
  assert.equal(evaluateSelector(HTML, 'href'), '');
});
