#!/usr/bin/env node
/*
 * Локальный сервер сайта рекордов:
 *  - раздаёт сайт из папки site/
 *  - POST /api/submit {matchId} — добавить матч в рекорды
 *  - если в config.json есть steamApiKey — сам постоянно собирает все матчи режима
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { loadConfig, Store, runOnce, addMatch, NET } = require('./collector/collect.js');

const cfg = loadConfig();
let store = new Store();
const SITE = path.join(__dirname, 'site');
const PORT = Number(process.env.PORT || cfg.port || 8080);
const TYPES = { '.webp': 'image/webp', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

let busy = Promise.resolve();
const queue = (fn) => (busy = busy.then(fn, fn));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': TYPES['.json'] });
    const P = store.state.parse || { pending: {} };
    return res.end(JSON.stringify({ server: true, scanning: !!cfg.steamApiKey,
      state: { checked: store.state.checked, event: store.state.event, wins: store.state.wins, scanTime: store.state.scanTime || 0, backfillDone: !!store.state.backfillDone, ranges: store.state.ranges || [],
        parsed: store.state.parsedCount || 0, parsePending: Object.keys(P.pending || {}).length },
      net: { steamDelayMs: cfg.requestDelayMs, steamOk: NET.steam.ok, steam429: NET.steam.e429, odOk: NET.od.ok, od429: NET.od.e429 } }));
  }
  if (url.pathname === '/api/shutdown' && req.method === 'POST') {
    // закрыться может попросить только этот же компьютер (новое окно сайта)
    const ip = req.socket.remoteAddress || '';
    if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(ip)) { res.writeHead(403); return res.end(); }
    res.writeHead(200); res.end('ok');
    console.log('  Запущено новое окно сайта — это окно закрывается.');
    try { store.save(cfg); } catch {}
    setTimeout(() => process.exit(0), 300);
    return;
  }
  if (url.pathname === '/api/submit' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e4) req.destroy(); });
    req.on('end', async () => {
      let id = '';
      try { id = JSON.parse(body).matchId; } catch {}
      const result = await queue(() => addMatch(cfg, store, id)).catch((e) => ({ ok: false, reason: 'Ошибка: ' + e.message }));
      res.writeHead(200, { 'Content-Type': TYPES['.json'] });
      res.end(JSON.stringify(result));
    });
    return;
  }
  let file = path.normalize(path.join(SITE, decodeURIComponent(url.pathname)));
  if (!file.startsWith(SITE)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(file);
    const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    // сжимаем текстовые файлы — данные рекордов весят несколько мегабайт
    if (['.json', '.js', '.css', '.html', '.svg'].includes(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && data.length > 2048) {
      headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      return res.end(zlib.gzipSync(data, { level: 6 }));
    }
    res.writeHead(200, headers);
    res.end(data);
  });
});

// Если сайт уже запущен в другом окне — просим старое окно закрыться и занимаем его место.
let tries = 0;
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE' || ++tries > 5) { console.error('Не удалось запустить сайт:', e.message); process.exit(1); }
  if (tries === 1) console.log('  Сайт уже запущен в другом окне — закрываю старое…');
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/shutdown', method: 'POST' }, () => {});
  req.on('error', () => {});
  req.end();
  setTimeout(() => server.listen(PORT), 2500);
});
server.listen(PORT, () => {
  console.log(`\n  Балаган безумия — рекорды: http://localhost:${PORT}\n`);
  if (!cfg.steamApiKey) console.log('  Steam API ключа нет — автосбор выключен. Матчи можно добавлять на сайте по ID.\n');
  startLoop();
});

// фоновый автосбор (стартует, когда сайт занял порт)
function startLoop() {
  if (tries) store = new Store(); // старое окно сохранило свежие данные при закрытии — перечитываем
  loop();
}
async function loop() {
  store.save(cfg);
  if (!cfg.steamApiKey) return;
  for (;;) {
    // короткими порциями по минуте, чтобы ручное добавление матчей не ждало
    const r = await queue(() => runOnce(cfg, store, 2)).catch((e) => console.log('ошибка сбора:', e.message));
    await new Promise((res) => setTimeout(res, r && r.behind ? 2000 : cfg.loopPauseMinutes * 60_000));
  }
}
