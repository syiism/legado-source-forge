// Zero-dependency HTML parser + Legado/Jsoup-style selector engine for the offline debugger.
// Implements the subset of Legado java.getElement/getElements and selector suffixes actually used
// by book sources: default selectors (class./tag./id./text./children), @CSS:, @ chains,
// ||/&&/%% combiners, index suffixes, and the common jsoup CSS extensions.
// XPath is intentionally explicit: callers get UnsupportedSelectorError instead of an empty result.

export class UnsupportedSelectorError extends Error {
  constructor(selector, message) {
    super(message ?? `离线调试器暂不支持该选择器：${selector}`);
    this.name = 'UnsupportedSelectorError';
    this.code = 'UNSUPPORTED_SELECTOR';
    this.selector = selector;
  }
}

const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
const RAW_TEXT = new Set(['script', 'style']);
const RCDATA = new Set(['textarea', 'title']);
const P_CLOSERS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section',
  'table', 'ul',
]);

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•',
  times: '×', divide: '÷', deg: '°', plusmn: '±', laquo: '«', raquo: '»',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', shy: '\u00ad',
  euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶',
  frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', micro: 'µ',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', crarr: '↵',
  le: '≤', ge: '≥', ne: '≠', infin: '∞', sum: '∑', prod: '∏', radic: '√',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', pi: 'π', omega: 'ω',
  Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Pi: 'Π', Omega: 'Ω',
  zwj: '\u200d', zwnj: '\u200c', lrm: '\u200e', rlm: '\u200f',
  lowast: '∗', minus: '−', lowbar: '_', grave: '`', tilde: '˜',
};

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]+);?/g, (m, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const n = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)) return NAMED_ENTITIES[body];
    const lower = body.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) return NAMED_ENTITIES[lower];
    return m;
  });
}

function parseAttrs(str) {
  const attrs = {};
  let i = 0;
  const len = str.length;
  while (i < len) {
    while (i < len && (/\s/.test(str[i]) || str[i] === '/')) i += 1;
    if (i >= len) break;
    const start = i;
    while (i < len && !/[\s=>]/.test(str[i])) i += 1;
    const name = str.slice(start, i);
    if (!name) { i += 1; continue; }
    while (i < len && /\s/.test(str[i])) i += 1;
    let value = '';
    if (str[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(str[i])) i += 1;
      if (str[i] === '"' || str[i] === "'") {
        const q = str[i];
        i += 1;
        const vs = i;
        while (i < len && str[i] !== q) i += 1;
        value = str.slice(vs, i);
        if (i < len) i += 1;
      } else {
        const vs = i;
        while (i < len && !/[\s>]/.test(str[i])) i += 1;
        value = str.slice(vs, i);
      }
    }
    const key = name.toLowerCase();
    if (!(key in attrs)) attrs[key] = decodeEntities(value);
  }
  return attrs;
}

function findTagEnd(src, lt) {
  let i = lt + 1;
  let quote = null;
  while (i < src.length) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return i;
    }
    i += 1;
  }
  return -1;
}

function autoCloseBefore(tag, stack) {
  const top = () => (stack.length > 1 ? stack[stack.length - 1] : null);
  const popWhile = (tags) => {
    while (top() && tags.includes(top().tag)) stack.pop();
  };
  if (tag === 'li') popWhile(['li', 'p']);
  else if (tag === 'dt' || tag === 'dd') popWhile(['dt', 'dd', 'p']);
  else if (tag === 'option') popWhile(['option']);
  else if (tag === 'optgroup') popWhile(['option', 'optgroup']);
  else if (tag === 'tr') popWhile(['td', 'th', 'tr']);
  else if (tag === 'td' || tag === 'th') popWhile(['td', 'th']);
  else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') popWhile(['thead', 'tbody', 'tfoot', 'tr', 'td', 'th']);
  else if (tag === 'colgroup') popWhile(['colgroup']);
  if (P_CLOSERS.has(tag)) popWhile(['p']);
  if (tag === 'body') popWhile(['head']);
  if (tag === 'head' && top()?.tag === 'html') { /* keep */ }
}

