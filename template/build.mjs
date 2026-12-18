// build.mjs · 模板装配：src/ → dist/
// 用法：
//   node build.mjs                        → dist/<书源名>.json + dist/jslib.js
//   node build.mjs --verify <书源.json>   → 与指定成品逐字节比对
//   node build.mjs --out <path>           → 指定输出路径
//
// 未启用字段（text=null / code=ABSENT_CODE / 空文件）不写进产物；规则对象整组全空时省略
//（ruleSearch / ruleToc / ruleContent 例外，输出 {} 占位）。字段与顶层键均按 layout 字母序输出。
import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { argv, exit } from 'node:process';
import {
  TOP_KEYS, META_KEYS, TOP_FILES, OPTIONAL_TOP_CODE, SHELL, RULES,
  ABSENT_CODE, WRAPPERS_FILE, BUILD_FILE, DEFAULT_META,
} from './layout.mjs';

const B = fileURLToPath(new URL('.', import.meta.url));
const flag = (n) => argv.indexOf('--' + n);
const flagVal = (n) => (flag(n) >= 0 ? argv[flag(n) + 1] : null);
function fail(msg) { console.error('✘ ' + msg); exit(1); }

// 轻量工程可能只有部分规则组，缺失的 index.mjs 按空模块处理。
const TEXT_MOD = {};
for (const g of RULES) {
  const file = B + g.dir + '/index.mjs';
  TEXT_MOD[g.key] = existsSync(file) ? await import(pathToFileURL(file).href) : {};
}
const wrappers = existsSync(B + WRAPPERS_FILE)
  ? JSON.parse(readFileSync(B + WRAPPERS_FILE, 'utf8'))
  : {};
const cfg = existsSync(B + BUILD_FILE)
  ? JSON.parse(readFileSync(B + BUILD_FILE, 'utf8'))
  : {};

function readText(file) {
  if (!existsSync(B + file)) return null;
  return readFileSync(B + file, 'utf8');
}
function absent(body) {
  return body === null || body.trim() === '' || body.trim() === ABSENT_CODE;
}
// 只有注释/空行也视为未启用（scaffold 的 loginUi.js 就是注释示例）
function commentOnly(body) {
  if (absent(body)) return true;
  return body.split('\n').every((line) => {
    const t = line.trim();
    return t === '' || t.startsWith('//');
  });
}
function wrap(key, body, defaultMode) {
  const w = wrappers[key];
  if (w && w.mode) {
    const suffix = w.suffix || '';
    const lead = w.lead || (w.mode === '@js' ? '@js:\n' : '<js>\n');
    if (w.mode === 'raw') return body;
    if (w.mode === '@js') return lead + body;
    if (w.mode === 'js') return lead + body + '</js>' + suffix;
    fail(key + ' 未知包装模式: ' + w.mode);
  }
  // 从零写源且未显式配置 wrappers 时按内容自动判断：
  // - 已带 @js:/<js> 的完整值原样保留，避免二次包装；
  // - searchUrl / exploreUrl 的裸 URL、路径、{{}} 模板或 JSON 数组按 raw 输出；
  // - 其余按字段默认包装（模板默认是 @js 裸代码体）。
  const cleanBody = body.replace(/\r?\n$/, '');
  const text = cleanBody.trimStart();
  if (text.startsWith('@js:') || text.startsWith('<js>')) return cleanBody;
  if ((key === 'searchUrl' || key === 'exploreUrl') && looksLikeRawShell(text)) return cleanBody;
  const mode = defaultMode;
  const suffix = '';
  const lead = w?.lead || (mode === '@js' ? '@js:\n' : '<js>\n');
  if (mode === 'raw') return cleanBody;
  if (mode === '@js') return lead + cleanBody;
  if (mode === 'js') return lead + cleanBody + '</js>' + suffix;
  fail(key + ' 未知包装模式: ' + mode);
}

