/* Сайт рекордов «Балагана безумия» (Dota 2, Тёмный карнавал) */
(function () {
  'use strict';
  const CDN = 'https://cdn.cloudflare.steamstatic.com';
  const OD = 'https://api.opendota.com/api';
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Math.round(v).toLocaleString('ru-RU');
  const pct = (a, b, d = 0) => (b ? ((a / b) * 100).toLocaleString('ru-RU', { maximumFractionDigits: d, minimumFractionDigits: d }) + '%' : '—');

  let H = {}, ITEMS = {}, ABILS = {}, HS = { heroes: {} }, DATA = { meta: {}, names: {}, matches: [] }, SERVER = false;
  const KEYIDX = {};
  const LIVE = new Map(); // разобранные записи, подтянутые с OpenDota в браузере

  // ---------- иконки интерфейса (свои, линейные) ----------
  const ICONS = {
    clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
    skull: '<path d="M5 11a7 7 0 0 1 14 0v4h-2v3H7v-3H5z"/><circle cx="9.5" cy="12" r="1.5"/><circle cx="14.5" cy="12" r="1.5"/><path d="M10 18v2M14 18v2"/>',
    swords: '<path d="M4 4l9 9M4 4h4M4 4v4M20 4l-9 9M20 4h-4M20 4v4M8 16l-3 3M16 16l3 3M7 13l4 4M17 13l-4 4"/>',
    coins: '<ellipse cx="9" cy="7" rx="6" ry="3"/><path d="M3 7v4c0 1.7 2.7 3 6 3s6-1.3 6-3V7"/><path d="M9 14v3c0 1.7 2.7 3 6 3s6-1.3 6-3v-4c0-1.7-2.7-3-6-3"/>',
    sword: '<path d="M14 4h6v6L9 21l-3-3 4-4-3-3zM14.5 9.5l-5 5"/>',
    heal: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    creep: '<path d="M7 20l2-6M17 20l-2-6M5 9c2-4 12-4 14 0l-2 5H7z"/><path d="M9 9l1 2M15 9l-1 2"/>',
    pace: '<path d="M12 3c1 4 6 5 6 10a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 3 4 5"/>',
    gold: '<circle cx="12" cy="12" r="8"/><path d="M12 7v10M9.5 9.5h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4"/>',
    chest: '<path d="M3 10h18v9H3zM3 10a9 4 0 0 1 18 0M10 13h4v3h-4z"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  // ---------- общие помощники ----------
  window.__noimg = (img) => {
    const d = document.createElement('div');
    d.className = 'noimg ' + (img.className || '');
    d.textContent = (img.alt || '?').slice(0, 14);
    img.replaceWith(d);
  };
  window.__noph = (img) => {
    const d = document.createElement('div');
    d.className = 'ph';
    d.textContent = img.alt || '?';
    img.replaceWith(d);
  };
  /** Иконки из файлов игры лежат на сайте (img/...), остальные — на CDN Valve. */
  const src = (img) => (img && img.startsWith('/') ? CDN + img : img);
  const heroName = (h) => (H[h] ? H[h].n : 'Герой ' + h);
  const heroImg = (h) => (H[h] ? `<img loading="lazy" src="${CDN}${H[h].img}" alt="${esc(heroName(h))}" onerror="__noimg(this)">` : `<div class="noimg">?</div>`);
  const pname = (p) => p.nm || (p.a && DATA.names[p.a]) || (p.a ? 'Игрок ' + p.a : 'Скрытый профиль');
  /** Пояснение к забегу, который не попал в таблицу по правилу «одно место на игрока». */
  const hiddenWhy = (c, rk) => {
    const by = rk.hidden.by.map((x) => (typeof x.a === 'string' ? 'скрытый профиль' : `<a href="#/p/${x.a}">${esc(pname({ a: x.a }))}</a>`) + ` (${x.place}-е место)`).join(', ');
    return `«${esc(c.title)}» — по результату ${DC.fmtValue(c, rk.v)} это было бы ${rk.hidden.place}-е место, но выше в этой таблице уже ${rk.hidden.by.length > 1 ? 'стоят' : 'стоит'} ${by}.`;
  };
  const ONE_PLACE_NOTE = 'В каждой таблице рекордов игрок стоит только один раз — со своим лучшим забегом, чтобы один и тот же стак не занимал весь топ. Забег, где кто-то из игроков уже есть в таблице выше, в неё не попадает, но остаётся в профилях игроков и на странице матча. Скрытые профили сайт узнаёт по записи матча, не раскрывая, кто это, — пока запись не прочитана, на них правило не действует.';
  const dateOf = (t) => new Date(t * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const PARTY = ['', 'соло', 'дуо', 'трио', 'вчетвером'];
  const partyLbl = (n) => PARTY[n] || n + ' игрока';
  const deaths = (m) => m.p.reduce((s, p) => s + p.de, 0);
  const fmtClock = (t) => (t < 0 ? '-' : '') + Math.floor(Math.abs(t) / 60) + ':' + String(Math.abs(t) % 60).padStart(2, '0');

  function itemSlot(id, extra) {
    if (!id) return `<div class="slot ${extra || ''}"></div>`;
    const it = ITEMS[id] || { n: 'Предмет ' + id };
    const tip = esc(it.n) + (it.ev ? '|предмет Тёмного карнавала' : '');
    const inner = it.img ? `<img loading="lazy" src="${src(it.img)}" alt="${esc(it.n)}" onerror="__noph(this)">` : `<div class="ph">${esc(it.n)}</div>`;
    return `<div class="slot ${it.ev ? 'ev' : ''} ${extra || ''}" data-tip="${tip}">${inner}</div>`;
  }
  function abilityIcon(id, lvl) {
    const a = ABILS[id];
    const tal = a ? a.t : false;
    const name = a ? a.n : 'Способность ' + id;
    const inner = a && a.img ? `<img loading="lazy" src="${src(a.img)}" alt="?" onerror="__noph(this)">` : `<div class="ph">${tal ? 'Талант' : '?'}</div>`;
    return `<div class="skill ${tal ? 'tal' : ''}" data-tip="${esc((tal ? 'Талант: ' : '') + name)}">${inner}${lvl != null ? `<span>${lvl}</span>` : ''}</div>`;
  }

  // ---------- загрузка ----------
  // no-cache: браузер переспрашивает сервер, но неизменённый файл заново не качает (ответ 304)
  async function getJSON(u) { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }
  async function load() {
    const [lists] = await Promise.all([
      Promise.all(['data/heroes.json', 'data/items.json', 'data/abilities.json'].map((u) => getJSON(u).catch(() => ({})))),
      refreshData(),
    ]);
    [H, ITEMS, ABILS] = lists;
    for (const [id, it] of Object.entries(ITEMS)) if (it.k) KEYIDX[it.k.replace(/^item_/, '')] = Number(id);
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') { try { SERVER = !!(await getJSON('api/status')).server; } catch { SERVER = false; } }
  }
  async function refreshData() {
    const [d, hs] = await Promise.all([getJSON('data/records.json').catch(() => null), getJSON('data/hero_stats.json').catch(() => null)]);
    DATA = d || (DATA.matches.length ? DATA : { meta: {}, names: {}, matches: [], failed: true });
    DATA.names = DATA.names || {};
    HS = hs || (HS.heroes && Object.keys(HS.heroes).length ? HS : { heroes: {} });
    HS.heroes = HS.heroes || {};
  }

  /** Герои, доступные в режиме: по общей статистике OpenDota, иначе — по собранным матчам. */
  function roster() {
    if (HS.od && Object.keys(HS.od).length) return Object.keys(HS.od).map(Number).filter((h) => H[h]).sort((a, b) => HS.od[b][0] - HS.od[a][0]);
    const c = {};
    for (const [h, a] of Object.entries(HS.heroes)) c[h] = a.g;
    for (const m of DATA.matches) for (const p of m.p) c[p.h] = (c[p.h] || 0) + 1;
    return Object.keys(c).map(Number).filter((h) => H[h] && c[h] >= 3).sort((a, b) => c[b] - c[a]);
  }

  // ---------- маршруты ----------
  function parseRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    const parts = path.split('/').filter(Boolean);
    return { parts, q: new URLSearchParams(qs || '') };
  }
  function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
  function setNav(which) { document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === which)); }

  async function render() {
    const { parts, q } = parseRoute();
    const main = $('#main');
    if (parts[0] === 'match' && parts[1]) { setNav(''); await viewMatch(main, Number(parts[1])); }
    else if (parts[0] === 'heroes') { setNav('heroes'); viewHeroes(main, q); }
    else if (parts[0] === 'hero' && parts[1]) { setNav('heroes'); viewHero(main, Number(parts[1])); }
    else if (parts[0] === 'me') { setNav('me'); const me = meGet(); if (me) await viewPlayer(main, me); else viewMeForm(main); }
    else if (parts[0] === 'p' && Number(parts[1])) { setNav(meGet() === Number(parts[1]) ? 'me' : ''); await viewPlayer(main, Number(parts[1])); }
    else if (parts[0] === 'rank') { setNav('me'); viewRankInfo(main); }
    else if (parts[0] === 'top') { setNav('top'); await viewTop(main, q); }
    else if (parts[0] === 'roshan') { setNav('roshan'); await viewRoshan(main, q); }
    else { setNav('records'); viewRecords(main, parts[0] === 'r' ? parts[1] : null, q); }
    renderFooter();
  }

  function renderFooter() {
    const m = DATA.meta || {};
    const bits = [];
    if (m.generatedAt) bits.push('Данные обновлены ' + new Date(m.generatedAt * 1000).toLocaleString('ru-RU'));
    bits.push(`в базе рекордов ${num(DATA.matches.length)} пройденных забегов`);
    if (m.parsedCount) bits.push(`разобрано записей матчей: ${num(m.parsedCount)}`);
    $('#updated').textContent = bits.join(', ') + '.';
  }

  // ================= БЕЙБИ РОШАН =================
  // Курьер дают за «Короля кукол» (5-я сложность) или выше на каждом герое режима. Сложности появились 9 декабря.
  const ROSH_FROM = 1796853600;   // 2026-12-09 21:20 UTC — вышли «Король кукол» и новые герои
  const ROSH_REPO = 'valerachronosphereeee-boop/dark-carnival-records';
  let ROSH_MODEL = null, ROSH_TEAM = null;
  const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many; };
  const roshOvGet = () => { try { return JSON.parse(localStorage.getItem('dc_rosh_ov') || '{}'); } catch { return {}; } };
  const roshOvSet = (v) => { try { localStorage.setItem('dc_rosh_ov', JSON.stringify(v)); } catch { /* нет места */ } };
  const roshPlanGet = (k) => { try { return JSON.parse(localStorage.getItem('dc_rosh_plan_' + k) || 'null'); } catch { return null; } };
  const roshPlanSet = (k, v) => { try { localStorage.setItem('dc_rosh_plan_' + k, JSON.stringify(v)); } catch { /* нет места */ } };

  /** Статус героев игрока: ok — «Король кукол» пройден, maybe — победа есть, сложность ещё не проверена, todo — нет. */
  function roshStatus(P, heroes, ov, unknownAsDone) {
    const st = {};
    for (const h of heroes) st[h] = 'todo';
    if (P && P.runs) for (const r of P.runs) {
      if (!r.completed || r.t < ROSH_FROM || !(r.h in st)) continue;
      if (r.df >= 5) st[r.h] = 'ok';
      else if (r.df == null && st[r.h] !== 'ok') st[r.h] = 'maybe';
    }
    const res = {};
    for (const h of heroes) {
      const o = ov[h];
      const auto = st[h];
      const done = o === 1 ? true : o === 0 ? false : auto === 'ok' || (unknownAsDone && auto === 'maybe');
      res[h] = { auto, o, done };
    }
    return res;
  }

  async function viewRoshan(main, q) {
    main.innerHTML = `<div class="wrap page"><p class="muted">Загружаю драфт…</p></div>`;
    if (!ROSH_MODEL) ROSH_MODEL = await getJSON('data/draft_model.json').catch(() => null);
    ROSH_TEAM = await getJSON('data/team.json').catch(() => ROSH_TEAM || { players: [], seen: {}, pending: {} });
    if (!ROSH_MODEL || !window.DCDraft) { main.innerHTML = `<div class="wrap page"><div class="empty"><b>Драфт пока недоступен</b>Модель силы героев ещё не собрана. Загляните через полчаса.</div></div>`; return; }
    const M = DCDraft.prepare(ROSH_MODEL);
    const heroes = M.heroes;
    const ids = String(q.get('p') || '').split(',').map((x) => Number(x) || 0).concat([0, 0, 0, 0]).slice(0, 4);
    const unknownAsDone = q.get('u') === '1';
    const teamKey = ids.join('-');

    // форма команды рисуется сразу, игроки догружаются
    const form = `<form id="roshform" class="rosh-form">
        ${ids.map((a, i) => `<label><span>Позиция ${i + 1}</span><input class="inp" name="p${i}" autocomplete="off" value="${a || ''}" placeholder="Friend ID или ссылка на профиль"></label>`).join('')}
        <button class="btn" type="submit">Собрать команду</button>
      </form>`;
    main.innerHTML = `<div class="wrap page rosh">
      <h1 class="rosh-h1">Бейби Рошан</h1>
      <p class="lead">Курьер Cosmic Chaos Baby Roshan выдают, когда пройдёшь «Короля кукол» (5-я сложность) или сложнее на каждом из ${heroes.length} ${plural(heroes.length, 'героя', 'героев', 'героев')} режима. Значит, команде из четырёх нужна ${heroes.length} ${plural(heroes.length, 'игра', 'игры', 'игр')}: у каждого игрока свои ${heroes.length} ${plural(heroes.length, 'герой', 'героя', 'героев')} без повторов, а в одной игре все четверо разные.</p>
      ${form}
      <p class="muted rosh-note">Вставьте Friend ID (число под аватаркой в профиле Dota 2), SteamID64 или ссылку на профиль Steam, OpenDota или Dotabuff. Пустая позиция — игрок, которому нужны все герои.</p>
      <div id="roshbody"><p class="muted">Собираю забеги игроков…</p></div>
    </div>`;
    $('#roshform').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target, out = [], bad = [];
      for (let i = 0; i < 4; i++) {
        const v = f['p' + i].value.trim();
        if (!v) { out.push(0); continue; }
        const a = parseAccount(v);
        if (typeof a === 'number' && a > 0) out.push(a); else { out.push(0); bad.push(i + 1); }
      }
      if (bad.length) { $('#roshbody').innerHTML = `<div class="empty"><b>Не получилось распознать профиль</b>Позиция ${bad.join(', ')}: нужна ссылка с цифрами или Friend ID. Короткая ссылка Steam вида …/id/ник не подойдёт.</div>`; return; }
      go('#/roshan?p=' + out.join(',') + (unknownAsDone ? '&u=1' : ''));
    };

    // игроки
    const players = await Promise.all(ids.map(async (a) => {
      if (!a) return { a: 0 };
      try { return { a, P: await loadPlayer(a) }; } catch (e) { return { a, err: e }; }
    }));
    const ov = roshOvGet();
    for (const p of players) {
      p.name = p.a ? (p.P && p.P.prof && p.P.prof.personaname) || DATA.names[p.a] || 'Игрок ' + p.a : '';
      p.st = roshStatus(p.P, heroes, (p.a && ov[p.a]) || {}, unknownAsDone);
      p.need = p.a ? heroes.filter((h) => !p.st[h].done) : null;
    }
    const needSig = JSON.stringify(players.map((p) => p.need));
    let plan = roshPlanGet(teamKey);
    const stale = plan && plan.sig !== needSig;
    if (!plan || q.get('rebuild') === '1') {
      const r = DCDraft.build(M, players.map((p) => p.need));
      plan = { sig: needSig, at: Date.now(), games: r.games.map((g) => ({ s: g.slots.map((x) => [x.h, x.free ? 1 : 0]), z: g.z, dz: g.dz, st: g.strong, done: 0 })) };
      roshPlanSet(teamKey, plan);
      if (q.get('rebuild') === '1') { history.replaceState(null, '', '#/roshan?p=' + ids.join(',') + (unknownAsDone ? '&u=1' : '')); }
    }
    renderRoshBody(M, players, plan, { teamKey, ids, unknownAsDone, stale });
  }

  function renderRoshBody(M, players, plan, ctx) {
    const heroes = M.heroes;
    const strongCut = Math.ceil(M.n / 2);
    const isStrong = (h) => M.rank[M.idx.get(h)] < strongCut;
    const T = ROSH_TEAM || { players: [], seen: {}, pending: {} };
    const tracked = new Set((T.players || []).map(Number));
    const named = players.filter((p) => p.a);
    const icon = (h) => (H[h] ? `<img loading="lazy" src="${CDN}${H[h].img}" alt="" onerror="__noimg(this)">` : '<div class="noimg">?</div>');
    const pLabel = (p, i) => (p.a ? `<a href="#/p/${p.a}">${esc(p.name)}</a>` : `<span class="muted">не указан</span>`);

    // ---- прогресс игроков ----
    const stTxt = { ok: '«Король кукол» пройден', maybe: 'Есть победа, сложность ещё не проверена', todo: 'Не пройден' };
    const prog = named.length ? `<section class="rosh-sec"><h2>Прогресс игроков</h2>
      <p class="muted">Нажмите на героя, чтобы поправить вручную: пройден → не пройден → как определил сайт.</p>
      <label class="rosh-chk"><input type="checkbox" id="roshunk" ${ctx.unknownAsDone ? 'checked' : ''}> Считать пройденными победы с непроверенной сложностью</label>
      ${players.map((p, i) => {
        if (!p.a) return '';
        if (p.err) return `<div class="rosh-player"><div class="rosh-ph"><b>Позиция ${i + 1}</b> ${pLabel(p)}</div><p class="me-err">${odErrText(p.err)}</p></div>`;
        const vals = heroes.map((h) => p.st[h]);
        const ok = vals.filter((x) => x.done).length, maybe = vals.filter((x) => !x.done && x.auto === 'maybe').length;
        const tr = tracked.has(p.a) ? `<span class="rosh-tr on" data-tip="Сайт сам проверяет сложность побед этого игрока|${T.seen && T.seen[p.a] ? 'последняя проверка ' + new Date(T.seen[p.a] * 1000).toLocaleString('ru-RU') : 'проверка скоро начнётся'}${T.pending && T.pending[p.a] ? ', в очереди побед: ' + T.pending[p.a] : ''}">проверяется</span>` : `<span class="rosh-tr" data-tip="Сложность побед этого игрока сайт пока не проверяет — отправьте заявку ниже">не проверяется</span>`;
        const grid = heroes.slice().sort((x, y) => heroName(x).localeCompare(heroName(y))).map((h) => {
          const s = p.st[h], cls = s.done ? 'ok' : s.auto === 'maybe' ? 'maybe' : 'todo';
          const how = s.o === 1 ? 'отмечено вручную: пройден' : s.o === 0 ? 'отмечено вручную: не пройден' : stTxt[s.auto];
          return `<button type="button" class="rh ${cls} ${s.o != null ? 'man' : ''}" data-a="${p.a}" data-h="${h}" data-tip="${esc(heroName(h))}|${esc(how)}">${icon(h)}</button>`;
        }).join('');
        return `<div class="rosh-player"><div class="rosh-ph"><b>Позиция ${i + 1}</b> ${pLabel(p)} ${tr}<span class="rosh-cnt">пройдено <b>${ok}</b> из ${heroes.length}${maybe ? `, не проверено ${maybe}` : ''}</span></div><div class="rh-grid">${grid}</div></div>`;
      }).join('')}
      <div class="rosh-legend"><span><i class="rh-dot ok"></i>пройден</span><span><i class="rh-dot maybe"></i>победа есть, сложность не проверена</span><span><i class="rh-dot todo"></i>не пройден</span></div>
      ${named.some((p) => !tracked.has(p.a)) ? roshTrackBox(named.map((p) => p.a)) : ''}
    </section>` : '';

    // ---- драфт ----
    const games = plan.games;
    const left = games.filter((g) => !g.done).length;
    const grade = (g) => (g.dz > 0.12 ? ['strong', 'Сильный состав'] : g.dz < -0.12 ? ['hard', 'Тяжёлый состав'] : ['mid', 'Ровный состав']);
    const draft = games.length ? `<section class="rosh-sec"><div class="rosh-dh"><h2>Драфт: ${games.length} ${plural(games.length, 'игра', 'игры', 'игр')}${left < games.length ? `, осталось ${left}` : ''}</h2>
        <button class="btn ghost" type="button" id="roshre">Перестроить драфт</button></div>
      ${ctx.stale ? '<p class="rosh-warn">С момента построения у игроков изменился список пройденных героев — нажмите «Перестроить драфт», чтобы убрать лишние игры.</p>' : ''}
      <p class="muted">Строка — игрок, столбец — игра. У каждого игрока все герои разные, в каждой игре тоже. В каждой игре минимум два сильных героя (отмечены точкой) прикрывают слабых. Игры идут от самых лёгких составов к самым тяжёлым. «Любой» — герой у игрока уже пройден, сайт советует, кого взять в помощь.</p>
      <div class="draft-wrap"><table class="draft"><thead><tr><th></th>${games.map((g, k) => { const [c, t] = grade(g); return `<th class="${g.done ? 'done' : ''}"><div class="dg-n">Игра ${k + 1}</div><div class="dg-g ${c}" data-tip="${t}|оценка шанса по всем сложностям: ${Math.round(DCDraft.sig(g.z) * 100)}%">${t.split(' ')[0]}</div></th>`; }).join('')}</tr></thead>
      <tbody>${[0, 1, 2, 3].map((i) => `<tr><th>${i + 1}. ${players[i].a ? esc(players[i].name) : `<span class="muted">позиция ${i + 1}</span>`}</th>${games.map((g) => { const [h, free] = g.s[i]; return `<td class="${g.done ? 'done' : ''} ${free ? 'free' : ''}"><div class="dc" data-tip="${esc(heroName(h))}|${free ? 'у игрока уже пройден — любой герой, совет: этот' : isStrong(h) ? 'сильный герой' : 'слабее среднего'}">${icon(h)}${isStrong(h) ? '<i class="sd"></i>' : ''}<span>${free ? `любой<small>совет: ${esc(heroName(h))}</small>` : esc(heroName(h))}</span></div></td>`; }).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th>Сыграно</th>${games.map((g, k) => `<td><label class="dg-done"><input type="checkbox" data-g="${k}" ${g.done ? 'checked' : ''}> пройдена</label></td>`).join('')}</tr></tfoot></table></div>
    </section>` : `<section class="rosh-sec"><div class="empty"><b>Все герои пройдены</b>Курьер должен быть у каждого в команде.</div></section>`;

    // ---- сила героев и связки ----
    const ord = heroes.slice().sort((a, b) => M.rank[M.idx.get(a)] - M.rank[M.idx.get(b)]);
    const pw = (h) => M.power[M.idx.get(h)];
    const pmax = Math.max(...ord.map(pw)), pmin = Math.min(...ord.map(pw));
    const hrow = (h) => { const v = ROSH_MODEL.h[h]; return `<div class="rp-row"><a href="#/hero/${h}" class="rp-h">${icon(h)}<span>${esc(heroName(h))}</span></a><div class="rp-bar"><i style="width:${Math.round(8 + 92 * (pw(h) - pmin) / (pmax - pmin || 1))}%"></i></div><span class="rp-wr" data-tip="Побед во всех забегах с обновления|${num(v[1])} забегов">${(v[2] / v[1] * 100).toFixed(1)}%</span></div>`; };
    const pr = DCDraft.pairs(M);
    const base = M.avgZ;
    const pd = (v) => { const d = (DCDraft.sig(base + v) - DCDraft.sig(base)) * 100; return (d > 0 ? '+' : '') + d.toFixed(1) + '%'; };
    const prow = (x) => `<div class="pp-row">${icon(x[0])}${icon(x[1])}<span>${esc(heroName(x[0]))} + ${esc(heroName(x[1]))}</span><b class="${x[2] > 0 ? 'up' : 'down'}">${pd(x[2])}</b></div>`;
    const mAt = ROSH_MODEL.at ? new Date(ROSH_MODEL.at * 1000).toLocaleString('ru-RU') : '';
    const power = `<section class="rosh-sec rosh-power"><h2>Сила героев и связки</h2>
      <p class="muted">Посчитано по ${num(ROSH_MODEL.runs)} забегам всех игроков с выхода обновления (данные OpenDota${mAt ? ', обновлено ' + mAt : ''}). Сила героя очищена от влияния напарников: учитывается, с кем он обычно играет. Процент у связки — насколько пара поднимает шанс победы сверх силы самих героев.</p>
      <div class="rp-cols"><div><h3>Сильные</h3>${ord.slice(0, strongCut).map(hrow).join('')}</div><div><h3>Слабее среднего</h3>${ord.slice(strongCut).map(hrow).join('')}</div>
      <div><h3>Лучшие связки</h3>${pr.slice(0, 12).map(prow).join('')}<h3>Худшие связки</h3>${pr.slice(-8).reverse().map(prow).join('')}</div></div>
    </section>`;

    $('#roshbody').innerHTML = prog + draft + power;

    // ---- обработчики ----
    $('#roshbody').onclick = (e) => {
      const b = e.target.closest('.rh');
      if (!b) return;
      const a = Number(b.dataset.a), h = Number(b.dataset.h), o = roshOvGet();
      const cur = o[a] && o[a][h];
      o[a] = o[a] || {};
      if (cur === undefined) o[a][h] = 1; else if (cur === 1) o[a][h] = 0; else delete o[a][h];
      roshOvSet(o);
      render();
    };
    const unk = $('#roshunk');
    if (unk) unk.onchange = () => go('#/roshan?p=' + ctx.ids.join(',') + (unk.checked ? '&u=1' : ''));
    const re = $('#roshre');
    if (re) re.onclick = () => go('#/roshan?p=' + ctx.ids.join(',') + (ctx.unknownAsDone ? '&u=1' : '') + '&rebuild=1');
    document.querySelectorAll('.dg-done input').forEach((c) => {
      c.onchange = () => {
        const g = plan.games[Number(c.dataset.g)];
        g.done = c.checked ? 1 : 0;
        // отметка «игра пройдена» = у каждого указанного игрока его герой из этой игры пройден
        const o = roshOvGet();
        g.s.forEach(([h, free], i) => { const a = ctx.ids[i]; if (!a || free) return; o[a] = o[a] || {}; if (g.done) o[a][h] = 1; else delete o[a][h]; });
        roshOvSet(o);
        plan.sig = JSON.stringify(players.map((p) => (p.a ? heroes.filter((h) => !(o[p.a] && o[p.a][h] === 1) && !p.st[h].done) : null)));
        roshPlanSet(ctx.teamKey, plan);
        c.closest('table').querySelectorAll(`tr > :nth-child(${Number(c.dataset.g) + 2})`).forEach((x) => x.classList.toggle('done', !!g.done));
      };
    });
  }

  /** Заявка на проверку сложности: сложность есть только в записи матча, её читает сборщик. */
  function roshTrackBox(accs) {
    const title = 'Команда: ' + accs.join(', ');
    const body = 'Проверить сложность побед для вкладки «Бейби Рошан».\nИгроки (Friend ID): ' + accs.join(', ') + '\n\nЗаявку можно закрыть, когда курьер получен.';
    const url = `https://github.com/${ROSH_REPO}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
    return `<div class="me-help rosh-track"><b>Как сайт узнаёт, на какой сложности была победа</b>
      <p>В общих данных матча сложности нет — она записана только в записи матча (реплее). Сборщик сайта умеет её читать, но только для тех, кого попросили проверить. Отправьте заявку — дальше всё само: примерно раз в полчаса сайт берёт новые победы игроков, читает сложность и отмечает героев.</p>
      <p><a class="btn" href="${url}" target="_blank" rel="noopener">Отправить заявку на проверку</a></p>
      <p>Откроется GitHub с готовым текстом — нужна учётная запись GitHub, останется нажать «Create». Записи матчей Valve хранит около двух недель, поэтому старые победы может не получиться проверить — их можно отметить вручную.</p></div>`;
  }

  // ================= РЕКОРДЫ =================
  const recState = { party: 0, hero: 0, player: '', df: 0 };
  const dfTag = (m) => (m.df >= 1 ? DC.diffName(m.df) : '');

  function viewRecords(main, catId, q) {
    const cat = DC.CAT_BY_ID[catId] || DC.CATEGORIES[0];
    recState.party = Number(q.get('party')) || 0;
    recState.hero = Number(q.get('hero')) || 0;
    recState.player = q.get('player') || '';
    recState.df = Number(q.get('df')) || 0;
    const m = DATA.meta || {};
    const ros = roster();
    // составы, которые реально встречаются (в Балагане почти всегда играют вчетвером)
    const sizes = [...new Set(DATA.matches.map((x) => x.p.length))].sort();
    const dfHave = new Set(DATA.matches.map((x) => DC.diffBucket(x.df)).filter(Boolean));
    const strip = ros.length ? Array.from({ length: 50 }, (_, i) => ros[(i * 7) % ros.length]) : [];
    const total = Math.max(m.odTotal || 0, m.event || 0);
    const done = m.odTotal >= (m.event || 0) ? m.odWins || 0 : m.wins || 0;

    let scan = '';
    if (m.scanning && !m.backfillDone) {
      const start = m.modeStart || DC.MODE_START, now = Date.now() / 1000;
      const p = m.scanTime ? Math.max(0, Math.min(100, ((m.scanTime - start) / (now - start)) * 100)) : 0;
      scan = `<div class="scan">Сборщик проверяет все матчи с выхода режима: история пройдена на ${p.toFixed(0)}%${m.scanTime ? `, до ${dateOf(m.scanTime)}` : ''}. Свежие матчи подхватываются сразу.<div class="bar"><i style="width:${p}%"></i></div></div>`;
    } else if (m.scanning) {
      scan = `<div class="scan">Вся история режима проверена — новые забеги добавляются через пару минут после игры.</div>`;
    }

    main.innerHTML = `
      <section class="parade" aria-label="Герои режима">
        <div class="parade-strip" aria-hidden="true">${strip.map((h) => (H[h] ? `<img src="${CDN}${H[h].img}" alt="" onerror="this.style.visibility='hidden'">` : '')).join('')}</div>
        <div class="parade-in">
          <h1>Зал рекордов<br>Балагана безумия</h1>
          <p>Лучшие забеги кооперативного режима Dota 2 из события «Тёмный карнавал», пройденные за 40 минут: скорость, урон, крипы и золото — с билдами каждого игрока.</p>
          <div class="ledger">
            ${total ? `<div><b>${num(total)}</b><span>забегов сыграно</span></div>` : ''}
            ${done ? `<div><b>${num(done)}</b><span>пройдено до конца</span></div>` : ''}
            ${m.odFast ? `<div><b>${num(m.odFast)}</b><span>пройдено за 40 минут</span></div>` : ''}
            <div><b>${num(DATA.matches.length)}</b><span>забегов в рекордах</span></div>
            ${m.checked ? `<div><b>${num(m.checked)}</b><span>матчей Dota проверено</span></div>` : ''}
          </div>
          ${scan}
        </div>
      </section>
      <div class="wrap records">
        <aside class="rail" aria-label="Категории рекордов">
          ${[['team', 'Команда'], ['player', 'Игрок']].map(([g, t]) => `<h2>${t}</h2>` + DC.CATEGORIES.filter((c) => c.group === g).map((c) => {
            const best = DC.top(c, DATA.matches, { df: recState.df }, DATA.names, 1)[0];
            return `<button class="cat ${c.id === cat.id ? 'on' : ''}" data-cat="${c.id}" aria-current="${c.id === cat.id}">${icon(c.icon)}<span>${esc(c.title)}</span><span class="cv">${best ? DC.fmtValue(c, best.v) : '—'}</span></button>`;
          }).join('')).join('')}
        </aside>
        <section class="board" aria-live="polite">
          <div class="board-head"><h2>${esc(cat.title)}</h2><p>${esc(cat.desc)}</p></div>
          <div class="filters">
            ${sizes.length > 1 ? `<div class="fgroup"><span class="flabel">Состав</span>
              <div class="seg" id="party">${['Все', 'Соло', 'Дуо', 'Трио', 'Вчетвером'].map((t, i) => (i && !sizes.includes(i) ? '' : `<button data-v="${i}" class="${i === recState.party ? 'on' : ''}">${t}</button>`)).join('')}</div></div>` : ''}
            <div class="fgroup"><span class="flabel">Сложность</span>
              ${dfHave.size ? `<div class="seg" id="dfseg"><button data-v="0" class="${recState.df ? '' : 'on'}">Все</button>${DC.DIFFS.filter(([v]) => dfHave.has(v) || v === recState.df).map(([v, n]) => `<button data-v="${v}" class="${v === recState.df ? 'on' : ''}">${n}</button>`).join('')}</div>` : '<span class="muted" style="font-size:14px">определяется по записям матчей</span>'}</div>
            <div class="fgroup"><span class="flabel">Герой</span>
              <div class="hsel" id="hsel"><button class="hsel-btn" type="button" id="hselbtn" aria-haspopup="true">${recState.hero ? heroImg(recState.hero) + esc(heroName(recState.hero)) : 'Все герои'}<span class="chev">▾</span></button>
                <div class="hsel-pop" id="hselpop" hidden><div class="hsel-grid"><button class="all" data-h="0">Все герои</button>${ros.map((h) => `<button data-h="${h}" class="${h === recState.hero ? 'on' : ''}">${heroImg(h)}${esc(heroName(h))}</button>`).join('')}</div></div></div></div>
            <div class="fgroup grow"><span class="flabel">Игрок</span><input class="inp" id="player" placeholder="Ник или Steam ID" value="${esc(recState.player)}" autocomplete="off"></div>
          </div>
          <div id="boardbody"></div>
        </section>
      </div>`;
    renderBoard(cat);

    main.querySelector('.rail').onclick = (e) => { const b = e.target.closest('[data-cat]'); if (b) go(recHash(b.dataset.cat)); };
    if ($('#party')) $('#party').onclick = (e) => { const b = e.target.closest('button'); if (b) { recState.party = Number(b.dataset.v); go(recHash(cat.id)); } };
    if ($('#dfseg')) $('#dfseg').onclick = (e) => { const b = e.target.closest('button'); if (b) { recState.df = Number(b.dataset.v); go(recHash(cat.id)); } };
    $('#hselbtn').onclick = (e) => { e.stopPropagation(); $('#hselpop').hidden = !$('#hselpop').hidden; };
    $('#hselpop').onclick = (e) => { const b = e.target.closest('[data-h]'); if (b) { recState.hero = Number(b.dataset.h); go(recHash(cat.id)); } };
    let t;
    $('#player').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { recState.player = e.target.value; history.replaceState(null, '', recHash(cat.id)); renderBoard(cat); }, 220); };
  }
  function recHash(catId) {
    const q = new URLSearchParams();
    if (recState.party) q.set('party', recState.party);
    if (recState.hero) q.set('hero', recState.hero);
    if (recState.df) q.set('df', recState.df);
    if (recState.player) q.set('player', recState.player);
    const s = q.toString();
    return `#/r/${catId}${s ? '?' + s : ''}`;
  }

  function renderBoard(cat) {
    const body = $('#boardbody');
    const list = DC.top(cat, DATA.matches, recState, DATA.names, DC.TOP);
    const qn = recState.player.trim().toLowerCase();
    const isMe = (p) => !!qn && (String(p.a || '') === qn || pname(p).toLowerCase().includes(qn));
    const party = (m) => `<div class="party">${m.p.map((p) => `<div class="pl ${isMe(p) ? 'me' : ''}" data-tip="${esc(heroName(p.h))}|${esc(pname(p))}">${heroImg(p.h)}<div class="nm">${esc(pname(p))}</div></div>`).join('')}</div>`;
    const solo = (e) => `<div class="solo">${heroImg(e.p.h)}<div><b>${esc(pname(e.p))}</b><span>${esc(heroName(e.p.h))}, ${partyLbl(e.m.p.length)}</span></div></div>`;
    const team = cat.group === 'team';
    let note = '';
    if (cat.parsed) {
      const pc = (DATA.meta && DATA.meta.parsedCount) || 0;
      note = `<p class="note">Эта статистика есть только в записи матча. Разобрано записей: ${num(pc)} — сборщик разбирает их по очереди, начиная с самых сильных забегов, поэтому топ дополняется со временем.</p>`;
    }
    if (recState.df) {
      const dc = (DATA.meta && DATA.meta.diffCount) || 0;
      note += `<p class="note">Сложность видна только в записи матча. Она известна для ${num(dc)} из ${num(DATA.matches.length)} забегов в базе — сборщик проверяет записи по очереди, начиная с самых быстрых, поэтому топ по сложностям дополняется со временем.</p>`;
    }
    if (!list.length) {
      body.innerHTML = `<div class="empty"><b>${cat.parsed ? 'Записи ещё разбираются' : 'Пока пусто'}</b>${DATA.matches.length ? (cat.parsed ? 'Первые результаты появятся здесь в течение часа после запуска сборщика.' : 'Под эти фильтры нет ни одного пройденного забега. Сбросьте состав или героя.') : 'Сборщик ещё не нашёл пройденных забегов.'}</div>${note}`;
      return;
    }
    const e1 = list[0];
    const dfs = (m) => (dfTag(m) ? dfTag(m) + ', ' : '');
    const sub1 = dfs(e1.m) + (team ? `${partyLbl(e1.m.p.length)}, смертей: ${deaths(e1.m)}, ${dateOf(e1.m.t)}` : `за ${DC.fmtTime(e1.m.d)}, ${dateOf(e1.m.t)}`);
    let html = `<a class="plaque" href="#/match/${e1.m.id}" style="text-decoration:none;color:inherit">
        <div class="pv">${DC.fmtValue(cat, e1.v)}<small>первое место</small></div>
        <div>${team ? party(e1.m) : solo(e1)}<div class="muted" style="margin-top:8px;font-size:14px">${esc(sub1)}</div></div>
        <span class="go">Билды забега ›</span></a>`;
    if (list.length > 1) {
      html += `<div class="rows">${list.slice(1).map((e, i) => {
        const r = i + 2;
        const when = (dfTag(e.m) ? `<span class="dft">${dfTag(e.m)}</span><br>` : '') + (team ? `${partyLbl(e.m.p.length)}, смертей: ${deaths(e.m)}<br>${dateOf(e.m.t)}` : `забег ${DC.fmtTime(e.m.d)}<br>${dateOf(e.m.t)}`);
        return `<a class="row r${r}" href="#/match/${e.m.id}" style="text-decoration:none;color:inherit"><div class="rk">${r}</div><div class="v">${DC.fmtValue(cat, e.v)}</div>${team ? party(e.m) : solo(e)}<div class="when">${when}</div><div class="chev">›</div></a>`;
      }).join('')}</div>`;
    }
    if (!recState.player) note += `<p class="note">Каждый игрок с открытым профилем занимает в таблице одно место — с лучшим забегом. Остальные его рекорды видны в профиле и на странице матча.</p>`;
    body.innerHTML = html + note;
  }

  // ================= МАТЧ =================
  async function fetchOD(id) {
    try { const r = await fetch(`${OD}/matches/${id}`); return r.ok ? await r.json() : null; } catch { return null; }
  }
  const short = (h) => (H[h] ? H[h].s : '');

  /** Оценка игрока в забеге по правилам ранга (крипы, золото, опыт, хил, смерти, скорость). */
  function playerScore(m, p, raw, won) {
    const rp = raw && raw.players ? raw.players.find((x) => x.player_slot === p.s) : null;
    const hl = p.hl != null ? p.hl : rp && rp.hero_healing != null ? rp.hero_healing : p.x ? p.x[4] : null;
    const xpm = p.xp || (rp && rp.xp_per_min) || null;
    return DC.scoreRun({ h: p.h, d: m.d, completed: won, party: m.p.length, lh: p.lh, gpm: p.gpm, xpm, hl, de: p.de, df: m.df }, HS);
  }
  async function viewMatch(main, id) {
    main.innerHTML = `<div class="wrap page"><a class="back" href="#/">‹ К рекордам</a><p class="muted">Загружаю забег ${id}…</p></div>`;
    let m = DATA.matches.find((x) => x.id === id);
    let inBase = !!m, raw = null;
    if (m && m.dx && !m.dl) {   // подробности матча лежат отдельным файлом
      try { const d = await getJSON(`data/m/${id}.json`); m.p.forEach((p, i) => Object.assign(p, (d.p || [])[i] || {})); } catch { /* нет файла — возьмём из OpenDota */ }
      m.dl = 1;
    }
    if (!m || m.px === undefined || !m.p.some((p) => p.pl)) {
      raw = LIVE.get(id) || (await fetchOD(id));
      if (raw && !raw.error && raw.players) {
        LIVE.set(id, raw);
        if (!m) {
          if (!DC.isEventMatch(raw)) { main.innerHTML = `<div class="wrap page"><a class="back" href="#/">‹ К рекордам</a><div class="empty"><b>Это не забег Балагана безумия</b>Матч ${id} сыгран в другом режиме Dota 2.</div></div>`; return; }
          m = DC.normalize(raw, 'opendota');
        } else m = JSON.parse(JSON.stringify(m));
        const fresh = DC.normalize(raw, 'opendota');
        for (const p of m.p) {
          const f = fresh.p.find((x) => x.s === p.s);
          if (!f) continue;
          if (!p.ab || !p.ab.length) p.ab = f.ab;
          if (!p.bp) p.bp = f.bp;
          if (!p.nt) p.nt = f.nt;
          if (!p.it || !p.it.some(Boolean)) p.it = f.it;
          if (!p.nm && f.nm) p.nm = f.nm;
        }
        DC.attachParsed(m, raw, short);
        if (!(raw.od_data && raw.od_data.has_parsed)) fetch(`${OD}/request/${id}`, { method: 'POST' }).catch(() => {});
      } else if (!m) {
        fetch(`${OD}/request/${id}`, { method: 'POST' }).catch(() => {});
        main.innerHTML = `<div class="wrap page"><a class="back" href="#/">‹ К рекордам</a><div class="empty"><b>Матч ${id} пока не найден</b>OpenDota ещё не загрузила его. Я отправил запрос — откройте страницу снова через пару минут.</div></div>`;
        return;
      }
    }
    const won = raw ? DC.isCompleted(raw) : DC.isCompletedCompact(m);
    const hasX = m.p.some((p) => p.x);

    // места в рекордах
    const pool = inBase ? DATA.matches : DATA.matches.concat([m]);
    const badges = [], hiddenNotes = [];
    if (won && m.d <= DC.MAX_DURATION) for (const c of DC.CATEGORIES) {
      const r = DC.rankOf(c, pool, m);
      if (r && r.rank && r.rank <= DC.TOP) badges.push(`<a class="badge ${r.rank <= 3 ? 'gold' : ''}" href="#/r/${c.id}"><b>${r.rank}</b>${esc(c.title)}${r.p ? ', ' + esc(pname(r.p)) : ''}</a>`);
      else if (r && r.hidden && r.hidden.place <= DC.TOP) hiddenNotes.push(`<li>${hiddenWhy(c, r)}</li>`);
    }
    const resTxt = won ? (m.d > DC.MAX_DURATION ? 'Пройден, но дольше 40 минут' : 'Пройден') : m.win ? 'Закончился досрочно' : 'Не пройден';

    const t = (i) => m.p.every((p) => p.x) ? num(m.p.reduce((a, p) => a + p.x[i], 0)) : '—';
    const cell = (p, i) => (p.x ? `<td>${num(p.x[i])}</td>` : '<td class="dim">—</td>');
    let html = `<div class="wrap page"><a class="back" href="#/">‹ К рекордам</a>
      <div class="mhead"><h1>Забег ${m.id}</h1>
        <span class="fact ${won ? 'win' : 'lose'}"><b>${resTxt}</b></span>
        <span class="fact">время <b>${DC.fmtTime(m.d)}</b></span>
        <span class="fact"><b>${partyLbl(m.p.length)}</b></span>
        ${dfTag(m) ? `<span class="fact">сложность <b>${dfTag(m)}</b></span>` : ''}
        <span class="fact">${dateOf(m.t)}</span></div>
      <div class="ext"><a href="https://www.opendota.com/matches/${m.id}" target="_blank" rel="noopener">OpenDota</a><a href="https://stratz.com/matches/${m.id}" target="_blank" rel="noopener">STRATZ</a><a href="https://www.dotabuff.com/matches/${m.id}" target="_blank" rel="noopener">Dotabuff</a></div>
      ${badges.length ? `<div class="badges">${badges.join('')}</div>` : ''}
      ${hiddenNotes.length ? `<div class="offtop-box"><b>Рекорд вне таблиц</b><ul class="offtop">${hiddenNotes.join('')}</ul><p class="mini-note">${ONE_PLACE_NOTE}</p></div>` : ''}
      ${!inBase && won && SERVER ? `<p><button class="find-add" id="addbtn">Добавить забег в базу рекордов</button> <span id="addres" class="muted"></span></p>` : ''}
      <h2 class="sec-title">Итоги забега</h2>
      <div class="scroll"><table class="tbl"><thead><tr><th>Игрок</th><th>Оценка</th><th>Уровень</th><th>Смерти</th><th>Крипы</th><th>GPM</th><th>Ценность</th><th>Урон</th><th>По боссам</th><th>Затанчено</th><th>Хил</th></tr></thead><tbody>
      ${m.p.map((p) => `<tr><td><span class="solo"><a href="#/hero/${p.h}">${heroImg(p.h)}</a><div><b>${p.a ? `<a href="#/p/${p.a}" style="color:inherit">${esc(pname(p))}</a>` : esc(pname(p))}</b><span>${esc(heroName(p.h))}</span></div></span></td>
        <td>${(() => { const sc = playerScore(m, p, raw, won); return sc ? `${gradeChip(sc)} <small class="muted">${sc.score}</small>` : '<span class="muted">—</span>'; })()}</td>
        <td>${p.lv}</td><td>${p.de}</td><td>${num(p.lh)}</td><td>${num(p.gpm)}</td><td>${num(p.nw)}</td>${cell(p, 0)}${cell(p, 1)}${cell(p, 3)}${cell(p, 4)}</tr>`).join('')}
      <tr class="total"><td>Команда</td><td></td><td></td><td>${deaths(m)}</td><td>${num(m.p.reduce((a, p) => a + p.lh, 0))}</td><td>${num(m.p.reduce((a, p) => a + p.gpm, 0))}</td><td>${num(m.p.reduce((a, p) => a + p.nw, 0))}</td><td>${t(0)}</td><td>${t(1)}</td><td>${t(3)}</td><td>${t(4)}</td></tr>
      </tbody></table></div>
      ${hasX ? '' : '<p class="note">Урон, урон по боссам, «Затанчено» и хил появятся, когда OpenDota разберёт запись этого матча. Запрос уже отправлен — загляните позже.</p>'}
      <h2 class="sec-title">Билды</h2><div class="builds">`;
    for (const p of m.p) {
      const ab = p.ab || [];
      html += `<article class="build">
        <div class="build-who"><a href="#/hero/${p.h}">${heroImg(p.h)}</a><b>${esc(pname(p))}</b><span>${esc(heroName(p.h))}, ${p.lv} уровень</span>
          <div class="mini"><span>Крипы <b>${num(p.lh)}</b></span><span>GPM <b>${num(p.gpm)}</b></span><span>Смерти <b>${p.de}</b></span><span>Ценность <b>${num(p.nw)}</b></span></div></div>
        <div class="build-body">
          <section><h3>Предметы в конце забега</h3><div class="inv">
            <div><div class="slots">${(p.it || []).map((i) => itemSlot(i)).join('')}</div><div class="cap">инвентарь</div></div>
            <div><div class="slots bp">${(p.bp || [0, 0, 0]).map((i) => itemSlot(i)).join('')}</div><div class="cap">рюкзак</div></div>
            ${p.nt && p.nt !== 12422 ? `<div>${itemSlot(p.nt, 'neutral')}<div class="cap">нейтральный</div></div>` : ''}
          </div></section>
          <section><h3>Прокачка способностей</h3>${ab.length ? `<div class="skills">${ab.map((a, i) => abilityIcon(a, i + 1)).join('')}</div>` : '<p class="mini-note">Нет данных о прокачке.</p>'}</section>
          ${affixHtml(p, m)}
          ${p.pl && p.pl.length ? `<section><h3>Порядок покупок</h3><div class="buys">${p.pl.map(([tm, key]) => `<div class="buy">${itemSlot(KEYIDX[key] || 0)}${fmtClock(tm)}</div>`).join('')}</div></section>` : ''}
        </div></article>`;
    }
    html += `</div></div>`;
    main.innerHTML = html;
    const ab = $('#addbtn');
    if (ab) ab.onclick = async () => {
      ab.disabled = true; ab.textContent = 'Добавляю…';
      const r = await fetch('api/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matchId: id }) }).then((x) => x.json()).catch(() => ({ ok: false, reason: 'Сервер не отвечает' }));
      $('#addres').textContent = r.reason; ab.remove();
      if (r.ok) await refreshData();
    };
  }

  // ================= ПРИМОЧКИ И РЕЛИКВИИ =================
  const AFX_WORDS = { AbilityCooldown: 'перезарядка', AbilityManaCost: 'расход маны', AbilityCastRange: 'дальность', AbilityChargeRestoreTime: 'восстановление зарядов',
    AbilityDuration: 'длительность', AbilityDamage: 'урон', damage: 'урон', radius: 'радиус', duration: 'длительность', speed: 'скорость', bonus: 'бонус', movement: 'передвижения',
    slow: 'замедление', slows: 'замедление', chance: 'шанс', additional: 'доп.', targets: 'цели', total: 'всего', strikes: 'ударов', num: 'число', mana: 'мана', regen: 'реген',
    restore: 'восстановление', stack: 'стаков', limit: 'лимит', per: 'за', second: 'сек', round: 'раунд', spell: 'заклинаний', amp: 'усиление', distance: 'дистанция',
    multiplier: 'множитель', barrier: 'барьер', launch: 'запуск', defense: 'защита', tree: 'деревья', scale: 'масштаб', heal: 'лечение', healing: 'лечение', armor: 'броня',
    attack: 'атака', range: 'дальность', cooldown: 'перезарядка', count: 'количество', charges: 'заряды', max: 'макс.', min: 'мин.', interval: 'интервал', width: 'ширина',
    stun: 'оглушение', health: 'здоровье', hp: 'здоровье', crit: 'крит', critical: 'крит', agility: 'ловкость', strength: 'сила', intellect: 'интеллект', all: 'все', stats: 'атрибуты',
    gold: 'золото', xp: 'опыт', reduction: 'снижение', increase: 'увеличение', revenants: 'призраков', souls: 'душ', units: 'существ', bounces: 'отскоков', jumps: 'прыжков', waves: 'волн', projectiles: 'снарядов', summons: 'призывов', wards: 'вардов', lifesteal: 'вампиризм', evasion: 'уклонение', magic: 'маг.', resistance: 'сопротивление', projectile: 'снаряда', count_: '', and: 'и', of: '', the: '' };
  const AFX_SPECIAL = { item_stat_bonus: 'Бонус к параметрам предмета', item_active_bonus: 'Усиление активной способности предмета', item_extra_charge: 'Дополнительный заряд предмета',
    support_adjacent: 'Усиливает соседние примочки', support_all: 'Усиливает все примочки' };
  let ABIL_KEYS = null;
  /** Разбор названия примочки: «gyrocopter_flak_cannon_additional_targets» → иконка способности + «Flak Cannon: доп. цели». */
  function affixInfo(key) {
    if (AFX_SPECIAL[key]) { const it = Object.values(ITEMS).find((x) => x.k === 'dark_carnival_affix_' + key); return { img: it && it.img, title: AFX_SPECIAL[key] }; }
    if (key.startsWith('event_npc_')) { const [npc, ...r] = key.slice(10).split('_'); return { img: null, title: `Награда ${npc[0].toUpperCase() + npc.slice(1)}: ${r.map((w) => AFX_WORDS[w] || w).join(' ')}` }; }
    if (!ABIL_KEYS) ABIL_KEYS = Object.values(ABILS).filter((a) => a.k && a.t !== 1).sort((a, b) => b.k.length - a.k.length);
    let base = null, rest = key;
    if (key.startsWith('relic_') || key.startsWith('support_ability_')) {
      const rk = key.replace('support_ability_', '');
      const it = Object.values(ITEMS).filter((x) => x.k && x.k.startsWith('dark_carnival_relic_')).sort((a, b) => b.k.length - a.k.length).find((x) => rk.startsWith(x.k.replace('dark_carnival_', '') + '_') || rk.startsWith(x.k.replace('dark_carnival_', '')));
      if (it) { base = { n: it.n, img: it.img }; rest = rk.slice(it.k.replace('dark_carnival_', '').length).replace(/^_/, ''); }
    }
    if (!base) { const a = ABIL_KEYS.find((x) => key.startsWith(x.k + '_') || key.replace('support_ability_', '').startsWith(x.k + '_')); if (a) { base = { n: a.n, img: a.img }; rest = key.replace('support_ability_', '').slice(a.k.length + 1); } }
    const parts = rest.split('_').filter(Boolean);
    const ab = parts.filter((w) => w.startsWith('Ability')).map((w) => AFX_WORDS[w] || w);
    const words = parts.filter((w) => !w.startsWith('Ability')).map((w) => (w in AFX_WORDS ? AFX_WORDS[w] : w)).filter(Boolean);
    const what = [ab.join(' и '), [...new Set(words)].join(' ')].filter(Boolean).join(', ');
    return { img: base && base.img, title: base ? `${base.n}${what ? ': ' + what : ''}` : key.replace(/_/g, ' ') };
  }
  function affixHtml(p, m) {
    let out = '';
    if (p.af && p.af.length) out += `<section><h3>Примочки</h3><div class="affx">${p.af.map(([k, lv]) => { const a = affixInfo(k); return `<span class="afx lv${Math.min(5, lv)}" title="${esc(a.title)}, уровень ${lv}">${a.img ? `<img src="${src(a.img)}" alt="" onerror="this.remove()">` : ''}<span>${esc(a.title)}</span><b>${lv}</b></span>`; }).join('')}</div></section>`;
    if (p.rl && p.rl.length) out += `<section><h3>Реликвии</h3><div class="affx">${p.rl.map((k) => { const it = Object.values(ITEMS).find((x) => x.k === 'dark_carnival_relic_' + k); return `<span class="afx relic">${it && it.img ? `<img src="${src(it.img)}" alt="" onerror="this.remove()">` : ''}<span>${esc(it ? it.n : k.replace(/_/g, ' '))}</span></span>`; }).join('')}</div></section>`;
    if (!out && m.rs && m.ax === undefined) out = '<section><h3>Примочки и реликвии</h3><p class="mini-note">Появятся, когда сборщик прочитает запись этого матча.</p></section>';
    return out;
  }

  // ================= ЛИЧНЫЙ КАБИНЕТ И РАНГ =================
  const ME_KEY = 'dc_me';
  const meGet = () => { try { return Number(localStorage.getItem(ME_KEY)) || 0; } catch { return 0; } };
  const meSet = (id) => { try { id ? localStorage.setItem(ME_KEY, String(id)) : localStorage.removeItem(ME_KEY); } catch { /* хранилище недоступно */ } };
  const PCACHE = new Map();
  const PROJ = ['hero_id', 'duration', 'radiant_win', 'player_slot', 'start_time', 'deaths', 'kills', 'assists', 'gold_per_min', 'xp_per_min', 'last_hits', 'hero_healing', 'level', 'item_0', 'item_1', 'item_2', 'item_3', 'item_4', 'item_5', 'item_neutral', 'heroes', 'leaver_status'];
  const STEAM64 = 76561197960265728n;

  /** Ссылка на профиль Steam / OpenDota / Dotabuff / STRATZ, SteamID64 или Friend ID → account_id. */
  function parseAccount(s) {
    s = String(s || '').trim();
    let m = s.match(/(7656119\d{10})/);
    if (m) return Number(BigInt(m[1]) - STEAM64);
    m = s.match(/(?:opendota\.com|dotabuff\.com|stratz\.com)\/players\/(\d+)/i);
    if (m) return Number(m[1]);
    m = s.match(/^\[?U:1:(\d+)\]?$/i);
    if (m) return Number(m[1]);
    if (/^\d{1,10}$/.test(s) && Number(s) > 0 && Number(s) < 4294967295) return Number(s);
    if (/steamcommunity\.com\/id\//i.test(s)) return 'vanity';
    return null;
  }

  function toRun(x, acc, dfMap) {
    const mates = x.heroes ? Object.values(x.heroes).filter((h) => h && h.hero_id) : [];
    const db = DATA.matches.find((m) => m.id === x.match_id);
    const df = (dfMap && dfMap[x.match_id]) || (db && db.df >= 1 ? db.df : undefined);
    const r = Object.assign(DC.odRun(x), {
      party: mates.length || 4,
      it: [x.item_0, x.item_1, x.item_2, x.item_3, x.item_4, x.item_5].map((v) => v | 0), nt: x.item_neutral | 0,
      mates: mates.map((h) => h.account_id).filter((a) => a && a !== acc && a !== 4294967295),
      df,
    });
    r.sc = DC.scoreRun(r, HS);
    r.mm = DC.mmrRun(r, HS);
    return r;
  }
  // известная сложность матчей (собирает сборщик) — нужна для MMR в кабинете
  let DIFF = null;
  const loadDiff = () => (DIFF = DIFF || getJSON('data/diff.json').catch(() => ({})));

  // последняя удачная загрузка игрока хранится в браузере: если OpenDota откажет, покажем её
  const cacheGet = (id) => { try { return JSON.parse(localStorage.getItem('dc_p_' + id) || 'null'); } catch { return null; } };
  const cacheSet = (id, v) => { try { localStorage.setItem('dc_p_' + id, JSON.stringify(v)); } catch { /* места нет — не страшно */ } };
  /** Запрос к OpenDota: при минутном лимите ждём и повторяем, дневной лимит сообщаем отдельно. */
  async function odFetch(url) {
    for (let i = 0; i < 3; i++) {
      const r = await fetch(url);
      if (r.ok) return r.json();
      if (r.status !== 429) throw new Error('OpenDota ответила ' + r.status);
      const t = await r.text().catch(() => '');
      if (/daily/i.test(t)) { const e = new Error('daily'); e.daily = true; throw e; }
      await new Promise((res) => setTimeout(res, 2500 * (i + 1)));
    }
    const e = new Error('busy'); e.busy = true; throw e;
  }
  async function loadPlayer(id, force) {
    if (!force && PCACHE.has(id)) return PCACHE.get(id);
    const q = PROJ.map((p) => 'project=' + p).join('&');
    let prof = null, list = null, stale = 0, why = null;
    try {
      [prof, list] = await Promise.all([
        odFetch(`${OD}/players/${id}`).catch((e) => { if (e.daily) throw e; return null; }),
        odFetch(`${OD}/players/${id}/matches?significant=0&game_mode=${DC.EVENT_GAME_MODE}&${q}`),
      ]);
      cacheSet(id, { at: Date.now(), prof, list });
    } catch (e) {
      const c = cacheGet(id);
      if (!c) throw e;
      prof = c.prof; list = c.list; stale = c.at; why = e;
    }
    const dfMap = await loadDiff();
    const runs = (Array.isArray(list) ? list : []).filter((x) => (x.start_time | 0) >= DC.MODE_START).map((x) => toRun(x, id, dfMap)).sort((a, b) => b.t - a.t);
    const P = { id, prof: prof && prof.profile, runs, at: Date.now(), stale, why };
    PCACHE.set(id, P);
    return P;
  }

  function emblem(tier, div, size) {
    const T = DC.RANK_TIERS[tier] || DC.RANK_TIERS[0];
    const pts = [];
    for (let i = 0; i < 24; i++) { const a = (Math.PI * 2 * i) / 24 - Math.PI / 2, rr = i % 2 ? 41 : 48; pts.push((50 + rr * Math.cos(a)).toFixed(1) + ',' + (50 + rr * Math.sin(a)).toFixed(1)); }
    const stars = Array.from({ length: Math.min(tier + 1, 8) }, (_, i) => { const a = Math.PI + (Math.PI * (i + 1)) / (Math.min(tier + 1, 8) + 1); return `<circle cx="${(50 + 30 * Math.cos(a)).toFixed(1)}" cy="${(50 - 30 * Math.sin(a)).toFixed(1)}" r="2.4" fill="${T.c}"/>`; }).join('');
    const roman = ['', 'I', 'II', 'III'][div] || '';
    return `<svg class="emblem" width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="${esc(T.n)}${roman ? ' ' + roman : ''}">
      <polygon points="${pts.join(' ')}" fill="${T.c}" opacity=".9"/><circle cx="50" cy="50" r="36" fill="#14181e" stroke="${T.c}" stroke-width="2"/>
      ${stars}<text x="50" y="${roman ? 60 : 63}" text-anchor="middle" font-family="Forum, serif" font-size="${roman ? 26 : 34}" fill="${T.c}">${roman || '★'}</text></svg>`;
  }
  const mmrTxt = (d) => (d == null ? '—' : (d > 0 ? '+' : '') + d);
  /** Маленький график MMR по забегам (от первого к последнему). */
  function mmrSpark(runs) {
    const pts = [DC.MMR_START];
    for (const r of [...runs].sort((a, b) => a.t - b.t)) { const d = DC.runMmr(r); if (d != null) pts.push(pts[pts.length - 1] + d); }
    if (pts.length < 3) return '';
    const lo = Math.min(...pts), hi = Math.max(...pts), W = 460, H = 54, sx = W / (pts.length - 1), sy = (H - 6) / Math.max(1, hi - lo);
    const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(i * sx).toFixed(1)},${(H - 3 - (v - lo) * sy).toFixed(1)}`).join('');
    return `<svg class="mmr-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="MMR по забегам: от ${pts[0]} до ${pts[pts.length - 1]}"><path d="${d}" fill="none" stroke="var(--tc)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const gradeChip = (sc) => (sc ? `<span class="gr gr-${sc.grade.k}" title="${sc.score} из 1000">${esc(sc.grade.n)}</span>` : '<span class="gr gr-n" title="Средние показатели этого героя ещё собираются">—</span>');
  const pctTxt = (p) => Math.round(p * 100) + '%';

  function achievements(runs) {
    const done = runs.filter((r) => r.completed);
    const byHero = {};
    for (const r of runs) byHero[r.h] = (byHero[r.h] || 0) + 1;
    const heroesDone = new Set(done.map((r) => r.h)).size;
    return [
      ['Первый выход', 'Пройти Балаган до конца', done.length > 0],
      ['Чистая работа', 'Пройти забег без единой смерти', done.some((r) => r.de === 0)],
      ['Под куполом', 'Пройти быстрее 25 минут', done.some((r) => r.d < 1500)],
      ['Любимец публики', 'Получить оценку «Овации»', runs.some((r) => r.sc && r.sc.grade.k === 's')],
      ['Многоликий', 'Пройти на 5 разных героях', heroesDone >= 5],
      ['Верный герой', 'Сыграть 15 забегов одним героем', Object.values(byHero).some((n) => n >= 15)],
      ['Марафонец', 'Сыграть 50 забегов', runs.length >= 50],
      ['Король кукол', 'Пройти на сложности «Король кукол» или выше', done.some((r) => r.df >= 5)],
    ];
  }

  function viewMeForm(main, msg) {
    main.innerHTML = `<div class="wrap page me-login">
      <h1 class="me-h1">Личный кабинет</h1>
      <p class="lead">Вставьте ссылку на свой профиль — сайт соберёт все ваши забеги Балагана безумия, посчитает ранг, лучших героев, любимые предметы и разберёт сильные стороны.</p>
      <form id="meform" class="me-form"><input class="inp" id="meinp" autocomplete="off" placeholder="steamcommunity.com/profiles/7656119…, ссылка OpenDota или Friend ID">
        <button type="submit" class="btn">Открыть кабинет</button></form>
      ${msg ? `<p class="me-err">${msg}</p>` : ''}
      <div class="me-help"><b>Что подойдёт</b>
        <p>Ссылка на профиль Steam с цифрами (…/profiles/7656119…), ссылка на профиль OpenDota, Dotabuff или STRATZ, либо Friend ID — число из профиля Dota 2 (под аватаркой).</p>
        <p>Короткая ссылка вида …/id/ник не подойдёт: её может расшифровать только сервер Steam. Откройте профиль Steam, нажмите правой кнопкой и скопируйте адрес страницы — или возьмите Friend ID.</p>
        <p>В Dota 2 должна быть включена настройка «Общедоступная история матчей», иначе OpenDota не видит ваши игры.</p>
        <p><a href="#/rank">Как считается ранг</a></p></div></div>`;
    $('#meform').onsubmit = (e) => {
      e.preventDefault();
      const a = parseAccount($('#meinp').value);
      if (a === 'vanity') return viewMeForm(main, 'Это короткая ссылка Steam — по ней нельзя узнать номер аккаунта без сервера. Вставьте ссылку с цифрами или Friend ID.');
      if (!a) return viewMeForm(main, 'Не получилось распознать профиль. Проверьте ссылку или вставьте Friend ID.');
      meSet(a); go('#/p/' + a);
    };
  }

  async function viewPlayer(main, id) {
    main.innerHTML = `<div class="wrap page"><p class="muted">Собираю забеги игрока ${id}…</p></div>`;
    let P;
    try { P = await loadPlayer(id); } catch (e) {
      main.innerHTML = `<div class="wrap page"><div class="empty">${odErrText(e)}</div></div>`;
      return;
    }
    const mine = meGet() === id;
    const name = (P.prof && P.prof.personaname) || DATA.names[id] || 'Игрок ' + id;
    const runs = P.runs, done = runs.filter((r) => r.completed), fast = done.filter((r) => r.d <= DC.MAX_DURATION);
    const R = DC.rating(runs);
    const scored = runs.filter((r) => r.sc);
    const noBase = runs.length && !scored.length;

    const head = `<div class="me-head">
      ${P.prof && P.prof.avatarfull ? `<img class="ava" src="${esc(P.prof.avatarfull)}" alt="">` : '<div class="ava"></div>'}
      <div><h1>${esc(name)}</h1><div class="ext"><a href="https://www.opendota.com/players/${id}" target="_blank" rel="noopener">OpenDota</a><a href="https://stratz.com/players/${id}" target="_blank" rel="noopener">STRATZ</a><a href="https://steamcommunity.com/profiles/${(BigInt(id) + STEAM64).toString()}" target="_blank" rel="noopener">Steam</a></div></div>
      <div class="me-act">${mine ? `<button class="btn ghost" id="melogout">Сменить профиль</button>` : `<button class="btn ghost" id="meset">Это мой профиль</button>`}<button class="btn ghost" id="merefresh">Обновить</button></div></div>`;

    if (!runs.length) {
      main.innerHTML = `<div class="wrap page">${head}<div class="empty"><b>Забегов Балагана не найдено</b>OpenDota не видит игр этого профиля в режиме. Если вы играли — проверьте, что в настройках Dota 2 включена «Общедоступная история матчей», и обновите страницу через несколько минут.</div></div>`;
      bindMe(id);
      return;
    }

    // ранг и место в таблице лидеров
    const lb = await loadLB();
    const place = lb.pos.get(id);
    const emb = (html) => `<div class="emb-wrap">${html}${place ? `<a class="lbpos" href="#/top?find=${id}" title="Место в таблице лидеров">#${place}</a>` : ''}</div>`;
    const lbLine = place ? `<p class="lbline">Место <b>#${place}</b> в <a href="#/top?find=${id}">таблице лидеров</a></p>` : lb.cutoff ? `<p class="mini-note">В <a href="#/top">таблицу лидеров</a> (топ-1000) попадают игроки с MMR от ${num(lb.cutoff)}.</p>` : '';
    let rank;
    if (noBase) rank = `<div class="rankcard"><div><h2>Ранг Балагана</h2><p class="muted">Средние показатели героев ещё собираются — ранг откроется после ближайшего обновления данных (обычно в течение часа).</p></div></div>`;
    else if (R.calib != null) rank = `<div class="rankcard">${emblem(0, 0, 112)}<div><h2>Калибровка: ${R.calib} из ${R.need}</h2><p class="muted">MMR и ранг появятся после ${R.need} учтённых забегов. Сейчас набрано ${num(R.r)} MMR.</p></div></div>`;
    else rank = `<div class="rankcard" style="--tc:${R.color}">${emb(emblem(R.tier, R.div, 128))}
        <div class="rk-main"><span class="rk-lbl">Ранг Балагана</span><h2>${esc(R.name)}${R.div ? ' ' + ['', 'I', 'II', 'III'][R.div] : ''}</h2>
          <div class="rk-num"><b>${num(R.r)}</b> MMR</div>
          ${R.next ? `<div class="rk-bar"><i style="width:${Math.round(R.prog * 100)}%"></i></div><p class="muted">До ранга «${esc(R.nextName)}» — ${num(R.next - R.r)} MMR.</p>` : '<p class="muted">Высший ранг режима — дальше MMR растёт без предела.</p>'}
          ${mmrSpark(runs)}
          ${lbLine}<p class="mini-note">Победа: сложность + скорость + лучший показатель на герое. Поражение −40. Учтено забегов: ${R.n}. <a href="#/rank">Как считается</a></p></div></div>`;

    const best = done.length ? Math.min(...done.map((r) => r.d)) : 0;
    const avgSc = scored.length ? Math.round(scored.reduce((a, r) => a + r.sc.score, 0) / scored.length) : 0;
    const ledger = `<div class="ledger me-ledger">
      <div><b>${num(runs.length)}</b><span>забегов</span></div>
      <div><b>${num(done.length)}</b><span>пройдено (${pct(done.length, runs.length)})</span></div>
      <div><b>${num(fast.length)}</b><span>за 40 минут</span></div>
      <div><b>${best ? DC.fmtTime(best) : '—'}</b><span>лучшее время</span></div>
      <div><b>${num(done.filter((r) => r.de === 0).length)}</b><span>без смертей</span></div>
      ${avgSc ? `<div><b>${avgSc}</b><span>средняя оценка</span></div>` : ''}</div>`;

    // разбор сильных сторон
    let skills = '';
    if (scored.length) {
      const rows = DC.RANK_METRICS.map((M) => {
        const ps = scored.map((r) => r.sc.parts[M.k]).filter((x) => x != null);
        if (!ps.length) return '';
        const p = ps.reduce((a, b) => a + b, 0) / ps.length;
        const verdict = p >= 0.65 ? 'сильная сторона' : p <= 0.4 ? 'есть что подтянуть' : 'на уровне';
        return `<div class="skillrow"><span class="sk-n">${esc(M.t)}</span><div class="sk-bar"><i style="width:${Math.round(p * 100)}%"></i><em style="left:50%"></em></div><span class="sk-v">лучше, чем у ${pctTxt(p)} <small>${verdict}</small></span></div>`;
      }).join('');
      const sp = scored.filter((r) => r.sc.speed != null).map((r) => r.sc.speed);
      const speedRow = sp.length ? (() => { const p = sp.reduce((a, b) => a + b, 0) / sp.length; return `<div class="skillrow"><span class="sk-n">Скорость</span><div class="sk-bar"><i style="width:${Math.round(p * 100)}%"></i><em style="left:50%"></em></div><span class="sk-v">быстрее, чем ${pctTxt(p)} прохождений <small>${p >= 0.65 ? 'сильная сторона' : p <= 0.4 ? 'есть что подтянуть' : 'на уровне'}</small></span></div>`; })() : '';
      skills = `<h2 class="sec-title">Разбор игры</h2><p class="muted" style="margin-top:-6px">Сравнение с игроками на тех же героях в пройденных забегах. Черта посередине — средний игрок.</p><div class="skills-box">${rows}${speedRow}</div>`;
    }

    // лучшие забеги
    const top = [...runs].sort((a, b) => (b.sc ? b.sc.score : -1) - (a.sc ? a.sc.score : -1) || b.completed - a.completed || a.d - b.d).slice(0, 6);
    const bestRuns = `<h2 class="sec-title">Лучшие забеги</h2><div class="runcards">${top.map((r) => `<a class="runcard" href="#/match/${r.id}">${heroImg(r.h)}<div><b>${esc(heroName(r.h))}</b><span>${r.completed ? 'пройден за ' + DC.fmtTime(r.d) : 'не пройден'}${r.df ? ', ' + DC.diffName(r.df) : ''}</span><span>${dateOf(r.t)}</span></div><div class="rc-sc">${gradeChip(r.sc)}${r.sc ? `<small title="${esc(DC.mmrWhy(r.mm))}">${mmrTxt(DC.runMmr(r))} MMR</small>` : ''}</div></a>`).join('')}</div>`;

    // герои
    const hs = {};
    for (const r of runs) {
      const x = hs[r.h] || (hs[r.h] = { h: r.h, g: 0, w: 0, sc: [], best: 0, lhm: 0 });
      x.g++; if (r.completed) { x.w++; if (!x.best || r.d < x.best) x.best = r.d; }
      if (r.sc) x.sc.push(r.sc.score);
      x.lhm += r.lh / Math.max(1, r.d / 60);
    }
    const hl = Object.values(hs).map((x) => ({ ...x, avg: x.sc.length ? x.sc.reduce((a, b) => a + b, 0) / x.sc.length : -1 })).sort((a, b) => b.avg - a.avg || b.g - a.g);
    const heroesTbl = `<h2 class="sec-title">Герои</h2><div class="scroll"><table class="tbl"><thead><tr><th>Герой</th><th>Забегов</th><th>Пройдено</th><th>Средняя оценка</th><th>Лучшее время</th><th>Крипов в минуту</th></tr></thead><tbody>
      ${hl.map((x) => `<tr><td><a class="solo" href="#/hero/${x.h}" style="text-decoration:none;color:inherit">${heroImg(x.h)}<div><b>${esc(heroName(x.h))}</b></div></a></td><td>${x.g}</td><td>${x.w} (${pct(x.w, x.g)})</td><td>${x.avg >= 0 ? `${gradeChip({ score: Math.round(x.avg), grade: DC.gradeOf(x.avg) })} ${Math.round(x.avg)}` : '—'}</td><td>${x.best ? DC.fmtTime(x.best) : '—'}</td><td>${(x.lhm / x.g).toFixed(1)}</td></tr>`).join('')}
      </tbody></table></div>`;

    // любимые предметы
    const ic = {};
    for (const r of runs) for (const it of new Set(r.it)) if (it && !DC.JUNK_ITEMS.has(it)) ic[it] = (ic[it] || 0) + 1;
    const fav = Object.entries(ic).sort((a, b) => b[1] - a[1]).slice(0, 18);
    const items = fav.length ? `<h2 class="sec-title">Любимые предметы</h2><p class="muted" style="margin-top:-6px">Чаще всего в инвентаре к концу забега.</p><div class="favitems">${fav.map(([id, n]) => `<div class="fi">${itemSlot(Number(id))}<span>${pct(n, runs.length)}</span></div>`).join('')}</div>` : '';

    // напарники
    const mc = {};
    for (const r of runs) for (const a of r.mates) mc[a] = (mc[a] || 0) + 1;
    const mates = Object.entries(mc).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const matesHtml = mates.length ? `<h2 class="sec-title">С кем вы играете</h2><div class="mates-row">${mates.map(([a, n]) => `<a class="mate-chip" href="#/p/${a}" data-acc="${a}"><b>${esc(DATA.names[a] || 'Игрок ' + a)}</b><span>${n} ${n % 10 === 1 && n % 100 !== 11 ? 'забег' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'забега' : 'забегов'} вместе</span></a>`).join('')}</div>` : '';

    // достижения
    const ach = achievements(runs);
    const achHtml = `<h2 class="sec-title">Достижения</h2><div class="achv">${ach.map(([n, d, ok]) => `<div class="ac ${ok ? 'ok' : ''}"><b>${esc(n)}</b><span>${esc(d)}</span></div>`).join('')}</div>`;

    // места в рекордах
    const inRec = DATA.matches.filter((m) => m.p.some((p) => p.a === id));
    let recHtml = '';
    if (inRec.length) {
      const badges = [], offTop = [];
      for (const c of DC.CATEGORIES) for (const m of inRec) {
        const rk = DC.rankOf(c, DATA.matches, m, id);
        if (!rk) continue;
        if (rk.rank && rk.rank <= DC.TOP) badges.push(`<a class="badge ${rk.rank <= 3 ? 'gold' : ''}" href="#/match/${m.id}"><b>${rk.rank}</b>${esc(c.title)}</a>`);
        else if (rk.hidden && rk.hidden.place <= DC.TOP) offTop.push(`<li><a href="#/match/${m.id}">Забег ${dateOf(m.t)}</a>: ${hiddenWhy(c, rk)}</li>`);
      }
      if (badges.length) recHtml = `<h2 class="sec-title">Места в рекордах</h2><div class="badges">${badges.slice(0, 30).join('')}</div>`;
      if (offTop.length) recHtml += `<h2 class="sec-title">Рекорды вне таблиц</h2><p class="mini-note">${ONE_PLACE_NOTE}</p><ul class="offtop">${offTop.slice(0, 20).join('')}</ul>`;
    }

    // все забеги
    const listRows = (arr) => arr.map((r) => `<tr class="clk" data-href="#/match/${r.id}"><td>${dateOf(r.t)}</td><td><span class="solo">${heroImg(r.h)}<div><b>${esc(heroName(r.h))}</b><span>${partyLbl(r.party)}</span></div></span></td><td class="${r.completed ? 'ok' : 'bad'}">${r.completed ? 'пройден' : r.won ? 'досрочно' : 'не пройден'}</td><td>${DC.fmtTime(r.d)}</td><td>${r.de}</td><td>${num(r.lh)}</td><td>${gradeChip(r.sc)}${r.sc ? ` <small class="muted">${r.sc.score}</small>` : ''}</td><td class="${DC.runMmr(r) > 0 ? 'ok' : DC.runMmr(r) < 0 ? 'bad' : ''}" title="${esc(DC.mmrWhy(r.mm))}">${mmrTxt(DC.runMmr(r))}</td></tr>`).join('');
    const allRuns = `<h2 class="sec-title">Все забеги</h2><div class="scroll"><table class="tbl runs"><thead><tr><th>Дата</th><th>Герой</th><th>Итог</th><th>Время</th><th>Смерти</th><th>Крипы</th><th>Оценка</th><th>MMR</th></tr></thead><tbody id="runbody">${listRows(runs.slice(0, 25))}</tbody></table></div>${runs.length > 25 ? `<p><button class="btn ghost" id="morebtn">Показать все ${runs.length}</button></p>` : ''}`;

    main.innerHTML = `<div class="wrap page">${head}${rank}${ledger}${skills}${bestRuns}${heroesTbl}${items}${matesHtml}${recHtml}${achHtml}${allRuns}
      <p class="note">Данные об играх — OpenDota. Сложность видна только у забегов из базы рекордов, остальным в оценке засчитывается средняя.</p></div>`;
    if (P.stale) main.querySelector('.page').insertAdjacentHTML('afterbegin', `<p class="note" style="margin:0 0 18px">${P.why && P.why.daily ? 'OpenDota на сегодня исчерпала лимит запросов для вашего интернета (обнулится в 03:00 по Москве)' : 'OpenDota сейчас не отвечает'} — показаны данные, сохранённые ${dateOf(Math.floor(P.stale / 1000))}.</p>`);
    bindMe(id);
    main.querySelectorAll('tr.clk').forEach((tr) => (tr.onclick = () => go(tr.dataset.href)));
    if ($('#morebtn')) $('#morebtn').onclick = () => { $('#runbody').innerHTML = listRows(runs); $('#morebtn').remove(); main.querySelectorAll('tr.clk').forEach((tr) => (tr.onclick = () => go(tr.dataset.href))); };
    // ники напарников подтягиваем после отрисовки
    for (const [a] of mates.slice(0, 4)) {
      if (DATA.names[a] || P.stale) continue;
      fetch(`${OD}/players/${a}`).then((r) => (r.ok ? r.json() : null)).then((j) => { const n = j && j.profile && j.profile.personaname; if (n) { DATA.names[a] = n; const el = main.querySelector(`[data-acc="${a}"] b`); if (el) el.textContent = n; } }).catch(() => {});
    }
  }
  function odErrText(e) {
    if (e.daily) return '<b>OpenDota на сегодня перестала отвечать вашему интернету</b>У бесплатной OpenDota есть дневной лимит запросов на один интернет-адрес, и сегодня он исчерпан. Обычно его съедают другие программы, которые ходят в OpenDota с этого же интернета. Лимит обнулится в 03:00 по Москве — тогда кабинет снова откроется.';
    if (e.busy) return '<b>OpenDota сейчас перегружена</b>Обновите страницу через минуту.';
    return `<b>Не удалось загрузить игры</b>${esc(e.message)}. Попробуйте обновить страницу через минуту.`;
  }
  function bindMe(id) {
    if ($('#melogout')) $('#melogout').onclick = () => { meSet(0); go('#/me'); };
    if ($('#meset')) $('#meset').onclick = () => { meSet(id); render(); };
    if ($('#merefresh')) $('#merefresh').onclick = async () => { PCACHE.delete(id); render(); };
  }

  // ---------- таблица лидеров ----------
  let LB = null, LBat = 0;
  async function loadLB() {
    if (LB && Date.now() - LBat < 300_000) return LB;
    try { LB = await getJSON('data/leaderboard.json'); } catch { LB = LB || { rows: [], names: {}, av: {} }; }
    LB.rows = LB.rows || []; LB.names = LB.names || {}; LB.av = LB.av || {};
    LB.pos = new Map(LB.rows.map((r, i) => [r[0], i + 1]));
    LBat = Date.now();
    return LB;
  }
  async function viewTop(main, q) {
    main.innerHTML = '<div class="wrap page"><p class="muted">Загружаю таблицу лидеров…</p></div>';
    const lb = await loadLB();
    const rows = lb.rows, me = meGet(), per = 100;
    const find = Number(q.get('find')) || 0;
    let page = Math.max(1, Number(q.get('page')) || 1);
    if (find && lb.pos.get(find)) page = Math.ceil(lb.pos.get(find) / per);
    const pages = Math.max(1, Math.ceil(rows.length / per));
    page = Math.min(page, pages);
    const nm = (a) => lb.names[a] || DATA.names[a] || 'Игрок ' + a;
    const ava = (a) => (lb.av[a] ? `<img class="lb-ava" loading="lazy" src="https://avatars.steamstatic.com/${lb.av[a]}_medium.jpg" alt="">` : '<span class="lb-ava"></span>');
    const rowHtml = (r, i) => {
      const [a, R, n, c, bt, mid, bh, bd] = r, T = DC.tierOf(R);
      return `<tr class="clk ${a === find || a === me ? 'me' : ''}" data-href="#/p/${a}">
        <td class="lb-place">${i + 1}</td>
        <td><span class="lb-who">${ava(a)}<b>${esc(nm(a))}</b></span></td>
        <td><span class="lb-rank">${emblem(T.tier, T.div, 34)}<span>${esc(T.name)}${T.div ? ' ' + ['', 'I', 'II', 'III'][T.div] : ''}</span></span></td>
        <td><b>${num(R)}</b></td><td>${n}</td><td>${c ? DC.fmtTime(bt) : '—'}</td>
        <td>${mid ? `<a class="lb-best" href="#/match/${mid}" title="Лучший забег">${heroImg(bh)}<span>${DC.fmtTime(bd)}</span></a>` : '—'}</td></tr>`;
    };
    const head = `<h1 class="me-h1">Таблица лидеров</h1>
      <p class="lead">Топ-${num(1000)} игроков сайта по MMR Балагана — у кого больше всех, тот первый. MMR считается от ${num(DC.MMR_START)} по всем играм события, точно так же, как в личном кабинете, и у него нет верхнего предела.</p>
      <div class="ledger me-ledger"><div><b>${num(lb.rated || 0)}</b><span>игроков с MMR</span></div>
        <div><b>${lb.cutoff ? num(lb.cutoff) : '—'}</b><span>MMR для входа в топ-1000</span></div>
        <div><b>${lb.generatedAt ? dateOf(lb.generatedAt) : '—'}</b><span>обновлено</span></div></div>
      <p class="mini-note">Таблица пополняется: сайт пересчитывает игроков по полной истории партиями, начиная с самых сильных, — уже проверено ${num(lb.checked || 0)}. Свой MMR можно увидеть сразу в <a href="#/me">личном кабинете</a>.</p>
      <div class="lb-tools"><input class="inp" id="lbfind" placeholder="Найти игрока в таблице по нику">
        ${me ? (lb.pos.get(me) ? `<a class="btn ghost" href="#/top?find=${me}">Моё место: #${lb.pos.get(me)}</a>` : '<span class="muted">Вас пока нет в топ-1000</span>') : '<a class="btn ghost" href="#/me">Войти в кабинет</a>'}</div>`;
    if (!rows.length) {
      main.innerHTML = `<div class="wrap page">${head}<div class="empty"><b>Таблица заполняется</b>Сборщик оценивает забеги всех игроков по мере просмотра матчей. Первые игроки появятся после ближайшего обновления данных.</div></div>`;
      return;
    }
    const table = (list) => `<div class="scroll"><table class="tbl runs lb"><thead><tr><th>#</th><th>Игрок</th><th>Ранг</th><th>MMR</th><th>Забегов</th><th>Лучшее время</th><th>Лучший забег</th></tr></thead><tbody>${list}</tbody></table></div>`;
    const pager = pages > 1 ? `<div class="lb-pages">${Array.from({ length: pages }, (_, i) => `<a class="${i + 1 === page ? 'on' : ''}" href="#/top?page=${i + 1}">${i * per + 1}–${Math.min(rows.length, (i + 1) * per)}</a>`).join('')}</div>` : '';
    main.innerHTML = `<div class="wrap page">${head}<div id="lbbody">${table(rows.slice((page - 1) * per, page * per).map((r, k) => rowHtml(r, (page - 1) * per + k)).join(''))}${pager}</div>
      <p class="note">MMR игроков из топа пересчитывается после новых игр и не реже чем раз в 12 часов, таблица обновляется примерно раз в 25 минут. В кабинете MMR всегда свежий, поэтому между пересчётами он может быть чуть выше или ниже, чем в таблице.</p></div>`;
    const bind = () => main.querySelectorAll('tr.clk').forEach((tr) => (tr.onclick = (e) => { if (!e.target.closest('a')) go(tr.dataset.href); }));
    bind();
    if (find) { const tr = main.querySelector('tr.me'); if (tr) tr.scrollIntoView({ block: 'center' }); }
    $('#lbfind').oninput = (e) => {
      const t = e.target.value.trim().toLowerCase();
      $('#lbbody').innerHTML = t
        ? table(rows.map((r, i) => [r, i]).filter(([r]) => nm(r[0]).toLowerCase().includes(t)).slice(0, 200).map(([r, i]) => rowHtml(r, i)).join('') || '<tr><td colspan="7" class="muted">Никого не нашлось</td></tr>')
        : table(rows.slice((page - 1) * per, page * per).map((r, k) => rowHtml(r, (page - 1) * per + k)).join('')) + pager;
      bind();
    };
  }

  function viewRankInfo(main) {
    const tiers = DC.RANK_TIERS.map((t, i) => `<div class="tierrow">${emblem(i, i + 1 < DC.RANK_TIERS.length ? 2 : 0, 56)}<div><b>${esc(t.n)}</b><span>${i + 1 < DC.RANK_TIERS.length ? `${num(t.r)}–${num(DC.RANK_TIERS[i + 1].r - 1)} MMR` : `от ${num(t.r)} MMR, без предела`}</span></div></div>`).join('');
    const grades = DC.GRADES.map((g, i) => `<div class="gradeinfo">${gradeChip({ score: g.s, grade: g })}<span>${i ? `${g.s}–${DC.GRADES[i - 1].s - 1}` : `${g.s}–1000`}</span></div>`).join('');
    const diffs = DC.DIFFS.map(([v, n]) => `${esc(n)} +${DC.mmrDiffPts(v)}`).join(', ');
    const fast = DC.MMR_FAST / 60;
    main.innerHTML = `<div class="wrap page rankinfo"><a class="back" href="#/me">‹ В кабинет</a>
      <h1 class="me-h1">Как считается MMR Балагана</h1>
      <p class="lead">Все начинают с ${num(DC.MMR_START)} MMR, дальше он считается по всем вашим играм события. Верхнего предела нет: у кого больше всех — тот первый в <a href="#/top">таблице лидеров</a>.</p>
      <h2 class="sec-title">За победу</h2>
      <div class="formula">
        <div><b>Сложность</b><p>${diffs}. Пока сложность матча неизвестна, победа считается как Шут (+${DC.mmrDiffPts(0)}); когда сайт её узнает, MMR поправится сам.</p></div>
        <div><b>Скорость</b><p>+${DC.MMR_FAST_PER_MIN} за каждую минуту быстрее ${fast}:00. Прохождение за 23:00 даёт +${DC.MMR_FAST_PER_MIN * (fast - 23)}, за 20:00 — +${DC.MMR_FAST_PER_MIN * (fast - 20)}.</p></div>
        <div><b>Лучший показатель</b><p>Ваша игра сравнивается со средним по <em>тому же герою</em>: крипы, золото и опыт в минуту, лечение в минуту. За каждые +50% к среднему — +10, но не больше +${DC.MMR_STAT_MAX}. Засчитывается только один, самый сильный показатель, а лечение — вдвое меньше (до +${DC.MMR_STAT_MAX / 2}).</p></div>
      </div>
      <p>Пример: победа на Шуте за 23:00, крипов вдвое больше среднего на этом герое — +20 за сложность, +${DC.MMR_FAST_PER_MIN * (fast - 23)} за скорость и +20 за крипы, всего +${20 + DC.MMR_FAST_PER_MIN * (fast - 23) + 20} MMR.</p>
      <h2 class="sec-title">За поражение</h2>
      <p>−${Math.abs(DC.MMR_LOSS)} MMR. Забеги короче 5 минут (вылеты и перезапуски) не считаются вовсе.</p>
      <h2 class="sec-title">Ранги</h2>
      <p>Первые ${DC.MMR_CALIB} забегов — калибровка, после неё открывается ранг. Внутри каждого ранга три ступени — I, II и III.</p>
      <div class="tiers">${tiers}</div>
      <h2 class="sec-title">Оценка забега</h2>
      <p>Отдельно от MMR каждый забег получает оценку от 0 до 1000 — она показывает, насколько хорошо вы сыграли, и на MMR не влияет. Оценка складывается из вклада по сравнению со средним на герое (55%: крипы, смерти, золото, лечение, опыт), результата и скорости (30%) и чистоты игры — без смертей и на высокой сложности (15%).</p>
      <div class="grades">${grades}</div></div>`;
  }

  // ================= ГЕРОИ =================
  function heroRow(h) {
    const od = HS.od && HS.od[h], a = HS.heroes[h];
    const games = od ? od[0] : a ? a.g : 0, wins = od ? od[1] : a ? a.w : 0;
    let key = null;
    if (a && a.ab) { const e = Object.entries(a.ab).sort((x, y) => y[1][0] - x[1][0])[0]; if (e) key = { id: Number(e[0]), share: e[1][0] / a.g }; }
    return { h, games, wins, rate: games ? wins / games : 0, avg: a && a.w ? a.d / a.w : 0, key };
  }
  function viewHeroes(main, q) {
    const sort = q.get('sort') || 'games';
    const rows = roster().map(heroRow);
    const allGames = rows.reduce((s, r) => s + r.games, 0);
    rows.forEach((r) => (r.pick = allGames ? r.games / allGames : 0));
    const keyf = { games: (r) => -r.games, rate: (r) => -r.rate, avg: (r) => (r.avg || 1e9), name: (r) => heroName(r.h) };
    rows.sort((a, b) => { const ka = keyf[sort](a), kb = keyf[sort](b); return ka < kb ? -1 : ka > kb ? 1 : 0; });
    const maxRate = Math.max(...rows.map((r) => r.rate), 0.01);
    const th = (k, t) => `<th><button data-sort="${k}" class="${sort === k ? 'on' : ''}">${t}</button></th>`;
    main.innerHTML = `<div class="wrap page"><div class="heroes-head"><h1>Герои режима</h1>
      <p>Все герои, доступные в Балагане безумия. Проходимость — доля забегов, пройденных до конца. Сыгранные забеги и проходимость — по всем матчам режима из OpenDota; ключевая способность и среднее время — по матчам, которые проверил сборщик.</p></div>
      ${rows.length ? `<div class="scroll"><table class="tbl htable"><thead><tr>${th('name', 'Герой')}${th('games', 'Забегов')}<th>Доля пиков</th>${th('rate', 'Проходимость')}${th('avg', 'Среднее время победы')}<th>Чаще всего качают</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-h="${r.h}"><td><div class="solo">${heroImg(r.h)}<div><b>${esc(heroName(r.h))}</b></div></div></td>
        <td>${num(r.games)}</td><td>${pct(r.pick, 1, 1)}</td>
        <td><span class="meter"><i style="width:${Math.round((r.rate / maxRate) * 90)}px"></i>${pct(r.rate, 1, 1)}</span></td>
        <td>${r.avg ? DC.fmtTime(r.avg) : '—'}</td>
        <td>${r.key && ABILS[r.key.id] ? `<span class="keyab">${ABILS[r.key.id].img ? `<img src="${src(ABILS[r.key.id].img)}" alt="" onerror="this.remove()">` : ''}${esc(ABILS[r.key.id].n)} <span class="muted">${pct(r.key.share, 1)}</span></span>` : '—'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><b>Статистика героев собирается</b>Она появится после первых минут работы сборщика.</div>'}</div>`;
    main.querySelector('thead') && (main.querySelector('thead').onclick = (e) => { const b = e.target.closest('[data-sort]'); if (b) go('#/heroes?sort=' + b.dataset.sort); });
    main.querySelector('tbody') && (main.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('[data-h]'); if (tr) go('#/hero/' + tr.dataset.h); });
  }

  function viewHero(main, h) {
    const r = heroRow(h), a = HS.heroes[h] || { g: 0, w: 0, it: {}, ab: {}, fv: {}, pr: {} };
    const ros = roster();
    const allGames = ros.reduce((s, x) => s + heroRow(x).games, 0);
    // предметы
    const items = Object.entries(a.it || {}).map(([id, [g, w]]) => ({ id: Number(id), g, w })).filter((x) => x.w > 0)
      .sort((x, y) => y.w - x.w).slice(0, 24);
    const abil = Object.entries(a.ab || {}).map(([id, [g, w]]) => ({ id: Number(id), g, w })).sort((x, y) => y.g - x.g).slice(0, 6);
    const fv = Object.entries(a.fv || {}).map(([v, [g, w]]) => ({ v: Number(v), g, w })).filter((x) => x.g / Math.max(a.g, 1) >= 0.03);
    const mates = Object.entries(a.pr || {}).map(([id, [g, w]]) => ({ h: Number(id), g, w })).filter((x) => x.g >= 30 && H[x.h])
      .sort((x, y) => y.w / y.g - x.w / x.g).slice(0, 9);
    const recCats = ['p_damage', 'p_lh', 'p_gpm', 'p_tank'].map((id) => DC.CAT_BY_ID[id]);

    main.innerHTML = `<div class="wrap page"><a class="back" href="#/heroes">‹ Все герои</a>
      <div class="hero-head">${H[h] ? `<img class="portrait" src="${CDN}${H[h].img}" alt="${esc(heroName(h))}">` : ''}
        <div><h1>${esc(heroName(h))}</h1>
          <div class="hstats"><div><b>${num(r.games)}</b><span>забегов сыграно</span></div><div><b>${pct(r.rate, 1, 1)}</b><span>проходимость</span></div>
          <div><b>${pct(r.games, allGames, 1)}</b><span>доля пиков</span></div><div><b>${r.avg ? DC.fmtTime(r.avg) : '—'}</b><span>среднее время победы</span></div></div>
          <p class="muted" style="margin:12px 0 0">Предметы, способности и напарники — по ${num(a.g)} забегам героя, которые проверил сборщик.</p></div></div>
      <div class="two">
        <section><h2 class="sec-title">Что собирают в победных забегах</h2>
          ${items.length ? `<div class="ilist">${items.map((x) => `<div class="irow">${itemSlot(x.id)}<div class="nm">${esc((ITEMS[x.id] || {}).n || 'Предмет ' + x.id)}${(ITEMS[x.id] || {}).ev ? '<small>предмет Тёмного карнавала</small>' : ''}</div>
            <div><div class="pct">${pct(x.w, a.w)}</div><div class="bar"><i style="width:${Math.round((x.w / Math.max(a.w, 1)) * 100)}%"></i></div></div>
            <div class="wr">проходимость<br><b>${pct(x.w, x.g)}</b></div></div>`).join('')}</div>
            <p class="mini-note">Процент — в скольких победных забегах героя предмет был в инвентаре или рюкзаке в конце.</p>` : '<div class="empty"><b>Пока мало данных</b>Предметы появятся, когда сборщик проверит забеги этого героя.</div>'}
        </section>
        <section><h2 class="sec-title">Ключевая способность</h2>
          ${abil.length ? `<div class="ilist">${abil.map((x) => { const ab = ABILS[x.id] || { n: 'Способность ' + x.id }; return `<div class="irow ab"><div class="slot">${ab.img ? `<img src="${src(ab.img)}" alt="?" onerror="__noph(this)">` : '<div class="ph">?</div>'}</div><div class="nm">${esc(ab.n)}<small>вложено больше всего очков</small></div>
            <div><div class="pct">${pct(x.g, a.g)}</div><div class="bar"><i style="width:${Math.round((x.g / Math.max(a.g, 1)) * 100)}%"></i></div></div><div class="wr">проходимость<br><b>${pct(x.w, x.g)}</b></div></div>`; }).join('')}</div>` : '<p class="mini-note">Пока нет данных о прокачке.</p>'}
          <h2 class="sec-title">Аспекты</h2>
          ${fv.length > 1 ? `<div class="ilist">${fv.map((x) => `<div class="irow"><div class="slot"><div class="ph">${x.v}</div></div><div class="nm">Аспект ${x.v}</div><div class="pct">${pct(x.g, a.g)}</div><div class="wr">проходимость<br><b>${pct(x.w, x.g)}</b></div></div>`).join('')}</div>`
            : '<p class="mini-note">В Балагане безумия у героев нет аспектов: Valve присылает для всех забегов один и тот же вариант героя. Роль аспекта здесь играет ключевая способность — она показана выше.</p>'}
          <h2 class="sec-title">С кем проходят чаще</h2>
          ${mates.length ? `<div class="mates">${mates.map((x) => `<a class="mate" href="#/hero/${x.h}">${heroImg(x.h)}<span>${esc(heroName(x.h))}<small>${pct(x.w, x.g)} из ${num(x.g)}</small></span></a>`).join('')}</div>` : '<p class="mini-note">Пока мало совместных забегов.</p>'}
        </section>
      </div>
      <h2 class="sec-title">Рекорды героя</h2>
      <div class="two">${recCats.map((c) => { const l = DC.top(c, DATA.matches, { hero: h }, DATA.names, 5); return `<section><h3 style="font:500 17px var(--ui);margin:0 0 6px">${esc(c.title)}</h3>${l.length ? `<div class="rows" style="margin-top:0">${l.map((e, i) => `<a class="row r${i + 1}" href="#/match/${e.m.id}" style="text-decoration:none;color:inherit;grid-template-columns:34px 110px 1fr 18px"><div class="rk">${i + 1}</div><div class="v">${DC.fmtValue(c, e.v)}</div><div class="solo"><div><b>${esc(pname(e.p))}</b><span>${dateOf(e.m.t)}</span></div></div><div class="chev">›</div></a>`).join('')}</div>` : '<p class="mini-note">Пока нет записей.</p>'}<p style="margin:8px 0 0"><a href="#/r/${c.id}?hero=${h}">Весь топ-20</a></p></section>`; }).join('')}</div>
    </div>`;
  }

  // ---------- подсказки ----------
  function bindTips() {
    const tip = $('#tip');
    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest('[data-tip]');
      if (!el) { tip.hidden = true; return; }
      const [a, b] = el.dataset.tip.split('|');
      tip.innerHTML = esc(a) + (b ? `<small>${esc(b)}</small>` : '');
      tip.hidden = false;
    });
    document.addEventListener('mousemove', (e) => {
      if (tip.hidden) return;
      const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = e.clientY + 16 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 16;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    });
  }

  (async () => {
    $('#findform').onsubmit = (e) => { e.preventDefault(); const id = $('#findid').value.replace(/\D/g, ''); if (id) { $('#findid').value = ''; go('#/match/' + id); } };
    document.addEventListener('click', (e) => { const p = $('#hselpop'); if (p && !e.target.closest('#hsel')) p.hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const p = $('#hselpop'); if (p) p.hidden = true; } });
    bindTips();
    const mainEl = $('#main');
    if (mainEl && !mainEl.innerHTML.trim()) mainEl.innerHTML = '<div class="wrap page"><div class="empty"><b>Загружаю рекорды…</b>База забегов большая, на медленном интернете первая загрузка может занять до минуты.</div></div>';
    await load();
    if (DATA.failed && mainEl) { mainEl.innerHTML = '<div class="wrap page"><div class="empty"><b>Не удалось загрузить данные</b>Проверьте интернет и обновите страницу. Если не помогает — сайт как раз обновляется, загляните через пару минут.</div></div>'; return; }
    window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
    await render();
    // фоновое обновление данных: локально — каждые 20 секунд, на хостинге — раз в 5 минут
    setInterval(async () => {
      await refreshData();
      const { parts } = parseRoute();
      if (!parts[0] || parts[0] === 'r') {
        const cat = DC.CAT_BY_ID[parts[1]] || DC.CATEGORIES[0];
        if ($('#boardbody')) renderBoard(cat);
        renderFooter();
      }
    }, SERVER ? 20_000 : 300_000);
  })();
})();