function parseHtml(src) {
  const root = { type: 'root', children: [], parent: null };
  const stack = [root];
  const text = String(src ?? '');
  const len = text.length;
  let i = 0;
  const appendText = (value, decode = true) => {
    if (!value) return;
    const top = stack[stack.length - 1];
    const decoded = decode ? decodeEntities(value) : value;
    if (decoded === '') return;
    top.children.push({ type: 'text', text: decoded, parent: top });
  };
  const appendElement = (node) => {
    stack[stack.length - 1].children.push(node);
    node.parent = stack[stack.length - 1];
    return node;
  };

  while (i < len) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { appendText(text.slice(i)); break; }
    if (lt > i) appendText(text.slice(i, lt));

    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      appendText(text.slice(lt + 9, end < 0 ? len : end), false);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (text[lt + 1] === '!' || text[lt + 1] === '?') {
      const end = findTagEnd(text, lt);
      i = end < 0 ? len : end + 1;
      continue;
    }

    const closing = text[lt + 1] === '/';
    const nameStart = lt + (closing ? 2 : 1);
    if (!/[A-Za-z]/.test(text[nameStart] ?? '')) {
      appendText('<', false);
      i = lt + 1;
      continue;
    }
    const gt = findTagEnd(text, lt);
    if (gt < 0) { appendText(text.slice(lt), false); break; }
    const inner = text.slice(nameStart, gt);
    const nm = /^([A-Za-z][\w:-]*)/.exec(inner);
    if (!nm) { appendText(text.slice(lt, gt + 1), false); i = gt + 1; continue; }
    const tag = nm[1].toLowerCase();

    if (closing) {
      for (let s = stack.length - 1; s > 0; s -= 1) {
        if (stack[s].tag === tag) { stack.length = s; break; }
      }
      i = gt + 1;
      continue;
    }

    const attrText = inner.slice(nm[1].length);
    const selfClose = /\/\s*$/.test(attrText);
    autoCloseBefore(tag, stack);
    const node = appendElement({
      type: 'element',
      tag,
      attrs: parseAttrs(attrText.replace(/\/\s*$/, '')),
      children: [],
      parent: null,
    });
    i = gt + 1;

    if (RAW_TEXT.has(tag) || RCDATA.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = text.slice(i);
      const m = closeRe.exec(rest);
      const raw = m ? rest.slice(0, m.index) : rest;
      if (raw) {
        const decoded = RAW_TEXT.has(tag) ? raw : decodeEntities(raw);
        node.children.push({ type: 'text', text: decoded, parent: node });
      }
      i = m ? i + m.index + m[0].length : len;
      continue;
    }

    if (!selfClose && !VOID.has(tag)) stack.push(node);
  }
  return root;
}

