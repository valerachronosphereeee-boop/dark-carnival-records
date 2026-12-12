#!/usr/bin/env node
/*
 * Сборщик матчей Midway of Madness («Тёмный карнавал», Dota 2).
 *
 *   node collector/collect.js                 — один проход (история режима + скан всех матчей Steam)
 *   node collector/collect.js --loop          — работать постоянно
 *   node collector/collect.js --minutes 20    — ограничить проход по времени
 *   node collector/collect.js add 9120044737  — добавить матч(и) вручную
 *   node collector/collect.js rebuild         — пересобрать файл сайта
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DC = require('../site/core.js');
const DRAFT = require('../site/draft.js');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const OUT = path.join(ROOT, 'site', 'data', 'records.json');
const STEAM = 'https://api.steampowered.com/IDOTA2Match_570';
const OPENDOTA = 'https://api.opendota.com/api';
const SEED_SEQ = 7656120194; // seq матча 9120044737 (5 дек 2026) — опорная точка для поиска начала режима
const HERO_OUT = path.join(ROOT, 'site', 'data', 'hero_stats.json');
const LB_OUT = path.join(ROOT, 'site', 'data', 'leaderboard.json');
const LB_TOP = 1000;          // сколько игроков в таблице лидеров
const DIFF_OUT = path.join(ROOT, 'site', 'data', 'diff.json');   // известная сложность матчей — для кабинета
const DETAIL_DIR = path.join(ROOT, 'site', 'data', 'm');   // подробности матча (покупки, прокачка, примочки) — отдельным файлом на матч
const DETAIL_KEYS = ['pl', 'ab', 'bp', 'af', 'rl'];
// Бейби Рошан: «Король кукол» и новые герои вышли 9 декабря в 21:29 UTC (первый матч с Bex & Bogg — 9131154282)
const UPDATE_TS = 1796853600, UPDATE_MATCH = 9131150000;
// Патч 11 декабря, 21:25 UTC: Valve переделали сувениры, предметы и способности — модель драфта считаем по играм после него
const PATCH_TS = 1797024352, PATCH_MATCH = 9136175000;
const MODEL_V = 2;                // смена версии — модель пересчитывается сразу, не дожидаясь срока
const MODEL_FULL = 300000;        // столько забегов после патча хватает, чтобы забыть старые игры
const TEAM_OUT = path.join(ROOT, 'site', 'data', 'team.json');       // какие игроки отслеживаются и что про них известно
const MODEL_OUT = path.join(ROOT, 'site', 'data', 'draft_model.json'); // сила героев и связок для драфта
const BUILDS_OUT = path.join(ROOT, 'site', 'data', 'builds.json');   // сборки по героям для драфта
const TEAM_MAX = 40;              // сколько игроков проверяем одновременно
const MODEL_EVERY = 6 * 3600_000; // как часто обновлять модель драфта
const LB_OD_PER_RUN = 150;     // сколько игроков за запуск пересчитывать по полной истории на OpenDota
const LB_REFRESH_S = 12 * 3600; // игроков из топа перепроверяем не реже, чем раз в 12 часов
const OD_PROJ = ['hero_id', 'duration', 'radiant_win', 'player_slot', 'start_time', 'deaths', 'gold_per_min', 'xp_per_min', 'last_hits', 'hero_healing', 'level'];
const readSiteData = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'data', f), 'utf8'));
const HEROES = readSiteData('heroes.json');
const ITEMS = readSiteData('items.json');
const ABILS = readSiteData('abilities.json');
const heroShort = (id) => (HEROES[id] ? HEROES[id].s : '');
const isTalent = (id) => !!(ABILS[id] && ABILS[id].t);
/** Предмет считается частью билда (не расходник, не рецепт, не подбираемый бонус карнавала). */
const isBuildItem = (id) => {
  if (!id || DC.JUNK_ITEMS.has(id)) return false;
  const it = ITEMS[id];
  if (!it) return true;
  return !(it.k && (it.k.startsWith('dark_carnival_') || it.k.includes('recipe'))) && it.n !== 'Рецепт';
};

// ---------------- конфиг и хранилище ----------------
function loadConfig() {
  let cfg = {};
  const f = path.join(ROOT, 'config.json');
  if (fs.existsSync(f)) cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
  cfg.steamApiKey = process.env.STEAM_API_KEY || cfg.steamApiKey || '';
  // Steam не любит частые запросы: не чаще раза в 1,3 секунды, дальше скорость подстраивается сама
  cfg.requestDelayMs = Math.max(cfg.requestDelayMs ?? 1500, 1300);
  cfg.baseDelayMs = cfg.requestDelayMs;
  cfg.modeStart = Math.max(DC.MODE_START, cfg.modeStart ? Math.floor(Date.parse(cfg.modeStart) / 1000) || 0 : 0);
  cfg.top = cfg.top || DC.TOP;
  cfg.loopPauseMinutes = cfg.loopPauseMinutes ?? 1;
  cfg.workers = cfg.workers || 5;
  cfg.parsePerHour = cfg.parsePerHour ?? 60;
  return cfg;
}

const zlib = require('zlib');
function readGz(f, def) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch { return def; } }
function writeGz(f, v) { const t = f + '.tmp'; fs.writeFileSync(t, zlib.gzipSync(JSON.stringify(v), { level: 6 })); fs.renameSync(t, f); }
function readJSON(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return def; }
}
function writeJSON(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, file);
}

