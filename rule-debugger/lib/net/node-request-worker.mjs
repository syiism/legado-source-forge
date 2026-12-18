import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { workerData } from 'node:worker_threads';

const { port } = workerData;

function mapError(err, { method, url, timeout, aborted }) {
  if (aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    const error = new Error(`请求超时（${timeout}ms）：${method} ${url}`);
    error.code = 'TIMEOUT';
    return error;
  }
  const error = new Error(`网络请求失败：${err?.message ?? String(err)}`);
  error.code = err?.code ? String(err.code) : 'NETWORK';
  return error;
}

function decodeContentEncoding(buffer, encoding) {
  const enc = String(encoding ?? '').trim().toLowerCase();
  if (!enc || enc === 'identity') return buffer;
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer);
    if (enc === 'deflate') {
      try {
        return zlib.inflateSync(buffer);
      } catch {
        return zlib.inflateRawSync(buffer);
      }
    }
    if (enc === 'br') return zlib.brotliDecompressSync(buffer);
    return buffer;
  } catch (err) {
    const error = new Error(`响应解压失败（${encoding}）：${err.message}`);
    error.code = 'DECODE_ERROR';
    throw error;
  }
}

function bypassProxy(target, noProxy) {
  if (!noProxy) return false;
  const host = target.hostname.toLowerCase();
  const port = target.port || (target.protocol === 'https:' ? '443' : '80');
  for (const rawEntry of String(noProxy).split(',')) {
    const entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    let hostPart = entry;
    let portPart = '';
    const colon = entry.lastIndexOf(':');
    if (colon > 0 && !entry.endsWith(']') && /^\d+$/.test(entry.slice(colon + 1))) {
      hostPart = entry.slice(0, colon);
      portPart = entry.slice(colon + 1);
    }
    if (portPart && portPart !== port) continue;
    const normalized = hostPart.startsWith('.') ? hostPart.slice(1) : hostPart;
    if (host === normalized || host.endsWith(`.${normalized}`)) return true;
  }
  return false;
}

function proxyFor(target) {
  const env = process.env;
  const raw = target.protocol === 'https:'
    ? env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy
    : env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  if (!raw) return null;
  if (bypassProxy(target, env.NO_PROXY || env.no_proxy)) return null;
  try {
    return new URL(raw.includes('://') ? raw : `http://${raw}`);
  } catch {
    return null;
  }
}

