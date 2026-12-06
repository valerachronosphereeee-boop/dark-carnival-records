/*
 * Общая логика рекордов «Балагана безумия» (Тёмный карнавал, Dota 2).
 * Работает и в Node (сборщик), и в браузере (сайт).
 */
(function (root) {
  'use strict';

  const TOP = 20;
  const EVENT_GAME_MODE = 19;                 // game_mode ивентовых режимов Valve
  const MODE_START = 1796256000;              // 2026-12-03 00:00 UTC — выход режима (первый матч 00:29 UTC)
  const MIN_DURATION = 900;                   // забег короче 15 минут — не прохождение
  const MIN_LEVEL = 15;                       // у прошедших карнавал герои высокого уровня
  const MAX_DURATION = 2400;                  // в рекорды идут только забеги, пройденные за 40 минут
  const ANON = 4294967295;
  // предметы, которые не считаем «билдом»: расходники, свитки, сувенирный слот
  const JUNK_ITEMS = new Set([0, 12422, 46, 44, 39, 38, 42, 43, 40, 188, 237, 216, 257, 265]);

  const num = (x) => (x | 0);

  /** Привести матч из Steam API или OpenDota к компактному виду. */
  function normalize(m, src) {
    const players = (m.players || []).map((p) => {
      const ab = Array.isArray(p.ability_upgrades)
        ? p.ability_upgrades.map((u) => num(u.ability))
        : Array.isArray(p.ability_upgrades_arr) ? p.ability_upgrades_arr.map(num) : [];
      return {
        a: p.account_id && p.account_id !== ANON ? p.account_id : null,
        s: p.player_slot,
        h: p.hero_id,
        v: num(p.hero_variant) || undefined,
        de: num(p.deaths),
        lh: num(p.last_hits),
        gpm: num(p.gold_per_min),
        nw: num(p.net_worth),
        lv: num(p.level),
        it: [p.item_0, p.item_1, p.item_2, p.item_3, p.item_4, p.item_5].map(num),
        bp: [p.backpack_0, p.backpack_1, p.backpack_2].map(num),
        nt: num(p.item_neutral),
        ab,
        nm: p.personaname || undefined,
      };
    });
    return {
      id: Number(m.match_id),
      t: num(m.start_time),
      d: num(m.duration),
      win: !!m.radiant_win,
      src: src || undefined,
      p: players,
    };
  }

  /**
   * Статистика «как на экране итогов» из разобранной записи матча (OpenDota).
   * Урон = урон по всем врагам (крипы, монстры, боссы), без союзных героев, ящиков и своих призывов.
   * Урон по боссам = npc_dota_boss_* + автоматоны. Проверено на матче 9120044737 — совпадает с игрой.
   * Возвращает массив по игрокам: [урон, урон по боссам, убито, получено урона, хил] или null.
   */
  function parsedStats(raw, heroShort) {
    const ps = raw && raw.players;
    if (!ps || !(raw.od_data ? raw.od_data.has_parsed : raw.version)) return null;
    const mine = ps.map((p) => heroShort(p.hero_id)).filter(Boolean);
    const isBoss = (k) => /^npc_dota_boss|_automaton$/.test(k);
    const isEnemy = (k) => isBoss(k) || !(k.startsWith('npc_dota_hero_') || k === 'npc_dota_crate' || mine.some((h) => k.includes(h)));
    const sum = (o, f) => Object.keys(o || {}).reduce((a, k) => a + (f(k) ? o[k] | 0 : 0), 0);
    return ps.map((p) => [
      sum(p.damage, isEnemy), sum(p.damage, isBoss), sum(p.killed, isEnemy),
      sum(p.damage_taken, isEnemy), sum(p.healing, () => true),
    ]);
  }

  /** Запомнить адрес записи матча на серверах Valve (кластер и соль) — по нему читается сложность. */
  function setReplay(m, raw) {
    if (raw && raw.cluster && raw.replay_salt) { m.rs = [num(raw.cluster), num(raw.replay_salt)]; return true; }
    return false;
  }

  /** Сложности Балагана: значение m_nCustomGameDifficulty из записи матча. */
  const DIFFS = [[1, 'Клоун'], [2, 'Остряк'], [3, 'Шут'], [4, 'Арлекин'], [5, 'Король кукол'], [6, 'Безумие']];
  const diffBucket = (v) => (v >= 6 ? 6 : v >= 1 ? v : 0);
  function diffName(v) {
    if (!(v >= 1)) return '';
    return v >= 6 ? (v === 6 ? 'Безумие' : `Безумие ${v - 5}`) : DIFFS[v - 1][1];
  }

  /** Приклеить разобранную статистику (и порядок покупок) к компактному матчу. */
  function attachParsed(m, raw, heroShort) {
    const x = parsedStats(raw, heroShort);
    if (!x) return false;
    const byIdx = new Map((raw.players || []).map((p, i) => [p.player_slot, i]));
    let ok = 0;
    for (const p of m.p) {
      const i = byIdx.get(p.s);
      const v = i == null ? null : x[i];
      if (v && v[0] > 0) { p.x = v; ok++; } else delete p.x;
      const rp = i == null ? null : raw.players[i];
      if (rp && Array.isArray(rp.purchase_log)) {
        // порядок покупок: [секунда, ключ предмета], без расходников
        p.pl = rp.purchase_log
          .filter((e) => e && e.key && !/^(tango|flask|clarity|tpscroll|ward_|dust|smoke_of_deceit|faerie_fire|enchanted_mango|blood_grenade|recipe_)/.test(e.key))
          .slice(0, 45).map((e) => [num(e.time), e.key]);
      }
      if (rp && (!p.ab || !p.ab.length) && Array.isArray(rp.ability_upgrades_arr)) p.ab = rp.ability_upgrades_arr.map(num);
    }
    m.px = ok === m.p.length ? 1 : 0;   // 1 — разобраны все игроки, 0 — частично
    setReplay(m, raw);
    return true;
  }

  /** Ключевая способность игрока — та, в которую вложено больше всего очков (таланты не считаются). */
  function keyAbility(ab, isTalent) {
    if (!ab || !ab.length) return 0;
    const cnt = new Map(), last = new Map();
    ab.forEach((id, i) => {
      if (isTalent && isTalent(id)) return;
      cnt.set(id, (cnt.get(id) || 0) + 1);
      last.set(id, i);
    });
    let best = 0, bc = -1, bl = Infinity;
    for (const [id, c] of cnt) {
      if (c > bc || (c === bc && last.get(id) < bl)) { best = id; bc = c; bl = last.get(id); }
    }
    return best;
  }

  /** Это матч Балагана безумия? (без учёта победы) */
  function isEventMatch(raw, modeStart) {
    if (!raw || raw.game_mode !== EVENT_GAME_MODE) return false;
    if ((raw.start_time | 0) < (modeStart || MODE_START)) return false;
    const ps = raw.players || [];
    if (ps.length < 1 || ps.length > 4) return false;
    return ps.every((p) => (p.player_slot | 0) < 128); // все игроки — одна команда против ИИ
  }

  /**
   * Забег реально пройден. Valve отмечает победой и досрочно закончившиеся игры
   * (10 минут, 5-й уровень, 20 крипов) — такие отсеиваем.
   */
  function isCompleted(raw) {
    if (!raw || !raw.radiant_win || (raw.duration | 0) < MIN_DURATION) return false;
    const maxLvl = Math.max(0, ...(raw.players || []).map((p) => p.level | 0));
    return maxLvl >= MIN_LEVEL;
  }
  function isCompletedCompact(m) {
    return m.d >= MIN_DURATION && Math.max(0, ...m.p.map((p) => p.lv)) >= MIN_LEVEL;
  }
  /** Забег подходит для рекордов: пройден до конца и не дольше 40 минут. */
  function isRecordRun(raw) { return isCompleted(raw) && (raw.duration | 0) <= MAX_DURATION; }
  function isRecordRunCompact(m) { return isCompletedCompact(m) && m.d <= MAX_DURATION; }
  function qualifies(raw, modeStart) {
    return isEventMatch(raw, modeStart) && isRecordRun(raw);
  }

  // ---------- категории ----------
  const sum = (m, f) => m.p.reduce((s, p) => s + (p[f] || 0), 0);
  const mins = (m) => Math.max(m.d, 1) / 60;

  const CATEGORIES = [
    // --- команда ---
    { id: 'fastest', group: 'team', icon: 'clock', title: 'Скорость прохождения', short: 'Скорость', unit: 'time', asc: true,
      desc: 'Самые быстрые полностью пройденные забеги.', value: (m) => m.d },
    { id: 'deathless', group: 'team', icon: 'skull', title: 'Время без смертей', short: 'Время без смертей', unit: 'time', asc: true,
      desc: 'Самые быстрые забеги, в которых никто из команды ни разу не умер.', value: (m) => (sum(m, 'de') === 0 ? m.d : null) },
    { id: 'team_nw', group: 'team', icon: 'coins', title: 'Богатство команды', short: 'Богатство команды', unit: 'int',
      desc: 'Суммарная ценность героев команды к концу забега.', value: (m) => sum(m, 'nw') },
    // --- игрок ---
    { id: 'p_damage', group: 'player', icon: 'sword', title: 'Урон игрока', short: 'Урон', unit: 'int', parsed: true,
      desc: '«Damage» одного игрока с экрана итогов — урон по монстрам и боссам (по записи матча).', value: (m, p) => (p.x ? p.x[0] : null) },
    { id: 'p_heal', group: 'player', icon: 'heal', title: 'Захилено', short: 'Хил', unit: 'int', parsed: true,
      desc: 'Лечение одного игрока по записи матча (может немного отличаться от «Healing» в игре).', value: (m, p) => (p.x && p.x[4] > 0 ? p.x[4] : null) },
    { id: 'p_tank', group: 'player', icon: 'shield', title: 'Урона затанчено', short: 'Урона затанчено', unit: 'int', parsed: true,
      desc: '«Damage Taken» с экрана итогов — сколько урона от монстров и боссов принял один игрок.', value: (m, p) => (p.x ? p.x[3] : null) },
    { id: 'p_lh', group: 'player', icon: 'creep', title: 'Добито крипов', short: 'Крипы', unit: 'int',
      desc: 'Больше всех добитых крипов и монстров одним игроком (≈ «Kills» на экране итогов).', value: (m, p) => p.lh },
    { id: 'p_lhpm', group: 'player', icon: 'pace', title: 'Крипов в минуту', short: 'Крипов в минуту', unit: 'dec',
      desc: 'Добито крипов одним игроком в среднем за минуту забега.', value: (m, p) => p.lh / mins(m) },
    { id: 'p_gpm', group: 'player', icon: 'gold', title: 'Золото в минуту', short: 'GPM', unit: 'int',
      desc: 'Наибольший GPM одного игрока.', value: (m, p) => p.gpm },
    { id: 'p_nw', group: 'player', icon: 'chest', title: 'Самый богатый герой', short: 'Net worth', unit: 'int',
      desc: 'Наибольшая ценность героя к концу забега.', value: (m, p) => p.nw },
  ];
  const CAT_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  function better(cat, a, b) {
    if (a.v !== b.v) return cat.asc ? a.v < b.v : a.v > b.v;
    if (a.m.d !== b.m.d) return a.m.d < b.m.d;
    return a.m.id < b.m.id;
  }
  const cmp = (cat) => (a, b) => (better(cat, a, b) ? -1 : better(cat, b, a) ? 1 : 0);

  function entriesFor(cat, matches) {
    const out = [];
    for (const m of matches) {
      if (cat.group === 'team') {
        const v = cat.value(m);
        if (v == null || !isFinite(v)) continue;
        out.push({ m, v });
      } else {
        for (const p of m.p) {
          const v = cat.value(m, p);
          if (v == null || !isFinite(v)) continue;
          out.push({ m, p, v });
        }
      }
    }
    return out;
  }

  /** Топ категории с фильтрами f = { party, hero, player }. */
  function top(cat, matches, f, names, n) {
    f = f || {};
    const q = (f.player || '').trim().toLowerCase();
    const nameOf = (p) => (p.nm || (p.a && names && names[p.a]) || '').toLowerCase();
    const matchPlayer = (p) => !q || String(p.a || '') === q || nameOf(p).includes(q);
    const list = entriesFor(cat, matches).filter((e) => {
      if (f.party && e.m.p.length !== f.party) return false;
      if (f.df && diffBucket(e.m.df) !== f.df) return false;
      if (cat.group === 'team') {
        if (f.hero && !e.m.p.some((p) => p.h === f.hero)) return false;
        if (q && !e.m.p.some(matchPlayer)) return false;
      } else {
        if (f.hero && e.p.h !== f.hero) return false;
        if (q && !matchPlayer(e.p)) return false;
      }
      return true;
    });
    list.sort(cmp(cat));
    return n === Infinity ? list : list.slice(0, n || TOP);
  }

  /** Место, которое занял бы матч в категории. */
  function rankOf(cat, matches, m) {
    const mine = entriesFor(cat, [m]);
    if (!mine.length) return null;
    mine.sort(cmp(cat));
    const best = mine[0];
    let rank = 1;
    for (const e of entriesFor(cat, matches.filter((x) => x.id !== m.id))) if (better(cat, e, best)) rank++;
    return { rank, v: best.v, p: best.p };
  }

  /**
   * Оставить только матчи, которые входят в топ-N хоть одной категории хоть при одном фильтре
   * (состав × герой). Рекорды только улучшаются, поэтому выкинутый матч в топ уже не вернётся.
   */
  function prune(matches, n, keepIds) {
    n = n || TOP;
    const keep = new Set(keepIds || []);
    for (const cat of CATEGORIES) {
      const groups = new Map();
      const push = (key, e) => { let g = groups.get(key); if (!g) groups.set(key, (g = [])); g.push(e); };
      for (const e of entriesFor(cat, matches)) {
        const size = e.m.p.length;
        const heroes = cat.group === 'team' ? [...new Set(e.m.p.map((p) => p.h))] : [e.p.h];
        const d = diffBucket(e.m.df);
        for (const party of [0, size]) {
          for (const dk of d ? ['', 'd' + d] : ['']) {
            push(dk + party + ':0', e);
            for (const h of heroes) push(dk + party + ':' + h, e);
          }
        }
      }
      const c = cmp(cat);
      for (const g of groups.values()) {
        g.sort(c);
        for (let i = 0; i < Math.min(n, g.length); i++) keep.add(g[i].m.id);
      }
    }
    return matches.filter((m) => keep.has(m.id));
  }

  function fmtTime(s) {
    s = Math.round(s);
    const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    const pad = (x) => String(x).padStart(2, '0');
    return h ? `${h}:${pad(mm)}:${pad(ss)}` : `${mm}:${pad(ss)}`;
  }
  function fmtValue(cat, v) {
    if (cat.unit === 'time') return fmtTime(v);
    if (cat.unit === 'dec') return v.toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return Math.round(v).toLocaleString('ru-RU');
  }

  const api = { DIFFS, diffBucket, diffName, setReplay, TOP, EVENT_GAME_MODE, MODE_START, MIN_DURATION, MIN_LEVEL, MAX_DURATION, isRecordRun, isRecordRunCompact, JUNK_ITEMS, CATEGORIES, CAT_BY_ID,
    normalize, parsedStats, attachParsed, keyAbility, isEventMatch, isCompleted, isCompletedCompact, qualifies,
    entriesFor, top, rankOf, prune, fmtTime, fmtValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