class Store {
  constructor() {
    this.matchesFile = path.join(DATA, 'matches.json');
    this.stateFile = path.join(DATA, 'state.json');
    this.namesFile = path.join(DATA, 'players.json');
    this.matches = readJSON(this.matchesFile, []);
    this.state = readJSON(this.stateFile, {});
    this.names = readJSON(this.namesFile, {});
    const s = this.state;
    s.checked = s.checked || 0;      // сколько матчей Dota просмотрено при скане
    s.event = s.event || 0;          // из них матчей Midway of Madness
    s.wins = s.wins || 0;
    s.losses = s.losses || 0;
    s.heroGames = s.heroGames || {};
    s.heroWins = s.heroWins || {};
    s.seen = s.seen || [];           // последние id ивентовых матчей, чтобы не считать дважды
    this.seen = new Set(s.seen);
    try { fs.unlinkSync(path.join(DATA, 'lb.json')); } catch { /* старой таблицы уже нет */ }
    this.lbFile = path.join(DATA, 'mmr.json.gz');
    this.lb = readGz(this.lbFile, { p: {}, av: {} });   // MMR Балагана: игрок → [сумма изменений, забегов, пройдено, лучшее время, лучший забег]
    // v3: точный MMR каждого игрока — по всей его истории на OpenDota (x), примерный по скану (p) — только чтобы выбрать, кого проверить
    if (this.lb.v !== 3) this.lb = { v: 3, p: {}, x: {}, dirty: {}, dfm: {}, av: this.lb.av || {} };
    delete this.state.mmrRedo;
    this.lbSavedAt = Date.now();
    this.matches = this.matches.filter(DC.isRecordRunCompact);
    this.ids = new Set(this.matches.map((m) => m.id));
  }
  /** Учесть матч. Возвращает true, если он добавлен в рекорды. */
  consider(raw, src, modeStart, opts) {
    if (!DC.isEventMatch(raw, modeStart)) return false;
    const id = Number(raw.match_id);
    if (!(opts && opts.candidate) && !this.seen.has(id)) {
      this.seen.add(id);
      const s = this.state;
      s.event++;
      const won = DC.isCompleted(raw);
      won ? s.wins++ : s.losses++;
      for (const p of raw.players) {
        s.heroGames[p.hero_id] = (s.heroGames[p.hero_id] || 0) + 1;
        if (won) s.heroWins[p.hero_id] = (s.heroWins[p.hero_id] || 0) + 1;
      }
      this.aggregate(raw, won);
    }
    if (!DC.isRecordRun(raw) || this.ids.has(id)) return false;
    const m = DC.normalize(raw, src);
    for (const p of m.p) if (p.nm) { if (p.a) this.names[p.a] = p.nm; delete p.nm; }
    this.matches.push(m);
    this.ids.add(id);
    return true;
  }
  /** Статистика героев: что собирают, какую способность качают, с кем выигрывают. */
  aggregate(raw, won) {
    const A = (this.state.heroAgg = this.state.heroAgg || {});
    const inc = (o, k) => { const r = o[k] || (o[k] = [0, 0]); r[0]++; if (won) r[1]++; };
    const heroes = raw.players.map((p) => p.hero_id);
    // для ранга: средние показатели героев и распределение времени прохождения (только пройденные забеги)
    const done = DC.isCompleted(raw);
    if (done) {
      const R = (this.state.runDur = this.state.runDur || {});
      const party = heroes.filter(Boolean).length;
      const hist = R[party] || (R[party] = new Array(DC.DUR_BINS).fill(0));
      hist[Math.min(DC.DUR_BINS - 1, Math.max(0, Math.floor(((raw.duration | 0) - 900) / DC.DUR_STEP)))]++;
    }
    for (const p of raw.players) {
      const h = p.hero_id;
      if (!h) continue;
      const a = A[h] || (A[h] = { g: 0, w: 0, d: 0, it: {}, ab: {}, fv: {}, pr: {} });
      a.g++;
      if (won) { a.w++; a.d += raw.duration | 0; }
      const items = new Set([p.item_0, p.item_1, p.item_2, p.item_3, p.item_4, p.item_5, p.backpack_0, p.backpack_1, p.backpack_2].map((x) => x | 0).filter(isBuildItem));
      for (const id of items) inc(a.it, id);
      const ups = Array.isArray(p.ability_upgrades) ? p.ability_upgrades.map((u) => u.ability | 0) : [];
      const key = DC.keyAbility(ups, isTalent);
      if (key) inc(a.ab, key);
      inc(a.fv, p.hero_variant | 0);
      for (const h2 of heroes) if (h2 && h2 !== h) inc(a.pr, h2);
      if (done) {
        const m = DC.runMetrics({ d: raw.duration, lh: p.last_hits, gpm: p.gold_per_min, xpm: p.xp_per_min, hl: p.hero_healing, de: p.deaths });
        const b = a.bl || (a.bl = { n: 0, s: [0, 0, 0, 0, 0], q: [0, 0, 0, 0, 0] });
        b.n++;
        DC.RANK_METRICS.forEach((M, i) => { const x = m[M.k] || 0; b.s[i] += x; b.q[i] += x * x; });
      }
    }
  }
  saveHeroStats() {
    const s = this.state, A = s.heroAgg || {};
    const trim = (o, n) => Object.fromEntries(Object.entries(o).sort((x, y) => y[1][0] - x[1][0]).slice(0, n));
    const heroes = {};
    const r2 = (x) => Math.round(x * 100) / 100;
    for (const [h, a] of Object.entries(A)) {
      heroes[h] = { g: a.g, w: a.w, d: a.d, it: trim(a.it, 80), ab: trim(a.ab, 12), fv: a.fv, pr: trim(a.pr, 40) };
      const b = a.bl;
      if (b && b.n) {
        const mu = b.s.map((x) => x / b.n);
        heroes[h].bl = { n: b.n, mu: mu.map(r2), sd: b.q.map((q, i) => r2(Math.sqrt(Math.max(0, q / b.n - mu[i] * mu[i])))) };
      }
    }
    writeJSON(HERO_OUT, { generatedAt: Math.floor(Date.now() / 1000), od: s.odHeroes || null, odAt: s.odHeroesAt || 0, heroes, runs: s.runDur || {} });
  }
  /** Средние показатели героев для оценки забегов (пересчитываются раз в минуту). */
  rankHS() {
    if (this._hs && Date.now() - this._hsAt < 60_000) return this._hs;
    const heroes = {};
    for (const [h, a] of Object.entries(this.state.heroAgg || {})) {
      const b = a.bl;
      if (!b || !b.n) continue;
      const mu = b.s.map((x) => x / b.n);
      heroes[h] = { bl: { n: b.n, mu, sd: b.q.map((q, i) => Math.sqrt(Math.max(0, q / b.n - mu[i] * mu[i]))) } };
    }
    this._hs = { heroes, runs: this.state.runDur || {} };
    this._hsAt = Date.now();
    return this._hs;
  }
  /** Скан: примерный MMR по просмотренным матчам — по нему выбираем, кого первым пересчитать по полной истории. */
  lbAdd(raw, done) {
    const dur = raw.duration | 0;
    if (dur < DC.MMR_MIN_DUR) return;
    const HS = this.rankHS(), L = this.lb.p, X = this.lb.x, t = raw.start_time | 0;
    for (const p of raw.players) {
      const a = p.account_id;
      if (!a || a === 4294967295 || !p.hero_id) continue;
      const won = !!raw.radiant_win === ((p.player_slot | 0) < 128);
      const mm = DC.mmrRun({ h: p.hero_id, d: dur, won, completed: won && done, lh: p.last_hits, gpm: p.gold_per_min, xpm: p.xp_per_min, hl: p.hero_healing }, HS);
      if (!mm) continue;
      const e = L[a] || (L[a] = [0, 0]);
      e[0] += mm.v; e[1]++;
      if (X[a] && t > X[a][9]) this.lb.dirty[a] = 1;   // сыграл после последней проверки — пересчитаем
    }
  }
  /**
   * Поправки за сложность, которая стала известна уже ПОСЛЕ пересчёта игрока (тогда победа посчиталась как Шут).
   * Запись dfm: [сложность, время матча, когда узнали, игроки…]. При следующем пересчёте сложность учтётся сразу.
   */
  mmrDiffAdj() {
    const X = this.lb.x, adj = {}, ud = DC.mmrDiffPts(0);
    for (const e of Object.values(this.lb.dfm)) {
      const d = DC.mmrDiffPts(e[0]) - ud;
      if (!d) continue;
      for (let i = 3; i < e.length; i++) { const x = X[e[i]]; if (x && x[8] < e[2] && x[9] >= e[1]) adj[e[i]] = (adj[e[i]] || 0) + d; }
    }
    return adj;
  }
  /** Строки таблицы: [игрок, MMR, забегов, побед, лучшее время, id лучшего забега, герой, время, +MMR за него]. */
  mmrRows() {
    const X = this.lb.x, adj = this.mmrDiffAdj(), rows = [];
    for (const [a, e] of Object.entries(X)) {
      if (e[1] < DC.MMR_CALIB) continue;
      rows.push([Number(a), Math.max(0, DC.MMR_START + e[0] + (adj[a] || 0)), e[1], e[2], e[3], e[4], e[5], e[6], e[7]]);
    }
    return rows.sort((x, y) => y[1] - x[1] || y[2] - x[2]);
  }
  /** Таблица лидеров: топ-1000 по MMR среди игроков, прошедших калибровку (5+ забегов). */
  saveLeaderboard() {
    const rows = this.mmrRows(), top = rows.slice(0, LB_TOP);
    const names = {}, av = {};
    for (const r of top) { if (this.names[r[0]]) names[r[0]] = this.names[r[0]]; if (this.lb.av[r[0]]) av[r[0]] = this.lb.av[r[0]]; }
    writeGz(this.lbFile, this.lb);
    writeJSON(DIFF_OUT, Object.fromEntries(Object.entries(this.lb.dfm).map(([id, e]) => [id, e[0]])));
    writeJSON(LB_OUT, {
      generatedAt: Math.floor(Date.now() / 1000), rated: rows.length, checked: Object.keys(this.lb.x).length,
      tracked: Object.keys(this.lb.p).length, cutoff: rows.length >= LB_TOP ? rows[LB_TOP - 1][1] : 0, rows: top, names, av,
    });
    this.lbSavedAt = Date.now();
  }
  /** Подробности матчей отдельными файлами: сайт грузит их только на странице матча. */
  /** Сборки по героям: сувениры, предметы, прокачка и примочки самых быстрых побед. */
  writeBuilds() {
    writeJSON(BUILDS_OUT, buildStats(this.matches));
  }
  writeDetails() {
    fs.rmSync(DETAIL_DIR, { recursive: true, force: true });
    fs.mkdirSync(DETAIL_DIR, { recursive: true });
    for (const m of this.matches) {
      const d = m.p.map((x) => { const o = {}; for (const k of DETAIL_KEYS) if (x[k] !== undefined) o[k] = x[k]; return o; });
      if (d.some((o) => Object.keys(o).length)) fs.writeFileSync(path.join(DETAIL_DIR, m.id + '.json'), JSON.stringify({ p: d }));
    }
  }
  save(cfg, final) {
    this.saveHeroStats();
    const now = Math.floor(Date.now() / 1000);
    for (const m of this.matches) if (m.df >= 1 && !this.lb.dfm[m.id]) this.lb.dfm[m.id] = [m.df, m.t, now, ...m.p.map((p) => p.a).filter(Boolean)];
    if (final || Date.now() - this.lbSavedAt > 300_000) this.saveLeaderboard();
    this.matches = DC.prune(this.matches, cfg.top);
    this.ids = new Set(this.matches.map((m) => m.id));
    this.state.seen = [...this.seen].slice(-50000);
    writeJSON(this.matchesFile, this.matches);
    writeJSON(this.stateFile, this.state);
    writeJSON(this.namesFile, this.names);
    const used = {};
    for (const m of this.matches) for (const p of m.p) if (p.a && this.names[p.a]) used[p.a] = this.names[p.a];
    const s = this.state;
    writeJSON(OUT, {
      meta: {
        generatedAt: Math.floor(Date.now() / 1000),
        modeStart: cfg.modeStart,
        checked: s.checked, event: s.event, wins: s.wins, losses: s.losses,
        odTotal: s.odTotal || 0, odWins: s.odWins || 0, odFast: s.odFast || 0, odAt: s.odAt || 0,
        parsedCount: s.parsedCount || 0,
        diffCount: this.matches.filter((m) => m.df >= 1).length,
        heroGames: s.heroGames, heroWins: s.heroWins,
        lastMatchTime: s.lastMatchTime || 0,
        scanning: !!cfg.steamApiKey,
        scanTime: s.scanTime || 0,
        backfillDone: !!s.backfillDone,
        liveTime: (s.ranges || []).filter((r) => r.to == null).map((r) => r.t)[0] || 0,
      },
      names: used,
      // тяжёлые подробности (покупки, прокачка, примочки) — в data/m/<id>.json, в общем файле только флаг dx
      matches: this.matches.map((m) => {
        let dx = 0;
        const p = m.p.map((x) => { const q = { ...x }; for (const k of DETAIL_KEYS) if (k in q) { delete q[k]; dx = 1; } return q; });
        return dx ? { ...m, p, dx: 1 } : m;
      }),
    });
    if (final) { this.writeDetails(); try { this.writeBuilds(); } catch (e) { log('сборки: ошибка —', e.message); } }
  }
}