function proxyAuthHeader(proxy) {
  if (!proxy.username && !proxy.password) return null;
  const user = decodeURIComponent(proxy.username);
  const pass = decodeURIComponent(proxy.password);
  return `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
}

function withDefaultHost(headers, target) {
  const hasHost = Object.keys(headers).some((key) => key.toLowerCase() === 'host');
  return hasHost ? headers : { ...headers, Host: target.host };
}

function requestResponse(transport, options, bodyBuffer) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = transport.request(options);
    } catch (err) {
      reject(err);
      return;
    }
    req.on('response', resolve);
    req.on('error', reject);
    if (bodyBuffer) req.end(bodyBuffer);
    else req.end();
  });
}

function openDirect(target, method, headers, bodyBuffer, signal) {
  const isHttps = target.protocol === 'https:';
  const transport = isHttps ? https : http;
  return requestResponse(transport, {
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || (isHttps ? 443 : 80),
    path: `${target.pathname}${target.search}`,
    method,
    headers: withDefaultHost(headers, target),
    signal,
  }, bodyBuffer);
}

function openTunnel(proxy, target, method, headers, bodyBuffer, signal) {
  return new Promise((resolve, reject) => {
    const proxyTransport = proxy.protocol === 'https:' ? https : http;
    const proxyPort = proxy.port || (proxy.protocol === 'https:' ? 443 : 80);
    const targetPort = target.port || (target.protocol === 'https:' ? 443 : 80);
    const connectHeaders = { Host: `${target.hostname}:${targetPort}` };
    const auth = proxyAuthHeader(proxy);
    if (auth) connectHeaders['Proxy-Authorization'] = auth;

    let settled = false;
    const done = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };

    let connectReq;
    try {
      connectReq = proxyTransport.request({
        hostname: proxy.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: `${target.hostname}:${targetPort}`,
        headers: connectHeaders,
        signal,
      });
    } catch (err) {
      reject(err);
      return;
    }

    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        const err = new Error(`代理 CONNECT 失败：HTTP ${res.statusCode}`);
        err.code = 'PROXY_CONNECT';
        done(reject, err);
        return;
      }
      const tlsSocket = tls.connect({
        socket,
        servername: target.hostname,
        ALPNProtocols: ['http/1.1'],
      });
      const onAbort = () => {
        tlsSocket.destroy();
        done(reject, Object.assign(new Error('请求已中止'), { name: 'AbortError' }));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      tlsSocket.once('error', (err) => done(reject, err));
      tlsSocket.once('secureConnect', () => {
        if (settled) return;
        let inner;
        try {
          inner = http.request({
            hostname: target.hostname,
            port: targetPort,
            path: `${target.pathname}${target.search}`,
            method,
            headers: withDefaultHost(headers, target),
            createConnection: () => tlsSocket,
            signal,
          });
        } catch (err) {
          tlsSocket.destroy();
          done(reject, err);
          return;
        }
        inner.on('response', (innerRes) => {
          signal.removeEventListener('abort', onAbort);
          done(resolve, innerRes);
        });
        inner.on('error', (err) => done(reject, err));
        if (bodyBuffer) inner.end(bodyBuffer);
        else inner.end();
      });
    });
    connectReq.on('error', (err) => done(reject, err));
    connectReq.end();
  });
}

async function openResponse(target, method, headers, bodyBuffer, signal) {
  const proxy = proxyFor(target);
  if (!proxy) return openDirect(target, method, headers, bodyBuffer, signal);
  if (target.protocol === 'http:') {
    const transport = proxy.protocol === 'https:' ? https : http;
    const options = {
      hostname: proxy.hostname,
      port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
      path: target.href,
      method,
      headers: withDefaultHost(headers, target),
      signal,
    };
    const auth = proxyAuthHeader(proxy);
    if (auth) options.headers = { ...options.headers, 'Proxy-Authorization': auth };
    return requestResponse(transport, options, bodyBuffer);
  }
  return openTunnel(proxy, target, method, headers, bodyBuffer, signal);
}

function readResponseBody(res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => finish(resolve, Buffer.concat(chunks)));
    res.on('error', (err) => finish(reject, err));
    res.on('aborted', () => {
      finish(reject, Object.assign(new Error('响应读取中断'), { code: 'ECONNRESET' }));
    });
  });
}

async function requestOnce({ method, url, headers, body, timeout }) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    const error = new Error(`非法 URL：${url}`);
    error.code = 'INVALID_URL';
    throw error;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const error = new Error(`不支持的协议：${parsed.protocol}`);
    error.code = 'UNSUPPORTED_PROTOCOL';
    throw error;
  }

  const methodUpper = String(method || 'GET').toUpperCase();
  const requestHeaders = {};
  let hasAcceptEncoding = false;
  let hasContentLength = false;
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (value === undefined || value === null) continue;
    const lower = key.toLowerCase();
    if (lower === 'accept-encoding') hasAcceptEncoding = true;
    if (lower === 'content-length') hasContentLength = true;
    requestHeaders[key] = String(value);
  }
  if (!hasAcceptEncoding) requestHeaders['Accept-Encoding'] = 'gzip, deflate, br';

  const bodyText = body === undefined || body === null ? '' : String(body);
  const bodyBuffer = bodyText !== '' && methodUpper !== 'HEAD' ? Buffer.from(bodyText, 'utf8') : null;
  if (bodyBuffer && !hasContentLength) requestHeaders['Content-Length'] = String(bodyBuffer.length);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeout || 15000));

  try {
    const res = await openResponse(parsed, methodUpper, requestHeaders, bodyBuffer, controller.signal);
    const rawBuffer = await readResponseBody(res);
    const raw = decodeContentEncoding(rawBuffer, res.headers['content-encoding']);
    const outHeaders = {};
    const setCookie = [];
    const rawHeaders = res.rawHeaders ?? [];
    for (let i = 0; i < rawHeaders.length; i += 2) {
      const name = String(rawHeaders[i]);
      const value = rawHeaders[i + 1];
      const lower = name.toLowerCase();
      if (lower === 'set-cookie') setCookie.push(value);
      else outHeaders[lower] = value;
    }
    return {
      status: res.statusCode ?? 0,
      headers: outHeaders,
      setCookie,
      body: raw,
    };
  } catch (err) {
    throw mapError(err, {
      method: methodUpper,
      url,
      timeout,
      aborted: controller.signal.aborted,
    });
  } finally {
    clearTimeout(timer);
  }
}

port.on('message', async (msg) => {
  let message;
  let transfer = [];
  try {
    const result = await requestOnce(msg);
    const body = new Uint8Array(result.body);
    transfer = [body.buffer];
    message = {
      ok: true,
      status: result.status,
      headers: result.headers,
      setCookie: result.setCookie,
      body,
    };
  } catch (err) {
    message = {
      ok: false,
      error: {
        code: err?.code || 'NETWORK',
        message: err?.message ?? String(err),
      },
    };
  }
  try {
    port.postMessage(message, transfer);
  } finally {
    const flag = new Int32Array(msg.control);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  }
});