function looksLikeRawShell(text) {
  if (!text) return false;
  if (/^(?:https?:\/\/|data:|\/)/i.test(text)) return true;
  if (/^\[\s*[\{\[]/.test(text) || /^\[\s*\]$/.test(text)) return true;
  // 仅含模板变量的 URL（如 ?q={{key}}）也按 raw；普通 JS 一般以关键字/括号/function 开头。
  if (text.includes('{{') && !/^(?:function\b|\(|const\b|let\b|var\b|return\b)/.test(text)) return true;
  return false;
}
function looksLikeJson(text) {
  try { JSON.parse(text); return true; } catch { return false; }
}
function looksLikeJsCode(text) {
  if (!text) return false;
  if (/^(?:function\b|var\b|let\b|const\b|return\b|if\b|for\b|while\b|switch\b|try\b|\()/.test(text)) return true;
  return /=>|;|\breturn\b|\bfunction\b|\bvar\b|\blet\b|\bconst\b/.test(text);
}
function readJsLib() {
  const single = readText('src/jslib.js');
  if (!commentOnly(single)) return single;
  if (!existsSync(B + 'src/jslib')) return null;
  const files = readdirSync(B + 'src/jslib').filter((name) => name.endsWith('.js')).sort();
  const parts = files
    .map((name) => readFileSync(B + 'src/jslib/' + name, 'utf8'))
    .filter((body) => !commentOnly(body));
  if (!parts.length) return null;
  return parts.reduce((acc, part) => {
    if (!acc) return part;
    if (acc.endsWith('\n') || part.startsWith('\n')) return acc + part;
    return acc + '\n' + part;
  }, '');
}
function loadSecrets() {
  const file = B + 'src/secrets.local.json';
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    fail('src/secrets.local.json 不是合法 JSON: ' + e.message);
  }
}
function interpolate(value, secrets, trail) {
  if (typeof value === 'string') {
    return value.replace(/\{\{(ENV|SECRET):([A-Za-z0-9_.-]+)\}\}/g, (_, kind, name) => {
      if (kind === 'ENV') {
        if (process.env[name] === undefined || process.env[name] === '') {
          fail(`占位符 {{ENV:${name}}} 对应环境变量未设置（${trail}）`);
        }
        return process.env[name];
      }
      if (secrets[name] === undefined) fail(`占位符 {{SECRET:${name}}} 在 src/secrets.local.json 中不存在（${trail}）`);
      return String(secrets[name]);
    });
  }
  if (Array.isArray(value)) return value.map((item, i) => interpolate(item, secrets, `${trail}[${i}]`));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolate(v, secrets, trail ? `${trail}.${k}` : k);
    return out;
  }
  return value;
}
function textValue(group, f) {
  const mod = TEXT_MOD[group.key];
  const v = mod ? mod[f.name] : undefined;
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') fail(group.key + '.' + f.name + ' 不是字符串或 null');
  return v;
}
// 返回 { value, wrap } 或 null；both 字段优先取 .js 原子，否则取 index.mjs 完整规则文本
function fieldValue(group, f) {
  const atom = readText(group.dir + '/' + f.name + '.js');
  if (f.kind === 'code') return commentOnly(atom) ? null : { value: atom, wrap: true };
  if (f.kind === 'both') {
    if (!commentOnly(atom)) return { value: atom, wrap: true };
    const v = textValue(group, f);
    return v === null ? null : { value: v, wrap: false };
  }
  if (f.kind === 'text') {
    const v = textValue(group, f);
    return v === null ? null : { value: v, wrap: false };
  }
  fail(group.key + '.' + f.name + ' 未知 kind: ' + f.kind);
}

// ---- 1. 元字段 / jsLib / 顶层纯 JS ----
const meta = existsSync(B + 'src/meta.json')
  ? JSON.parse(readFileSync(B + 'src/meta.json', 'utf8'))
  : { ...DEFAULT_META };
const values = {};
for (const k of META_KEYS) {
  if (meta[k] !== null && meta[k] !== undefined) values[k] = meta[k];
}
// 长文本/JS 顶层字段：文件优先，meta 同名字段作旧工程回退
// header 支持 wrappers 还原；从零写源时 JSON 原样输出、裸 JS 自动套 @js:。
// bookSourceComment 恒为纯文本。
for (const t of TOP_FILES) {
  const body = readText(t.file);
  if (t.key === 'header' ? commentOnly(body) : absent(body)) continue;
  if (t.key === 'bookSourceComment') {
    values[t.key] = body;
    continue;
  }
  const w = wrappers[t.key];
  if (w && w.mode !== 'raw') {
    values[t.key] = w.mode === '@js' ? (w.lead || '@js:\n') + body
      : w.mode === 'js' ? (w.lead || '<js>\n') + body + '</js>' + (w.suffix || '')
      : body;
    continue;
  }
  const clean = body.replace(/\r?\n$/, '');
  const text = clean.trimStart();
  if (text.startsWith('@js:') || text.startsWith('<js>') || looksLikeJson(body) || !looksLikeJsCode(text)) {
    values[t.key] = body;
  } else {
    values[t.key] = '@js:\n' + clean;
  }
}
const jslib = readJsLib();
if (jslib !== null) values.jsLib = jslib;
for (const o of OPTIONAL_TOP_CODE) {
  const body = readText(o.file);
  if (!commentOnly(body)) values[o.key] = body;
}

// ---- 2. 登录壳（文件即完整字段值；loginUi 按 wrap 装配） ----
for (const sh of SHELL) {
  const body = readText(sh.file);
  if (sh.wrap ? commentOnly(body) : absent(body)) continue;
  values[sh.key] = sh.wrap ? wrap(sh.key, body, sh.wrap) : body;
}

// ---- 3. 规则对象 ----
const ruleObjs = {};
for (const g of RULES) {
  const o = {};
  // 规则内字段序：build.json.ruleOrder 优先（非规范序工程逐字节还原用），缺省 layout 字母序
  const order = (cfg.ruleOrder && cfg.ruleOrder[g.key]) || g.fields.map((f) => f.name);
  for (const name of order) {
    const f = g.fields.find((x) => x.name === name);
    if (!f) fail(g.key + ' ruleOrder 含未登记字段: ' + name);
    const r = fieldValue(g, f);
    if (r === null) continue;
    o[f.name] = r.wrap ? wrap(g.key + '.' + f.name, r.value, f.defaultMode) : r.value;
  }
  if (Object.keys(o).length || g.always) ruleObjs[g.key] = o;
}
for (const [k, v] of Object.entries(ruleObjs)) values[k] = v;

// ---- 4. 顶层对象：按 build.json 的 topOrder（缺省规范字母序）输出 ----
const topOrder = Array.isArray(cfg.topOrder) && cfg.topOrder.length ? cfg.topOrder : TOP_KEYS;
if (new Set(topOrder).size !== topOrder.length) fail('build.json/topOrder 含重复字段');
for (const k of topOrder) if (!TOP_KEYS.includes(k)) fail('topOrder 含未登记顶层字段: ' + k);
for (const k of Object.keys(values)) if (!topOrder.includes(k)) fail('顶层字段未登记在 topOrder: ' + k);
const book = {};
for (const k of topOrder) if (values[k] !== undefined) book[k] = values[k];
const secrets = loadSecrets();
const resolvedBook = interpolate(book, secrets, '');

// ---- 5. 语法门禁（只编译不执行；--no-gate 用于还原已知缺陷的旧产物） ----
const noGate = flag('no-gate') >= 0;
const doCheck = flag('check') >= 0;
const checkWarnings = [];
const checkErrors = [];
const RHINO_PATTERNS = [
  ['箭头函数', /=>/],
  ['let/const', /\b(?:let|const)\s+/],
  ['模板字符串', /`/],
  ['class', /\bclass\s+/],
  ['async/await', /\b(?:async|await)\b/],
  ['可选链', /\?\./],
  ['空值合并', /\?\?/],
];
function checkRhino(name, code) {
  if (!doCheck) return;
  const hits = RHINO_PATTERNS.filter(([, re]) => re.test(code)).map(([label]) => label);
  if (hits.length) checkWarnings.push(`${name} 使用了可能不受旧版 Rhino 支持的语法: ${hits.join('、')}`);
}
function gate(name, code) {
  checkRhino(name, code);
  if (noGate) return;
  try { new Function(code); } catch (e) { fail('语法门禁失败 ' + name + ': ' + e.message); }
}
function innerJs(v) {
  if (v.startsWith('@js:')) return v.slice(v[4] === '\n' ? 5 : 4);
  if (v.startsWith('<js>')) {
    const start = v[4] === '\n' ? 5 : 4;
    const idx = v.lastIndexOf('</js>');
    if (idx >= start) return v.slice(start, idx);
  }
  return null;
}
if (values.jsLib) gate('jsLib', values.jsLib);
for (const o of OPTIONAL_TOP_CODE) if (values[o.key]) gate(o.key, values[o.key]);
// header 常为 @js: 载荷；bookSourceComment 是纯文本，不做语法门禁
for (const t of TOP_FILES) {
  if (values[t.key] === undefined || t.key === 'bookSourceComment') continue;
  const js = innerJs(values[t.key]);
  if (js !== null) gate(t.key, js);
}
for (const sh of SHELL) {
  if (values[sh.key] === undefined) continue;
  if (sh.pureJs) {
    // loginUrl 允许是 URL（Legado 原生支持），只有 JS 形态才过门禁
    if (!/^https?:\/\//.test(values[sh.key])) gate(sh.key, values[sh.key]);
    continue;
  }
  const js = innerJs(values[sh.key]);
  if (js !== null) gate(sh.key, js);
}
for (const g of RULES) {
  for (const f of g.fields) {
    const r = fieldValue(g, f);
    if (r === null) continue;
    const key = g.key + '.' + f.name;
    if (!r.wrap) {
      const js = innerJs(r.value);
      if (js !== null) gate(key, js);
      continue;
    }
    const mode = (wrappers[key] || {}).mode || f.defaultMode;
    if (f.pureJs || mode !== 'raw') gate(key, r.value);
  }
}

function runChecks() {
  if (existsSync(B + 'src/meta.json')) {
    for (const k of Object.keys(meta)) {
      if (!META_KEYS.includes(k)) checkErrors.push(`meta.json 含未登记字段: ${k}`);
    }
  }
  const name = resolvedBook.bookSourceName;
  if (typeof name !== 'string' || !name.trim()) checkErrors.push('bookSourceName 必须是非空字符串');
  else if (name === DEFAULT_META.bookSourceName) checkWarnings.push('bookSourceName 仍是默认模板名');
  const url = resolvedBook.bookSourceUrl;
  if (typeof url !== 'string' || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url.trim())) {
    checkErrors.push('bookSourceUrl 必须是非空且带协议前缀的字符串');
  } else if (/example\.(?:com|test)/i.test(url)) {
    checkWarnings.push('bookSourceUrl 仍指向 example 域名');
  }
  if (!Number.isInteger(resolvedBook.bookSourceType) || resolvedBook.bookSourceType < 0 || resolvedBook.bookSourceType > 4) {
    checkErrors.push('bookSourceType 必须是 0~4 的整数');
  }
  for (const key of ['enabled', 'enabledCookieJar', 'enabledExplore', 'eventListener', 'customButton']) {
    if (resolvedBook[key] !== undefined && typeof resolvedBook[key] !== 'boolean') {
      checkErrors.push(`${key} 必须是 boolean`);
    }
  }
  for (const key of ['lastUpdateTime', 'respondTime', 'weight', 'customOrder']) {
    if (resolvedBook[key] !== undefined && (typeof resolvedBook[key] !== 'number' || !Number.isFinite(resolvedBook[key]))) {
      checkErrors.push(`${key} 必须是有限数字`);
    }
  }
  if (resolvedBook.concurrentRate !== undefined && resolvedBook.concurrentRate !== null) {
    if (typeof resolvedBook.concurrentRate !== 'string' || !/^\d+(?:\/\d+)?$/.test(resolvedBook.concurrentRate.trim())) {
      checkErrors.push('concurrentRate 必须形如 "1000" 或 "20/60000"');
    }
  }
  if (!resolvedBook.lastUpdateTime) checkWarnings.push('lastUpdateTime 为 0，发布前请更新');
  if (resolvedBook.enabledExplore && !resolvedBook.exploreUrl) {
    checkWarnings.push('enabledExplore=true 但 exploreUrl 为空');
  }
  if (!resolvedBook.searchUrl) checkWarnings.push('searchUrl 为空');
  if (!resolvedBook.ruleSearch?.bookList) checkWarnings.push('ruleSearch.bookList 为空');
  if (!resolvedBook.ruleToc?.chapterList) checkWarnings.push('ruleToc.chapterList 为空');
  if (!resolvedBook.ruleContent?.content) checkWarnings.push('ruleContent.content 为空');

  const secretRe = /\b(?:ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b|Bearer\s+[A-Za-z0-9._-]{20,}/;
  function scan(value, trail) {
    if (typeof value === 'string') {
      if (secretRe.test(value)) checkWarnings.push(`疑似硬编码凭据: ${trail}`);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, i) => scan(item, `${trail}[${i}]`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) scan(v, trail ? `${trail}.${k}` : k);
    }
  }
  scan(resolvedBook, '');
  if (/\{\{(?:ENV|SECRET):[^}]+\}\}/.test(JSON.stringify(resolvedBook))) {
    checkErrors.push('产物中仍有未替换的 {{ENV:...}} 或 {{SECRET:...}} 占位符');
  }
}
if (doCheck) {
  runChecks();
  for (const w of checkWarnings) console.log('⚠ [check] ' + w);
  for (const e of checkErrors) console.error('✘ [check] ' + e);
  if (checkErrors.length) exit(1);
  console.log('✔ [check] 通过' + (checkWarnings.length ? `（${checkWarnings.length} 条警告）` : ''));
}

// ---- 6. 输出（缩进/尾换行/文件名按 build.json，缺省 Legado 导出规范） ----
const indent = Number.isInteger(cfg.indent) ? cfg.indent : 2;
const compact = cfg.compact === true;
const newline = cfg.newline === undefined ? true : !!cfg.newline;
let out = JSON.stringify([resolvedBook], null, compact ? 0 : indent);
if (cfg.escapeSlash === true) out = out.replace(/\//g, '\\/');
if (newline) out += '\n';
const vf = flagVal('verify');
const orig = vf ? readFileSync(vf, 'utf8') : null; // 先读目标，避免 outFile 与 vf 相同时自比
mkdirSync(B + 'dist', { recursive: true });
if (resolvedBook.jsLib) writeFileSync(B + 'dist/jslib.js', resolvedBook.jsLib);
const outFile = flagVal('out') || (cfg.file ? B + cfg.file
  : B + 'dist/' + String(resolvedBook.bookSourceName || 'bookSource').replace(/[\\/]/g, '_') + '.json');
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, out);
console.log('jsLib  ' + (resolvedBook.jsLib ? resolvedBook.jsLib.length + ' 字符' : '未启用'));
console.log('规则   ' + Object.entries(ruleObjs).map(([k, o]) => k + '=' + Object.keys(o).length).join(' '));
console.log('written ' + outFile + '  (' + out.length + ' 字符)');

if (orig !== null) {
  if (orig === out) {
    console.log('✔ 逐字节还原（' + out.length + ' 字符）');
  } else {
    let i = 0; while (i < Math.min(orig.length, out.length) && orig[i] === out[i]) i++;
    console.error('✘ 与目标不一致，首个差异 @' + i +
      '\n  装配: ' + JSON.stringify(out.slice(Math.max(0, i - 60), i + 60)) +
      '\n  目标: ' + JSON.stringify(orig.slice(Math.max(0, i - 60), i + 60)));
    process.exit(1);
  }
}