// ---------------- HTTP ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// У Steam и OpenDota свои очереди: медленный ответ одного сервиса не тормозит другой.
const NET = { steam: { last: 0, until: 0, ok: 0, e429: 0 }, od: { last: 0, until: 0, ok: 0, e429: 0 } };
async function getJSON(url, cfg, tries = 6) {
  const isSteam = url.startsWith('https://api.steampowered.com');
  const q = isSteam ? NET.steam : NET.od;
  for (let i = 0; i < tries; i++) {
    // резервируем «слот» синхронно, чтобы параллельные потоки не стреляли разом
    const delay = isSteam ? cfg.requestDelayMs : 1100;
    const slot = Math.max(Date.now(), q.last + delay, q.until);
    q.last = slot;
    if (slot > Date.now()) await sleep(slot - Date.now());
    try {
      // без таймаута зависший ответ одного сервиса останавливал весь сбор
      const r = await fetch(url, { headers: { 'User-Agent': 'dark-carnival-records/1.0' }, signal: AbortSignal.timeout(url.includes('/explorer') ? 90_000 : 40_000) });
      if (r.status === 404) return null;
      if (r.status === 429) {
        q.e429++; q.streak = (q.streak || 0) + 1;
        // сервис просит притормозить: все запросы к нему ждут паузу (тем дольше, чем чаще ругается), потом идут чуть реже
        q.until = Date.now() + Math.min(60_000, (isSteam ? 10_000 : 30_000) * q.streak);
        if (isSteam) cfg.requestDelayMs = Math.min(8000, Math.round(cfg.requestDelayMs * 1.3));
        if (Date.now() - (q.lastLog || 0) > 60_000) {
          q.lastLog = Date.now();
          log(isSteam ? `Steam просит притормозить — пауза ${Math.round((q.until - Date.now()) / 1000)} сек, дальше запрос раз в ${(cfg.requestDelayMs / 1000).toFixed(1)} сек` : 'OpenDota просит притормозить — пауза');
        }
        throw new Error('HTTP 429');
      }
      if (r.status >= 500) throw new Error('HTTP ' + r.status);
      if (r.status === 403 && isSteam) throw Object.assign(new Error('HTTP 403 — проверь Steam API ключ'), { fatal: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      q.ok++; q.streak = 0;
      // всё хорошо — понемногу возвращаем скорость
      if (isSteam && cfg.requestDelayMs > cfg.baseDelayMs) cfg.requestDelayMs = Math.max(cfg.baseDelayMs, Math.round(cfg.requestDelayMs * 0.97));
      return await r.json();
    } catch (e) {
      if (e.fatal || i === tries - 1) throw e;
      if (e.message !== 'HTTP 429') await sleep(3000 * (i + 1) ** 2);
    }
  }
}
const steamUrl = (cfg, method, params) =>
  `${STEAM}/${method}/v1/?key=${encodeURIComponent(cfg.steamApiKey)}&` + new URLSearchParams(params);

async function steamDetails(cfg, id) {
  const j = await getJSON(steamUrl(cfg, 'GetMatchDetails', { match_id: id }), cfg);
  const r = j && j.result;
  return r && !r.error ? r : null;
}
async function steamSeq(cfg, seq, n = 100) {
  const j = await getJSON(steamUrl(cfg, 'GetMatchHistoryBySequenceNum', { start_at_match_seq_num: seq, matches_requested: n }), cfg);
  return (j && j.result && j.result.matches) || [];
}
async function opendotaMatch(id) {
  return getJSON(`${OPENDOTA}/matches/${id}`, null, 3);
}

// ---------------- проходы ----------------
const log = (...a) => console.log(new Date().toLocaleTimeString('ru-RU'), ...a);

/** Быстрый проход: последние матчи режима game_mode=19 из истории Steam. */
async function historyPass(cfg, store) {
  let added = 0, startAt = '', pages = 0;
  const known = store.state.historyMaxId || 0;
  let newest = known;
  while (pages++ < 5) {
    const params = { game_mode: DC.EVENT_GAME_MODE, matches_requested: 100 };
    if (startAt) params.start_at_match_id = startAt;
    const j = await getJSON(steamUrl(cfg, 'GetMatchHistory', params), cfg, 2);
    const list = (j && j.result && j.result.matches) || [];
    if (!list.length) break;
    let reachedKnown = false;
    for (const h of list) {
      newest = Math.max(newest, h.match_id);
      if (h.match_id <= known) { reachedKnown = true; continue; }
      if (store.seen.has(h.match_id) || h.start_time < cfg.modeStart) continue;
      const d = await steamDetails(cfg, h.match_id);
      if (d && store.consider(d, 'steam', cfg.modeStart)) added++;
    }
    if (reachedKnown || list.length < 100) break;
    startAt = list[list.length - 1].match_id - 1;
  }
  store.state.historyMaxId = newest;
  return added;
}

/** Найти match_seq_num, с которого начинаются матчи после выхода режима (бинарный поиск). */
async function findStartSeq(cfg) {
  const timeAt = async (seq) => {
    const ms = await steamSeq(cfg, seq, 1);
    return ms.length ? ms[0].start_time : Infinity;
  };
  let hi = cfg.seedSeq || SEED_SEQ, step = 5_000_000, lo = hi - step;
  while ((await timeAt(lo)) >= cfg.modeStart) { hi = lo; step *= 2; lo = hi - step; }
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await timeAt(mid)) < cfg.modeStart) lo = mid; else hi = mid;
  }
  log(`Начало режима найдено: match_seq_num ≈ ${lo}`);
  return lo;
}

/**
 * Полный проход: все матчи Dota подряд по match_seq_num — так не пропускается ни одна игра.
 * История делится на участки, которые сканируются параллельно; последний участок «живой» —
 * он начинается с недавних матчей и дальше следит за новыми играми.
 */
function setupRanges(cfg, store, start) {
  const s = store.state;
  const end = Math.max(cfg.seedSeq || SEED_SEQ, start + 1);
  const k = Math.max(1, (cfg.workers || 6) - 1);
  const step = Math.ceil((end - start) / k);
  s.ranges = [];
  for (let i = 0; i < k; i++) {
    const from = start + i * step, to = Math.min(end, from + step);
    if (from < to) s.ranges.push({ from, cur: from, to, t: 0 });
  }
  s.ranges.push({ from: end, cur: end, to: null, t: 0 });
  log(`скан разбит на ${s.ranges.length} потоков`);
}

async function scanRange(cfg, store, r, deadline, stats) {
  while (Date.now() < deadline && (r.to == null || r.cur < r.to)) {
    const list = await steamSeq(cfg, r.cur, 100);
    if (!list.length) return;
    let last = null;
    for (const m of list) {
      if (r.to != null && m.match_seq_num >= r.to) { r.cur = r.to; break; }
      store.state.checked++;
      if (store.consider(m, 'steam', cfg.modeStart)) stats.added++;
      if (DC.isEventMatch(m, cfg.modeStart)) store.lbAdd(m, DC.isCompleted(m));   // примерный MMR — кого первым пересчитать
      if (m.game_mode === DC.EVENT_GAME_MODE) store.state.lastMatchTime = Math.max(store.state.lastMatchTime || 0, m.start_time);
      r.cur = m.match_seq_num + 1;
      last = m;
    }
    if (last) r.t = last.start_time;
    if (Date.now() - stats.savedAt > 15_000) {
      stats.savedAt = Date.now();
      store.save(cfg);
      log(`скан: ${store.state.checked.toLocaleString('ru-RU')} матчей, ивентовых ${store.state.event}, ` +
        `участки: ${store.state.ranges.map((x) => (x.t ? new Date(x.t * 1000).toLocaleString('ru-RU', { day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '…')).join(' | ')}`);
    }
    // живой участок догнал настоящее время
    if (r.to == null && list.length < 100 && last && last.start_time > Date.now() / 1000 - 3 * 3600) return;
  }
}

