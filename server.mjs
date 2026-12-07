import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const origin = 'http://127.0.0.1:8080';
const upstreamUrl = 'http://localhost:5223/api/moh/chat';
const chatPath = '/api/moh/chat';
const authRoutes = new Map([['/api/moh/auth/me', 'GET'], ['/api/moh/auth/login', 'POST'], ['/api/moh/auth/logout', 'POST']]);
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/chat.js': ['chat.js', 'text/javascript; charset=utf-8'],
  '/chat.css': ['chat.css', 'text/css; charset=utf-8'],
  '/login.html': ['login.html', 'text/html; charset=utf-8'],
  '/auth.js': ['auth.js', 'text/javascript; charset=utf-8'],
  '/auth.css': ['auth.css', 'text/css; charset=utf-8'],
  '/logo-ministry-ar.svg': ['logo-ministry-ar.svg', 'image/svg+xml'],
};

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers.host !== '127.0.0.1:8080') {
    sendError(res, 403, 'Open the chat using the URL printed by the server.');
    return;
  }

  const path = req.url.split('?')[0];
  const asset = Object.hasOwn(assets, path) ? assets[path] : null;
  if (req.method === 'GET' && asset) {
    const [file, type] = asset;
    try {
      const contents = await readFile(fileURLToPath(new URL(file, import.meta.url)));
      res.writeHead(200, { 'Content-Type': type });
      res.end(contents);
    } catch {
      sendError(res, 500, 'A chat UI file could not be loaded.');
    }
    return;
  }

  if (authRoutes.get(path) === req.method) {
    await proxyAuth(req, res, path);
    return;
  }

  if (path !== chatPath || req.method !== 'POST') {
    sendError(res, 404, 'Route not found.');
    return;
  }
  if (req.headers.origin && req.headers.origin !== origin) {
    sendError(res, 403, 'Open the chat using the URL printed by the server.');
    return;
  }
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    sendError(res, 415, 'Send a JSON request.');
    return;
  }

  let message;
  let conversationId;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 32768) {
        req.resume();
        sendError(res, 413, 'The message is too large.');
        return;
      }
      chunks.push(chunk);
    }

    ({ message, conversationId } = JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch {
    sendError(res, 400, 'The request must contain valid JSON.');
    return;
  }

  if (typeof message !== 'string' || !message.trim() || message.length > 4000) {
    sendError(res, 400, 'Enter a message of up to 4,000 characters.');
    return;
  }
  if (conversationId != null && (typeof conversationId !== 'string' || conversationId.length > 4096)) {
    sendError(res, 400, 'The conversationId must be a token of up to 4,096 characters.');
    return;
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json',
        ...(demoAuthCookie(req) ? { Cookie: demoAuthCookie(req) } : {}) },
      body: JSON.stringify({ message, conversationId }),
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });

    const body = await upstream.text();
    const nextConversationId = upstream.headers.get('X-MohBot-Conversation');
    if (nextConversationId) res.setHeader('X-MohBot-Conversation', nextConversationId);
    res.setHeader('Access-Control-Expose-Headers', 'X-MohBot-Conversation');
    res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
  } catch (error) {
    if (error.name === 'TimeoutError') {
      sendError(res, 504, 'The MOH API took too long to reply. Press Send to try again.');
    } else {
      sendError(res, 502, 'Could not reach the MOH API at localhost:5223. Start it and try again.');
    }
  }
});


async function proxyAuth(req, res, path) {
  if (req.headers.origin && req.headers.origin !== origin) {
    sendError(res, 403, 'Invalid request origin.');
    return;
  }
  if (req.method === 'POST' && req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    sendError(res, 415, 'Send a JSON request.');
    return;
  }
  try {
    let body;
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 4096) {
          req.resume();
          sendError(res, 413, 'Request too large.');
          return;
        }
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (path.endsWith('/login')) {
        if (typeof input?.username !== 'string' || input.username.length > 64 ||
            typeof input?.password !== 'string' || input.password.length > 128) {
          sendError(res, 400, 'Enter a valid username and password.');
          return;
        }
        body = JSON.stringify({ username: input.username, password: input.password });
      } else {
        body = '{}';
      }
    }
    // Only forward the demo authentication cookie. Chat widget conversation
    // tokens remain isolated and are never inherited from browser cookies.
    const cookie = demoAuthCookie(req);
    const upstream = await fetch(new URL(path, upstreamUrl), {
      method: req.method,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000)
    });
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(await upstream.text());
  } catch (error) {
    sendError(res, error instanceof SyntaxError ? 400 : 502, 'Authentication request could not be completed.');
  }
}

function demoAuthCookie(req) {
  return (req.headers.cookie || '').split(';').map(part => part.trim())
    .filter(part => part.startsWith('MohBot.DemoAuth=')).join('; ');
}

function sendError(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error }));
}

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? 'Port 8080 is already in use.' : error.message);
  process.exitCode = 1;
});
server.listen(8080, '127.0.0.1', () => console.log(`Open ${origin} in your browser.`));