function collectText(node) {
  let out = '';
  for (const child of node.children || []) {
    if (child.type === 'text') out += child.text;
    else if (child.type === 'element') out += collectText(child);
  }
  return out;
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(text) {
  return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}
function renderNode(node) {
  if (node.type === 'text') {
    if (node.parent && RAW_TEXT.has(node.parent.tag)) return node.text;
    return escapeHtml(node.text);
  }
  if (node.type !== 'element') return '';
  let attrs = '';
  for (const [k, v] of Object.entries(node.attrs || {})) attrs += ` ${k}="${escapeAttr(v)}"`;
  if (VOID.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map(renderNode).join('')}</${node.tag}>`;
}

class Element {
  constructor(node) { this._n = node; }
  get tagName() { return this._n.tag.toUpperCase(); }
  attr(name, def) {
    const target = String(name).toLowerCase();
    const a = this._n.attrs || {};
    if (Object.prototype.hasOwnProperty.call(a, target)) return a[target];
    for (const k of Object.keys(a)) if (k.toLowerCase() === target) return a[k];
    return def === undefined ? '' : def;
  }
  hasAttr(name) {
    const target = String(name).toLowerCase();
    const a = this._n.attrs || {};
    return Object.keys(a).some((k) => k.toLowerCase() === target);
  }
  id() { return this.attr('id'); }
  className() { return this.attr('class'); }
  classes() { return this.className().split(/\s+/).filter(Boolean); }
  text() { return collectText(this._n).replace(/\s+/g, ' ').trim(); }
  wholeText() { return collectText(this._n); }
  ownText() {
    let t = '';
    for (const child of this._n.children || []) if (child.type === 'text') t += child.text;
    return t.replace(/\s+/g, ' ').trim();
  }
  textNodes() {
    const out = [];
    for (const child of this._n.children || []) {
      if (child.type === 'text') {
        const t = child.text.trim();
        if (t) out.push(t);
      }
    }
    return out.join('\n');
  }
  html() { return (this._n.children || []).map(renderNode).join('').trim(); }
  outerHtml() { return renderNode(this._n); }
  toString() { return this.outerHtml(); }
  val() { return this.attr('value') || this.text(); }
  data(key) { return this.attr(`data-${key}`); }
  get children() { return new Elements((this._n.children || []).filter((c) => c.type === 'element').map((c) => new Element(c))); }
  get childNodes() { return this._n.children || []; }
  select(sel) { return queryAllCSS(this._n, String(sel)); }
  selectFirst(sel) { const r = this.select(sel); return r.size() ? r.first() : null; }
  parent() { return this.parentEl(); }
  parentEl() { return this._n.parent && this._n.parent.type === 'element' ? new Element(this._n.parent) : null; }
  nextElementSibling() {
    const p = this._n.parent;
    if (!p) return null;
    const sibs = p.children || [];
    const idx = sibs.indexOf(this._n);
    for (let k = idx + 1; k < sibs.length; k += 1) {
      if (sibs[k].type === 'element') return new Element(sibs[k]);
    }
    return null;
  }
  previousElementSibling() {
    const p = this._n.parent;
    if (!p) return null;
    const sibs = p.children || [];
    const idx = sibs.indexOf(this._n);
    for (let k = idx - 1; k >= 0; k -= 1) {
      if (sibs[k].type === 'element') return new Element(sibs[k]);
    }
    return null;
  }
}

class Elements extends Array {
  size() { return this.length; }
  first() { return this.length ? this[0] : null; }
  last() { return this.length ? this[this.length - 1] : null; }
  get(i) { return this[i] || null; }
  eq(i) { return this[i < 0 ? this.length + i : i] || null; }
  attr(name) { return this.length ? this[0].attr(name) : ''; }
  text() { return this.map((e) => e.text()).join(' '); }
  html() { return this.map((e) => e.html()).join('').trim(); }
  outerHtml() { return this.map((e) => e.outerHtml()).join(''); }
  each(fn) { this.forEach((e, idx, arr) => fn(e, idx, arr)); return this; }
  hasAttr(name) { return this.length ? this.some((e) => e.hasAttr(name)) : false; }
  select(sel) {
    const out = new Elements();
    const seen = new Set();
    for (const el of this) {
      for (const x of el.select(sel)) {
        if (!seen.has(x._n)) { seen.add(x._n); out.push(x); }
      }
    }
    return out;
  }
  val() { return this.length ? this[0].val() : ''; }
  toString() { return this.map((e) => e.outerHtml()).join(''); }
}

function allDescendants(rootNode) {
  const out = [];
  const walk = (n) => {
    for (const child of n.children || []) {
      if (child.type === 'element') {
        out.push(new Element(child));
        walk(child);
      }
    }
  };
  walk(rootNode);
  return out;
}

function elementChildren(node) {
  return (node.children || []).filter((c) => c.type === 'element');
}
function elementSiblings(node) {
  if (!node.parent) return [node];
  return elementChildren(node.parent);
}

// ---------- generic top-level splitting helpers ----------

function splitTopLevel(text, separators) {
  const parts = [];
  let depthB = 0;
  let depthP = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '[') depthB += 1;
    else if (c === ']') depthB = Math.max(0, depthB - 1);
    else if (c === '(') depthP += 1;
    else if (c === ')') depthP = Math.max(0, depthP - 1);
    if (depthB === 0 && depthP === 0) {
      for (const sep of separators) {
        if (text.startsWith(sep, i)) {
          parts.push(text.slice(start, i));
          i += sep.length - 1;
          start = i + 1;
          break;
        }
      }
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function splitTopLevelAts(text) {
  return splitTopLevel(text, ['@']);
}

function splitRuleGroups(rule) {
  const text = String(rule ?? '').trim();
  const markers = ['||', '&&', '%%'];
  let found = null;
  let pos = -1;
  let depthB = 0;
  let depthP = 0;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '[') depthB += 1;
    else if (c === ']') depthB = Math.max(0, depthB - 1);
    else if (c === '(') depthP += 1;
    else if (c === ')') depthP = Math.max(0, depthP - 1);
    if (depthB === 0 && depthP === 0) {
      for (const m of markers) {
        if (text.startsWith(m, i)) { found = m; pos = i; break; }
      }
      if (found) break;
    }
  }
  if (!found) return { type: '', parts: [text] };
  return { type: found, parts: splitTopLevel(text, [found]).map((p) => p.trim()) };
}

function normalizeRule(rule) {
  let text = String(rule ?? '').trim();
  if (/^@XPath:/i.test(text) || text.startsWith('//') || /^\/[A-Za-z*@]/.test(text)) {
    throw new UnsupportedSelectorError(rule, `离线调试器暂不支持 XPath 规则：${rule}（请改用 @CSS: 或默认选择器）`);
  }
  if (/^@CSS:/i.test(text)) text = text.slice(5).trim();
  else if (text.startsWith('@')) {
    // Legado RuleAnalyzer.trim() removes leading @/whitespace before the rule.
    text = text.replace(/^@+/, '');
  }
  return text;
}

function parseIndexSuffix(text) {
  // Legado uses `.N` / `.-N` / `!N` / `!-N` and `[i,j]` after a selector segment.
  let base = text;
  let index = null;
  const m = /^(.*?)(?:\.(-?\d+)|!(-?\d+))$/.exec(base);
  if (m && m[1] !== '') {
    base = m[1];
    index = m[2] !== undefined ? { type: 'select', n: Number(m[2]) } : { type: 'exclude', n: Number(m[3]) };
    return { base, index };
  }
  const mSpecial = /^(.*?)\.(first|last|even|odd)$/.exec(base);
  if (mSpecial && mSpecial[1] !== '') {
    return { base: mSpecial[1], index: { type: 'special', n: mSpecial[2] } };
  }
  return { base, index };
}

function applyIndex(els, index) {
  if (!index) return els;
  if (index.type === 'special') {
    if (index.n === 'first') return els.size() ? new Elements(els.first()) : new Elements();
    if (index.n === 'last') return els.size() ? new Elements(els.last()) : new Elements();
    if (index.n === 'even') return new Elements(Array.from(els).filter((_, i) => i % 2 === 1));
    if (index.n === 'odd') return new Elements(Array.from(els).filter((_, i) => i % 2 === 0));
    return els;
  }
  const n = index.n < 0 ? els.length + index.n : index.n;
  if (index.type === 'select') {
    return (n >= 0 && n < els.length) ? new Elements(els[n]) : new Elements();
  }
  if (index.type === 'exclude') {
    return new Elements(Array.from(els).filter((_, i) => i !== n));
  }
  return els;
}

// ---------- CSS selector parser/matcher ----------

function parseNthFormula(arg) {
  const s = String(arg ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (s === 'odd') return { a: 2, b: 1 };
  if (s === 'even') return { a: 2, b: 0 };
  if (/^[+-]?\d+$/.test(s)) return { a: 0, b: Number(s) };
  const m = /^([+-]?\d*)n([+-]\d+)?$/.exec(s);
  if (!m) return null;
  let a;
  if (m[1] === '' || m[1] === '+') a = 1;
  else if (m[1] === '-') a = -1;
  else a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : 0;
  return { a, b };
}
function matchesNth(index1Based, formula) {
  if (!formula) return false;
  const { a, b } = formula;
  if (a === 0) return index1Based === b;
  const diff = index1Based - b;
  return diff % a === 0 && diff / a >= 0;
}

function parseAttrSelector(content) {
  const m = /^\s*([^\s~^$*|!=]+)\s*(?:(~=|\^=|\$=|\*=\|=|!=|=)\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))(?:\s+([isIS]))?)?\s*$/.exec(content);
  if (!m) throw new UnsupportedSelectorError(content, `不支持的 CSS 属性选择器：[${content}]`);
  return {
    name: m[1].toLowerCase(),
    op: m[2] || 'exists',
    value: m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5] !== undefined ? decodeEntities(m[5]) : null,
    flag: m[6] ? m[6].toLowerCase() : '',
  };
}

function readBalanced(text, start, open, close) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return { content: text.slice(start + 1, i), end: i };
    }
  }
  return null;
}

function parseCompound(raw) {
  const comp = { tag: null, id: null, classes: [], attrs: [], pseudos: [] };
  let i = 0;
  const s = String(raw).trim();
  if (!s) return comp;
  if (s[0] === '*') { comp.tag = '*'; i += 1; }
  else {
    const m = /^[A-Za-z][\w-]*/.exec(s.slice(i));
    if (m) { comp.tag = m[0].toLowerCase(); i += m[0].length; }
  }
  while (i < s.length) {
    const c = s[i];
    if (c === '#') {
      const m = /^[\w-]+/.exec(s.slice(i + 1));
      if (!m) throw new UnsupportedSelectorError(s, `无效的 id 选择器：${s.slice(i)}`);
      comp.id = m[0];
      i += 1 + m[0].length;
    } else if (c === '.') {
      const m = /^[\w-]+/.exec(s.slice(i + 1));
      if (!m) throw new UnsupportedSelectorError(s, `无效的 class 选择器：${s.slice(i)}`);
      comp.classes.push(m[0]);
      i += 1 + m[0].length;
    } else if (c === '[') {
      const b = readBalanced(s, i, '[', ']');
      if (!b) throw new UnsupportedSelectorError(s, `属性选择器括号未闭合：${s.slice(i)}`);
      comp.attrs.push(parseAttrSelector(b.content));
      i = b.end + 1;
    } else if (c === ':') {
      const m = /^[\w-]+/.exec(s.slice(i + 1));
      if (!m) throw new UnsupportedSelectorError(s, `无效的伪类：${s.slice(i)}`);
      const name = m[0].toLowerCase();
      i += 1 + m[0].length;
      let arg = null;
      if (s[i] === '(') {
        const b = readBalanced(s, i, '(', ')');
        if (!b) throw new UnsupportedSelectorError(s, `伪类参数括号未闭合：${s.slice(i)}`);
        arg = b.content;
        i = b.end + 1;
      }
      comp.pseudos.push({ name, arg });
    } else {
      throw new UnsupportedSelectorError(s, `不支持的 CSS 选择器片段：${s.slice(i)}`);
    }
  }
  return comp;
}

function parseComplexSelector(selector) {
  const chain = [];
  const text = String(selector ?? '').trim();
  let i = 0;
  let pendingComb = ' ';
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) break;
    let comb = chain.length === 0 ? null : pendingComb;
    if ('>+~'.includes(text[i])) {
      comb = text[i];
      i += 1;
      while (i < text.length && /\s/.test(text[i])) i += 1;
    }
    const start = i;
    let depthB = 0;
    let depthP = 0;
    let quote = null;
    while (i < text.length) {
      const c = text[i];
      if (quote) {
        if (c === '\\') { i += 2; continue; }
        if (c === quote) quote = null;
        i += 1;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; i += 1; continue; }
      if (c === '[') depthB += 1;
      else if (c === ']') depthB -= 1;
      else if (c === '(') depthP += 1;
      else if (c === ')') depthP -= 1;
      if (depthB === 0 && depthP === 0 && (/\s/.test(c) || '>+~'.includes(c))) break;
      i += 1;
    }
    const raw = text.slice(start, i).trim();
    if (!raw) break;
    let saved = i;
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i < text.length && '>+~'.includes(text[i])) {
      pendingComb = text[i];
      i += 1;
    } else {
      pendingComb = ' ';
      i = saved;
    }
    chain.push({ compound: parseCompound(raw), raw, combinator: comb });
  }
  return chain;
}

function attrValue(el, name) {
  return el.hasAttr(name) ? el.attr(name) : null;
}

function matchAttr(el, attr) {
  const present = el.hasAttr(attr.name);
  if (attr.op === 'exists') return present;
  if (!present) return attr.op === '!=';
  let actual = el.attr(attr.name);
  let expected = attr.value ?? '';
  if (attr.flag === 'i') {
    actual = actual.toLowerCase();
    expected = expected.toLowerCase();
  }
  switch (attr.op) {
    case '=': return actual === expected;
    case '!=': return actual !== expected;
    case '~=': return actual.split(/\s+/).includes(expected);
    case '^=': return actual.startsWith(expected);
    case '$=': return actual.endsWith(expected);
    case '*=': return actual.includes(expected);
    case '|=': return actual === expected || actual.startsWith(`${expected}-`);
    default: return false;
  }
}

function siblingIndexInfo(el) {
  const siblings = elementSiblings(el._n);
  const sameType = siblings.filter((s) => s.tag === el._n.tag);
  return {
    siblings,
    index: siblings.indexOf(el._n) + 1,
    total: siblings.length,
    typeIndex: sameType.indexOf(el._n) + 1,
    typeTotal: sameType.length,
  };
}

function unquoteArg(arg) {
  const t = String(arg ?? '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  }
  return t;
}

function matchesSelectorNode(el, selectorText) {
  const groups = splitTopLevel(String(selectorText), [',']).map((g) => g.trim()).filter(Boolean);
  for (const group of groups) {
    const chain = parseComplexSelector(group);
    if (chain.length && matchChainAt(el, chain, chain.length - 1)) return true;
  }
  return false;
}

function matchPseudo(el, pseudo) {
  const name = pseudo.name;
  const arg = pseudo.arg;
  const info = siblingIndexInfo(el);
  switch (name) {
    case 'first-child': return info.index === 1;
    case 'last-child': return info.index === info.total;
    case 'only-child': return info.total === 1;
    case 'first-of-type': return info.typeIndex === 1;
    case 'last-of-type': return info.typeIndex === info.typeTotal;
    case 'only-of-type': return info.typeTotal === 1;
    case 'nth-child': return matchesNth(info.index, parseNthFormula(arg));
    case 'nth-last-child': return matchesNth(info.total - info.index + 1, parseNthFormula(arg));
    case 'nth-of-type': return matchesNth(info.typeIndex, parseNthFormula(arg));
    case 'nth-last-of-type': return matchesNth(info.typeTotal - info.typeIndex + 1, parseNthFormula(arg));
    case 'empty': {
      const kids = el._n.children || [];
      return kids.every((c) => c.type === 'text' ? c.text.trim() === '' : false);
    }
    case 'root': return !el._n.parent || el._n.parent.type === 'root';
    case 'not': return !matchesSelectorNode(el, arg);
    case 'is':
    case 'matches': return matchesSelectorNode(el, arg);
    case 'has': {
      let sub = String(arg ?? '').trim();
      let direct = false;
      if (sub.startsWith('>')) { direct = true; sub = sub.slice(1).trim(); }
      else if (sub.startsWith('+') || sub.startsWith('~')) {
        const sibOp = sub[0];
        sub = sub.slice(1).trim();
        let sib = sibOp === '+' ? el.nextElementSibling() : el.previousElementSibling();
        if (sibOp === '+') return sib ? matchesSelectorNode(sib, sub) : false;
        while (sib) { if (matchesSelectorNode(sib, sub)) return true; sib = sib.previousElementSibling(); }
        return false;
      }
      const candidates = direct ? elementChildren(el._n).map((n) => new Element(n)) : allDescendants(el._n);
      return candidates.some((c) => matchesSelectorNode(c, sub));
    }
    case 'contains': return el.text().toLowerCase().includes(unquoteArg(arg).toLowerCase());
    case 'containsown': return el.ownText().toLowerCase().includes(unquoteArg(arg).toLowerCase());
    case 'matches': {
      try { return new RegExp(unquoteArg(arg)).test(el.text()); } catch { return false; }
    }
    case 'matchesown': {
      try { return new RegExp(unquoteArg(arg)).test(el.ownText()); } catch { return false; }
    }
    case 'eq': return info.index - 1 === Number(String(arg).trim());
    case 'lt': return info.index - 1 < Number(String(arg).trim());
    case 'gt': return info.index - 1 > Number(String(arg).trim());
    case 'first': return info.index === 1;
    case 'last': return info.index === info.total;
    case 'header': return /^h[1-6]$/.test(el._n.tag);
    case 'checked': return el.hasAttr('checked') || el.hasAttr('selected');
    case 'selected': return el.hasAttr('selected');
    case 'disabled': return el.hasAttr('disabled');
    case 'enabled': return !el.hasAttr('disabled');
    case 'input': return ['input', 'textarea', 'select', 'button'].includes(el._n.tag);
    case 'button': return el._n.tag === 'button' || (el._n.tag === 'input' && String(el.attr('type')).toLowerCase() === 'button');
    default:
      throw new UnsupportedSelectorError(`:${name}`, `不支持的 CSS 伪类：:${name}`);
  }
}

function matchCompound(el, comp) {
  if (comp.tag && comp.tag !== '*' && el._n.tag !== comp.tag) return false;
  if (comp.id && el.id() !== comp.id) return false;
  if (comp.classes.length) {
    const classes = el.classes();
    for (const c of comp.classes) if (!classes.includes(c)) return false;
  }
  for (const attr of comp.attrs) if (!matchAttr(el, attr)) return false;
  for (const pseudo of comp.pseudos) if (!matchPseudo(el, pseudo)) return false;
  return true;
}

function matchChainAt(el, chain, idx) {
  if (!matchCompound(el, chain[idx].compound)) return false;
  if (idx === 0) return true;
  const comb = chain[idx].combinator || ' ';
  if (comb === '>') {
    const p = el.parentEl();
    return p ? matchChainAt(p, chain, idx - 1) : false;
  }
  if (comb === ' ') {
    let p = el.parentEl();
    while (p) {
      if (matchChainAt(p, chain, idx - 1)) return true;
      p = p.parentEl();
    }
    return false;
  }
  if (comb === '+') {
    const prev = el.previousElementSibling();
    return prev ? matchChainAt(prev, chain, idx - 1) : false;
  }
  if (comb === '~') {
    let prev = el.previousElementSibling();
    while (prev) {
      if (matchChainAt(prev, chain, idx - 1)) return true;
      prev = prev.previousElementSibling();
    }
    return false;
  }
  return false;
}

function queryAllCSS(scopeNode, selector) {
  const raw = String(selector ?? '').trim();
  if (!raw) return new Elements();
  const groups = splitTopLevel(raw, [',']).map((g) => g.trim()).filter(Boolean);
  const nodes = (scopeNode.type === 'root' || scopeNode.type === 'element') ? allDescendants(scopeNode) : [];
  const out = new Elements();
  const seen = new Set();
  for (const group of groups) {
    const chain = parseComplexSelector(group);
    if (!chain.length) continue;
    for (const el of nodes) {
      if (!seen.has(el._n) && matchChainAt(el, chain, chain.length - 1)) {
        seen.add(el._n);
        out.push(el);
      }
    }
  }
  return out;
}

// ---------- Legado default selectors ----------

function parseDefaultSegment(segment) {
  let text = String(segment ?? '').trim();
  if (!text) return null;
  text = text.replace(/^@+/, '');
  if (text === 'children') return { kind: 'children', base: '', index: null };
  const childrenIdx = /^children(?:\.(-?\d+)|!(-?\d+))$/.exec(text);
  if (childrenIdx) {
    return {
      kind: 'children',
      base: '',
      index: childrenIdx[1] !== undefined
        ? { type: 'select', n: Number(childrenIdx[1]) }
        : { type: 'exclude', n: Number(childrenIdx[2]) },
    };
  }
  // index suffix is only meaningful for default selectors; CSS paths keep their own parsing.
  const prefix = /^(class|tag|id|text)(?:\.(.*))?$/.exec(text);
  if (!prefix) return null;
  const kind = prefix[1];
  let rest = prefix[2] ?? '';
  if (!rest) return null;
  const parsed = parseIndexSuffix(rest);
  return { kind, base: parsed.base, index: parsed.index };
}

function selectDefaultWithin(scopeNode, parsed) {
  const out = new Elements();
  if (parsed.kind === 'children') {
    for (const child of elementChildren(scopeNode)) out.push(new Element(child));
    return applyIndex(out, parsed.index);
  }
  const wanted = parsed.base;
  for (const el of allDescendants(scopeNode)) {
    let ok = false;
    if (parsed.kind === 'class') {
      const classes = el.classes();
      ok = wanted.split(/\s+/).filter(Boolean).every((c) => classes.includes(c));
    } else if (parsed.kind === 'tag') {
      ok = el._n.tag === wanted.toLowerCase();
    } else if (parsed.kind === 'id') {
      ok = el.id() === wanted;
    } else if (parsed.kind === 'text') {
      ok = el.ownText().toLowerCase().includes(wanted.toLowerCase());
    }
    if (ok) out.push(el);
  }
  return applyIndex(out, parsed.index);
}

function stripLegadoIndex(selector) {
  // `li.item.1` / `li.item.-1`: index suffix only at top level.
  const text = String(selector ?? '').trim();
  let depthB = 0;
  let depthP = 0;
  let quote = null;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === ']') depthB += 1;
    else if (c === '[') depthB -= 1;
    else if (c === ')') depthP += 1;
    else if (c === '(') depthP -= 1;
    if (depthB === 0 && depthP === 0 && c === '.') {
      const tail = text.slice(i + 1);
      if (/^-?\d+$/.test(tail) || /^(first|last|even|odd)$/.test(tail)) {
        const base = text.slice(0, i).trim();
        if (!base) break;
        return { base, index: { type: /^-?\d+$/.test(tail) ? 'select' : 'special', n: /^-?\d+$/.test(tail) ? Number(tail) : tail } };
      }
      break;
    }
  }
  return { base: text, index: null };
}

function selectSegmentWithin(scopeNode, rawSegment) {
  const text = String(rawSegment ?? '').trim();
  if (!text) return new Elements();
  const defaultParsed = parseDefaultSegment(text);
  if (defaultParsed) return selectDefaultWithin(scopeNode, defaultParsed);
  const { base, index } = stripLegadoIndex(text);
  const els = queryAllCSS(scopeNode, base || text);
  return applyIndex(els, index);
}

function selectNodesFromRule(rootNode, rule) {
  const normalized = normalizeRule(rule);
  if (!normalized) return new Elements();
  const groups = splitRuleGroups(normalized);
  const parts = groups.parts.filter(Boolean);
  if (!parts.length) return new Elements();
  const results = [];
  for (const part of parts) {
    const segments = splitTopLevelAts(part).map((s) => s.trim()).filter(Boolean);
    let current = [new Element(rootNode)];
    // The root itself is only a synthetic container, not a selectable element: select its descendants.
    let currentIsRoot = true;
    for (const seg of segments) {
      const next = new Elements();
      const seen = new Set();
      for (const node of current) {
        const scopeNode = node._n;
        let found;
        if (currentIsRoot) {
          const def = parseDefaultSegment(seg);
          if (def) {
            found = selectDefaultWithin(scopeNode, def);
          } else {
            const { base, index } = stripLegadoIndex(seg);
            found = applyIndex(queryAllCSS(scopeNode, base || seg), index);
          }
        } else {
          found = selectSegmentWithin(scopeNode, seg);
        }
        for (const el of found) {
          if (!seen.has(el._n)) { seen.add(el._n); next.push(el); }
        }
      }
      current = next;
      currentIsRoot = false;
      if (!current.length) break;
    }
    // First-segment selection on root: allDescendants already includes all; synthetic root is not returned.
    results.push(current);
  }
  if (groups.type === '||') {
    for (const r of results) if (r.length) return r;
    return new Elements();
  }
  if (groups.type === '%%') {
    const out = new Elements();
    const seen = new Set();
    const max = Math.max(0, ...results.map((r) => r.length));
    for (let i = 0; i < max; i += 1) {
      for (const r of results) {
        const el = r[i];
        if (el && !seen.has(el._n)) { seen.add(el._n); out.push(el); }
      }
    }
    return out;
  }
  const out = new Elements();
  const seen = new Set();
  for (const r of results) {
    for (const el of r) {
      if (!seen.has(el._n)) { seen.add(el._n); out.push(el); }
    }
  }
  return out;
}

export function parseDocument(html) { return parseHtml(String(html ?? '')); }

// 供 Packages.org.jsoup.Jsoup.parse 使用的最小文档包装：支持 select/size/get/first/attr/text/html。
export function parseJsoupDocument(html) {
  const root = parseHtml(String(html ?? ''));
  return {
    select(selector) {
      return selectNodesFromRule(root, selector);
    },
    text() {
      return new Element(root).text();
    },
    html() {
      return (root.children || []).map(renderNode).join('');
    },
    outerHtml() {
      return this.html();
    },
  };
}

export function selectIn(html, selector) {
  const root = parseDocument(html);
  return selectNodesFromRule(root, selector);
}

export function selectChain(html, rule) {
  return selectIn(html, rule);
}

function splitSelectorAttr(rule) {
  const text = String(rule || '').trim();
  let depthB = 0;
  let depthP = 0;
  let quote = null;
  let lastAt = -1;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '[') depthB += 1;
    else if (c === ']') depthB = Math.max(0, depthB - 1);
    else if (c === '(') depthP += 1;
    else if (c === ')') depthP = Math.max(0, depthP - 1);
    else if (c === '@' && depthB === 0 && depthP === 0) lastAt = i;
  }
  if (lastAt <= 0) return { selector: text, attr: null };
  return { selector: text.slice(0, lastAt).trim(), attr: text.slice(lastAt + 1) || null };
}
export { splitSelectorAttr };

function applyAttr(el, directive) {
  if (!directive) return el.text();
  const d = String(directive).trim();
  const lower = d.toLowerCase();
  if (lower === 'text') return el.text();
  if (lower === 'textnodes') return el.textNodes();
  if (lower === 'html' || lower === 'innerhtml') return el.html();
  if (lower === 'outerhtml' || lower === 'all') return el.outerHtml();
  if (lower === 'owntext') return el.ownText();
  if (lower === 'val' || lower === 'value') return el.val();
  if (lower === 'tagname') return el.tagName;
  return el.attr(d);
}

const CURRENT_TEXT_DIRECTIVES = new Set([
  'text', 'textnodes', 'owntext', 'html', 'innerhtml', 'outerhtml', 'all',
]);

// Legado 对列表项（Element）求值字符串规则时，最后一个 `@` 段或唯一一段是
// text/textNodes/ownText/html/all，或任意属性名（如 href/src/content）。
function currentElements(rootNode) {
  const top = (rootNode.children || []).filter((child) => child.type === 'element');
  if (rootNode.type === 'root' && top.length === 1 && top[0].tag !== 'html') {
    return [new Element(top[0])];
  }
  return [new Element(rootNode)];
}

function evaluateSingleOnRoot(root, rule, all) {
  let text = String(rule ?? '').trim();
  if (!text) return all ? [] : '';
  if (/^@XPath:/i.test(text) || text.startsWith('//') || /^\/[A-Za-z*@]/.test(text)) {
    throw new UnsupportedSelectorError(rule, `离线调试器暂不支持 XPath 规则：${rule}（请改用 @CSS: 或默认选择器）`);
  }
  let cssPrefixed = false;
  if (/^@CSS:/i.test(text)) {
    cssPrefixed = true;
    text = text.slice(5).trim();
  } else if (text.startsWith('@')) {
    text = text.replace(/^@+/, '');
  }
  const { selector, attr } = splitSelectorAttr(text);
  if (!attr && !cssPrefixed && selector) {
    const lower = selector.toLowerCase();
    if (CURRENT_TEXT_DIRECTIVES.has(lower)) {
      const values = currentElements(root).map((el) => applyAttr(el, lower));
      if (all) return values;
      return values.find((value) => value !== '') ?? '';
    }
    if (/^[A-Za-z_:][\w:.-]*$/.test(selector)) {
      const els = currentElements(root);
      if (els.some((el) => el.hasAttr(selector))) {
        const values = els.map((el) => el.attr(selector));
        if (all) return values;
        return values.find((value) => value !== '') ?? '';
      }
    }
  }
  const els = selectNodesFromRule(root, selector);
  if (all) return Array.from(els, (el) => applyAttr(el, attr));
  if (!els.size()) return '';
  return applyAttr(els.first(), attr);
}

export function looksLikeHtml(value) {
  if (typeof value !== 'string') return false;
  return /<[!?A-Za-z][^>]*>/.test(value);
}

export function evaluateSelector(html, rule, all = false) {
  const root = parseDocument(html);
  const groups = splitRuleGroups(String(rule ?? '').trim());
  if (groups.parts.length <= 1) return evaluateSingleOnRoot(root, groups.parts[0] ?? '', all);

  if (!all) {
    const results = groups.parts.map((part) => evaluateSingleOnRoot(root, part, false));
    if (groups.type === '||') return results.find((r) => r !== '') ?? '';
    return results.filter((r) => r !== '').join('\n');
  }
  const results = groups.parts.map((part) => evaluateSingleOnRoot(root, part, true));
  if (groups.type === '||') return results.find((r) => r.some((x) => x !== '')) ?? [];
  if (groups.type === '%%') {
    const out = [];
    const max = Math.max(0, ...results.map((r) => r.length));
    for (let i = 0; i < max; i += 1) {
      for (const r of results) if (i < r.length && r[i] !== '') out.push(r[i]);
    }
    return out;
  }
  return results.flat();
}