async function sequencePass(cfg, store, deadline) {
  const s = store.state;
  if (!s.ranges) { setupRanges(cfg, store, s.seq || (await findStartSeq(cfg))); s.ffModeStart = cfg.modeStart; }
  else await fastForward(cfg, store);
  const stats = { added: 0, savedAt: Date.now() };
  await Promise.all(s.ranges.map(async (r) => {
    while (Date.now() < deadline) {
      try { await scanRange(cfg, store, r, deadline, stats); return; } catch (e) {
        if (e.fatal) throw e;
        log('поток скана: ' + e.message + ' — жду и продолжаю');
        await sleep(20_000);
      }
    }
  }));
  s.ranges = s.ranges.filter((r) => r.to == null || r.cur < r.to); // закрытые участки готовы
  const open = s.ranges.filter((r) => r.to != null);
  s.scanTime = open.length ? Math.min(...open.map((r) => r.t || 0)) : (s.ranges[0] && s.ranges[0].t) || 0;
  s.backfillDone = open.length === 0;
  return stats.added;
}

// ---------------- MMR: точный пересчёт по всей истории игрока на OpenDota ----------------
/** MMR игрока по списку его матчей с OpenDota; известная сложность берётся из dfm, остальные победы — как Шут. */
function mmrExact(list, HS, dfm) {
  let base = 0, n = 0, w = 0, bt = 0, last = 0, best = null;
  for (const x of list) {
    if ((x.start_time | 0) < DC.MODE_START) continue;
    const r = DC.odRun(x);
    if (dfm && dfm[r.id]) r.df = dfm[r.id][0];
    last = Math.max(last, r.t);
    const mm = DC.mmrRun(r, HS);
    if (!mm) continue;
    base += mm.v; n++;
    if (r.completed) { w++; if (!bt || r.d < bt) bt = r.d; if (!best || mm.v > best[3]) best = [r.id, r.h, r.d, mm.v]; }
  }
  return [base, n, w, bt, ...(best || [0, 0, 0, 0]), Math.floor(Date.now() / 1000), last];
}
/**
 * Кого пересчитать в этот запуск: сначала игроки из топа, сыгравшие после проверки, потом новые кандидаты
 * (игроки из рекордов и лучшие по примерному MMR скана), потом давно не проверенные из топа.
 */
function mmrQueue(store, budget) {
  const lb = store.lb, X = lb.x, now = Math.floor(Date.now() / 1000);
  const rows = store.mmrRows(), inTop = new Set(rows.slice(0, LB_TOP + 200).map((r) => r[0]));
  const q = [], add = (a) => { if (q.length < budget && !q.includes(a)) q.push(a); };
  Object.keys(lb.dirty).map(Number).filter((a) => inTop.has(a)).sort((a, b) => X[a][8] - X[b][8]).slice(0, Math.ceil(budget * 0.4)).forEach(add);
  // новые кандидаты: самые быстрые игроки из рекордов вперемешку с лучшими по примерному MMR скана
  const fast = new Map();
  for (const m of store.matches) for (const p of m.p) if (p.a && !X[p.a] && !(fast.get(p.a) <= m.d)) fast.set(p.a, m.d);
  const A = [...fast.entries()].sort((x, y) => x[1] - y[1]).map((x) => x[0]);
  const B = Object.entries(lb.p).filter(([a]) => !X[a]).sort((x, y) => y[1][0] - x[1][0] || y[1][1] - x[1][1]).slice(0, budget).map(([a]) => Number(a));
  for (let i = 0; i < Math.max(A.length, B.length) && q.length < budget; i++) { if (A[i]) add(A[i]); if (B[i]) add(B[i]); }
  rows.slice(0, LB_TOP).map((r) => r[0]).filter((a) => now - X[a][8] > LB_REFRESH_S).sort((a, b) => X[a][8] - X[b][8]).forEach(add);
  Object.keys(lb.dirty).map(Number).filter((a) => X[a]).sort((a, b) => X[a][8] - X[b][8]).forEach(add);
  return q;
}
async function mmrExactPass(cfg, store, deadline) {
  const q = mmrQueue(store, cfg.mmrPerRun || LB_OD_PER_RUN);
  if (!q.length) return;
  const proj = OD_PROJ.map((x) => 'project=' + x).join('&');
  let done = 0, fails = 0;
  for (const a of q) {
    if (Date.now() > deadline - 60_000) break;
    let list;
    try { list = await getJSON(`${OPENDOTA}/players/${a}/matches?significant=0&game_mode=${DC.EVENT_GAME_MODE}&${proj}`, null, 2); } catch (e) {
      if (++fails >= 3) { log('MMR: OpenDota не отвечает —', e.message, '— продолжу в следующий запуск'); break; }
      continue;
    }
    fails = 0;
    store.lb.x[a] = mmrExact(Array.isArray(list) ? list : [], store.rankHS(), store.lb.dfm);
    delete store.lb.dirty[a];
    done++;
  }
  log(`MMR: пересчитано по полной истории ${done} игроков, всего проверено ${Object.keys(store.lb.x).length}`);
}

// ---------------- OpenDota: быстрый старт ----------------
async function odSql(sql) {
  const j = await getJSON(`${OPENDOTA}/explorer?sql=${encodeURIComponent(sql)}`, null, 3);
  if (!j || j.err) throw new Error('OpenDota explorer: ' + ((j && j.err) || 'нет ответа'));
  return j.rows || [];
}

/**
 * OpenDota хранит список всех матчей режима (без статистики игроков).
 * 1) Берём оттуда общее число забегов и побед для счётчиков на сайте.
 * 2) Сразу подтягиваем самые быстрые победы (по каждому составу), чтобы рекорды скорости
 *    были точными, не дожидаясь полного скана.
 */
async function opendotaPass(cfg, store) {
  const s = store.state;
  const base = `FROM public_matches WHERE game_mode=${DC.EVENT_GAME_MODE} AND start_time>=${cfg.modeStart}`;
  if (Date.now() >= (s.odNextAt || 0) || s.odFast === undefined) {
    s.odNextAt = Date.now() + 15 * 60_000;
    try {
      const [t] = await odSql(`SELECT count(*) AS total, count(*) FILTER (WHERE radiant_win AND duration>=${DC.MIN_DURATION}) AS wins, count(*) FILTER (WHERE radiant_win AND duration>=${DC.MIN_DURATION} AND duration<=${DC.MAX_DURATION}) AS fast ${base}`);
      s.odTotal = Number(t.total) || 0; s.odWins = Number(t.wins) || 0; s.odFast = Number(t.fast) || 0; s.odAt = Math.floor(Date.now() / 1000);
    } catch (e) { log('OpenDota: счётчики недоступны —', e.message); }
  }
  if (Date.now() - (s.odHeroesAt || 0) * 1000 > 30 * 60_000) {
    try {
      const rows = await odSql(`SELECT h AS hero, count(*) AS games, count(*) FILTER (WHERE radiant_win AND duration>=${DC.MIN_DURATION}) AS wins ${base.replace('FROM public_matches', 'FROM public_matches, unnest(radiant_team) AS h')} GROUP BY h ORDER BY games DESC`);
      s.odHeroes = Object.fromEntries(rows.filter((r) => Number(r.hero) > 0 && Number(r.games) >= 200).map((r) => [r.hero, [Number(r.games), Number(r.wins)]]));
      s.odHeroesAt = Math.floor(Date.now() / 1000);
    } catch (e) { log('OpenDota: статистика героев недоступна —', e.message); }
  }
  // Кандидаты в рекорды по ВСЕМ забегам режима: самые быстрые и самые долгие (в долгих больше всего
  // урона, крипов и золота), а также лучшие по каждому герою. Их подробно проверяем через Steam.
  if (s.cand && s.cand.length && !Array.isArray(s.cand[0])) { s.cand = []; s.candAt = 0; }
  if (s.candRule !== DC.MAX_DURATION) { s.cand = []; s.candDone = []; s.candAt = 0; s.candRule = DC.MAX_DURATION; }
  if (Date.now() - (s.candAt || 0) < 20 * 60_000) return 0;
  const wins = `${base} AND radiant_win AND duration>=${DC.MIN_DURATION} AND duration<=${DC.MAX_DURATION}`;
  const perHero = (dir, n) => `SELECT match_id, match_seq_num FROM (SELECT match_id, match_seq_num, row_number() OVER (PARTITION BY h ORDER BY duration ${dir}) AS rn ${wins.replace('FROM public_matches', 'FROM public_matches, unnest(radiant_team) AS h')}) t WHERE rn<=${n}`;
  const queries = [
    `SELECT match_id, match_seq_num ${wins} ORDER BY duration ASC LIMIT 400`,
    `SELECT match_id, match_seq_num ${wins} ORDER BY duration DESC LIMIT 400`,
    perHero('ASC', 30),
    perHero('DESC', 30),
  ];
  // очередь: [match_id, match_seq_num]; старый формат (только id) отбрасываем
  const q = new Map((s.cand || []).filter(Array.isArray).map(([id, seq]) => [id, seq]));
  const done = new Set(s.candDone || []);
  const before = q.size;
  for (const sql of queries) {
    try {
      for (const r of await odSql(sql)) {
        const id = Number(r.match_id), seq = Number(r.match_seq_num);
        if (seq && !store.ids.has(id) && !done.has(id)) q.set(id, seq);
      }
    } catch (e) { log('OpenDota: кандидаты в рекорды недоступны —', e.message); }
  }
  s.cand = [...q.entries()];
  s.candAt = Date.now();
  if (q.size > before) log(`кандидатов в рекорды к проверке: ${q.size} (+${q.size - before})`);
  return 0;
}

