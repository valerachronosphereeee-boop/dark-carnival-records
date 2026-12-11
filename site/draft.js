/* Драфт для Бейби Рошана: каждый игрок должен пройти «Короля кукол» на каждом герое режима.
   Строки — игроки (позиции 1–4), столбцы — игры. В строке герой не повторяется, в столбце все четверо разные.
   Сила состава считается по модели: сила каждого героя + прибавка за каждую пару (связку) в команде. */
(function (root) {
  'use strict';

  const sig = (z) => 1 / (1 + Math.exp(-z));
  // 31 герой режима (scripts/npc/herolist.txt события) — всё остальное в данных считаем мусором
  const EVENT_HEROES = [2, 5, 9, 21, 23, 25, 35, 40, 50, 55, 70, 71, 72, 74, 90, 95, 98, 104, 105, 111, 113, 123, 126, 128, 129, 135, 136, 138, 145, 150, 155];
  const EVENT_SET = new Set(EVENT_HEROES);
  // открыты с самого начала (остальные покупаются за 100 шестерёнок)
  const STARTERS = [55, 104, 98, 23, 25, 5, 72, 123];
  // модель обучена на всех сложностях; «Король кукол» тяжелее — сдвигаем шанс вниз, чтобы слабые составы штрафовались сильнее
  const HARD_SHIFT = -0.7;

  /** Простой генератор случайных чисел с зерном: один и тот же состав даёт один и тот же драфт. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  /** Подготовка модели: список героев, сила, таблица пар. */
  function prepare(model) {
    const heroes = Object.keys(model.h).map(Number).filter((h) => EVENT_SET.has(h)).sort((a, b) => a - b);
    const idx = new Map(heroes.map((h, i) => [h, i]));
    const n = heroes.length;
    const s = heroes.map((h) => model.h[h][0]);
    const c = new Float64Array(n * n);
    let sumC = 0, cntC = 0;
    for (const [a, b, v] of model.p) { const i = idx.get(a), j = idx.get(b); if (i == null || j == null) continue; c[i * n + j] = c[j * n + i] = v; sumC += v; cntC++; }
    const meanC = cntC ? sumC / ((n * (n - 1)) / 2) : 0;
    // «чистая» сила героя: своя часть + половина средней связки с остальными (так сравнивать героев честнее)
    const power = heroes.map((h, i) => { let t = 0; for (let j = 0; j < n; j++) if (j !== i) t += c[i * n + j]; return s[i] + (t / (n - 1)) * 1.5; });
    const order = heroes.map((h, i) => i).sort((x, y) => power[y] - power[x]);
    const rank = new Array(n); order.forEach((i, r) => { rank[i] = r; });
    // средняя команда — для подписи «насколько состав сильнее обычного»
    const avgZ = model.b0 + 4 * (s.reduce((x, y) => x + y, 0) / n) + 6 * meanC;
    return { model, heroes, idx, n, s, c, meanC, power, rank, avgZ };
  }

  /** z-оценка состава (индексы героев). */
  function teamZ(M, ids) {
    let z = M.model.b0;
    for (let a = 0; a < ids.length; a++) { z += M.s[ids[a]]; for (let b = a + 1; b < ids.length; b++) z += M.c[ids[a] * M.n + ids[b]]; }
    return z;
  }

  /**
   * Построить драфт.
   * need[i] — массив героев (id), которые игроку i ещё нужно пройти; null — игрок не указан (нужны все).
   * Возвращает { games: [{ slots:[{h, free}], z, p }], G }.
   */
  function build(M, need, opts) {
    opts = opts || {};
    const P = need.length;
    // закрытые герои: в первой игре их взять нельзя; после каждой победы можно открыть одного
    const locked = (opts.locked || []).map((l) => new Set((l || []).filter((h) => M.idx.has(h)).map((h) => M.idx.get(h))));
    const isLocked = (i, h) => !!(locked[i] && locked[i].has(h));
    const rows = need.map((list) => (list == null ? M.heroes.slice() : list.filter((h) => M.idx.has(h))).map((h) => M.idx.get(h)));
    const G = Math.max(0, ...rows.map((r) => r.length));
    if (!G) return { games: [], G: 0 };
    const rand = rng(opts.seed != null ? opts.seed : hashStr(JSON.stringify(need)));
    const strongCut = Math.ceil(M.n / 2);   // верхняя половина по силе — «сильные»
    const isStrong = (i) => M.rank[i] < strongCut;

    // свободное место (игрок уже прошёл всё нужное): ставим лучшего героя, которого нет в этой игре
    function fill(ids) {
      const out = ids.slice();
      for (let k = 0; k < out.length; k++) {
        if (out[k] !== -1) continue;
        let best = -1, bz = -Infinity;
        for (let i = 0; i < M.n; i++) {
          if (out.includes(i) || isLocked(k, i)) continue;
          let z = M.s[i];
          for (const j of out) if (j >= 0) z += M.c[i * M.n + j];
          if (z > bz) { bz = z; best = i; }
        }
        out[k] = best;
      }
      return out;
    }
    function gameCost(g) {
      const ids = [];
      for (let i = 0; i < P; i++) ids.push(grid[i][g]);
      // одинаковые герои в одной игре — запрещено
      let dup = 0;
      for (let a = 0; a < P; a++) if (ids[a] >= 0) for (let b = a + 1; b < P; b++) if (ids[a] === ids[b]) dup++;
      const full = fill(ids);
      const z = teamZ(M, full) + HARD_SHIFT;
      let cost = 1 / sig(z) + dup * 60;
      // первая игра (столбец 0) — только открытые герои
      if (g === 0) for (let i = 0; i < P; i++) if (ids[i] >= 0 && isLocked(i, ids[i])) cost += 25;
      // правило «два сильных на игру»: меньше двух — штраф
      const strong = full.filter(isStrong).length;
      if (strong < 2) cost += (2 - strong) * 1.5;
      return cost;
    }

    // начальная расстановка: у каждого игрока свои нужные герои в случайных играх, остальное — свободные места
    const grid = rows.map((r) => {
      const a = r.concat(new Array(G - r.length).fill(-1));
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    });
    const cost = Array.from({ length: G }, (_, g) => gameCost(g));
    const movable = rows.map((r, i) => i).filter((i) => rows[i].length > 0);
    if (G > 1 && movable.length) {
      const iters = opts.iters || Math.min(400000, 2500 * G * P);
      let T = 2.0;
      const Tend = 0.002, k = Math.pow(Tend / T, 1 / iters);
      for (let it = 0; it < iters; it++, T *= k) {
        const i = movable[Math.floor(rand() * movable.length)];
        const g1 = Math.floor(rand() * G); let g2 = Math.floor(rand() * (G - 1)); if (g2 >= g1) g2++;
        const row = grid[i];
        if (row[g1] === row[g2]) continue;
        [row[g1], row[g2]] = [row[g2], row[g1]];
        const c1 = gameCost(g1), c2 = gameCost(g2);
        const d = c1 + c2 - cost[g1] - cost[g2];
        if (d <= 0 || rand() < Math.exp(-d / T)) { cost[g1] = c1; cost[g2] = c2; }
        else [row[g1], row[g2]] = [row[g2], row[g1]];
      }
    }
    const games = [];
    for (let g = 0; g < G; g++) {
      const ids = grid.map((r) => r[g]);
      const full = fill(ids);
      const z = teamZ(M, full);
      games.push({
        slots: full.map((h, i) => ({ h: M.heroes[h], free: ids[i] === -1 })),
        z, p: sig(z), dz: z - M.avgZ,
        strong: full.filter(isStrong).length,
        first: g === 0 && locked.some((l) => l.size),
        lockedFirst: g === 0 ? ids.map((h, i) => (h >= 0 && isLocked(i, h) ? i : -1)).filter((i) => i >= 0) : [],
        bad: new Set(ids.filter((x) => x >= 0)).size !== ids.filter((x) => x >= 0).length,
      });
    }
    // по порядку: если есть закрытые герои — сначала игра только на открытых, дальше от сильных составов к тяжёлым
    const head = locked.some((l) => l.size) ? games.splice(0, 1) : [];
    games.sort((a, b) => b.z - a.z);
    return { games: head.concat(games), G };
  }

  /** Лучшие и худшие связки (относительно средней пары). */
  function pairs(M) {
    const out = [];
    for (let i = 0; i < M.n; i++) for (let j = i + 1; j < M.n; j++) out.push([M.heroes[i], M.heroes[j], M.c[i * M.n + j] - M.meanC]);
    return out.sort((a, b) => b[2] - a[2]);
  }

  /**
   * Обучить модель по составам: rows = [{ t:[4 героя], n: игр, w: побед, d: средняя длительность победы }].
   * Логистическая регрессия: шанс победы = база + сила каждого героя + прибавка за каждую пару.
   */
  function fit(rows, iters) {
    rows = rows.filter((r) => r.t.length === 4 && new Set(r.t).size === 4 && r.n > 0 && r.t.every((h) => EVENT_SET.has(h)));
    const H = [...new Set(rows.flatMap((r) => r.t))].sort((a, b) => a - b);
    const hi = new Map(H.map((h, i) => [h, i])), n = H.length;
    const pi = (a, b) => { const i = hi.get(a), j = hi.get(b); return i < j ? i * n + j : j * n + i; };
    const R = rows.map((r) => ({ h: r.t.map((x) => hi.get(x)), p: [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]].map(([a, b]) => pi(r.t[a], r.t[b])), n: r.n, w: r.w }));
    const N = rows.reduce((x, r) => x + r.n, 0), Wt = rows.reduce((x, r) => x + r.w, 0);
    let b0 = Math.log(Wt / (N - Wt));
    const s = new Float64Array(n), c = new Float64Array(n * n);
    const lamS = 1, lamC = 30, scale = N / 1000;
    const m0 = [0, 0], ms = new Float64Array(n * 2), mc = new Float64Array(n * n * 2);
    let lr = 0.05;
    iters = iters || 600;
    for (let it = 0; it < iters; it++) {
      let g0 = 0; const gs = new Float64Array(n), gc = new Float64Array(n * n);
      for (const r of R) {
        let z = b0; for (const h of r.h) z += s[h]; for (const q of r.p) z += c[q];
        const e = r.n * sig(z) - r.w;
        g0 += e; for (const h of r.h) gs[h] += e; for (const q of r.p) gc[q] += e;
      }
      for (let i = 0; i < n; i++) gs[i] += lamS * s[i];
      for (let q = 0; q < n * n; q++) gc[q] += lamC * c[q];
      const b1 = 1 - Math.pow(0.9, it + 1), b2 = 1 - Math.pow(0.999, it + 1);
      const step = (x, g, mm, k) => { g /= scale; mm[2 * k] = 0.9 * mm[2 * k] + 0.1 * g; mm[2 * k + 1] = 0.999 * mm[2 * k + 1] + 0.001 * g * g; return x - (lr * (mm[2 * k] / b1)) / (Math.sqrt(mm[2 * k + 1] / b2) + 1e-8); };
      b0 = step(b0, g0, m0, 0);
      for (let i = 0; i < n; i++) s[i] = step(s[i], gs[i], ms, i);
      for (let q = 0; q < n * n; q++) if (gc[q] !== 0 || c[q] !== 0) c[q] = step(c[q], gc[q], mc, q);
      if (it === Math.floor(iters * 0.67)) lr = 0.01;
    }
    const raw = {};
    for (const r of rows) for (const h of r.t) { const o = raw[h] || (raw[h] = { n: 0, w: 0, dw: 0 }); o.n += r.n; o.w += r.w; o.dw += (r.d || 0) * r.w; }
    const out = { v: 1, runs: N, wins: Wt, b0: +b0.toFixed(4), h: {}, p: [] };
    H.forEach((h, i) => { const o = raw[h]; out.h[h] = [+s[i].toFixed(4), o.n, o.w, o.w ? Math.round(o.dw / o.w) : 0]; });
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = +c[i * n + j].toFixed(3); if (Math.abs(v) >= 0.005) out.p.push([H[i], H[j], v]); }
    return out;
  }

  /** Сила состава из готового списка героев (для правок драфта вручную). */
  function gameZ(M, heroIds) { return teamZ(M, heroIds.filter((h) => M.idx.has(h)).map((h) => M.idx.get(h))); }

  const api = { prepare, build, teamZ, gameZ, pairs, sig, fit, EVENT_HEROES, STARTERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DCDraft = api;
})(typeof window !== 'undefined' ? window : globalThis);
