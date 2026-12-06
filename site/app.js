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
  async function getJSON(u) { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return r.json(); }
  async function load() {
    [H, ITEMS, ABILS] = await Promise.all(['data/heroes.json', 'data/items.json', 'data/abilities.json'].map((u) => getJSON(u).catch(() => ({}))));
    for (const [id, it] of Object.entries(ITEMS)) if (it.k) KEYIDX[it.k.replace(/^item_/, '')] = Number(id);
    await refreshData();
    try { SERVER = !!(await getJSON('api/status')).server; } catch { SERVER = false; }
  }
  async function refreshData() {
    try { DATA = await getJSON('data/records.json'); } catch { DATA = { meta: {}, names: {}, matches: [] }; }
    DATA.names = DATA.names || {};
    try { HS = await getJSON('data/hero_stats.json'); } catch { HS = { heroes: {} }; }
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
    body.innerHTML = html + note;
  }

  // ================= МАТЧ =================
  async function fetchOD(id) {
    try { const r = await fetch(`${OD}/matches/${id}`); return r.ok ? await r.json() : null; } catch { return null; }
  }
  const short = (h) => (H[h] ? H[h].s : '');

  async function viewMatch(main, id) {
    main.innerHTML = `<div class="wrap page"><a class="back" href="#/">‹ К рекордам</a><p class="muted">Загружаю забег ${id}…</p></div>`;
    let m = DATA.matches.find((x) => x.id === id);
    let inBase = !!m, raw = null;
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
    const badges = [];
    if (won && m.d <= DC.MAX_DURATION) for (const c of DC.CATEGORIES) {
      const r = DC.rankOf(c, pool, m);
      if (r && r.rank <= DC.TOP) badges.push(`<a class="badge ${r.rank <= 3 ? 'gold' : ''}" href="#/r/${c.id}"><b>${r.rank}</b>${esc(c.title)}${r.p ? ', ' + esc(pname(r.p)) : ''}</a>`);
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
      ${!inBase && won && SERVER ? `<p><button class="find-add" id="addbtn">Добавить забег в базу рекордов</button> <span id="addres" class="muted"></span></p>` : ''}
      <h2 class="sec-title">Итоги забега</h2>
      <div class="scroll"><table class="tbl"><thead><tr><th>Игрок</th><th>Уровень</th><th>Смерти</th><th>Крипы</th><th>GPM</th><th>Ценность</th><th>Урон</th><th>По боссам</th><th>Затанчено</th><th>Хил</th></tr></thead><tbody>
      ${m.p.map((p) => `<tr><td><a class="solo" href="#/hero/${p.h}" style="text-decoration:none;color:inherit">${heroImg(p.h)}<div><b>${esc(pname(p))}</b><span>${esc(heroName(p.h))}</span></div></a></td>
        <td>${p.lv}</td><td>${p.de}</td><td>${num(p.lh)}</td><td>${num(p.gpm)}</td><td>${num(p.nw)}</td>${cell(p, 0)}${cell(p, 1)}${cell(p, 3)}${cell(p, 4)}</tr>`).join('')}
      <tr class="total"><td>Команда</td><td></td><td>${deaths(m)}</td><td>${num(m.p.reduce((a, p) => a + p.lh, 0))}</td><td>${num(m.p.reduce((a, p) => a + p.gpm, 0))}</td><td>${num(m.p.reduce((a, p) => a + p.nw, 0))}</td><td>${t(0)}</td><td>${t(1)}</td><td>${t(3)}</td><td>${t(4)}</td></tr>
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
    await load();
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