/**
 * Подробно проверить кандидатов в рекорды. Метод GetMatchDetails у Steam сейчас отвечает ошибкой 500,
 * поэтому матч берём из ленты по его номеру (match_seq_num) — заодно приходят и соседние матчи.
 */
async function candidatePass(cfg, store, deadline) {
  const s = store.state;
  let added = 0, n = 0;
  s.candDone = s.candDone || [];
  while (s.cand && s.cand.length && Date.now() < deadline) {
    const [id, seq] = s.cand[0];
    if (store.ids.has(id) || store.seen.has(id)) { s.cand.shift(); continue; }
    let list;
    try { list = await steamSeq(cfg, seq, 10); } catch (e) { log('кандидаты: Steam недоступен —', e.message); break; }
    s.cand.shift();
    s.candDone.push(id);
    if (s.candDone.length > 20000) s.candDone = s.candDone.slice(-20000);
    n++;
    for (const m of list) {
      if (Number(m.match_id) === id) { if (store.consider(m, 'steam', cfg.modeStart, { candidate: true })) added++; }
      else if (store.consider(m, 'steam', cfg.modeStart, { candidate: true })) added++;   // соседей учтёт обычный скан
    }
    if (n % 20 === 0) { store.save(cfg); log(`кандидаты в рекорды: проверено ${n}, осталось ${s.cand.length}`); }
  }
  return added;
}

/** Если режим вышел позже начала скана — перепрыгиваем пустую часть истории. */
async function fastForward(cfg, store) {
  const s = store.state;
  if (s.ffModeStart === cfg.modeStart || !s.ranges) return;
  const S = await findStartSeq(cfg);
  for (const r of s.ranges) {
    if (r.to != null && r.to <= S) r.cur = r.to;      // участок целиком до выхода режима
    else if (r.cur < S) r.cur = S;
  }
  s.ranges = s.ranges.filter((r) => r.to == null || r.cur < r.to);
  s.ffModeStart = cfg.modeStart;
  log('пропущена история до выхода режима');
}

// ---------------- разбор записей матчей (урон как в игре) ----------------
/**
 * Урон, урон по боссам, хил и «Damage Taken» есть только в записи матча.
 * Просим OpenDota разобрать записи самых сильных забегов (по добиваниям и GPM — они сильно
 * связаны с уроном) и забираем результат. Бесплатный лимит OpenDota небольшой,
 * поэтому не больше cfg.parsePerHour записей в час.
 */
function parsePriority(m) {
  const lh = m.p.reduce((a, p) => a + p.lh, 0), mx = Math.max(...m.p.map((p) => p.lh));
  const gpm = m.p.reduce((a, p) => a + p.gpm, 0);
  return (m.src === 'opendota' ? 1e7 : 0) + lh + mx * 2 + gpm / 2 + (m.p.length === 4 ? 0 : 3000) - m.d / 10;
}

