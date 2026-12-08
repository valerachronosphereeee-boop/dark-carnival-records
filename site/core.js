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
        xp: num(p.xp_per_min) || undefined,
        hl: p.hero_healing != null ? num(p.hero_healing) : undefined,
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

  /**
   * Одно место на игрока: в каждой таблице игрок с открытым профилем стоит только один раз — с лучшим забегом.
   * Забег, где хоть один такой игрок уже стоит выше, в таблицу не попадает (виден в профиле с пояснением).
   * Скрытый профиль узнаём по метке hx из записи матча (если сборщик её прочитал) — сама личность не раскрывается.
   */
  const playerKey = (p) => (p && p.a && p.a !== ANON ? p.a : p && p.hx ? 'h' + p.hx : null);
  function onePlace(cat, sorted) {
    const at = new Map(), shown = [];
    for (const e of sorted) {
      const accs = (cat.group === 'team' ? e.m.p : [e.p]).map(playerKey).filter(Boolean);
      const clash = accs.filter((a) => at.has(a));
      if (clash.length) { e.hidden = { place: shown.length + 1, by: clash.map((a) => ({ a, place: at.get(a) })) }; continue; }
      e.hidden = null;
      shown.push(e);
      for (const a of accs) at.set(a, shown.length);
    }
    return shown;
  }

  /** Топ категории с фильтрами f = { party, hero, player }. При поиске игрока показываются все его забеги. */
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
    const shown = q ? list : onePlace(cat, list);
    return n === Infinity ? shown : shown.slice(0, n || TOP);
  }

  /**
   * Место матча в категории (общий топ). Если матч не попал в таблицу из-за правила «одно место на игрока»,
   * rank = null, а hidden = { place — какое место он бы занял, by — [{ a, place }] игроки, которые уже стоят выше }.
   * acc — смотреть забег глазами этого игрока (для личных категорий).
   */
  function rankOf(cat, matches, m, acc) {
    const all = entriesFor(cat, matches.filter((x) => x.id !== m.id).concat([m])).sort(cmp(cat));
    onePlace(cat, all);
    const mine = all.filter((e) => e.m === m && (!acc || cat.group === 'team' || (e.p && e.p.a === acc)));
    if (!mine.length) return null;
    const shownBefore = (e) => all.slice(0, all.indexOf(e)).filter((x) => !x.hidden).length;
    const vis = mine.find((e) => !e.hidden);
    if (vis) return { rank: shownBefore(vis) + 1, v: vis.v, p: vis.p };
    const e = mine[0];
    return { rank: null, v: e.v, p: e.p, hidden: e.hidden };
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
        // держим и топ-N без правила «одно место» (их покажем в профилях), и топ-N после него — он уходит глубже
        for (let i = 0; i < Math.min(n, g.length); i++) keep.add(g[i].m.id);
        const shown = onePlace(cat, g);
        for (let i = 0; i < Math.min(n, shown.length); i++) keep.add(shown[i].m.id);
      }
    }
    return matches.filter((m) => keep.has(m.id));
  }

  // ---------- ранг Балагана ----------
  // Оценка забега (0–1000) = 55% «вклад» + 30% «результат» + 15% «шоу».
  // Вклад — насколько игрок сыграл лучше средних показателей ЭТОГО героя в пройденных забегах
  // (крипы, золото, опыт, хил и смерти в минуту; каждый показатель переводится в процентиль).
  // Результат — пройден ли забег и насколько быстро относительно всех прохождений тем же составом.
  // Шоу — забег без смертей и сложность (если известна).
  const RANK_METRICS = [
    { k: 'lhm', t: 'Фарм крипов', u: 'крипов в минуту', w: 0.28, dir: 1 },
    { k: 'gpm', t: 'Золото', u: 'золота в минуту', w: 0.18, dir: 1 },
    { k: 'xpm', t: 'Опыт', u: 'опыта в минуту', w: 0.10, dir: 1 },
    { k: 'hlm', t: 'Лечение', u: 'хила в минуту', w: 0.16, dir: 1 },
    { k: 'dpm', t: 'Выживание', u: 'смертей за 10 минут', w: 0.28, dir: -1 },
  ];
  // Ранги по MMR Балагана: шаг 250–300. Верхнего предела у MMR нет: «Хозяин балагана» — от 3400 и сколько наберёшь.
  const RANK_TIERS = [
    { r: 0, n: 'Зритель', c: '#8b95a3' },
    { r: 1750, n: 'Билетёр', c: '#a9845c' },
    { r: 2000, n: 'Жонглёр', c: '#5aa08c' },
    { r: 2250, n: 'Акробат', c: '#5b97c9' },
    { r: 2500, n: 'Фокусник', c: '#9476d4' },
    { r: 2800, n: 'Укротитель', c: '#d0714f' },
    { r: 3100, n: 'Шпрехшталмейстер', c: '#c9a556' },
    { r: 3400, n: 'Хозяин балагана', c: '#f0dc9a' },
  ];
  // MMR Балагана: все начинают с 2000 и считают по всем играм события.
  // Победа = сложность (Клоун 0, Остряк +10, Шут +20 … Безумие +50; неизвестная — как Шут)
  //        + скорость (+5 за каждую минуту быстрее 28:00)
  //        + лучший ОДИН показатель выше среднего на этом герое (+10 за каждые +50%, не больше +30; хил вдвое меньше).
  // Поражение −40. Забеги короче 5 минут (вылеты, перезапуски) не считаются. Верхнего предела нет.
  const MMR_START = 2000, MMR_CALIB = 5, MMR_MIN_DUR = 300, MMR_LOSS = -40;
  const MMR_FAST = 28 * 60, MMR_FAST_PER_MIN = 5, MMR_DIFF_STEP = 10, MMR_DIFF_UNKNOWN = 3;
  const MMR_STAT_PER_X = 20, MMR_STAT_MAX = 30;   // +10 за каждые +50% к среднему → +20 за каждое «ещё одно среднее»
  const MMR_STATS = [
    { k: 'lhm', i: 0, n: 'крипы', w: 1 },
    { k: 'gpm', i: 1, n: 'золото', w: 1 },
    { k: 'xpm', i: 2, n: 'опыт', w: 1 },
    { k: 'hlm', i: 3, n: 'хил', w: 0.5 },
  ];
  /** Очки за сложность победы (неизвестная сложность считается как Шут). */
  const mmrDiffPts = (df) => Math.min(5, Math.max(0, (df >= 1 ? df : MMR_DIFF_UNKNOWN) - 1)) * MMR_DIFF_STEP;
  const GRADES = [
    { s: 850, n: 'Овации', k: 's' },
    { s: 720, n: 'Браво', k: 'a' },
    { s: 580, n: 'Аплодисменты', k: 'b' },
    { s: 420, n: 'Сдержанно', k: 'c' },
    { s: 0, n: 'Свист', k: 'd' },
  ];
  const DUR_STEP = 30, DUR_BINS = 91;  // гистограмма длительности пройденных забегов: 15:00 … 60:00+

  function runMetrics(r) {
    const min = Math.max(1, (r.d || 0) / 60);
    const v = (x) => (x == null || isNaN(x) ? null : +x);
    return {
      lhm: r.lh == null ? null : r.lh / min,
      gpm: v(r.gpm),
      xpm: v(r.xpm) || null,
      hlm: r.hl == null ? null : r.hl / min,
      dpm: r.de == null ? null : r.de / (min / 10),
    };
  }
  function phi(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp((-z * z) / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  function heroBaseline(HS, h) {
    const b = HS && HS.heroes && HS.heroes[h] && HS.heroes[h].bl;
    return b && b.n >= 20 ? b : null;
  }
  /** Насколько герой — лекарь: доля его среднего хила от «эталонного» лекаря режима (0.1…1). */
  function healShare(HS, h) {
    const all = Object.values((HS && HS.heroes) || {}).map((x) => x.bl).filter((b) => b && b.n >= 20).map((b) => b.mu[3]).sort((a, b) => a - b);
    const b = heroBaseline(HS, h);
    if (!b || !all.length) return 0.5;
    const ref = all[Math.floor(all.length * 0.8)] || all[all.length - 1] || 1;
    return Math.max(0.1, Math.min(1, b.mu[3] / (ref || 1)));
  }
  /** Доля пройденных забегов (тем же составом), которые были МЕДЛЕННЕЕ этого. */
  function speedPct(HS, party, d) {
    const R = (HS && HS.runs) || {};
    const hist = R[party] || R[4] || null;
    if (!hist) return 0.5;
    const total = hist.reduce((a, b) => a + b, 0);
    if (!total) return 0.5;
    const pos = (d - 900) / DUR_STEP;
    let below = 0;
    for (let i = 0; i < hist.length; i++) {
      if (i + 1 <= pos) below += hist[i];
      else { if (i < pos) below += hist[i] * (pos - i); break; }
    }
    return Math.max(0, Math.min(1, 1 - below / total));
  }
  function gradeOf(score) { return GRADES.find((g) => score >= g.s) || GRADES[GRADES.length - 1]; }
  /**
   * Оценить забег игрока. r = { h, d, completed, party, lh, gpm, xpm, hl, de, df }.
   * Возвращает null, пока для героя не набрано средних показателей.
   */
  function scoreRun(r, HS) {
    const b = heroBaseline(HS, r.h);
    if (!b) return null;
    const m = runMetrics(r);
    const parts = {};
    let acc = 0, ws = 0;
    RANK_METRICS.forEach((M, i) => {
      const x = m[M.k];
      if (x == null) return;
      const mu = b.mu[i], sd = Math.max(b.sd[i], Math.abs(mu) * 0.12, M.k === 'dpm' ? 0.25 : 1);
      const z = Math.max(-3, Math.min(3, ((x - mu) / sd) * M.dir));
      const p = phi(z);
      const w = M.w * (M.k === 'hlm' ? healShare(HS, r.h) : 1);
      parts[M.k] = p; acc += w * p; ws += w;
    });
    if (!ws) return null;
    const perf = acc / ws;
    let score, speed = null;
    if (!r.completed) score = Math.round(1000 * 0.4 * perf);
    else {
      speed = speedPct(HS, r.party || 4, r.d);
      const res = 0.35 + 0.65 * speed;
      const dfk = r.df >= 1 ? Math.max(0, Math.min(1, (r.df - 1) / 4)) : 0.5;
      const show = 0.5 * (r.de === 0 ? 1 : 0) + 0.5 * dfk;
      score = Math.round(1000 * (0.55 * perf + 0.3 * res + 0.15 * show));
    }
    return { score, perf, speed, parts, grade: gradeOf(score) };
  }
  /**
   * Изменение MMR за забег. r = { h, d, won, completed, lh, gpm, xpm, hl, df }.
   * null — забег не считается (короче 5 минут или «победа» без прохождения карнавала).
   */
  function mmrRun(r, HS) {
    if (!r || !(r.d >= MMR_MIN_DUR)) return null;
    if (!r.completed) return r.won ? null : { v: MMR_LOSS, loss: true };
    const diff = mmrDiffPts(r.df);
    const speed = r.d < MMR_FAST ? Math.round(((MMR_FAST - r.d) / 60) * MMR_FAST_PER_MIN) : 0;
    let stat = 0, sk = null, sx = 0;
    const b = heroBaseline(HS, r.h);
    if (b) {
      const m = runMetrics(r);
      for (const S of MMR_STATS) {
        const x = m[S.k], mu = b.mu[S.i];
        if (x == null || !(mu > 1)) continue;
        const v = Math.min(MMR_STAT_MAX, MMR_STAT_PER_X * (x / mu - 1)) * S.w;
        if (v > stat) { stat = v; sk = S.k; sx = x / mu; }
      }
    }
    stat = Math.round(stat);
    return { v: diff + speed + stat, diff, dfKnown: r.df >= 1, speed, stat, sk, sx };
  }
  /** Подпись к изменению MMR: из чего оно сложилось. */
  function mmrWhy(mm) {
    if (!mm) return 'Забег не считается: короче 5 минут или без прохождения';
    if (mm.loss) return `Поражение −${Math.abs(MMR_LOSS)}`;
    const S = MMR_STATS.find((x) => x.k === mm.sk);
    return [`Победа: ${mm.dfKnown ? '' : 'сложность неизвестна, как '}${DIFFS[Math.min(5, Math.max(0, mm.diff / MMR_DIFF_STEP))][1]} +${mm.diff}`,
      mm.speed ? `скорость +${mm.speed}` : '',
      mm.stat ? `${S.n} ×${mm.sx.toFixed(1).replace('.', ',')} от среднего +${mm.stat}` : ''].filter(Boolean).join(', ');
  }
  const runMmr = (r) => (r.mm ? r.mm.v : null);
  /** Забег из списка матчей игрока на OpenDota (/players/{id}/matches). */
  function odRun(x) {
    const won = !!x.radiant_win === ((x.player_slot | 0) < 128);
    return {
      id: x.match_id, t: x.start_time | 0, h: x.hero_id, d: x.duration | 0, won,
      completed: won && (x.duration | 0) >= MIN_DURATION && (x.level | 0) >= MIN_LEVEL,
      lh: x.last_hits | 0, gpm: x.gold_per_min | 0, xpm: x.xp_per_min | 0, hl: x.hero_healing | 0, de: x.deaths | 0, lv: x.level | 0,
    };
  }
  /** MMR игрока по всем его забегам. До 5 учтённых забегов — калибровка. */
  function rating(runs) {
    let sum = 0, n = 0;
    for (const r of runs) { const d = runMmr(r); if (d != null) { sum += d; n++; } }
    if (n < MMR_CALIB) return { calib: n, need: MMR_CALIB, r: MMR_START + sum };
    const R = Math.max(0, MMR_START + sum);
    return { r: R, n, ...tierOf(R) };
  }
  function tierOf(R) {
    let i = 0;
    while (i + 1 < RANK_TIERS.length && R >= RANK_TIERS[i + 1].r) i++;
    const t = RANK_TIERS[i], next = RANK_TIERS[i + 1];
    let div = 0, prog = 1;
    if (next) {
      const span = next.r - t.r;
      div = Math.min(3, 1 + Math.floor(((R - t.r) / span) * 3));
      prog = Math.max(0, Math.min(1, (R - t.r) / span));
    }
    return { tier: i, name: t.n, color: t.c, div, prog, next: next ? next.r : null, nextName: next ? next.n : null };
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

  const api = { MMR_START, MMR_CALIB, MMR_MIN_DUR, MMR_LOSS, MMR_FAST, MMR_FAST_PER_MIN, MMR_DIFF_STEP, MMR_DIFF_UNKNOWN, MMR_STAT_MAX, MMR_STATS, mmrDiffPts, mmrRun, mmrWhy, runMmr, odRun, RANK_METRICS, RANK_TIERS, GRADES, DUR_STEP, DUR_BINS, runMetrics, scoreRun, rating, tierOf, gradeOf, speedPct, DIFFS, diffBucket, diffName, setReplay, TOP, EVENT_GAME_MODE, MODE_START, MIN_DURATION, MIN_LEVEL, MAX_DURATION, isRecordRun, isRecordRunCompact, JUNK_ITEMS, CATEGORIES, CAT_BY_ID,
    normalize, parsedStats, attachParsed, keyAbility, isEventMatch, isCompleted, isCompletedCompact, qualifies,
    entriesFor, top, rankOf, prune, fmtTime, fmtValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
