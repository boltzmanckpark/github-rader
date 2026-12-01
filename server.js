'use strict';

/**
 * 로컬 개발·검증용 서버 (Vercel 배포에는 쓰지 않는다).
 *   node server.js        → http://localhost:8791
 *   PORT=3000 node server.js
 * public/ 정적 파일과 api/*.js 서버리스 핸들러를 같은 출처에서 제공한다.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');

const API_ROUTES = {
  '/api/repos': require('./api/repos'),
  '/api/detail': require('./api/detail'),
  '/api/skills': require('./api/skills'),
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://local');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.join(PUBLIC_DIR, pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.statusCode = 403;
    return res.end('forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('not found');
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[path.extname(filePath)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  });
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://local');
    const handler = API_ROUTES[url.pathname];
    if (handler) {
      Promise.resolve(handler(req, res)).catch((err) => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: '알 수 없는 API 경로입니다.' }));
      return;
    }
    serveStatic(req, res);
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8791;
  createServer().listen(port, () => {
    console.log(`GitHub Radar 로컬 서버 → http://localhost:${port}`);
  });
}

module.exports = { createServer };