async function parsePass(cfg, store) {
  const s = store.state;
  const P = (s.parse = s.parse || { pending: {}, hour: 0, count: 0 });
  const now = Date.now();
  let got = 0;
  const byId = new Map(store.matches.map((m) => [m.id, m]));
  const take = (m, raw) => {
    if (raw) DC.setReplay(m, raw);   // адрес записи нужен для сложности, даже если урон ещё не разобран
    if (!DC.attachParsed(m, raw, heroShort)) return false;
    for (const p of raw.players || []) if (p.account_id && p.personaname) store.names[p.account_id] = p.personaname;
    got++;
    return true;
  };
  // 1) забрать готовые
  for (const [idStr, at] of Object.entries(P.pending)) {
    const m = byId.get(Number(idStr));
    if (!m) { delete P.pending[idStr]; continue; }
    if (now - at < 60_000) continue;
    const raw = await getJSON(`${OPENDOTA}/matches/${idStr}`, null, 2).catch(() => null);
    if (raw && take(m, raw)) delete P.pending[idStr];
    else if (now - at > 25 * 60_000) { m.px = -1; delete P.pending[idStr]; } // запись недоступна
  }
  // 2) запросить новые в пределах лимита
  if (now - P.hour > 3600_000) { P.hour = now; P.count = 0; }
  const room = Math.min(cfg.parsePerHour - P.count, 30 - Object.keys(P.pending).length);
  if (room > 0) {
    // сначала забеги без известной сложности — от самых быстрых, потом остальные по силе
    const pr = (m) => (m.df === undefined && !m.rs ? 1e9 - m.d * 1e5 : 0) + parsePriority(m);
    const cand = store.matches.filter((m) => m.px === undefined && !P.pending[m.id]).sort((a, b) => pr(b) - pr(a));
    for (const m of cand.slice(0, room)) {
      P.count++;
      const raw = await getJSON(`${OPENDOTA}/matches/${m.id}`, null, 2).catch(() => null);
      if (raw && take(m, raw)) continue; // уже разобран кем-то
      const r = await fetch(`${OPENDOTA}/request/${m.id}`, { method: 'POST', signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (r && r.ok) P.pending[m.id] = Date.now(); else m.px = -1;
    }
  }
  s.parsedCount = store.matches.filter((m) => m.px === 1 || m.px === 0).length;
  if (got) log(`записи матчей: разобрано +${got}, всего с уроном ${s.parsedCount}`);
  return got;
}

// ---------------- сложность забега ----------------
// Сложность (Клоун, Остряк, Шут…) есть только в записи матча. Достаточно начала файла:
// качаем первые ~1,5 МБ архива с серверов Valve, распаковываем и читаем поле m_nCustomGameDifficulty
// маленькой программой tools/difficulty (Rust). Адрес записи (кластер и соль) даёт OpenDota у разобранных матчей.
const { execFile } = require('child_process');
const crypto = require('crypto');
const DIFF_TOOL = path.join(ROOT, 'tools', 'difficulty', 'target', 'release', 'dcdiff');
const BZ_PREFIX = 'import bz2,sys\nd=bz2.BZ2Decompressor()\ntry:\n  sys.stdout.buffer.write(d.decompress(sys.stdin.buffer.read()))\nexcept Exception:\n  pass\n';

function readDifficulty(m) {
  const url = `http://replay${m.rs[0]}.valve.net/570/${m.id}_${m.rs[1]}.dem.bz2`;
  const sh = 'set -o pipefail; code=$(curl -s -o /tmp/dc_$3.bz2 -w "%{http_code}" -r 0-1500000 --max-time 40 "$1"); ' +
    'if [ "$code" = 404 ]; then echo gone; exit 0; fi; ' +
    'if [ "$code" != 200 ] && [ "$code" != 206 ]; then echo "http$code"; exit 0; fi; ' +
    'if [ "$(head -c 3 /tmp/dc_$3.bz2)" = BZh ]; then python3 -c "$2" < /tmp/dc_$3.bz2 | "$4"; else "$4" < /tmp/dc_$3.bz2; fi; rm -f /tmp/dc_$3.bz2';
  return new Promise((resolve) => {
    // timeout снимает всю группу процессов (curl, распаковку, чтение) — иначе зависший потомок держит сбор
    execFile('timeout', ['-k', '5', '80', 'bash', '-c', sh, '_', url, BZ_PREFIX, String(m.id), DIFF_TOOL], { timeout: 100_000, maxBuffer: 1 << 20 }, (err, out) => {
      const t = String(out || '').trim().split('\n').pop();
      if (t === 'gone') return resolve({ gone: true });
      const v = Number(t);
      resolve(Number.isInteger(v) && v >= 1 ? { v } : { fail: err ? err.message : t || 'нет ответа' });
    });
  });
}

// ---------------- примочки и реликвии: полная запись матча ----------------
const ITEMS_TOOL = path.join(ROOT, 'tools', 'difficulty', 'target', 'release', 'dcitems');
const ITEMS_PER_RUN = 30;      // записей за один проход
const ITEMS_PARALLEL = 3;      // сколько записей читаем одновременно
/** Скачать полную запись (~20 МБ) и прочитать примочки, реликвии и SteamID игроков. */
function readItems(m) {
  const url = `http://replay${m.rs[0]}.valve.net/570/${m.id}_${m.rs[1]}.dem.bz2`;
  const sh = 'set -o pipefail; f=/tmp/dcf_$3; code=$(curl -s -o $f -w "%{http_code}" --max-time 240 "$1"); ' +
    'if [ "$code" = 404 ]; then echo gone; rm -f $f; exit 0; fi; ' +
    'if [ "$code" != 200 ]; then echo "http$code"; rm -f $f; exit 0; fi; ' +
    'if [ "$(head -c 3 $f)" = BZh ]; then python3 -c "$2" < $f | "$4"; else "$4" < $f; fi; rm -f $f';
  return new Promise((resolve) => {
    execFile('timeout', ['-k', '5', '280', 'bash', '-c', sh, '_', url, BZ_PREFIX, String(m.id), ITEMS_TOOL], { timeout: 300_000, maxBuffer: 8 << 20 }, (err, out) => {
      const t = String(out || '').trim().split('\n').pop();
      if (t === 'gone') return resolve({ gone: true });
      try { const j = JSON.parse(t); if (j.players && j.players.length) return resolve({ j }); resolve({ fail: j.error || 'пустой ответ' }); } catch { resolve({ fail: err ? err.message : t.slice(0, 80) || 'нет ответа' }); }
    });
  });
}
/** Скрытый профиль: вместо аккаунта — необратимая метка, только чтобы узнавать тот же стак (на сайте не показывается). */
const hiddenTag = (acc, cfg) => crypto.createHmac('sha256', String(cfg.steamApiKey || 'dc')).update(String(acc)).digest('hex').slice(0, 12);
async function itemsPass(cfg, store, deadline) {
  if (!fs.existsSync(ITEMS_TOOL)) return 0;
  const D = (store.state.items = store.state.items || { fails: {} });
  const todo = store.matches.filter((m) => m.ax === undefined && m.rs).sort((a, b) => a.d - b.d).slice(0, ITEMS_PER_RUN);
  let got = 0;
  const queue = [...todo];
  const one = async (m) => {
    const r = await readItems(m);
    if (r.gone) { m.ax = -2; return; }
    if (!r.j) { if ((D.fails[m.id] = (D.fails[m.id] || 0) + 1) >= 2) { m.ax = -1; log(`примочки ${m.id}: не читаются (${r.fail})`); } return; }
    const byHero = new Map(r.j.players.map((x) => [x.hero.replace('npc_dota_hero_', ''), x]));
    for (const p of m.p) {
      const x = byHero.get(heroShort(p.h));
      if (!x) continue;
      if (x.af.length) p.af = x.af.sort((a, b) => b[1] - a[1]);
      if (x.rl.length) p.rl = x.rl.map((k) => k.replace('dark_carnival_relic_', ''));
      const acc = x.steam && x.steam !== '0' ? Number(BigInt(x.steam) - 76561197960265728n) : 0;
      if (!p.a && acc > 0) p.hx = hiddenTag(acc, cfg);
    }
    m.ax = 1; got++;
  };
  await Promise.all(Array.from({ length: ITEMS_PARALLEL }, async () => {
    while (queue.length && Date.now() < deadline - 330_000) await one(queue.shift());
  }));
  if (got) log(`примочки и реликвии: прочитано ${got} записей, всего ${store.matches.filter((m) => m.ax === 1).length} из ${store.matches.length}`);
  return got;
}

/**
 * Игроки, которых просили проверить на сайте (вкладка «Бейби Рошан» → заявка на GitHub с заголовком «Команда: …»).
 * Берём открытые заявки за последние 30 дней.
 */
async function teamPlayers() {
  const repo = process.env.GITHUB_REPOSITORY || 'valerachronosphereeee-boop/dark-carnival-records';
  const tok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const r = await fetch(`https://api.github.com/repos/${repo}/issues?state=open&per_page=60&sort=created&direction=desc`, {
    headers: { 'User-Agent': 'dark-carnival-records/1.0', Accept: 'application/vnd.github+json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error('GitHub ответил ' + r.status);
  const accs = new Set();
  for (const it of await r.json()) {
    if (it.pull_request || !/^\s*команда/i.test(it.title || '') || Date.parse(it.created_at) < Date.now() - 30 * 86400_000) continue;
    for (const t of String(it.title + ' ' + (it.body || '')).match(/\d{5,17}/g) || []) {
      let n = BigInt(t);
      if (n > 76561197960265728n) n -= 76561197960265728n;
      if (n > 0n && n < 4294967295n) accs.add(Number(n));
    }
    if (accs.size >= TEAM_MAX) break;
  }
  return [...accs].slice(0, TEAM_MAX);
}

/** Сложность побед отслеживаемых игроков: нужна, чтобы знать, на каких героях пройден «Король кукол». */
async function teamPass(cfg, store, deadline) {
  const T = (store.state.team = store.state.team || { at: 0, players: [], seen: {}, q: {} });
  if (Date.now() - T.at > 20 * 60_000) {
    try { T.players = await teamPlayers(); T.at = Date.now(); } catch (e) { log('команды: заявки не прочитались —', e.message); }
  }
  const dfm = store.lb.dfm;
  let calls = 0;
  // 1) свежие забеги игроков (раз в 2 часа на игрока)
  const days = Math.ceil((Date.now() / 1000 - UPDATE_TS) / 86400) + 1;
  for (const a of T.players) {
    if (Date.now() > deadline - 120_000 || calls >= 45) break;
    if (Date.now() - (T.seen[a] || 0) < 2 * 3600_000) continue;
    calls++;
    const list = await getJSON(`${OPENDOTA}/players/${a}/matches?significant=0&game_mode=${DC.EVENT_GAME_MODE}&date=${days}&project=start_time&project=radiant_win&project=player_slot&project=duration&project=hero_id&project=level`, null, 2).catch(() => null);
    if (!Array.isArray(list)) continue;
    T.seen[a] = Date.now();
    for (const x of list) {
      const r = DC.odRun(x);
      if (!r.completed || r.t < UPDATE_TS || dfm[r.id]) continue;
      const e = T.q[r.id] || (T.q[r.id] = { a: [], t: r.t });
      if (!e.a.includes(a)) e.a.push(a);
    }
  }
  // 2) адрес записи (через разбор OpenDota) и сложность из самой записи
  const P = (store.state.parse = store.state.parse || { pending: {}, hour: 0, count: 0 });
  let got = 0, asked = 0;
  for (const [idStr, e] of Object.entries(T.q).sort((x, y) => y[1].t - x[1].t)) {
    if (Date.now() > deadline - 60_000 || calls >= 90) break;
    const id = Number(idStr);
    if (dfm[id] || Date.now() / 1000 - e.t > 14 * 86400) { delete T.q[idStr]; continue; }   // уже знаем или запись удалена Valve
    if (!e.rs) {
      if (e.req && Date.now() - e.req < 3 * 60_000) continue;
      calls++;
      const raw = await getJSON(`${OPENDOTA}/matches/${id}`, null, 2).catch(() => null);
      const o = {};
      if (raw && DC.setReplay(o, raw)) e.rs = o.rs;
      else if (!e.req || Date.now() - e.req > 40 * 60_000) {
        if ((e.n = (e.n || 0) + 1) > 4) { delete T.q[idStr]; continue; }
        await fetch(`${OPENDOTA}/request/${id}`, { method: 'POST', signal: AbortSignal.timeout(30_000) }).catch(() => {});
        e.req = Date.now(); P.count++; asked++;
        continue;
      } else continue;
    }
    const r = await readDifficulty({ id, rs: e.rs });
    if (r.v) { dfm[id] = [r.v, e.t, Math.floor(Date.now() / 1000), ...e.a]; delete T.q[idStr]; got++; }
    else if (r.gone || (e.f = (e.f || 0) + 1) >= 3) delete T.q[idStr];
  }
  const pending = {};
  for (const e of Object.values(T.q)) for (const a of e.a) pending[a] = (pending[a] || 0) + 1;
  writeJSON(TEAM_OUT, { at: Math.floor(Date.now() / 1000), players: T.players, seen: Object.fromEntries(T.players.map((a) => [a, Math.floor((T.seen[a] || 0) / 1000)])), pending });
  if (got || asked) log(`команды: сложность +${got}, запрошен разбор ${asked}, в очереди ${Object.keys(T.q).length} (игроков ${T.players.length})`);
  return got;
}

/** Модель для драфта: все составы с выхода обновления (за последние ~3 дня) → сила героев и связок. */
async function modelPass(store) {
  const s = store.state;
  const young = (s.modelPost || 0) < MODEL_FULL;
  const every = young ? 2 * 3600_000 : MODEL_EVERY;   // пока новых игр мало — пересчитываем чаще
  if (s.modelV === MODEL_V && Date.now() - (s.modelAt || 0) < every) return 0;
  const retry = () => { s.modelAt = Date.now() - every + 20 * 60_000; return 0; };   // OpenDota не ответила — попробуем через 20 минут
  s.modelAt = Date.now();
  const ex = (q) => getJSON(`${OPENDOTA}/explorer?sql=${encodeURIComponent(q)}`, null, 2);
  const q = (lo, hi) => `select t, count(*) n, sum(case when radiant_win then 1 else 0 end) w, avg(case when radiant_win then duration end)::int d from (select (select array_agg(x order by x) from unnest(radiant_team) x) t, radiant_win, duration from public_matches where match_id > ${lo}${hi ? ` and match_id <= ${hi}` : ''} and game_mode = ${DC.EVENT_GAME_MODE} and array_length(radiant_team, 1) = 4 and duration >= 300 and not (0 = any(radiant_team))) y group by t`;
  const rowsOf = (j) => ((j && j.rows) || []).map((r) => ({ t: r.t.map(Number), n: Number(r.n), w: Number(r.w), d: Number(r.d) || 0 }));
  const sum = (rows) => rows.reduce((x, r) => x + r.n, 0);
  const post = rowsOf(await ex(q(PATCH_MATCH)).catch(() => null));
  const postRuns = sum(post);
  if (!postRuns) { log('модель драфта: OpenDota не ответила'); return retry(); }
  // пока после патча мало игр, добираем старые (с 9 декабря) с уменьшенным весом: чем больше новых, тем меньше вес старых
  let pre = [], f = 0;
  if (postRuns < MODEL_FULL) {
    pre = rowsOf(await ex(q(UPDATE_MATCH, PATCH_MATCH)).catch(() => null));
    const preRuns = sum(pre);
    if (preRuns) f = (0.5 * (MODEL_FULL - postRuns)) / preRuns;
  }
  const key = (t) => t.join(',');
  const all = new Map();
  for (const r of post) all.set(key(r.t), { ...r });
  for (const r of pre) {
    if (!f) break;
    const o = all.get(key(r.t));
    if (o) { const wd = o.d * o.w + r.d * r.w * f; o.n += r.n * f; o.w += r.w * f; o.d = o.w ? Math.round(wd / o.w) : 0; }
    else all.set(key(r.t), { t: r.t, n: r.n * f, w: r.w * f, d: r.d });
  }
  const rows = [...all.values()];
  if (rows.length < 1500) { log('модель драфта: мало данных —', rows.length, 'составов'); return retry(); }
  const m = DRAFT.fit(rows);
  if (Object.keys(m.h).length < 20) return retry();
  // проходимость героя до и после патча — показать, кого задело
  const raw = (rs) => { const o = {}; for (const r of rs) for (const h of r.t) { const x = o[h] || (o[h] = [0, 0]); x[0] += r.n; x[1] += r.w; } return o; };
  const rp = raw(post), ro = raw(pre), cmp = {};
  for (const h of Object.keys(m.h)) cmp[h] = [...(rp[h] || [0, 0]), ...(ro[h] || [0, 0])];
  m.runs = Math.round(m.runs); m.wins = Math.round(m.wins);
  for (const v of Object.values(m.h)) { v[1] = Math.round(v[1]); v[2] = Math.round(v[2]); }
  writeJSON(MODEL_OUT, { ...m, at: Math.floor(Date.now() / 1000), from: PATCH_MATCH, patch: PATCH_TS, post: postRuns, pre: sum(pre), f: +f.toFixed(4), cmp });
  s.modelV = MODEL_V; s.modelPost = postRuns;
  log(`модель драфта обновлена: ${postRuns.toLocaleString('ru-RU')} забегов после патча, старых с весом ${f.toFixed(3)}, ${Object.keys(m.h).length} героев`);
  return 1;
}

async function difficultyPass(cfg, store, deadline) {
  if (!fs.existsSync(DIFF_TOOL)) return 0;
  const s = store.state;
  const D = (s.diff = s.diff || { saltTried: {}, fails: {} });
  // версия 2: записи Valve оказались в zstd — сбрасываем неудачные попытки старой версии
  if (D.v !== 2) { for (const m of store.matches) if (m.df === -1) delete m.df; D.fails = {}; D.v = 2; }
  // 1) адрес записи для уже разобранных матчей, где его ещё нет (повторный запрос к OpenDota бесплатный)
  const needSalt = store.matches.filter((m) => m.df === undefined && !m.rs && (m.px === 0 || m.px === 1) && !D.saltTried[m.id]).slice(0, 80);
  let salted = 0;
  for (const m of needSalt) {
    if (Date.now() > deadline) break;
    D.saltTried[m.id] = 1;
    const raw = await getJSON(`${OPENDOTA}/matches/${m.id}`, null, 2).catch(() => null);
    if (raw && DC.setReplay(m, raw)) salted++;
  }
  // 2) прочитать сложность: сначала самые быстрые забеги
  const todo = store.matches.filter((m) => m.df === undefined && m.rs).sort((a, b) => a.d - b.d);
  let got = 0, gone = 0;
  for (const m of todo) {
    if (Date.now() > deadline - 30_000) break;
    const r = await readDifficulty(m);
    if (r.v) { m.df = r.v; got++; }
    else if (r.gone) { m.df = -2; gone++; }
    else if ((D.fails[m.id] = (D.fails[m.id] || 0) + 1) >= 3) { m.df = -1; log(`сложность ${m.id}: не читается (${r.fail})`); }
    if ((got + gone) % 25 === 0 && got) store.save(cfg);
  }
  const known = store.matches.filter((m) => m.df >= 1).length;
  if (got || gone || salted) log(`сложность: +${got} (записей удалено Valve: ${gone}, новых адресов: ${salted}), всего известно ${known} из ${store.matches.length}`);
  return got;
}

/** Подтянуть ники игроков через Steam. */
async function resolveNames(cfg, store) {
  const need = new Set();
  for (const m of store.matches) for (const p of m.p) if (p.a && !store.names[p.a]) need.add(p.a);
  try {
    const top = JSON.parse(fs.readFileSync(LB_OUT, 'utf8')).rows || [];
    let n = 0;
    for (const r of top) if ((!store.names[r[0]] || !store.lb.av[r[0]]) && n++ < 400) need.add(r[0]);
  } catch { /* таблицы ещё нет */ }
  const ids = [...need];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100).map((a) => (BigInt(a) + 76561197960265728n).toString());
    const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(cfg.steamApiKey)}&steamids=${chunk.join(',')}`;
    const j = await getJSON(url, cfg).catch(() => null);
    for (const pl of (j && j.response && j.response.players) || []) {
      const acc = Number(BigInt(pl.steamid) - 76561197960265728n);
      store.names[acc] = pl.personaname;
      if (pl.avatarhash) store.lb.av[acc] = pl.avatarhash;
    }
  }
}

/** Добавить матч по ID (Steam, если есть ключ, иначе OpenDota). */
async function addMatch(cfg, store, id) {
  id = Number(String(id).replace(/\D/g, ''));
  if (!id) return { ok: false, reason: 'Некорректный ID матча' };
  if (store.ids.has(id)) return { ok: true, already: true, reason: 'Матч уже в рекордах' };
  let raw = null, src = '';
  if (!raw) {
    raw = await opendotaMatch(id).catch(() => null); src = 'opendota';
    if (!raw || raw.error) {
      // попросим OpenDota подтянуть матч из Steam
      await fetch(`${OPENDOTA}/request/${id}`, { method: 'POST' }).catch(() => {});
      return { ok: false, reason: 'Матч пока не найден. Попросили OpenDota загрузить его — попробуй через 1–2 минуты.' };
    }
  }
  if (!DC.isEventMatch(raw, cfg.modeStart)) return { ok: false, reason: 'Это не матч Midway of Madness (Тёмный карнавал)' };
  if (!raw.radiant_win) { store.consider(raw, src, cfg.modeStart); return { ok: false, reason: 'Матч проигран — в рекорды идут только победы' }; }
  if (!DC.isCompleted(raw)) { store.consider(raw, src, cfg.modeStart); return { ok: false, reason: 'Забег закончился досрочно — в рекорды идут только пройденные до конца' }; }
  if (!DC.isRecordRun(raw)) { store.consider(raw, src, cfg.modeStart); return { ok: false, reason: 'Забег длился дольше 40 минут — в рекорды идут только пройденные за 40 минут' }; }
  store.consider(raw, src, cfg.modeStart);
  const added = store.matches.find((m) => m.id === id);
  if (added && added.px === undefined) {
    const od = src === 'opendota' ? raw : await opendotaMatch(id).catch(() => null);
    if (od && DC.attachParsed(added, od, heroShort)) { /* урон из записи уже есть */ }
    else fetch(`${OPENDOTA}/request/${id}`, { method: 'POST' }).then(() => { (store.state.parse = store.state.parse || { pending: {}, hour: 0, count: 0 }).pending[id] = Date.now(); }).catch(() => {});
  }
  if (cfg.steamApiKey) await resolveNames(cfg, store).catch(() => {});
  store.save(cfg);
  const kept = store.ids.has(id);
  return { ok: true, kept, reason: kept ? 'Матч добавлен в рекорды!' : 'Победа засчитана, но до топ-20 не дотянула' };
}

async function runOnce(cfg, store, minutes) {
  const deadline = Date.now() + minutes * 60_000;
  if (!cfg.steamApiKey) {
    log('Нет Steam API ключа (config.json → steamApiKey). Автосбор выключен, работает только ручное добавление матчей.');
    store.save(cfg);
    return;
  }
  let a = 0, b = 0;
  // OpenDota (счётчики, самые быстрые победы, разбор записей) идёт параллельно с основным сканом Steam.
  // Отдельный запрос «свежих матчей режима» больше не нужен — их ловит живой поток скана.
  // OpenDota (счётчики, список кандидатов, разбор записей) работает параллельно и не задерживает Steam
  const side = (async () => {
    try { a += await opendotaPass(cfg, store); } catch (e) { log('OpenDota: ошибка —', e.message); }
    try { await modelPass(store); } catch (e) { log('модель драфта: ошибка —', e.message); }
    // разбор записей и сложность — несколько кругов за запуск: запросили → через пару минут забрали → прочитали сложность
    while (Date.now() < deadline - 90_000) {
      try { await teamPass(cfg, store, deadline); } catch (e) { log('команды: ошибка —', e.message); }
      try { await parsePass(cfg, store); } catch (e) { log('записи матчей: ошибка —', e.message); }
      try { await difficultyPass(cfg, store, deadline); } catch (e) { log('сложность: ошибка —', e.message); }
      try { await itemsPass(cfg, store, deadline); } catch (e) { log('примочки: ошибка —', e.message); }
      await sleep(Math.max(0, Math.min(240_000, deadline - 90_000 - Date.now())));
    }
  })();
  // скан всех матчей (рекорды, средние героев, таблица лидеров) и проверка кандидатов идут одновременно
  const main = Promise.all([
    mmrExactPass(cfg, store, deadline).catch((e) => { log('MMR: ошибка пересчёта —', e.message); }),
    candidatePass(cfg, store, deadline).then((x) => { b += x; }).catch((e) => { log('кандидаты: ошибка —', e.message); if (e.fatal) throw e; }),
    sequencePass(cfg, store, deadline).then((x) => { b += x; }).catch((e) => { log('скан матчей: ошибка —', e.message); if (e.fatal) throw e; }),
  ]);
  // ждём все проходы, но не дольше полутора минут после срока: результат важнее, чем одна недочитанная запись
  const late = await Promise.race([Promise.all([side, main]).then(() => false), sleep(Math.max(0, deadline + 90_000 - Date.now())).then(() => true)]);
  if (late) log('часть проходов не успела закончиться к сроку — сохраняю то, что есть');
  await Promise.race([resolveNames(cfg, store).catch((e) => log('ники: ошибка —', e.message)), sleep(60_000)]);
  store.save(cfg, true);
  const behind = !store.state.backfillDone || (store.state.scanTime || 0) < Date.now() / 1000 - 3600;
  log(`готово: +${a + b} побед, в рекордах ${store.matches.length}, кандидатов осталось ${(store.state.cand || []).length}` +
    (behind && store.state.scanTime ? ` (скан догоняет: ${new Date(store.state.scanTime * 1000).toLocaleString('ru-RU')})` : ''));
  return { behind };
}

/**
 * Сводка сборок по героям из самых быстрых побед (после обновления, если их хватает).
 * rl — сувениры: [ключ, доля, среднее время, число]; it — предметы в конце: [id, доля];
 * ord — порядок покупок: [ключ, медиана минут, доля]; ab — прокачка по уровням; af — примочки: [ключ, доля, ср. уровень];
 * alt — альтернативы: сборка для каждого из популярных сувениров.
 */
const CONSUMABLES = new Set(['tpscroll', 'ward_observer', 'ward_sentry', 'ward_dispenser', 'clarity', 'flask', 'tango', 'tango_single', 'enchanted_mango', 'faerie_fire', 'smoke_of_deceit', 'dust', 'blood_grenade', 'famango', 'great_famango', 'greater_famango', 'cheese', 'aegis', 'branches', 'courier']);
function buildStats(matches) {
  let KEY = {};
  try { const I = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'data', 'items.json'), 'utf8')); for (const [id, v] of Object.entries(I)) if (v && v.k) KEY[id] = v.k; } catch { KEY = {}; }
  const okItem = (id) => id && !CONSUMABLES.has(KEY[id] || '') && !(KEY[id] || '').startsWith('dark_carnival_affix_') && !(KEY[id] || '').startsWith('recipe_');
  const by = {};
  for (const m of matches) {
    if (!m.win) continue;
    for (const p of m.p) (by[p.h] = by[p.h] || []).push({ m, p });
  }
  const top = (map, n, total) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => [k, +(c / total).toFixed(3)]);
  const out = { at: Math.floor(Date.now() / 1000), h: {} };
  for (const [h, all] of Object.entries(by)) {
    const post = all.filter((x) => x.m.t >= UPDATE_TS), fresh = all.filter((x) => x.m.t >= PATCH_TS);
    const pool = (fresh.length >= 12 ? fresh : post.length >= 20 ? post : all).sort((a, b) => a.m.d - b.m.d).slice(0, 80);
    const n = pool.length;
    if (n < 3) continue;
    const durs = pool.map((x) => x.m.d).sort((a, b) => a - b);
    const med = durs[Math.floor(n / 2)];
    // сувениры
    const rl = new Map(), rlD = new Map(), withRl = pool.filter((x) => Array.isArray(x.p.rl));
    for (const x of withRl) for (const k of new Set(x.p.rl)) { rl.set(k, (rl.get(k) || 0) + 1); rlD.set(k, (rlD.get(k) || 0) + x.m.d); }
    const nr = withRl.length;
    const rlArr = [...rl.entries()].map(([k, c]) => [k, +(c / nr).toFixed(3), Math.round(rlD.get(k) / c), c])
      .sort((a, b) => b[3] * (med / b[2]) - a[3] * (med / a[2])).slice(0, 10);
    // предметы в конце
    const it = new Map();
    for (const x of pool) for (const id of new Set([...(x.p.it || []), ...(x.p.bp || [])])) if (okItem(id)) it.set(id, (it.get(id) || 0) + 1);
    // порядок покупок
    const firstBuy = new Map(); let npl = 0;
    for (const x of pool) {
      if (!x.p.pl || !x.p.pl.length) continue;
      npl++;
      const seen = new Set();
      for (const [tm, key] of x.p.pl) { if (seen.has(key) || CONSUMABLES.has(key) || key.startsWith('recipe_')) continue; seen.add(key); (firstBuy.get(key) || firstBuy.set(key, []).get(key)).push(tm); }
    }
    const ord = npl >= 3 ? [...firstBuy.entries()].filter(([, t]) => t.length / npl >= 0.3).map(([k, t]) => { t.sort((a, b) => a - b); return [k, +(t[Math.floor(t.length / 2)] / 60).toFixed(1), +(t.length / npl).toFixed(2)]; }).sort((a, b) => a[1] - b[1]).slice(0, 14) : [];
    // прокачка: самая частая способность на каждом уровне
    const ab = [];
    const withAb = pool.filter((x) => x.p.ab && x.p.ab.length);
    for (let i = 0; i < 18; i++) {
      const c = new Map(); let t = 0;
      for (const x of withAb) if (x.p.ab[i]) { c.set(x.p.ab[i], (c.get(x.p.ab[i]) || 0) + 1); t++; }
      if (t < Math.max(2, withAb.length * 0.4)) break;
      ab.push([...c.entries()].sort((a, b) => b[1] - a[1])[0][0]);
    }
    // примочки
    const af = new Map(), afL = new Map(), withAf = pool.filter((x) => Array.isArray(x.p.af));
    for (const x of withAf) for (const [k, lv] of x.p.af) { af.set(k, (af.get(k) || 0) + 1); afL.set(k, (afL.get(k) || 0) + lv); }
    const afArr = [...af.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, c]) => [k, +(c / Math.max(1, withAf.length)).toFixed(3), +(afL.get(k) / c).toFixed(1)]);
    // альтернативы: что собирают с каждым из популярных сувениров
    const alt = rlArr.slice(0, 4).map(([k]) => {
      const sub = withRl.filter((x) => x.p.rl.includes(k));
      const it2 = new Map(), af2 = new Map(), rl2 = new Map();
      for (const x of sub) {
        for (const id of new Set([...(x.p.it || []), ...(x.p.bp || [])])) if (okItem(id)) it2.set(id, (it2.get(id) || 0) + 1);
        for (const [a] of x.p.af || []) af2.set(a, (af2.get(a) || 0) + 1);
        for (const r of x.p.rl) if (r !== k) rl2.set(r, (rl2.get(r) || 0) + 1);
      }
      return { rl: k, n: sub.length, d: Math.round(sub.reduce((a, x) => a + x.m.d, 0) / sub.length), it: top(it2, 6, sub.length), af: top(af2, 5, sub.length), with: top(rl2, 3, sub.length) };
    });
    out.h[h] = { n, nAll: all.length, post: post.length >= 20, med, best: durs[0], rl: rlArr, nr, it: top(it, 10, n), ord, npl, ab, af: afArr, naf: withAf.length, alt };
  }
  return out;
}

module.exports = { loadConfig, Store, runOnce, addMatch, NET, buildStats };

if (require.main === module) {
  (async () => {
    const cfg = loadConfig();
    const store = new Store();
    const args = process.argv.slice(2);
    if (args[0] === 'rebuild') { store.save(cfg); return log('records.json пересобран'); }
    if (args[0] === 'add') {
      for (const id of args.slice(1)) log(id, '→', (await addMatch(cfg, store, id)).reason);
      return;
    }
    const mi = args.indexOf('--minutes');
    const minutes = mi >= 0 ? Number(args[mi + 1]) : 15;
    if (args.includes('--loop')) {
      for (;;) {
        const r = await runOnce(cfg, store, minutes).catch((e) => log('ошибка:', e.message));
        await sleep(r && r.behind ? 3000 : cfg.loopPauseMinutes * 60_000);
      }
    } else { await runOnce(cfg, store, minutes); process.exit(0); }   // не ждём незакрытые запросы и процессы
  })().catch((e) => { console.error(e); process.exit(1); });
}
