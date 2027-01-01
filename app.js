(function () {
  'use strict';
  const cfg = window.LYFC_CONFIG;
  const db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
  const main = document.getElementById('main');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtShortDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
  const fmtMoney = (p) => '£' + (p / 100).toFixed(p % 100 ? 2 : 0);
  const hhmm = (t) => String(t).slice(0, 5);

  let cache = {};
  async function load(key, fn) {
    if (!cache[key]) cache[key] = fn().then((r) => { if (r.error) throw r.error; return r.data; });
    return cache[key];
  }
  const getSettings = () => load('settings', () => db.from('tournament_settings').select('*').single());
  const getAgeGroups = () => load('age_groups', () => db.from('age_groups').select('*').order('sort_order'));
  const getGroups = () => load('groups', () => db.from('groups').select('*').order('sort_order'));
  const getTeams = () => load('teams', () => db.from('teams').select('id,name,age_group_id,group_id,status'));
  const getFees = () => load('fees', () => db.from('fee_tiers').select('*').order('valid_until'));
  const getStandings = () => load('standings', () => db.from('standings').select('*'));
  const getMatches = () => load('matches', () => db.from('matches')
    .select('*, home:teams!matches_home_team_id_fkey(name), away:teams!matches_away_team_id_fkey(name), pitch:pitches(name), grp:groups(name)')
    .order('kickoff', { nullsFirst: false }).order('id'));
  const getPages = () => load('pages', () => db.from('info_pages').select('*').order('sort_order'));

  const STAGE = { group: 'Group', cup_sf: 'Cup semi-final', cup_final: 'Cup final', plate_sf: 'Plate semi-final', plate_final: 'Plate final' };

  // ---------- Information ----------
  async function viewHome() {
    const [s, ags, fees, pages] = await Promise.all([getSettings(), getAgeGroups(), getFees(), getPages()]);
    const today = new Date().toISOString().slice(0, 10);
    const fee = fees.find((f) => f.valid_until >= today);
    const days = {};
    ags.forEach((a) => { if (a.match_date) { (days[a.match_date] ||= { AM: [], PM: [] })[a.session || 'AM'].push(a.name); } });
    const groupEnd = (start) => {
      const [h, m] = hhmm(start).split(':').map(Number);
      const mins = h * 60 + m + 15 * (s.group_match_mins + s.gap_mins) + s.gap_before_semis_mins
        + 2 * (s.knockout_match_mins + s.gap_mins) - s.gap_mins + s.gap_before_finals_mins + s.knockout_match_mins;
      const r = Math.ceil(mins / 15) * 15;
      return String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
    };
    const dayRows = Object.keys(days).sort().map((d) => `
      <tr><td><strong>${esc(fmtDate(d))}</strong></td>
      <td>${esc(days[d].AM.join(', ') || 'None')}</td>
      <td>${esc(days[d].PM.join(', ') || 'None')}</td></tr>`).join('');
    main.innerHTML = `
      <h1>${esc(s.name)}</h1>
      <p class="lede">Six-a-side football for boys and girls, under 7s to under 15s.</p>
      <dl class="facts">
        <div class="fact"><dt>Venue</dt><dd>${esc(s.venue)}</dd></div>
        <div class="fact"><dt>Morning session</dt><dd>${hhmm(s.am_start)} to about ${groupEnd(s.am_start)}</dd></div>
        <div class="fact"><dt>Afternoon session</dt><dd>${hhmm(s.pm_start)} to about ${groupEnd(s.pm_start)}</dd></div>
        <div class="fact"><dt>Entry fee</dt><dd>${fee ? esc(fmtMoney(fee.price_pence)) + ' per team' : 'Entries closed'}</dd></div>
      </dl>
      ${fee ? `<p class="small">Current price applies until ${esc(fmtDate(fee.valid_until))}.</p>` : ''}
      <h2>Entry fees</h2>
      <div class="card table-scroll"><table>
        <thead><tr><th>Entry</th><th>Enter by</th><th>Per team</th></tr></thead>
        <tbody>${fees.map((f) => `<tr${fee && f.id === fee.id ? ' class="cup"' : ''}><td>${esc(f.label)}${fee && f.id === fee.id ? ' <span class="badge open">Current</span>' : ''}</td><td>${esc(fmtDate(f.valid_until))}</td><td>${esc(fmtMoney(f.price_pence))}</td></tr>`).join('')}</tbody>
      </table></div>
      <p class="small">Entry fees are paid online when you sign up. Places in each age group are limited. Please read the <a href="#/refunds">refund policy</a> before entering.</p>
      <h2>Which day does each age group play?</h2>
      <div class="card table-scroll"><table>
        <thead><tr><th>Day</th><th>Morning</th><th>Afternoon</th></tr></thead>
        <tbody>${dayRows}</tbody></table></div>
      <h2>Format</h2>
      <div class="card">
        <ul>
          <li>All age groups play six-a-side, in groups of six teams.</li>
          <li>Group games last ${s.group_match_mins} minutes. Semi-finals and finals last ${s.knockout_match_mins} minutes.</li>
          <li>A win is worth ${s.points_win} points, a scoring draw ${s.points_score_draw} and a 0-0 draw ${s.points_draw}. Tables are ordered by points, then head to head, goal difference, goals scored and fewest goals conceded.</li>
          <li>After the group games, teams go into a Cup or a Plate competition, each with semi-finals and a final.</li>
          <li>Academy, development centre, JPL and MJPL teams are not eligible to enter.</li>
          <li><a href="#/rules">Read the full tournament rules</a> and the <a href="#/refunds">refund policy</a>.</li>
        </ul>
      </div>
      ${window.LYFC_CONTENT.onTheDay}
      ${pages.map((p) => `<h2>${esc(p.title)}</h2><div class="card">${esc(p.body).replace(/\n/g, '<br>')}</div>`).join('')}
      <h2>Questions</h2>
      <p>Email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>`;
  }

  // ---------- Age groups ----------
  async function viewAgeGroups() {
    const [ags, teams] = await Promise.all([getAgeGroups(), getTeams()]);
    const taken = {}, waiting = {};
    teams.forEach((t) => {
      if (t.status === 'confirmed' || t.status === 'pending') taken[t.age_group_id] = (taken[t.age_group_id] || 0) + 1;
      if (t.status === 'waiting_list') waiting[t.age_group_id] = (waiting[t.age_group_id] || 0) + 1;
    });
    const card = (a) => {
      const n = taken[a.id] || 0, left = Math.max(a.team_cap - n, 0);
      const badge = left === 0 ? '<span class="badge full">Full</span>'
        : left <= 3 ? `<span class="badge low">${left} ${left === 1 ? 'place' : 'places'} left</span>`
        : `<span class="badge open">${left} places left</span>`;
      const pct = a.team_cap ? Math.min(100, Math.round((n / a.team_cap) * 100)) : 0;
      return `<div class="card">
        <div class="ag-head"><h3>${esc(a.name)}</h3>${badge}</div>
        <div class="meter" role="img" aria-label="${n} of ${a.team_cap} places taken"><span style="width:${pct}%"></span></div>
        <p class="small">${n} of ${a.team_cap} places taken${waiting[a.id] ? ` · ${waiting[a.id]} on the waiting list` : ''}</p>
        <p class="small">${a.match_date ? esc(fmtShortDate(a.match_date)) : 'Date to be confirmed'}${a.session ? ', ' + (a.session === 'AM' ? 'morning' : 'afternoon') : ''} · ${a.group_count} groups of six</p>
      </div>`;
    };
    const section = (title, list) => list.length ? `<h2>${title}</h2><div class="grid cols-3">${list.map(card).join('')}</div>` : '';
    main.innerHTML = `
      <h1>Age groups</h1>
      <p class="lede">Each age group has a fixed number of places. Once it is full, new entries go on a waiting list.</p>
      ${section('Boys', ags.filter((a) => a.gender === 'boys'))}
      ${section('Girls', ags.filter((a) => a.gender === 'girls'))}`;
  }

  function agePicker(ags, selected) {
    return `<div class="filters"><label for="ag">Age group</label>
      <select id="ag">${ags.map((a) => `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>`;
  }
  function pickedAge(ags) {
    const saved = Number(sessionStorage.getItem('lyfc-ag'));
    return ags.some((a) => a.id === saved) ? saved : ags[0]?.id;
  }
  function bindPicker(render) {
    const sel = document.getElementById('ag');
    if (sel) sel.addEventListener('change', () => { sessionStorage.setItem('lyfc-ag', sel.value); render(); });
  }

  // ---------- Fixtures ----------
  async function viewFixtures() {
    const [ags, matches] = await Promise.all([getAgeGroups(), getMatches()]);
    const id = pickedAge(ags);
    const list = matches.filter((m) => m.age_group_id === id);
    const row = (m) => {
      const done = m.status === 'final' && m.home_score != null && m.away_score != null;
      const pens = done && m.home_pens != null && m.away_pens != null ? ` (${m.home_pens}–${m.away_pens} pens)` : '';
      return `<div class="match">
        <span class="time">${m.kickoff ? fmtTime(m.kickoff) : 'TBC'}</span>
        <span class="home">${esc(m.home?.name || m.home_placeholder || 'To be decided')}</span>
        <span class="score">${done ? `${m.home_score} – ${m.away_score}` : 'v'}</span>
        <span class="away">${esc(m.away?.name || m.away_placeholder || 'To be decided')}</span>
        <span class="meta">${esc(m.stage === 'group' ? (m.grp?.name || 'Group') : STAGE[m.stage])}${m.pitch ? ' · ' + esc(m.pitch.name) : ''}${esc(pens)}</span>
      </div>`;
    };
    main.innerHTML = `
      <h1>Fixtures and results</h1>
      <p class="lede">Scores appear here as soon as they are entered on the day.</p>
      ${agePicker(ags, id)}
      ${list.length ? `<div class="card">${list.map(row).join('')}</div>`
        : '<p class="empty">Fixtures for this age group will be published once entries have closed.</p>'}`;
    bindPicker(viewFixtures);
  }

  // ---------- Tables ----------
  async function viewTables() {
    const [ags, groups, standings, matches, s] = await Promise.all([getAgeGroups(), getGroups(), getStandings(), getMatches(), getSettings()]);
    const sd = s.points_score_draw ?? s.points_draw;
    // Points, then head to head among the tied teams (mini-league), then goal difference, goals scored, fewest conceded
    const orderGroup = (rows) => {
      const byPts = {};
      rows.forEach((r) => (byPts[r.points] ||= []).push(r));
      const mini = {};
      Object.values(byPts).forEach((tied) => {
        const ids = new Set(tied.map((r) => r.team_id));
        tied.forEach((r) => { mini[r.team_id] = 0; });
        if (tied.length < 2) return;
        matches.forEach((m) => {
          if (m.stage !== 'group' || m.status !== 'final' || m.home_score == null || m.away_score == null) return;
          if (!ids.has(m.home_team_id) || !ids.has(m.away_team_id)) return;
          const draw = m.home_score > 0 ? sd : s.points_draw;
          if (m.home_score > m.away_score) mini[m.home_team_id] += s.points_win;
          else if (m.home_score < m.away_score) mini[m.away_team_id] += s.points_win;
          else { mini[m.home_team_id] += draw; mini[m.away_team_id] += draw; }
        });
      });
      return rows.slice().sort((a, b) => b.points - a.points || mini[b.team_id] - mini[a.team_id]
        || b.goal_difference - a.goal_difference || b.goals_for - a.goals_for || a.goals_against - b.goals_against
        || a.team_name.localeCompare(b.team_name));
    };
    const id = pickedAge(ags);
    const ag = ags.find((a) => a.id === id);
    const gs = groups.filter((g) => g.age_group_id === id);
    const twoGroups = gs.length === 2;
    const table = (g) => {
      const rows = orderGroup(standings.filter((r) => r.group_id === g.id));
      if (!rows.length) return `<div class="card"><h3>${esc(g.name)}</h3><p class="small">Teams will appear here once the groups are drawn.</p></div>`;
      return `<div class="card"><h3>${esc(g.name)}</h3><div class="table-scroll"><table>
        <thead><tr><th class="pos">#</th><th>Team</th><th class="num">P</th><th class="num">W</th><th class="num">D</th><th class="num">L</th><th class="num">GF</th><th class="num">GA</th><th class="num">GD</th><th class="num">Pts</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr class="${twoGroups ? (i < 2 ? 'cup' : i < 4 ? 'plate' : '') : (i === 0 ? 'cup' : '')}">
          <td class="pos">${i + 1}</td><td>${esc(r.team_name)}</td>
          <td class="num">${r.played}</td><td class="num">${r.won}</td><td class="num">${r.drawn}</td><td class="num">${r.lost}</td>
          <td class="num">${r.goals_for}</td><td class="num">${r.goals_against}</td><td class="num">${r.goal_difference > 0 ? '+' : ''}${r.goal_difference}</td>
          <td class="num pts">${r.points}</td></tr>`).join('')}</tbody></table></div></div>`;
    };
    const rule = twoGroups
      ? 'The top two in each group go into the Cup. Third and fourth go into the Plate.'
      : 'The three group winners and the best runner-up go into the Cup. The other two runners-up and the two best third-placed teams go into the Plate.';
    main.innerHTML = `
      <h1>League tables</h1>
      <p class="lede">Tables update automatically as scores come in.</p>
      ${agePicker(ags, id)}
      <div class="grid cols-2">${gs.map(table).join('')}</div>
      <p class="small" style="margin-top:12px">${esc(ag ? ag.name + ': ' : '')}${rule}</p>
      <p class="small">Points: ${s.points_win} for a win, ${sd} for a scoring draw, ${s.points_draw} for a 0-0 draw.</p>
      <div class="legend"><span><span class="key cup"></span>Cup place</span>${twoGroups ? '<span><span class="key plate"></span>Plate place</span>' : ''}</div>`;
    bindPicker(viewTables);
  }

  // ---------- Rules and refunds ----------
  async function viewRules() { const s = await getSettings(); main.innerHTML = window.LYFC_CONTENT.rules(s); }
  async function viewRefunds() { main.innerHTML = window.LYFC_CONTENT.refunds; }

  // ---------- Router ----------
  const routes = { '': ['home', viewHome], 'age-groups': ['age-groups', viewAgeGroups], fixtures: ['fixtures', viewFixtures], tables: ['tables', viewTables], rules: ['rules', viewRules], refunds: ['refunds', viewRefunds] };
  async function route(ev) {
    const key = location.hash.replace(/^#\/?/, '').split('?')[0];
    const [name, view] = routes[key] || routes[''];
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.dataset.route === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    main.innerHTML = '<p class="loading">Loading…</p>';
    try { await view(); if (ev) window.scrollTo(0, 0); } catch (e) {
      console.error(e);
      cache = {};
      main.innerHTML = '<p class="error">Sorry, the tournament information could not be loaded. Please refresh the page or try again shortly.</p>';
    }
  }
  window.addEventListener('hashchange', route);
  // Refresh scores and tables every minute while the page is open
  setInterval(() => { delete cache.matches; delete cache.standings; delete cache.teams; const k = location.hash.replace(/^#\/?/, ''); if (k === 'fixtures' || k === 'tables') route(); }, 60000);
  route();
})();
