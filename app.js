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
  // The time now. Add ?now=2027-06-12T09:15 to the address to preview how a tournament day will look.
  const clock = () => { const p = new URLSearchParams(location.search).get('now'); const d = p ? new Date(p) : new Date(); return isNaN(d) ? new Date() : d; };
  const londonDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

  let cache = {};
  async function load(key, fn) {
    if (!cache[key]) cache[key] = Promise.resolve(fn()).then((r) => { if (r.error) throw r.error; return r.data; });
    return cache[key];
  }
  // Which year's tournament is being shown: the one picked in the header, otherwise the current one
  let tournamentsP = null;
  const getTournaments = () => (tournamentsP ||= db.from('tournaments').select('*').order('year').then((r) => { if (r.error) throw r.error; return r.data; }));
  const getSettings = () => load('settings', async () => {
    const all = await getTournaments(), want = Number(new URLSearchParams(location.search).get('year') || sessionStorage.getItem('lyfc-year'));
    const t = all.find((x) => x.year === want) || all.find((x) => x.is_current) || all[all.length - 1];
    return { data: t, error: t ? null : { message: 'No tournament set up' } };
  });
  const agIds = async () => (await getAgeGroups()).map((a) => a.id);
  const getAgeGroups = () => load('age_groups', async () => db.from('age_groups').select('*').eq('tournament_id', (await getSettings()).id).order('sort_order'));
  const getGroups = () => load('groups', async () => db.from('groups').select('*').in('age_group_id', await agIds()).order('sort_order'));
  const getTeams = () => load('teams', async () => db.from('teams').select('id,name,club_id,age_group_id,group_id,status,manual_rank,final_position,attendance').in('age_group_id', await agIds()));
  const getFees = () => load('fees', async () => db.from('fee_tiers').select('*').eq('tournament_id', (await getSettings()).id).order('valid_until'));
  const getMatches = () => load('matches', async () => db.from('matches')
    .select('*, home:teams!matches_home_team_id_fkey(name), away:teams!matches_away_team_id_fkey(name), pitch:pitches(name), grp:groups(name)')
    .in('age_group_id', await agIds()).order('kickoff', { nullsFirst: false }).order('id'));
  const getClubs = () => load('clubs', () => db.from('clubs').select('id,name,logo_url,badge_colour'));
  // Club badge: the club's own logo if it has one, otherwise initials on the club colour
  const initials = (name) => { const w = String(name || '').replace(/&/g, ' ').replace(/\b(FC|AFC|Youth)\b/gi, ' ').trim().split(/\s+/).filter(Boolean);
    return (w.length === 1 ? w[0].slice(0, 3) : w.map((x) => x[0]).join('').slice(0, 3)).toUpperCase(); };
  const isLight = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return false; const n = parseInt(m[1], 16);
    return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 170; };
  const imgPath = (u) => (/^(?!.*\.\.)[\w./-]+\.(png|jpe?g|webp|svg)$/i.test(u || '') ? u : safeUrl(u));
  function crestMaker(teams, clubs) {
    const clubOf = {}; clubs.forEach((c) => { clubOf[c.id] = c; });
    const byTeam = {}, nameOf = {}; teams.forEach((t) => { byTeam[t.id] = clubOf[t.club_id]; nameOf[t.id] = t.name || ''; });
    return (teamId) => { const c = byTeam[teamId]; if (!c) return '<span class="crest empty" aria-hidden="true"></span>';
      // Launton's own teams wear the club badge in their team colour: Launton Yellow, Launton Blue, Launton Green
      const colour = /^launton\b/i.test(c.name) ? (nameOf[teamId].match(/\b(yellow|blue|green)s?\b/i) || [])[1] : null;
      const logo = colour ? `badges/launton-${colour.toLowerCase()}.png` : imgPath(c.logo_url);
      if (logo) return `<img class="crest" src="${esc(logo)}" alt="" loading="lazy">`;
      const col = /^#[0-9a-f]{6}$/i.test(c.badge_colour || '') ? c.badge_colour : '#5b6776';
      return `<span class="crest" style="background:${col};color:${isLight(col) ? '#14202e' : '#fff'}" aria-hidden="true">${esc(initials(c.name))}</span>`; };
  }
  const getSponsors = () => load('sponsors', async () => db.from('sponsors').select('*').eq('tournament_id', (await getSettings()).id).order('sort_order').order('id'));
  const getPitches = () => load('pitches', () => db.from('pitches').select('*').order('sort_order'));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
  const logoUrl = (u) => (/^sponsors\/[\w.-]+$/.test(u || '') ? u : safeUrl(u));
  const sponsorName = (sp) => (sp && sp.name ? sp.name : '');
  const getPages = () => load('pages', () => db.from('info_pages').select('*').order('sort_order'));

  const STAGE = { group: 'Group', cup_qf: 'Cup quarter-final', plate_qf: 'Plate quarter-final', cup_sf: 'Cup semi-final', cup_final: 'Cup final', plate_sf: 'Plate semi-final', plate_final: 'Plate final' };

  // ---------- Information ----------
  // ---------- Tournament day panel (home page, only on a day with games) ----------
  async function todayPanel(s, ags) {
    const now = clock(), day = londonDay(now);
    const dayAgs = ags.filter((a) => a.match_date === day);
    if (!dayAgs.length) return '';
    const matches = await getMatches(), ids = new Set(dayAgs.map((a) => a.id)), t = now.getTime();
    const list = matches.filter((m) => ids.has(m.age_group_id) && m.kickoff && m.pitch_id && !m.walkover);
    const start = (m) => new Date(m.kickoff).getTime(), end = (m) => start(m) + (m.duration_mins || s.group_match_mins) * 60000;
    const sides = (m) => `${esc(m.home?.name || m.home_placeholder || 'To be decided')} v ${esc(m.away?.name || m.away_placeholder || 'To be decided')}`;
    const cell = (m, live) => (m ? `${live ? '<span class="now-live">On now</span> ' : `<strong>${fmtTime(m.kickoff)}</strong> `}${sides(m)}<span class="small">${esc(m.match_code || '')} · ${esc(dayAgs.find((x) => x.id === m.age_group_id)?.name || '')}</span>` : '<span class="small">Nothing scheduled</span>');
    const pitches = [...new Map(list.map((m) => [m.pitch_id, m.pitch?.name || 'Pitch'])).entries()].sort((x, y) => x[1].localeCompare(y[1], undefined, { numeric: true }));
    const rows = pitches.map(([id, name]) => { const mine = list.filter((m) => m.pitch_id === id);
      return `<tr><td><strong>${esc(name)}</strong></td><td>${cell(mine.find((m) => start(m) <= t && t < end(m)), true)}</td><td>${cell(mine.find((m) => start(m) > t), false)}</td></tr>`; }).join('');
    const names = (sess) => dayAgs.filter((a) => (a.session || 'AM') === sess).map((a) => a.name).join(', ');
    const myId = store.get('lyfc-my-team-' + s.year), myNext = myId ? list.find((m) => (String(m.home_team_id) === myId || String(m.away_team_id) === myId) && end(m) > t) : null;
    const map = (window.LYFC_CONTENT.onTheDay.match(/<svg[\s\S]*?<\/svg>/) || [''])[0];
    return `<section class="today">
      <h1>Today at the tournament</h1>
      <p class="lede">${esc(fmtDate(day))}${names('AM') ? ` · Morning: ${esc(names('AM'))}` : ''}${names('PM') ? ` · Afternoon: ${esc(names('PM'))}` : ''}</p>
      <div class="today-actions"><a class="btn" href="#/my-team">My team</a><a class="btn secondary" href="#/fixtures">Fixtures</a><a class="btn secondary" href="#/tables">Tables</a><a class="btn secondary" href="#/report">Report a problem</a></div>
      ${myNext ? `<div class="card mine"><strong>Your next game:</strong> ${fmtTime(myNext.kickoff)} on ${esc(myNext.pitch?.name || 'pitch to be confirmed')} · ${sides(myNext)} <a href="#/my-team">See all</a></div>` : ''}
      ${rows ? `<h2>On the pitches</h2><div class="card table-scroll"><table><thead><tr><th>Pitch</th><th>Now</th><th>Next</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="card"><p>Fixtures for today have not been published yet.</p></div>'}
      ${map ? `<h2>Where to go</h2><div class="card">${map}<p class="small" style="margin:8px 0 0">Register at the control hub when you arrive.</p></div>` : ''}
      <h2>About the tournament</h2>
    </section>`;
  }

  async function viewHome() {
    const [s, ags, fees, pages] = await Promise.all([getSettings(), getAgeGroups(), getFees(), getPages()]);
    const today = new Date().toISOString().slice(0, 10);
    const fee = fees.find((f) => f.valid_until >= today);
    const days = {};
    ags.forEach((a) => { if (a.match_date) { (days[a.match_date] ||= { AM: [], PM: [] })[a.session || 'AM'].push(a.name); } });
    const groupEnd = (start) => {
      const [h, m] = hhmm(start).split(':').map(Number);
      const round = 2 * (s.knockout_match_mins + s.gap_mins) - s.gap_mins;
      // longest session: groups, then quarter-finals, semi-finals and finals
      const mins = h * 60 + m + 15 * (s.group_match_mins + s.gap_mins) - s.gap_mins + s.gap_before_semis_mins + round + s.gap_before_semis_mins + round + s.gap_before_finals_mins + s.knockout_match_mins;
      const r = Math.ceil(mins / 15) * 15;
      return String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
    };
    const dayRows = Object.keys(days).sort().map((d) => `
      <tr><td><strong>${esc(fmtDate(d))}</strong></td>
      <td>${esc(days[d].AM.join(', ') || 'None')}</td>
      <td>${esc(days[d].PM.join(', ') || 'None')}</td></tr>`).join('');
    const todayHtml = await todayPanel(s, ags);
    main.innerHTML = `${todayHtml}
      ${todayHtml ? `<h3 style="margin-top:0">${esc(s.name)}</h3>` : `<h1>${esc(s.name)}</h1>`}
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
          <li>Group games last ${s.group_match_mins} minutes. Knockout games last ${s.knockout_match_mins} minutes.</li>
          <li>A win is worth ${s.points_win} points, a scoring draw ${s.points_score_draw} and a 0-0 draw ${s.points_draw}. Tables are ordered by points, then head to head, goal difference, goals scored and fewest goals conceded. Teams still level have a penalty shoot-out.</li>
          <li>The top two in each group go into the Cup, and the third and fourth into the Plate. Each has semi-finals and a final.</li>
          <li>Age groups with three groups play quarter-finals first. The two best-ranked teams in each competition go straight to the semi-finals.</li>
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
    const [ags, teams, sponsors] = await Promise.all([getAgeGroups(), getTeams(), getSponsors()]);
    const agSponsor = {}; sponsors.forEach((sp) => { if (sp.kind === 'age_group') agSponsor[sp.age_group_id] = sp; });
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
        ${agSponsor[a.id] ? `<p class="small sponsored">${sponsorName(agSponsor[a.id]) ? 'Sponsored by ' + esc(sponsorName(agSponsor[a.id])) : 'Sponsored, thank you'}</p>`
          : '<p class="small"><a href="#/sponsors">Sponsor this age group</a></p>'}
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

  // ---------- Sponsors: tiles, and the fixed banner on age group pages ----------
  const sponsorTile = (sp, label, extra = '') => {
    const url = safeUrl(sp.website), logo = logoUrl(sp.logo_url);
    const inner = `<span class="sp-label">${esc(label)}</span>${logo ? `<img src="${esc(logo)}" alt="${esc(sp.name)}">` : `<strong>${esc(sp.name)}</strong>`}`;
    return url ? `<a class="sponsor" href="${esc(url)}" target="_blank" rel="noopener sponsored" ${extra}>${inner}</a>` : `<div class="sponsor">${inner}</div>`;
  };
  // The age group's own sponsor, then the sponsor of each pitch that age group plays on
  function fixedSponsors(ag, sponsors, matches) {
    if (!ag) return '';
    const own = sponsors.find((sp) => sp.kind === 'age_group' && sp.age_group_id === ag.id && sp.name);
    const pitchIds = [], pitchName = {};
    matches.filter((m) => m.age_group_id === ag.id && m.pitch_id).forEach((m) => { if (!pitchIds.includes(m.pitch_id)) pitchIds.push(m.pitch_id); if (m.pitch) pitchName[m.pitch_id] = m.pitch.name; });
    const onPitch = pitchIds.map((id) => sponsors.find((sp) => sp.kind === 'pitch' && sp.pitch_id === id && sp.name)).filter(Boolean)
      .sort((a, b) => String(pitchName[a.pitch_id]).localeCompare(String(pitchName[b.pitch_id]), undefined, { numeric: true }));
    const tiles = (own ? [sponsorTile(own, ag.name + ' sponsored by')] : []).concat(onPitch.map((sp) => sponsorTile(sp, (pitchName[sp.pitch_id] || 'Pitch') + ' sponsored by')));
    if (!own) tiles.push(`<a class="sponsor cta-tile" href="#/sponsors"><span class="sp-label">${esc(ag.name)}</span><strong>Sponsor this age group</strong></a>`);
    return `<div class="fixed-sponsors" aria-label="Sponsors of ${esc(ag.name)}">${tiles.join('')}</div>`;
  }

  // ---------- Fixtures ----------
  async function viewFixtures() {
    const [ags, matches, sponsors, teams, clubs] = await Promise.all([getAgeGroups(), getMatches(), getSponsors(), getTeams(), getClubs()]);
    const crest = crestMaker(teams, clubs);
    const pitchSponsor = {}; sponsors.forEach((sp) => { if (sp.kind === 'pitch' && sp.name) pitchSponsor[sp.pitch_id] = sp.name; });
    const id = pickedAge(ags);
    const list = matches.filter((m) => m.age_group_id === id);
    const woText = (m) => (m.home_score == null ? 'Not played, neither team on site' : `Walkover, ${(m.home_score < m.away_score ? m.home?.name : m.away?.name) || 'other team'} not on site`);
    const row = (m) => {
      const done = m.status === 'final' && m.home_score != null && m.away_score != null;
      const pens = done && m.home_pens != null && m.away_pens != null ? ` (${m.home_pens}–${m.away_pens} pens)` : '';
      return `<div class="match">
        <span class="time">${m.kickoff ? fmtTime(m.kickoff) : 'TBC'}</span>
        <span class="home">${esc(m.home?.name || m.home_placeholder || 'To be decided')}${m.home_team_id ? crest(m.home_team_id) : ''}</span>
        <span class="score">${done ? `${m.home_score} – ${m.away_score}` : m.walkover ? '–' : 'v'}</span>
        <span class="away">${m.away_team_id ? crest(m.away_team_id) : ''}${esc(m.away?.name || m.away_placeholder || 'To be decided')}</span>
        <span class="meta">${m.match_code ? '<strong>' + esc(m.match_code) + '</strong> · ' : ''}${esc(m.stage === 'group' ? (m.grp?.name || 'Group') : STAGE[m.stage])}${m.pitch ? ' · ' + esc(m.pitch.name) + (pitchSponsor[m.pitch_id] ? ' (' + esc(pitchSponsor[m.pitch_id]) + ')' : '') : ''}${esc(pens)}${m.walkover ? ` · <strong class="wo">${esc(woText(m))}</strong>` : ''}</span>
      </div>`;
    };
    main.innerHTML = `
      <h1>Fixtures and results</h1>
      <p class="lede">Scores appear here as soon as they are entered on the day.</p>
      ${agePicker(ags, id)}
      ${fixedSponsors(ags.find((a) => a.id === id), sponsors, matches)}
      ${list.length ? `<div class="card">${list.map(row).join('')}</div>`
        : '<p class="empty">Fixtures for this age group will be published once entries have closed.</p>'}`;
    bindPicker(viewFixtures);
  }

  // ---------- Tables ----------
  async function viewTables() {
    delete cache.teams;
    const [ags, groups, teams, matches, s, clubs, sponsors] = await Promise.all([getAgeGroups(), getGroups(), getTeams(), getMatches(), getSettings(), getClubs(), getSponsors()]);
    const crest = crestMaker(teams, clubs);
    const sd = s.points_score_draw ?? s.points_draw;
    const tables = window.LYFC_STANDINGS.computeTables(teams.filter((t) => t.status === 'confirmed' && t.group_id), matches, s);
    const id = pickedAge(ags);
    const ag = ags.find((a) => a.id === id);
    const gs = groups.filter((g) => g.age_group_id === id);
    const twoGroups = gs.length === 2;
    const table = (g) => {
      const rows = tables[g.id] || [];
      if (!rows.length) return `<div class="card"><h3>${esc(g.name)}</h3><p class="small">Teams will appear here once the groups are drawn.</p></div>`;
      return `<div class="card"><h3>${esc(g.name)}</h3><div class="table-scroll"><table>
        <thead><tr><th class="pos">#</th><th>Team</th><th class="num">P</th><th class="num">W</th><th class="num">D</th><th class="num">L</th><th class="num">GF</th><th class="num">GA</th><th class="num">GD</th><th class="num">Pts</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr class="${i < 2 ? 'cup' : i < 4 ? 'plate' : ''}">
          <td class="pos">${i + 1}</td><td class="team-cell">${crest(r.team_id)}${esc(r.team_name)}${r.absent ? ' <span class="badge off-site">Not on site</span>' : ''}</td>
          <td class="num">${r.played}</td><td class="num">${r.won}</td><td class="num">${r.drawn}</td><td class="num">${r.lost}</td>
          <td class="num">${r.goals_for}</td><td class="num">${r.goals_against}</td><td class="num">${r.goal_difference > 0 ? '+' : ''}${r.goal_difference}</td>
          <td class="num pts">${r.points}</td></tr>`).join('')}</tbody></table></div></div>`;
    };
    const rule = 'The top two in each group go into the Cup. Third and fourth go into the Plate.'
      + (twoGroups ? '' : ' With three groups there are quarter-finals, and the two best-ranked teams in each competition go straight to the semi-finals.');
    main.innerHTML = `
      <h1>League tables</h1>
      <p class="lede">Tables update automatically as scores come in.</p>
      ${agePicker(ags, id)}
      ${fixedSponsors(ag, sponsors, matches)}
      <div class="grid cols-2">${gs.map(table).join('')}</div>
      <p class="small" style="margin-top:12px">${esc(ag ? ag.name + ': ' : '')}${rule}</p>
      <p class="small">Points: ${s.points_win} for a win, ${sd} for a scoring draw, ${s.points_draw} for a 0-0 draw.</p>
      <p class="small"><strong>${ag && ag.tables_confirmed_at ? 'These tables are final and confirmed by the control hub.' : 'These tables are provisional until confirmed by the control hub.'}</strong></p>
      <div class="legend"><span><span class="key cup"></span>Cup place</span><span><span class="key plate"></span>Plate place</span></div>`;
    bindPicker(viewTables);
  }

  // ---------- Enter a team ----------
  async function viewEnter() {
    delete cache.teams; delete cache.settings;
    const [s, ags, teams, fees, clubList] = await Promise.all([getSettings(), getAgeGroups(), getTeams(), getFees(), getClubs()]);
    const today = new Date().toISOString().slice(0, 10);
    const fee = fees.find((f) => f.valid_until >= today);
    const all = await getTournaments(), isCurrent = s.is_current || all.length === 1;
    if (!s.signup_open || !fee || !isCurrent) {
      main.innerHTML = `
        <h1>Enter a team</h1>
        <div class="card">
          ${!fee || !isCurrent ? `<p>Entries for the ${s.year} tournament have closed.</p>`
            : `<p>Online entry on this site is not open yet.</p>${s.external_signup_url ? `<p>For now, please <a href="${esc(s.external_signup_url)}">enter through our Tournify page</a>.</p>` : ''}`}
          <p>Questions? Email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>
        </div>`;
      return;
    }
    const taken = {};
    teams.forEach((t) => { if (t.status === 'confirmed' || t.status === 'pending') taken[t.age_group_id] = (taken[t.age_group_id] || 0) + 1; });
    const options = ags.filter((a) => a.entries_open).map((a) => {
      const left = Math.max(a.team_cap - (taken[a.id] || 0), 0);
      if (left === 0 && !a.waiting_list) return '';
      return `<option value="${a.id}">${esc(a.name)} (${left === 0 ? 'full, waiting list only' : left + (left === 1 ? ' place left' : ' places left')})</option>`;
    }).join('');
    const teamRow = () => `<div class="team-row">
        <div class="field"><label>Age group<select name="age_group_id" required><option value="">Choose an age group</option>${options}</select></label></div>
        <div class="field"><label>Team name (only if your club has more than one team in this age group)<input name="team_name" maxlength="40" placeholder="For example, Yellow or Colts"></label>
          <p class="small team-preview" aria-live="polite"></p></div>
        <button type="button" class="link remove" aria-label="Remove this team">Remove</button>
      </div>`;
    main.innerHTML = `
      <h1>Enter a team</h1>
      <p class="lede">${esc(fmtMoney(fee.price_pence))} per team until ${esc(fmtDate(fee.valid_until))}. You can enter several teams at once.</p>
      <form id="enter" class="card form" novalidate>
        <h3>Your details</h3>
        <div class="field"><label>Club name<input name="club" required maxlength="80" autocomplete="organization" list="club-list"></label>
          <datalist id="club-list">${clubList.map((c) => `<option value="${esc(c.name)}"></option>`).join('')}</datalist></div>
        <div class="field" id="badge-field"><label>Club badge (optional)<input name="badge" type="file" accept="image/png,image/jpeg,image/webp"></label>
          <p class="small" id="badge-note" style="margin:4px 0 0">PNG, JPG or WebP, up to 2 MB. It appears next to your teams once the organisers have approved it.</p></div>
        <div class="field"><label>Manager's name<input name="manager" required maxlength="80" autocomplete="name"></label></div>
        <div class="two">
          <div class="field"><label>Email<input name="email" type="email" required maxlength="120" autocomplete="email"></label></div>
          <div class="field"><label>Mobile number<input name="mobile" type="tel" required maxlength="20" autocomplete="tel"></label></div>
        </div>
        <h3>Teams</h3>
        <div id="teams">${teamRow()}</div>
        <button type="button" class="btn secondary" id="add">Add another team</button>
        <label class="check"><input type="checkbox" name="eligible" required> I confirm my team is not an academy, development centre, JPL or MJPL team. These teams are not eligible to enter.</label>
        <label class="check"><input type="checkbox" name="terms" required> I have read the <a href="#/rules" target="_blank" rel="noopener">tournament rules</a> and the <a href="#/refunds" target="_blank" rel="noopener">refund policy</a>.</label>
        <p class="error" id="err" hidden role="alert"></p>
        <button type="submit" class="btn" id="go">Enter and pay</button>
        <p class="small" style="margin:8px 0 0">Next you pay by card on Stripe\'s secure page. A place is only yours once it is paid for. Waiting list teams pay nothing now. How we use your details: <a href="#/privacy" target="_blank" rel="noopener">privacy notice</a>.</p>
        <p class="small">Already entered? <a href="#/find">Get your entry link by email</a>.</p>
        <p class="small">We use your details only to run the tournament and contact you about your entry.</p>
      </form>`;
    const form = document.getElementById('enter'), rows = document.getElementById('teams'), err = document.getElementById('err');
    document.getElementById('add').addEventListener('click', () => {
      if (rows.children.length >= 10) return;
      rows.insertAdjacentHTML('beforeend', teamRow());
    });
    rows.addEventListener('click', (e) => { if (e.target.classList.contains('remove') && rows.children.length > 1) e.target.closest('.team-row').remove(); });
    // Show each team's name as it will appear: club, team name, age group (the server applies the same rule when the entry is saved)
    const clubKey = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(a f c|f c|afc|fc|football club)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const stdName = (club, part, ag) => { let p = String(part || '').trim(); const c = String(club || '').trim();
      if (c && p.toLowerCase().startsWith(c.toLowerCase())) p = p.slice(c.length).trim();
      p = p.replace(/\b(boys|girls)?\s*(u|under)[\s-]*\d{1,2}('?s)?\b/gi, ' ').replace(/\b(a\.?f\.?c\.?|f\.?c\.?)(\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
      if (p) p = p[0].toUpperCase() + p.slice(1);
      return `${[c, p].filter(Boolean).join(' ')} ${String(ag || '').replace(/^\s*boys\s+/i, '')}`.trim(); };
    const preview = () => { const typed = form.querySelector('[name=club]').value, known = clubList.find((c) => clubKey(c.name) === clubKey(typed));
      rows.querySelectorAll('.team-row').forEach((r) => { const ag = ags.find((x) => String(x.id) === r.querySelector('[name=age_group_id]').value), out = r.querySelector('.team-preview');
        out.textContent = ag && typed.trim() ? `Will be shown as: ${stdName(known ? known.name : typed, r.querySelector('[name=team_name]').value, ag.name)}` : ''; }); };
    form.addEventListener('input', preview); form.addEventListener('change', preview);
    // A club we already know keeps the badge it has, so there is nothing to upload
    const badgeNote = document.getElementById('badge-note'), badgeInput = form.querySelector('[name=badge]'), badgeHelp = badgeNote.textContent;
    form.querySelector('[name=club]').addEventListener('input', (e) => {
      const known = clubList.find((c) => clubKey(c.name) === clubKey(e.target.value)), logo = known && imgPath(known.logo_url);
      badgeInput.hidden = !!logo;
      if (logo) badgeNote.innerHTML = `<span class="badge-pick"><img src="${esc(logo)}" alt=""> We already have the badge for ${esc(known.name)}.</span>`; else badgeNote.textContent = badgeHelp;
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      if (!form.checkValidity()) { form.reportValidity(); return; }
      const fd = new FormData(form);
      const p_teams = [...rows.querySelectorAll('.team-row')].map((r) => ({
        age_group_id: Number(r.querySelector('[name=age_group_id]').value), name: r.querySelector('[name=team_name]').value.trim() }));
      const go = document.getElementById('go');
      go.disabled = true; go.textContent = 'Sending…';
      const { data, error } = await db.rpc('enter_teams', { p_club: fd.get('club'), p_manager: fd.get('manager'), p_email: fd.get('email'),
        p_mobile: fd.get('mobile'), p_eligible: fd.get('eligible') === 'on', p_teams });
      if (error) {
        err.textContent = error.code === 'P0001' ? error.message : 'Sorry, something went wrong and your entry was not saved. Please try again.';
        err.hidden = false; go.disabled = false; go.textContent = 'Enter and pay';
        return;
      }
      // Send the badge for the organisers to approve. The entry is already saved, so a failed upload is not an error.
      const file = badgeInput.hidden ? null : badgeInput.files[0];
      const ext = file && { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file.type];
      if (file && ext && file.size <= 2097152 && window.crypto?.randomUUID) {
        try {
          const path = `pending/${crypto.randomUUID()}.${ext}`;
          const up = await db.storage.from('logo-uploads').upload(path, file, { contentType: file.type, upsert: false });
          if (!up.error) await db.rpc('suggest_club_logo', { p_club: fd.get('club'), p_path: path });
        } catch (e2) { /* the badge can be added later by the organisers */ }
      }
      delete cache.teams;
      // Go to the manager's own entry page, where the places are listed and can be paid for
      if (data.entry_token) { store.set('lyfc-entry', data.entry_token);
        fetch(cfg.supabaseUrl + '/functions/v1/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey }, body: JSON.stringify({ action: 'entry', token: data.entry_token }) }).catch(() => {}); history.replaceState(null, '', location.pathname + '?entry=' + data.entry_token + '#/entry');
        // Straight to the payment page: a place is only reserved, not confirmed, until it is paid for
        if (data.total_due_pence > 0) {
          main.innerHTML = `<h1>Taking you to the payment page…</h1><div class="card"><p>Your entry is not complete until you pay <strong>${esc(fmtMoney(data.total_due_pence))}</strong>. You pay on Stripe's secure page.</p><p class="error" id="pay-err" hidden role="alert"></p><button type="button" class="btn" id="pay-now" disabled>Opening the payment page…</button></div>`;
          window.scrollTo(0, 0);
          const b = document.getElementById('pay-now'); b.addEventListener('click', () => payEntry(data.entry_token, b, document.getElementById('pay-err')));
          await payEntry(data.entry_token, b, document.getElementById('pay-err'));
          return;   // still here only if the payment page could not be opened: the button lets them try again
        }
        await viewEntry(true); window.scrollTo(0, 0); return; }
      main.innerHTML = '<h1>Entry received</h1><div class="card"><p>Thank you. The club will be in touch about payment.</p></div>';
      window.scrollTo(0, 0);
    });
  }

  // ---------- My entry: what has been entered, and card payment ----------
  async function payEntry(token, btn, err) {
    btn.disabled = true; btn.textContent = 'Opening the payment page…'; err.hidden = true;
    try {
      const res = await fetch(cfg.supabaseUrl + '/functions/v1/create-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey }, body: JSON.stringify({ token }) });
      const out = await res.json().catch(() => ({}));
      if (res.ok && /^https:\/\/checkout\.stripe\.com\//.test(out.url || '')) { location.href = out.url; return; }
      err.textContent = out.error || 'The payment page could not be opened. Please try again, or email committee@launtonfc.co.uk.';
    } catch (e) { err.textContent = 'The payment page could not be opened. Please check your connection and try again.'; }
    err.hidden = false; btn.disabled = false; btn.textContent = 'Pay by card';
  }
  async function viewEntry(justEntered) {
    const q = new URLSearchParams(location.search), token = q.get('entry') || store.get('lyfc-entry'), backFromStripe = q.get('paid') === '1';
    const bad = () => { main.innerHTML = '<h1>My entry</h1><div class="card"><p>We could not find that entry. Use the link from your entry email, or <a href="#/find">have your entry link emailed to you</a>.</p></div>'; };
    if (!/^[0-9a-f-]{36}$/i.test(token || '')) return bad();
    const { data: e, error } = await db.rpc('get_entry', { p_token: token });
    if (!error && !e && store.get('lyfc-entry') === token) { store.set('lyfc-entry', null);
      main.innerHTML = '<h1>My entry</h1><div class="card"><p><strong>This entry was not paid for in time, so the place has been released.</strong></p><p>Nothing has been charged. If you still want to play, please enter again.</p><a class="btn" href="#/enter">Enter a team</a></div>'; return; }
    if (error || !e) return bad();
    const payBy = !e.pay_by ? '' : e.is_offer ? new Date(e.pay_by).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
      : new Date(e.pay_by).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
    const editing = viewEntry.editing ? (await db.rpc('get_entry_contact', { p_token: token })).data : null;
    const { data: sheetData } = await db.rpc('get_team_sheets', { p_token: token });
    const sheets = (sheetData || []).filter((x) => x.status === 'pending' || x.status === 'confirmed');
    const openSheet = viewEntry.openSheet || null;
    // withdrawing: the terms come from the server, worked out from the refund policy
    const wdCode = /^[0-9a-f-]{36}$/i.test(q.get('code') || '') && /^\d+$/.test(q.get('withdraw') || '') ? q.get('code') : null;
    if (wdCode && !viewEntry.codeUsed) viewEntry.withdraw = Number(q.get('withdraw'));
    const confirmMode = !!wdCode && !viewEntry.codeUsed && viewEntry.withdraw === Number(q.get('withdraw'));
    const wd = viewEntry.withdraw || null;
    const wdTerms = wd ? (await db.rpc('withdrawal_terms', { p_token: token, p_team_id: wd })).data : null;
    const ukDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const tooOld = (x, dob) => x.born_on_or_after && dob && dob < x.born_on_or_after;
    const playerRow = (x, p, i) => `<div class="player-row"><span class="pr-no">${i + 1}</span>
        <div class="field"><label>Player's name<input name="full_name" maxlength="80" value="${esc(p.full_name || '')}" autocomplete="off"></label></div>
        <div class="field"><label>FAN number (if known)<input name="fan" inputmode="numeric" maxlength="12" value="${esc(p.fan || '')}" autocomplete="off"></label></div>
        <div class="field"><label>Date of birth<input name="dob" type="date" value="${esc(p.dob || '')}"></label></div>
        <div class="field pr-shirt"><label>Shirt no.<input name="shirt_number" inputmode="numeric" maxlength="2" value="${p.shirt_number ?? ''}" autocomplete="off"></label></div>
        <label class="check pr-guest"><input type="checkbox" name="is_guest" ${p.is_guest ? 'checked' : ''}> Guest player</label>
        <div class="field pr-club" ${p.is_guest ? '' : 'hidden'}><label>Guest's own club<input name="guest_club" maxlength="80" value="${esc(p.guest_club || '')}" autocomplete="off"></label></div></div>`;
    const sheetCard = (x) => { const n = x.players.length, guests = x.players.filter((p) => p.is_guest).length, old = x.players.filter((p) => tooOld(x, p.dob));
      const head = `<div class="ag-head"><h3>${esc(x.name)} <span class="small">${esc(x.age_group)}</span></h3>${n ? `<span class="badge open">${n} ${n === 1 ? 'player' : 'players'}${guests ? `, ${guests} guest${guests === 1 ? '' : 's'}` : ''}</span>` : '<span class="badge low">Team sheet needed</span>'}</div>`;
      if (openSheet !== x.team_id) return `<div class="card sheet-card ${n ? '' : 'needs'}" data-team="${x.team_id}">${head}
          ${n ? `<table class="sheet-table"><thead><tr><th>#</th><th>Player</th><th>FAN</th><th>Born</th><th></th></tr></thead><tbody>${x.players.map((p, i) => `<tr><td>${p.shirt_number ?? i + 1}</td><td>${esc(p.full_name)}</td><td>${esc(p.fan || '')}</td><td>${esc(ukDate(p.dob))}</td><td>${p.is_guest ? `<span class="badge">Guest${p.guest_club ? ', ' + esc(p.guest_club) : ''}</span>` : ''}${tooOld(x, p.dob) ? ' <span class="badge low">Too old for this age group</span>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p>Please tell us who is playing: up to 8 players, and no more than 2 of them guests.</p>'}
          ${old.length ? `<p class="error" style="margin:8px 0">${old.length === 1 ? 'One player is' : old.length + ' players are'} too old for ${esc(x.age_group)}. Players must be born on or after ${esc(ukDate(x.born_on_or_after))}. Please correct the sheet or email the committee.</p>` : ''}
          ${x.locked ? '<p class="small">The tournament day has passed, so this sheet can no longer be changed.</p>' : `<button type="button" class="btn ${n ? 'secondary' : ''}" data-sheet="${x.team_id}">${n ? 'Change the team sheet' : 'Fill in the team sheet'}</button>`}</div>`;
      const rows = Array.from({ length: 8 }, (_, i) => x.players[i] || {});
      return `<div class="card sheet-card" data-team="${x.team_id}">${head}
        <form class="sheet-form" novalidate>
          <p class="small">Up to 8 players, and no more than 2 guests. Leave any spare rows empty. ${x.born_on_or_after ? `For ${esc(x.age_group)}, players must be born on or after <strong>${esc(ukDate(x.born_on_or_after))}</strong>.` : ''} The FAN is the player's FA number, shown on their registration in Whole Game System.</p>
          ${rows.map((p, i) => playerRow(x, p, i)).join('')}
          <label class="check"><input type="checkbox" name="declared"> I confirm these players are eligible for this age group, that any guest player has their own club's permission to play, and that each player's parent or carer knows these details are being given to Launton Youth FC for the tournament.</label>
          <p class="small">Only the tournament organisers see these details. They are deleted within 14 days of the end of the tournament. See the <a href="#/privacy" target="_blank" rel="noopener">privacy notice</a>.</p>
          <p class="error" hidden role="alert"></p>
          <div class="share-row"><button type="submit" class="btn">Save team sheet</button><button type="button" class="btn secondary" data-sheet-cancel>Cancel</button></div>
          <p class="small" style="margin:0">Players' details are seen only by the tournament organisers. We use them to check eligibility and run the tournament, and delete them after it.</p>
        </form></div>`; };
    store.set('lyfc-entry', token);
    const link = location.origin + location.pathname + '?entry=' + token + '#/entry';
    const state = (t) => t.status === 'confirmed' ? '<span class="badge open">Confirmed</span>' : t.status === 'waiting_list' ? '<span class="badge low">Waiting list</span>' : t.status === 'withdrawn' ? `<span class="badge full">Withdrawn</span>${t.refund_status === 'paid' ? ` <span class="small">${esc(fmtMoney(t.refund_due_pence || 0))} refunded</span>` : t.refund_status === 'due' ? ` <span class="small">${esc(fmtMoney(t.refund_due_pence || 0))} refund on its way</span>` : ''}`
      : t.payment_status === 'paid' ? '<span class="badge open">Paid</span>' : '<span class="badge low">Not confirmed, payment due</span>';
    const unpaid = e.teams.filter((t) => t.status === 'pending' && t.payment_status === 'unpaid');
    const waitingForStripe = backFromStripe && unpaid.length;
    main.innerHTML = `
      <h1>${justEntered ? 'Entry received' : 'My entry'}</h1>
      <p class="lede">${esc(e.tournament)}</p>
      ${backFromStripe && !unpaid.length && !viewEntry.paidShown ? '<p class="notice" role="status"><strong>Payment received. Thank you.</strong> Your places are confirmed and Stripe has emailed your receipt.</p>' : ''}
      ${waitingForStripe ? '<p class="notice" role="status">Thank you. We are just waiting for the card payment to be confirmed. This page will update by itself.</p>' : ''}
      <div class="card"><table><thead><tr><th>Team</th><th>Age group</th><th>When</th><th>Status</th></tr></thead>
        <tbody>${e.teams.map((t) => `<tr><td><strong>${esc(t.name)}</strong>${t.status !== 'withdrawn' ? ` <button type="button" class="link wd-link plain-link" data-rename="${t.team_id}" data-name="${esc(t.name)}">Rename</button>` : ''}</td><td>${esc(t.age_group)}</td><td>${t.match_date ? esc(fmtDate(t.match_date)) + (t.session === 'AM' ? ', morning' : ', afternoon') : ''}</td><td>${state(t)}${t.status !== 'withdrawn' ? ` <button type="button" class="link wd-link" data-withdraw="${t.team_id}">Withdraw</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      ${viewEntry.confirmSent ? `<p class="notice" role="status"><strong>Check your email.</strong> We have sent a link to ${esc(viewEntry.confirmSent)}. Open it within 2 hours to finish withdrawing. Nothing has been withdrawn yet.</p>` : ''}
      ${viewEntry.withdrawn ? `<p class="notice" role="status"><strong>${esc(viewEntry.withdrawn.team)} has been withdrawn.</strong> ${viewEntry.withdrawn.refund ? (viewEntry.withdrawn.card ? `Your refund of ${esc(fmtMoney(viewEntry.withdrawn.refund))} has been sent back to the card you paid with. It usually shows within 5 to 10 working days.` : `Your refund of ${esc(fmtMoney(viewEntry.withdrawn.refund))} will be paid by bank transfer within 14 business days. Our treasurer will contact you for your bank details.`) : 'There is no refund to pay.'} We have emailed you a confirmation.</p>` : ''}
      ${wdTerms ? (wdTerms.can_withdraw ? `<form class="card withdraw-card" id="withdraw-form" novalidate>
          <h3>${confirmMode ? 'Confirm: withdraw' : 'Withdraw'} ${esc(wdTerms.team)} from the tournament?</h3>
          <p>This gives up your place in ${esc(wdTerms.age_group)} and cannot be undone from this page. ${confirmMode ? 'Press the button below to finish. The organisers are told straight away.' : 'To keep your entry safe, we email a link to the address on your entry, and the team is only withdrawn when that link is opened.'}</p>
          <p><strong>${wdTerms.paid_pence === 0 ? 'Nothing has been paid for this team, so there is no refund.'
            : wdTerms.refund_pence > 0 ? `Refund: ${esc(fmtMoney(wdTerms.refund_pence))}.</strong> That is ${wdTerms.percent === 100 ? 'the full' : 'half of the'} ${esc(fmtMoney(wdTerms.paid_pence))} you paid, less the £1 transaction fee. ${wdTerms.by_card ? 'It goes back to the card you paid with straight away, and usually shows on your statement within 5 to 10 working days.' : 'It is paid by bank transfer within 14 business days, and our treasurer will contact you for your bank details.'}<strong>`
            : `No refund is due.</strong> Under the refund policy the refund period for this tournament has ended.<strong>`}</strong></p>
          <p class="small">See the <a href="#/refunds" target="_blank" rel="noopener">refund policy</a> for the dates.</p>
          ${confirmMode ? '' : `<div class="field"><label>Reason (optional)<textarea name="reason" rows="2" maxlength="500"></textarea></label></div>
          <label class="check"><input type="checkbox" name="sure"> Yes, I want to withdraw ${esc(wdTerms.team)}</label>`}
          <p class="error" hidden role="alert"></p>
          <div class="share-row"><button type="submit" class="btn danger-btn">${confirmMode ? 'Yes, withdraw this team' : 'Email me a link to confirm'}</button><button type="button" class="btn secondary" data-withdraw-cancel>Keep my place</button></div>
        </form>` : `<div class="card withdraw-card"><p>${esc(wdTerms.why || 'This team cannot be withdrawn here.')}</p><button type="button" class="btn secondary" data-withdraw-cancel>Close</button></div>`) : ''}
      ${unpaid.length && !waitingForStripe ? `<div class="card pay-card"><h3>Amount due: ${esc(fmtMoney(e.total_due_pence))}</h3>
          <p>${unpaid.length} ${unpaid.length === 1 ? 'team' : 'teams'} at ${esc(fmtMoney(e.fee_pence))} each. ${e.is_offer ? '<strong>A place has come up from the waiting list.</strong> ' : ''}<strong>Your ${unpaid.length === 1 ? 'place is' : 'places are'} not confirmed until you pay.</strong> ${payBy && e.is_offer ? `The offer is open until ${esc(payBy)}. After that the place goes to the next team on the waiting list.` : payBy ? `${unpaid.length === 1 ? 'It is' : 'They are'} reserved for you until ${esc(payBy)}. After that ${unpaid.length === 1 ? 'it is' : 'they are'} released and you would need to enter again.` : ''}</p>
          ${e.can_pay ? '<p class="error" id="pay-err" hidden role="alert"></p><button type="button" class="btn" id="pay-now">Pay by card</button><p class="small" style="margin:8px 0 0">You pay on Stripe\'s secure page. We never see your card details.</p>'
            : '<p>Online entry has closed, so please email the committee about payment.</p>'}</div>` : ''}
      ${e.teams.some((t) => t.status === 'waiting_list') ? '<p class="small">Waiting list teams have nothing to pay now. We will be in touch if a place comes up.</p>' : ''}
      ${sheets.length ? `<h2>Team sheets</h2><p class="small">Each team needs a team sheet before the tournament. You can change it up to the day your team plays.</p>${viewEntry.sheetSaved ? '<p class="notice" role="status">Team sheet saved. Thank you.</p>' : ''}${sheets.map(sheetCard).join('')}` : ''}
      ${viewEntry.detailsSaved ? '<p class="notice" role="status">Your details have been updated.</p>' : ''}
      ${editing ? `<form class="card form" id="details-form" novalidate><h3>Change my details</h3>
          <p class="small">These are the details the organisers use to contact you about this entry. Emails about the entry go to this address.</p>
          <div class="grid cols-2">
            <div class="field"><label>Manager's name<input name="manager" required maxlength="80" value="${esc(editing.manager_name || '')}" autocomplete="name"></label></div>
            <div class="field"><label>Email<input name="email" type="email" required maxlength="120" value="${esc(editing.email || '')}" autocomplete="email"></label></div>
            <div class="field"><label>Mobile<input name="mobile" type="tel" required maxlength="20" value="${esc(editing.mobile || '')}" autocomplete="tel"></label></div>
          </div>
          <p class="error" hidden role="alert"></p>
          <div class="share-row"><button type="submit" class="btn">Save my details</button><button type="button" class="btn secondary" data-details-cancel>Cancel</button></div>
        </form>` : '<p><button type="button" class="btn secondary" data-details-open>Change my contact details</button></p>'}
      <div class="card"><h3>Keep this link</h3><p class="small">We have also emailed it to you. It brings you back to this page to pay or check your entry. Anyone with the link can see this page, so only share it with people who need it.</p>
        <p class="small" style="overflow-wrap:anywhere"><a href="${esc(link)}">${esc(link)}</a></p><button type="button" class="btn secondary" id="copy-entry">Copy link</button></div>
      <p class="small">Questions? Email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>`;
    document.getElementById('copy-entry').addEventListener('click', async (ev) => { try { await navigator.clipboard.writeText(link); ev.target.textContent = 'Copied'; } catch (x) { /* the link is on the page */ } });
    // the thank-you line is for the moment after paying: once shown, drop it from the address so it does not come back
    if (backFromStripe && !unpaid.length && !viewEntry.paidShown) { viewEntry.paidShown = true; try { history.replaceState(null, '', location.pathname + '?entry=' + token + '#/entry'); } catch (x) { /* ignore */ } }
    const pay = document.getElementById('pay-now'); if (pay) pay.addEventListener('click', () => payEntry(token, pay, document.getElementById('pay-err')));
    viewEntry.sheetSaved = false; viewEntry.withdrawn = null; viewEntry.detailsSaved = false; viewEntry.confirmSent = null;
    main.onclick = (ev) => {
      const open = ev.target.closest('[data-sheet]'), cancel = ev.target.closest('[data-sheet-cancel]');
      const wdOpen = ev.target.closest('[data-withdraw]'), wdCancel = ev.target.closest('[data-withdraw-cancel]');
      if (wdOpen) { viewEntry.withdraw = Number(wdOpen.dataset.withdraw); viewEntry().then(() => main.querySelector('.withdraw-card')?.scrollIntoView({ block: 'center', behavior: 'smooth' })); }
      if (wdCancel) { viewEntry.withdraw = null; if (wdCode) { viewEntry.codeUsed = true; history.replaceState(null, '', location.pathname + '?entry=' + token + '#/entry'); } viewEntry(); }
      if (ev.target.closest('[data-details-open]')) { viewEntry.editing = true; viewEntry().then(() => document.getElementById('details-form')?.scrollIntoView({ block: 'center', behavior: 'smooth' })); }
      if (ev.target.closest('[data-details-cancel]')) { viewEntry.editing = false; viewEntry(); }
      const rn = ev.target.closest('[data-rename]');
      if (rn) { const td = rn.closest('td');
        td.innerHTML = `<form class="rename-form" data-team="${rn.dataset.rename}"><input name="name" maxlength="80" value="${esc(rn.dataset.name)}" aria-label="Team name"><span class="small" style="flex-basis:100%">Change the team name part only, for example Yellow. The club and age group are added for you.</span><button type="submit" class="btn">Save</button><button type="button" class="btn secondary" data-rename-cancel>Cancel</button><p class="error" hidden role="alert"></p></form>`;
        td.querySelector('input').focus(); }
      if (ev.target.closest('[data-rename-cancel]')) viewEntry();
      if (open) { viewEntry.openSheet = Number(open.dataset.sheet); viewEntry().then(() => main.querySelector('.sheet-form')?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }
      if (cancel) { viewEntry.openSheet = null; viewEntry(); }
    };
    main.onchange = (ev) => { if (ev.target.name === 'is_guest') { const club = ev.target.closest('.player-row').querySelector('.pr-club'); club.hidden = !ev.target.checked; } };
    main.onsubmit = async (ev) => {
      const df = ev.target.closest('#details-form');
      if (df) {
        ev.preventDefault();
        const derr = df.querySelector('.error'); derr.hidden = true;
        if (!df.checkValidity()) { df.reportValidity(); return; }
        const fd = new FormData(df);
        const { error: e3 } = await db.rpc('update_entry', { p_token: token, p_manager: fd.get('manager'), p_email: fd.get('email'), p_mobile: fd.get('mobile') });
        if (e3) { derr.textContent = e3.code === 'P0001' ? e3.message : 'Sorry, that did not save. Please try again.'; derr.hidden = false; return; }
        viewEntry.editing = false; viewEntry.detailsSaved = true; await viewEntry(); return;
      }
      const rf = ev.target.closest('.rename-form');
      if (rf) {
        ev.preventDefault();
        const rerr = rf.querySelector('.error'); rerr.hidden = true;
        const { error: e4 } = await db.rpc('rename_team', { p_token: token, p_team_id: Number(rf.dataset.team), p_name: rf.querySelector('[name=name]').value });
        if (e4) { rerr.textContent = e4.code === 'P0001' ? e4.message : 'Sorry, that did not save. Please try again.'; rerr.hidden = false; return; }
        delete cache.teams; await viewEntry(); return;
      }
      const wf = ev.target.closest('#withdraw-form');
      if (wf) {
        ev.preventDefault();
        const werr = wf.querySelector('.error'), wbtn = wf.querySelector('button[type=submit]'); werr.hidden = true;
        const call = async (payload) => { try { const res = await fetch(cfg.supabaseUrl + '/functions/v1/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey }, body: JSON.stringify(payload) });
          return { ok: res.ok, out: await res.json().catch(() => ({})) }; } catch (x) { return { ok: false, out: {} }; } };
        if (!confirmMode) {
          // step 1: ask for the confirmation email
          if (!wf.querySelector('[name=sure]').checked) { werr.textContent = 'Please tick the box to say you want to withdraw.'; werr.hidden = false; return; }
          wbtn.disabled = true; wbtn.textContent = 'Sending…';
          const r1 = await call({ action: 'withdraw_request', token, team_id: viewEntry.withdraw, reason: wf.querySelector('[name=reason]').value });
          if (!r1.ok || !r1.out.sent) { werr.textContent = r1.out.error || 'Sorry, that did not work. Please email committee@launtonfc.co.uk.'; werr.hidden = false; wbtn.disabled = false; wbtn.textContent = 'Email me a link to confirm'; return; }
          viewEntry.withdraw = null; viewEntry.confirmSent = r1.out.to || 'the address on your entry'; await viewEntry();
          main.querySelector('.notice')?.scrollIntoView({ block: 'center' });
          return;
        }
        // step 2: arrived from the emailed link
        wbtn.disabled = true; wbtn.textContent = 'Withdrawing…';
        let out = {}; let okRes = false;
        try { const res = await fetch(cfg.supabaseUrl + '/functions/v1/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey }, body: JSON.stringify({ action: 'withdraw', token, team_id: viewEntry.withdraw, code: wdCode }) });
          out = await res.json().catch(() => ({})); okRes = res.ok && out.withdrawn; } catch (x) { /* handled below */ }
        if (!okRes) { werr.textContent = out.error || 'Sorry, that did not work. Please email committee@launtonfc.co.uk.'; werr.hidden = false; wbtn.disabled = false; wbtn.textContent = 'Yes, withdraw this team'; return; }
        delete cache.teams; viewEntry.codeUsed = true; history.replaceState(null, '', location.pathname + '?entry=' + token + '#/entry');
        const done = { team: wdTerms.team, refund: out.refund_pence, card: !!out.refunded_to_card };
        viewEntry.withdraw = null; viewEntry.withdrawn = done; await viewEntry();
        main.querySelector('.notice')?.scrollIntoView({ block: 'center' });
        return;
      }
      const form = ev.target.closest('.sheet-form'); if (!form) return;
      ev.preventDefault();
      const err = form.querySelector('.error'), btn = form.querySelector('button[type=submit]'); err.hidden = true;
      const say = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
      const players = [...form.querySelectorAll('.player-row')].map((r) => ({ full_name: r.querySelector('[name=full_name]').value.trim(), fan: r.querySelector('[name=fan]').value.trim(), dob: r.querySelector('[name=dob]').value,
        shirt_number: r.querySelector('[name=shirt_number]').value.trim(), is_guest: r.querySelector('[name=is_guest]').checked, guest_club: r.querySelector('[name=guest_club]').value.trim() }))
        .filter((p) => p.full_name || p.fan || p.dob);
      if (!players.length) return say('Please add at least one player.');
      const half = players.find((p) => !p.full_name || !p.dob);
      if (half) return say(`Please give a name and date of birth for ${half.full_name || 'every player'}.`);
      if (players.filter((p) => p.is_guest).length > 2) return say('A team can have no more than 2 guest players.');
      if (!form.querySelector('[name=declared]').checked) return say('Please tick the declaration before saving.');
      btn.disabled = true;
      const { error: er } = await db.rpc('save_team_sheet', { p_token: token, p_team_id: Number(form.closest('.sheet-card').dataset.team), p_players: players, p_declared: true });
      if (er) { btn.disabled = false; return say(er.code === 'P0001' ? er.message : 'Sorry, the team sheet was not saved. Please try again.'); }
      viewEntry.openSheet = null; viewEntry.sheetSaved = true; await viewEntry();
      main.querySelector('.notice')?.scrollIntoView({ block: 'center' });
    };
    // Stripe confirms to us separately, usually within a few seconds: check again until it has
    if (waitingForStripe) { const tries = Number(viewEntry.tries || 0); if (tries < 10) { viewEntry.tries = tries + 1; setTimeout(() => { if (location.hash.startsWith('#/entry')) viewEntry().catch(() => {}); }, 3000); } }
  }

  // ---------- Sponsors ----------
  async function viewSponsors() {
    const [s, ags, pitches, sponsors] = await Promise.all([getSettings(), getAgeGroups(), getPitches(), getSponsors()]);
    const byPitch = {}, byAg = {};
    sponsors.forEach((sp) => { if (sp.kind === 'pitch') byPitch[sp.pitch_id] = sp; if (sp.kind === 'age_group') byAg[sp.age_group_id] = sp; });
    const form = safeUrl(s.sponsor_form_url);
    const cta = form ? `<a class="btn secondary" href="${esc(form)}" target="_blank" rel="noopener">Use the enquiry form</a>` : '';
    // pitches and age groups that are sold, or that someone is paying for right now
    const { data: takenNow } = await db.rpc('sponsor_slots_taken', { p_tournament_id: s.id });
    const busyP = new Set((takenNow && takenNow.pitches) || []), busyA = new Set((takenNow && takenNow.age_groups) || []);
    const qs = new URLSearchParams(location.search), spToken = /^[0-9a-f-]{36}$/i.test(qs.get('sponsor') || '') ? qs.get('sponsor') : null;
    let mine = null;
    if (spToken) {
      mine = (await db.rpc('get_sponsorship', { p_token: spToken })).data;
      // just back from paying: the payment can take a few seconds to be confirmed
      if (mine && mine.payment_status !== 'paid' && qs.get('paid') === '1' && (viewSponsors.tries = (viewSponsors.tries || 0) + 1) <= 10) setTimeout(() => { if (location.hash === '#/sponsors') viewSponsors(); }, 3000);
      if (mine && mine.payment_status === 'paid') delete cache.sponsors;
    }
    const buying = viewSponsors.buying || null;   // { kind, id, label, price }
    const item = (label, sp, kind, id, busy, price) => `<li><span>${esc(label)}</span>${sp
      ? `<span class="badge full">${sponsorName(sp) ? 'Sponsored by ' + esc(sponsorName(sp)) : 'Sold'}</span>`
      : busy ? '<span class="badge low">Reserved</span>'
      : `<span><span class="badge open">Available</span> ${price > 0 ? `<button type="button" class="link" data-sponsor="${kind}:${id}" data-label="${esc(label)}" data-price="${price}">Sponsor this</button>` : ''}</span>`}</li>`;
    const pitchLeft = pitches.filter((p) => !byPitch[p.id] && !busyP.has(p.id)).length, agLeft = ags.filter((a) => !byAg[a.id] && !busyA.has(a.id)).length;
    const banner = mine ? (mine.payment_status === 'paid'
      ? `<div class="notice" role="status"><strong>Thank you. ${esc(mine.name)} is now the sponsor of ${esc(mine.label)}.</strong> We received your payment of ${esc(fmtMoney(mine.amount_paid_pence || 0))} and have emailed you a confirmation. ${safeUrl(mine.invoice_url) ? `<a href="${esc(safeUrl(mine.invoice_url))}" target="_blank" rel="noopener">View or download your invoice</a>.` : 'Your invoice arrives by email from Stripe, our card payment provider.'} ${mine.has_logo ? '' : 'To add your logo, reply to the confirmation email with it attached.'}</div>`
      : qs.get('paid') === '1' ? '<p class="notice" role="status">Thank you. We are just waiting for the card payment to be confirmed. This page will update by itself.</p>'
      : `<div class="card pay-card"><h3>${esc(mine.label)} is reserved for ${esc(mine.name)}</h3><p>It is not yours until it is paid for. The reservation lasts 45 minutes.</p><p class="error" id="sp-pay-err" hidden role="alert"></p><button type="button" class="btn" id="sp-pay">Pay by card</button></div>`) : (spToken && qs.get('paid') !== '1' ? '<p class="notice" role="status">That reservation has run out and nothing was charged. Please choose your sponsorship again.</p>' : '');
    const buyForm = buying ? `<form class="card form pay-card" id="sponsor-form" novalidate>
        <h3>Sponsor ${esc(buying.label)} · ${esc(fmtMoney(buying.price))}</h3>
        <p class="small">Fill this in, then pay by card on Stripe's secure page. You are emailed a paid invoice straight away. ${esc(buying.label)} is only yours once it is paid for.</p>
        <div class="grid cols-2">
          <div class="field"><label>Business name (as you want it shown)<input name="name" required maxlength="80" autocomplete="organization"></label></div>
          <div class="field"><label>Website (optional)<input name="website" type="url" placeholder="https://" maxlength="200"></label></div>
          <div class="field"><label>Your name<input name="contact" required maxlength="80" autocomplete="name"></label></div>
          <div class="field"><label>Email (the invoice goes here)<input name="email" type="email" required maxlength="120" autocomplete="email"></label></div>
          <div class="field"><label>Phone (optional)<input name="phone" type="tel" maxlength="20" autocomplete="tel"></label></div>
          <div class="field"><label>Logo (optional, PNG or JPG up to 2 MB)<input name="logo" type="file" accept="image/png,image/jpeg,image/webp"></label></div>
        </div>
        <p class="small">Your invoice address is taken on the payment page. Your logo goes on the site once the organisers have checked it.</p>
        <p class="error" hidden role="alert"></p>
        <div class="share-row"><button type="submit" class="btn">Continue to payment</button><button type="button" class="btn secondary" data-sponsor-cancel>Cancel</button></div>
      </form>` : '';
    main.innerHTML = `
      <h1>Sponsor the tournament</h1>
      ${banner}
      <p class="lede">Put your business in front of hundreds of visiting families, coaches and players over three days, and support grassroots football in Launton.</p>
      <div class="grid cols-2">
        <div class="card">
          <h3>Pitch sponsor · ${esc(fmtMoney(s.pitch_sponsor_pence))}</h3>
          <p>One business per pitch, covering all three tournament days.</p>
          <ul><li>Your business name on your pitch in the fixtures and results.</li>
            <li>Your logo and website link on every page of this site.</li>
            <li>You are welcome to display your own banner beside your pitch.</li></ul>
          <p class="small" style="margin-top:10px">${pitchLeft} of ${pitches.length} available</p>
          <ul class="avail">${pitches.map((p) => item(p.name, byPitch[p.id], 'pitch', p.id, busyP.has(p.id), s.pitch_sponsor_pence)).join('')}</ul>
        </div>
        <div class="card">
          <h3>Age group sponsor · ${esc(fmtMoney(s.age_group_sponsor_pence))}</h3>
          <p>One business or club per age group.</p>
          <ul><li>Your name shown against that age group.</li>
            <li>Your logo and website link on every page of this site.</li></ul>
          <p class="small" style="margin-top:10px">${agLeft} of ${ags.length} available</p>
          <ul class="avail">${ags.map((a) => item(a.name, byAg[a.id], 'age_group', a.id, busyA.has(a.id), s.age_group_sponsor_pence)).join('')}</ul>
        </div>
      </div>
      ${buyForm}
      <h2>How to sponsor</h2>
      <div class="card">
        <p>Sponsorship is first come, first served. Choose <strong>Sponsor this</strong> next to any available pitch or age group, pay by card, and you are emailed a paid invoice straight away.</p>
        <p class="small">Would you rather talk to us first, or pay another way? Email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>
        <p>${cta}</p>
      </div>`;
    const paySponsor = async (token, btn, err) => {
      btn.disabled = true; const label = btn.textContent; btn.textContent = 'Opening the payment page…'; err.hidden = true;
      try {
        const res = await fetch(cfg.supabaseUrl + '/functions/v1/create-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey }, body: JSON.stringify({ sponsor_token: token }) });
        const out = await res.json().catch(() => ({}));
        if (res.ok && /^https:\/\/checkout\.stripe\.com\//.test(out.url || '')) { location.href = out.url; return; }
        err.textContent = out.error || 'The payment page could not be opened. Please try again, or email committee@launtonfc.co.uk.';
      } catch (x) { err.textContent = 'The payment page could not be opened. Please check your connection and try again.'; }
      err.hidden = false; btn.disabled = false; btn.textContent = label;
    };
    const spPay = document.getElementById('sp-pay'); if (spPay) spPay.addEventListener('click', () => paySponsor(spToken, spPay, document.getElementById('sp-pay-err')));
    main.onclick = (ev) => {
      const pick = ev.target.closest('[data-sponsor]');
      if (pick) { const [kind, id] = pick.dataset.sponsor.split(':'); viewSponsors.buying = { kind, id: Number(id), label: pick.dataset.label, price: Number(pick.dataset.price) };
        viewSponsors().then(() => document.getElementById('sponsor-form')?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }
      if (ev.target.closest('[data-sponsor-cancel]')) { viewSponsors.buying = null; viewSponsors(); }
    };
    main.onsubmit = async (ev) => {
      const f = ev.target.closest('#sponsor-form'); if (!f) return;
      ev.preventDefault();
      const err = f.querySelector('.error'), btn = f.querySelector('button[type=submit]'); err.hidden = true;
      if (!f.checkValidity()) { f.reportValidity(); return; }
      const fd = new FormData(f);
      btn.disabled = true; btn.textContent = 'Reserving…';
      // the logo goes to a private folder for the organisers to check; a failed upload does not stop the sponsorship
      let logoPath = null; const file = fd.get('logo');
      const ext = file && file.size && { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file.type];
      if (ext && file.size <= 2097152 && window.crypto?.randomUUID) {
        try { const path = `pending/${crypto.randomUUID()}.${ext}`; const up = await db.storage.from('logo-uploads').upload(path, file, { contentType: file.type, upsert: false }); if (!up.error) logoPath = path; } catch (x) { /* they can email it instead */ }
      }
      const { data, error } = await db.rpc('sponsor_reserve', { p_kind: buying.kind, p_target: buying.id, p_name: fd.get('name'), p_contact: fd.get('contact'), p_email: fd.get('email'),
        p_phone: fd.get('phone'), p_website: fd.get('website'), p_address: null, p_logo_path: logoPath });
      if (error || !data) { err.textContent = error && error.code === 'P0001' ? error.message : 'Sorry, something went wrong and nothing was reserved. Please try again.'; err.hidden = false; btn.disabled = false; btn.textContent = 'Continue to payment'; return; }
      viewSponsors.buying = null;
      history.replaceState(null, '', location.pathname + '?sponsor=' + data.pay_token + '#/sponsors');
      await paySponsor(data.pay_token, btn, err);
    };
  }

  // ---------- Sponsor strip on every page ----------
  async function renderSponsorStrip() {
    const el = document.getElementById('sponsor-strip');
    if (!el) return;
    try {
      const [sponsors, ags, pitches] = await Promise.all([getSponsors(), getAgeGroups(), getPitches()]);
      const named = sponsors.filter((sp) => sp.name);
      const label = (sp) => sp.kind === 'pitch' ? (pitches.find((p) => p.id === sp.pitch_id)?.name || 'Pitch') + ' sponsor'
        : sp.kind === 'age_group' ? (ags.find((a) => a.id === sp.age_group_id)?.name || 'Age group') + ' sponsor' : 'Tournament sponsor';
      const cta = (extra = '') => `<a class="sponsor cta-tile" href="#/sponsors" ${extra}><span class="sp-label">Pitches and age groups available</span><strong>Your business here</strong></a>`;
      // one set of tiles, repeated until it is long enough to fill a wide screen, then doubled so the loop is seamless
      const set = (extra) => named.map((sp) => sponsorTile(sp, label(sp), extra)).concat(cta(extra));
      const reps = Math.max(1, Math.ceil(8 / (named.length + 1)));
      const half = (extra) => Array.from({ length: reps }, () => set(extra).join('')).join('');
      el.innerHTML = `<div class="wrap"><p class="strip-title">${named.length ? 'Thank you to our sponsors' : 'Sponsor the Launton tournament'}</p></div>
        <div class="sponsor-marquee"><div class="sponsor-track" style="animation-duration:${(named.length + 1) * reps * 6}s">
          <div class="sponsor-half">${set('').join('')}${reps > 1 ? `<span class="sp-repeat" aria-hidden="true">${Array.from({ length: reps - 1 }, () => set('tabindex="-1"').join('')).join('')}</span>` : ''}</div>
          <div class="sponsor-half sp-repeat" aria-hidden="true">${half('tabindex="-1"')}</div>
        </div></div>`;
    } catch (e) { el.innerHTML = ''; }
  }

  // ---------- My team ----------
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };
  async function viewMyTeam() {
    delete cache.matches; delete cache.teams;
    const [s, ags, groups, allTeams, matches, clubs, sponsors] = await Promise.all([getSettings(), getAgeGroups(), getGroups(), getTeams(), getMatches(), getClubs(), getSponsors()]);
    const teams = allTeams.filter((t) => t.status === 'confirmed'), crest = crestMaker(teams, clubs);
    const key = 'lyfc-my-team-' + s.year, agName = (id) => ags.find((a) => a.id === id)?.name || '';
    // A shared link (?team=123) opens straight on that team and remembers it on this device
    const linked = new URLSearchParams(location.search).get('team');
    if (linked && teams.some((t) => String(t.id) === linked)) {
      store.set(key, linked);
      const u = new URL(location.href); u.searchParams.delete('team'); history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
    const mine = teams.find((t) => String(t.id) === store.get(key));
    if (!mine) {
      main.innerHTML = `
        <h1>My team</h1>
        <p class="lede">Type your team's name to see its fixtures, results and league table in one place. This device will remember your choice.</p>
        <div class="card form"><div class="field"><label>Team name<input id="team-find" autocomplete="off" placeholder="Start typing your team name"></label></div>
          <ul class="team-results" id="team-results" aria-live="polite"></ul></div>`;
      const box = document.getElementById('team-find'), out = document.getElementById('team-results');
      const show = () => {
        const f = box.value.trim().toLowerCase();
        if (f.length < 2) { out.innerHTML = teams.length ? '<li class="small">Type at least two letters.</li>' : '<li class="small">No teams have been confirmed yet.</li>'; return; }
        const hits = teams.filter((t) => t.name.toLowerCase().includes(f)).sort((a, b) => a.name.localeCompare(b.name) || agName(a.age_group_id).localeCompare(agName(b.age_group_id))).slice(0, 30);
        out.innerHTML = hits.length ? hits.map((t) => `<li><button type="button" data-team="${t.id}">${crest(t.id)}<span><strong>${esc(t.name)}</strong> <span class="small">${esc(agName(t.age_group_id))}</span></span></button></li>`).join('')
          : '<li class="small">No team found with that name. Check the spelling, or look under Fixtures.</li>';
      };
      box.addEventListener('input', show); show(); box.focus();
      out.addEventListener('click', (e) => { const b = e.target.closest('button[data-team]'); if (!b) return; store.set(key, b.dataset.team); viewMyTeam(); });
      return;
    }
    const ag = ags.find((a) => a.id === mine.age_group_id), grp = groups.find((g) => g.id === mine.group_id);
    const games = matches.filter((m) => m.home_team_id === mine.id || m.away_team_id === mine.id);
    const isDone = (m) => m.status === 'final' && m.home_score != null && m.away_score != null;
    const next = games.find((m) => !isDone(m) && !m.walkover);
    const oppo = (m) => (m.home_team_id === mine.id ? { id: m.away_team_id, name: m.away?.name || m.away_placeholder } : { id: m.home_team_id, name: m.home?.name || m.home_placeholder });
    const result = (m) => { const f = m.home_team_id === mine.id ? m.home_score : m.away_score, a = m.home_team_id === mine.id ? m.away_score : m.home_score;
      let r = f > a ? 'W' : f < a ? 'L' : 'D';
      if (r === 'D' && m.home_pens != null && m.away_pens != null) { const pf = m.home_team_id === mine.id ? m.home_pens : m.away_pens, pa = m.home_team_id === mine.id ? m.away_pens : m.home_pens; r = pf > pa ? 'W' : 'L'; }
      return { r, text: `${f} – ${a}${m.home_pens != null ? ` (${m.home_team_id === mine.id ? m.home_pens : m.away_pens}–${m.home_team_id === mine.id ? m.away_pens : m.home_pens} pens)` : ''}` }; };
    const stage = (m) => (m.stage === 'group' ? (m.grp?.name || 'Group') : STAGE[m.stage]);
    const gameRow = (m) => { const o = oppo(m), d = isDone(m), res = d ? result(m) : null;
      return `<div class="my-game"><span class="time">${m.kickoff ? fmtTime(m.kickoff) : 'TBC'}</span>
        <span class="vs">${o.id ? crest(o.id) : ''}<span><strong>${esc(o.name || 'To be decided')}</strong><br><span class="small">${esc(m.match_code || '')} · ${esc(stage(m))}${m.pitch ? ' · ' + esc(m.pitch.name) : ''}${m.walkover ? ' · walkover' : ''}</span></span></span>
        <span class="res">${d ? `<span class="badge res-${res.r}">${res.r}</span> <strong>${esc(res.text)}</strong>` : '<span class="small">To play</span>'}</span></div>`; };
    const tables = window.LYFC_STANDINGS.computeTables(teams.filter((t) => t.group_id), matches, s), rows = grp ? (tables[grp.id] || []) : [];
    const pos = rows.find((r) => r.team_id === mine.id);
    main.innerHTML = `
      <div class="my-head">${crest(mine.id)}<div><h1>${esc(mine.name)}</h1><p class="lede" style="margin:0">${esc(ag?.name || '')}${grp ? ' · ' + esc(grp.name) : ''}${ag?.match_date ? ' · ' + esc(fmtDate(ag.match_date)) + (ag.session === 'AM' ? ', morning' : ', afternoon') : ''}</p></div>
        <button type="button" class="btn secondary" id="change-team">Change team</button></div>
      <div class="share-row"><button type="button" class="btn" id="share-team">Share with parents</button><button type="button" class="btn secondary" id="qr-team">Show QR code</button><span class="small" id="share-note" role="status"></span></div>
      <div id="team-qr" hidden></div>
      ${fixedSponsors(ag, sponsors, matches)}
      ${next ? `<h2>Next game</h2><div class="card next-game"><div class="big">${next.kickoff ? fmtTime(next.kickoff) : 'Time to be confirmed'}${next.pitch ? ' · ' + esc(next.pitch.name) : ''}</div>
        <div>${esc(mine.name)} v <strong>${esc(oppo(next).name || 'To be decided')}</strong> <span class="small">${esc(next.match_code || '')} · ${esc(stage(next))}</span></div></div>`
        : (games.length ? '<h2>Next game</h2><div class="card"><p>No more games scheduled for this team.</p></div>' : '')}
      <h2>Fixtures and results</h2>
      ${games.length ? `<div class="card">${games.map(gameRow).join('')}</div>` : '<p class="empty">Fixtures will appear here once they have been published.</p>'}
      ${!ag?.tables_confirmed_at && games.length ? '<p class="small">Knockout games are added here once the control hub confirms the league tables.</p>' : ''}
      ${rows.length ? `<h2>${esc(grp.name)} table</h2>
        <div class="card table-scroll"><table><thead><tr><th class="pos">#</th><th>Team</th><th class="num">P</th><th class="num">W</th><th class="num">D</th><th class="num">L</th><th class="num">GF</th><th class="num">GA</th><th class="num">GD</th><th class="num">Pts</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr class="${i < 2 ? 'cup' : i < 4 ? 'plate' : ''}${r.team_id === mine.id ? ' me' : ''}"><td class="pos">${i + 1}</td><td class="team-cell">${crest(r.team_id)}${esc(r.team_name)}${r.absent ? ' <span class="badge off-site">Not on site</span>' : ''}</td>
          <td class="num">${r.played}</td><td class="num">${r.won}</td><td class="num">${r.drawn}</td><td class="num">${r.lost}</td><td class="num">${r.goals_for}</td><td class="num">${r.goals_against}</td><td class="num">${r.goal_difference > 0 ? '+' : ''}${r.goal_difference}</td><td class="num pts">${r.points}</td></tr>`).join('')}</tbody></table></div>
        <p class="small" style="margin-top:8px">${pos ? `${esc(mine.name)} ${ag?.tables_confirmed_at ? 'finished' : 'are currently'} ${['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][pos.position - 1] || pos.position + 'th'}. ` : ''}The top two go into the Cup, third and fourth into the Plate. ${ag?.tables_confirmed_at ? 'This table is final.' : 'This table is provisional until confirmed by the control hub.'}</p>` : ''}`;
    document.getElementById('change-team').addEventListener('click', () => { store.set(key, null); viewMyTeam(); });
    const shareUrl = (() => { const u = new URL(location.origin + location.pathname); if (!s.is_current) u.searchParams.set('year', s.year); u.searchParams.set('team', mine.id); return u.toString() + '#/my-team'; })();
    const note = document.getElementById('share-note');
    document.getElementById('share-team').addEventListener('click', async () => {
      const text = `${mine.name} at the Launton tournament: fixtures, pitch, results and table`;
      try {
        if (navigator.share) { await navigator.share({ title: mine.name, text, url: shareUrl }); return; }
        await navigator.clipboard.writeText(shareUrl); note.textContent = 'Link copied. Paste it into your team chat.';
      } catch (e) { if (e && e.name !== 'AbortError') note.textContent = shareUrl; }
    });
    document.getElementById('qr-team').addEventListener('click', async (e) => {
      const box = document.getElementById('team-qr');
      if (!box.hidden) { box.hidden = true; e.target.textContent = 'Show QR code'; return; }
      try {
        if (!window.qrcode) await new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js'; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); });
        const qr = window.qrcode(0, 'M'); qr.addData(shareUrl); qr.make();
        box.innerHTML = `<div class="team-qr">${qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}<strong>${esc(mine.name)}</strong><span class="small">Scan to follow this team</span></div>`;
        box.hidden = false; e.target.textContent = 'Hide QR code';
      } catch (err) { note.textContent = 'The QR code could not be loaded. Use Share with parents instead.'; }
    });
  }

  // ---------- Volunteer rota ----------
  // Cover for a rota slot in half-hour steps: [{from, to, count}] with neighbouring steps of the same count joined up
  const tMins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  const tText = (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  function coverage(x) {
    const s = tMins(x.start_time), e = tMins(x.end_time), segs = [];
    for (let t = s; t < e; t += 30) { const to = Math.min(t + 30, e);
      const c = x.people.filter((g) => tMins(g.from_time || x.start_time) <= t && tMins(g.to_time || x.end_time) >= to).length, last = segs[segs.length - 1];
      if (last && last.count === c) last.to = to; else segs.push({ from: t, to, count: c }); }
    return segs;
  }
  const coverBar = (x) => `<div class="cov" role="img" aria-label="Cover through the slot">${coverage(x).map((g) => `<span class="${g.count >= x.needed ? 'ok' : g.count ? 'part' : 'none'}" style="flex:${g.to - g.from}" title="${tText(g.from)} to ${tText(g.to)}: ${g.count} of ${x.needed}"></span>`).join('')}</div>`;
  const gaps = (x) => coverage(x).filter((g) => g.count < x.needed);
  const hoursOf = (x, g) => (tMins(g.from_time || x.start_time) === tMins(x.start_time) && tMins(g.to_time || x.end_time) === tMins(x.end_time) ? '' : `${tText(tMins(g.from_time || x.start_time))} to ${tText(tMins(g.to_time || x.end_time))}`);
  const volMine = () => { try { return JSON.parse(store.get('lyfc-volunteer') || '{}'); } catch (e) { return {}; } };
  async function viewVolunteer(openShift) {
    const s = await getSettings();
    const { data: shifts, error } = await db.from('volunteer_shifts').select('*, pitch:pitches!volunteer_shifts_pitch_id_fkey(name), pitch2:pitches!volunteer_shifts_pitch_id_2_fkey(name), people:volunteer_signups(id,display_name,from_time,to_time)').eq('tournament_id', s.id).order('shift_date').order('start_time').order('role');
    if (error) throw error;
    // slots people can sign up for first, then the ones the club arranges, each in pitch order
    shifts.sort((x, y) => x.shift_date.localeCompare(y.shift_date) || Number(y.open_signup) - Number(x.open_signup) || x.role.localeCompare(y.role) || String(x.pitch?.name || '').localeCompare(String(y.pitch?.name || ''), undefined, { numeric: true }) || String(x.start_time).localeCompare(String(y.start_time)));
    const mine = volMine(), days = [...new Set(shifts.map((x) => x.shift_date))];
    const timeOpts = (x, sel) => { const out = []; for (let t = tMins(x.start_time); t <= tMins(x.end_time); t += 30) out.push(`<option ${t === sel ? 'selected' : ''}>${tText(t)}</option>`); if ((tMins(x.end_time) - tMins(x.start_time)) % 30) out.push(`<option ${tMins(x.end_time) === sel ? 'selected' : ''}>${tText(tMins(x.end_time))}</option>`); return out.join(''); };
    const card = (x) => { const need = gaps(x), isMine = x.people.some((p) => mine[p.id]), firstGap = need[0];
      return `<div class="card vol-card" data-shift="${x.id}">
        <h3>${esc(x.role)}${x.pitch ? ' · ' + esc(x.pitch.name) + (x.pitch2 ? ' and ' + esc(x.pitch2.name.replace(/^Pitch\s*/i, '')) : '') : ''}</h3>
        <div class="when">${hhmm(x.start_time)} to ${hhmm(x.end_time)} · ${x.needed} ${x.needed === 1 ? 'person' : 'people'} at a time</div>
        ${x.notes ? `<p class="small" style="margin:4px 0 0">${esc(x.notes)}</p>` : ''}
        ${coverBar(x)}
        ${need.length ? `<p class="small need-line"><strong>Still needed:</strong> ${need.map((g) => `${tText(g.from)} to ${tText(g.to)} (${x.needed - g.count} more)`).join(', ')}</p>` : '<p class="small need-line"><strong>Fully covered. Thank you.</strong></p>'}
        ${x.people.length ? `<ul class="vol-names">${x.people.map((p) => `<li class="${mine[p.id] ? 'me' : ''}">${esc(p.display_name)}${mine[p.id] ? ' (you)' : ''}${hoursOf(x, p) ? ` <span class="small">${hoursOf(x, p)}</span>` : ''}</li>`).join('')}</ul>` : ''}
        ${isMine ? `<p class="small"><strong>You are signed up. Thank you.</strong> <button type="button" class="link" data-cancel="${x.people.find((p) => mine[p.id]).id}" style="padding:0;margin:0">Take my name off</button></p>`
          : !x.open_signup ? '<p class="small">Arranged by the club.</p>'
          : !need.length ? ''
          : openShift === x.id ? `<form novalidate>
              <div class="two"><div class="field"><label>I can help from<select name="from">${timeOpts(x, firstGap.from)}</select></label></div>
                <div class="field"><label>Until<select name="to">${timeOpts(x, need[need.length - 1].to)}</select></label></div></div>
              <p class="small" style="margin:0">Do the whole slot or just part of it. Any time you can give helps.</p>
              <div class="field"><label>Your name<input name="name" required maxlength="80" autocomplete="name"></label></div>
              <div class="field"><label>Mobile number<input name="mobile" type="tel" required maxlength="20" autocomplete="tel"></label></div>
              <div class="field"><label>Email (optional)<input name="email" type="email" maxlength="120" autocomplete="email"></label></div>
              <p class="error" hidden role="alert"></p><button type="submit" class="btn">Put my name down</button>
              <p class="small" style="margin:0">Only your first name and initial is shown on this page. Your number is seen by the organisers only.</p></form>`
          : `<button type="button" class="btn" data-open="${x.id}">I can help</button>`}
      </div>`; };
    main.innerHTML = `
      <h1>Volunteer at the tournament</h1>
      <p class="lede">The tournament is run by volunteers. Each job below shows the hours we need covered. Pick one and choose the hours you can do, whether that is the whole slot or just part of it. Thank you.</p>
      <p class="small cov-key"><span class="cov"><span class="ok" style="flex:1"></span></span> covered <span class="cov"><span class="part" style="flex:1"></span></span> more help needed <span class="cov"><span class="none" style="flex:1"></span></span> nobody yet</p>
      ${shifts.length ? days.map((d) => `<section class="vol-day"><h2>${esc(fmtDate(d))}</h2><div class="vol-grid">${shifts.filter((x) => x.shift_date === d).map(card).join('')}</div></section>`).join('')
        : '<p class="empty">The volunteer rota has not been published yet. Please check back soon.</p>'}
      <p class="small" style="margin-top:16px">Questions? Email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>`;
    main.onclick = async (e) => {
      const open = e.target.closest('[data-open]'), cancel = e.target.closest('[data-cancel]');
      if (open) { await viewVolunteer(Number(open.dataset.open)); main.querySelector('.vol-card form input')?.focus(); }
      if (cancel) { const id = Number(cancel.dataset.cancel); cancel.disabled = true;
        const { error: er } = await db.rpc('volunteer_cancel', { p_signup: id, p_token: mine[id] });
        if (!er) { delete mine[id]; store.set('lyfc-volunteer', JSON.stringify(mine)); }
        viewVolunteer(); }
    };
    main.onsubmit = async (e) => {
      const form = e.target.closest('.vol-card form'); if (!form) return;
      e.preventDefault();
      const err = form.querySelector('.error'), btn = form.querySelector('button[type=submit]'); err.hidden = true;
      if (!form.checkValidity()) { form.reportValidity(); return; }
      const fd = new FormData(form);
      if (fd.get('to') <= fd.get('from')) { err.textContent = 'The finish time needs to be after the start time.'; err.hidden = false; return; }
      btn.disabled = true;
      const { data, error: er } = await db.rpc('volunteer_signup', { p_shift: Number(form.closest('.vol-card').dataset.shift), p_name: fd.get('name'), p_mobile: fd.get('mobile'), p_email: fd.get('email') || null, p_from: fd.get('from'), p_to: fd.get('to') });
      if (er) { err.textContent = er.code === 'P0001' ? er.message : 'Sorry, that did not work. Please try again.'; err.hidden = false; btn.disabled = false; return; }
      mine[data.id] = data.token; store.set('lyfc-volunteer', JSON.stringify(mine));
      viewVolunteer();
    };
  }

  // ---------- Report a problem ----------
  const PROBLEMS = [['parking', 'Parking', 'A badly parked or blocked car'], ['toilets', 'Toilets', 'Blocked, out of paper or needs cleaning'], ['behaviour', 'Behaviour', 'Abusive or aggressive behaviour'],
    ['first_aid', 'First aid', 'Someone is hurt or unwell'], ['litter', 'Litter or spillage', 'Something needs clearing up'], ['pitch', 'Pitch or equipment', 'A goal, net or pitch problem'], ['other', 'Something else', 'Anything else we should know']];
  async function viewReport() {
    const pitches = await getPitches();
    main.innerHTML = `
      <h1>Report a problem</h1>
      <p class="lede">Tell the control hub and we will send someone. It takes less than a minute.</p>
      <div class="error" style="margin-bottom:14px"><strong>In an emergency call 999.</strong> If someone needs first aid, also send somebody straight to the control hub.</div>
      <form id="report" class="card form" novalidate>
        <fieldset class="problem-pick"><legend>What is the problem?</legend>
          ${PROBLEMS.map(([v, t, d]) => `<label class="problem"><input type="radio" name="category" value="${v}" required><span><strong>${t}</strong><span class="small">${d}</span></span></label>`).join('')}</fieldset>
        <div class="field"><label>Where?<select name="location"><option value="">Choose a place</option>${pitches.map((p) => `<option>${esc(p.name)}</option>`).join('')}<option>Car park</option><option>Toilets</option><option>Food and drink area</option><option>Control hub</option><option>Somewhere else</option></select></label></div>
        <div class="field"><label>What is happening?<textarea name="details" rows="3" maxlength="1000" placeholder="For example, a blue van is blocking the gate"></textarea></label></div>
        <div class="two">
          <div class="field"><label>Your name (optional)<input name="name" maxlength="80" autocomplete="name"></label></div>
          <div class="field"><label>Mobile (optional)<input name="mobile" type="tel" maxlength="20" autocomplete="tel"></label></div>
        </div>
        <p class="error" id="rerr" hidden role="alert"></p>
        <button type="submit" class="btn">Send to the control hub</button>
        <p class="small">Reports are seen only by the tournament organisers. Leave your number if you are happy for us to call you.</p>
      </form>`;
    const form = document.getElementById('report'), err = document.getElementById('rerr');
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const fd = new FormData(form), btn = form.querySelector('button[type=submit]');
      if (!fd.get('category')) { err.textContent = 'Please choose what the problem is.'; err.hidden = false; return; }
      btn.disabled = true;
      const { error } = await db.rpc('report_problem', { p_category: fd.get('category'), p_location: fd.get('location'), p_details: fd.get('details'), p_name: fd.get('name'), p_mobile: fd.get('mobile') });
      if (error) { err.textContent = error.code === 'P0001' ? error.message : 'Sorry, that did not send. Please tell the control hub in person.'; err.hidden = false; btn.disabled = false; return; }
      main.innerHTML = `<h1>Thank you</h1><div class="card"><p><strong>Your report has gone to the control hub.</strong></p>
        <p>${fd.get('category') === 'first_aid' ? 'If you have not already, send someone to the control hub now, and call 999 if it is serious.' : fd.get('category') === 'behaviour' ? 'If anyone is in danger, come to the control hub straight away or call 999.' : 'Someone will look at it as soon as they can.'}</p>
        <p><a class="btn" href="#/">Back to the tournament</a> <a class="btn secondary" href="#/report" id="again">Report something else</a></p></div>`;
      document.getElementById('again').addEventListener('click', (ev) => { ev.preventDefault(); viewReport(); });
      window.scrollTo(0, 0);
    });
  }

  // ---------- Rules and refunds ----------
  async function viewRules() { const s = await getSettings(); main.innerHTML = window.LYFC_CONTENT.rules(s); }
  async function viewRefunds() { const s = await getSettings(); main.innerHTML = window.LYFC_CONTENT.refunds(s); }
  async function viewPrivacy() { main.innerHTML = window.LYFC_CONTENT.privacy; }
  // "Email me my entry link": for a manager who has lost the email with their private link
  async function viewFind() {
    main.innerHTML = `<h1>Find my entry</h1>
      <p class="lede">Lost the link to your entry? Enter the email address you used and we will send it to you again.</p>
      <form class="card form" id="find-form" novalidate>
        <div class="field"><label>Email address<input name="email" type="email" required maxlength="120" autocomplete="email"></label></div>
        <p class="error" hidden role="alert"></p>
        <button type="submit" class="btn">Email me my link</button>
      </form>
      <p class="small">If you no longer have that email address, email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>`;
    main.onsubmit = async (ev) => {
      const f = ev.target.closest('#find-form'); if (!f) return;
      ev.preventDefault();
      if (!f.checkValidity()) { f.reportValidity(); return; }
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Sending…';
      try { await fetch(cfg.supabaseUrl + '/functions/v1/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey }, body: JSON.stringify({ action: 'find_entry', email: f.email.value }) }); } catch (x) { /* same message either way */ }
      main.innerHTML = '<h1>Find my entry</h1><div class="card"><p><strong>Thank you.</strong> If there is an entry under that email address, we have sent the link to it. It should arrive within a few minutes, so please check your junk folder too.</p><p class="small">For security we send one email every 15 minutes, and we do not say here whether an address has an entry.</p></div>';
    };
  }

  // ---------- Router ----------
  const routes = { '': ['home', viewHome], 'age-groups': ['age-groups', viewAgeGroups], fixtures: ['fixtures', viewFixtures], tables: ['tables', viewTables], enter: ['enter', viewEnter], 'my-team': ['my-team', viewMyTeam], sponsors: ['sponsors', viewSponsors], volunteer: ['volunteer', () => viewVolunteer()], report: ['report', viewReport], entry: ['enter', () => viewEntry()], rules: ['rules', viewRules], refunds: ['refunds', viewRefunds], privacy: ['privacy', viewPrivacy], find: ['enter', viewFind] };
  async function route(ev) {
    const key = location.hash.replace(/^#\/?/, '').split('?')[0];
    const [name, view] = routes[key] || routes[''];
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.dataset.route === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const menu = document.getElementById('more-menu'), moreBtn = document.getElementById('more-btn');
    if (menu && moreBtn) { menu.classList.remove('open'); moreBtn.setAttribute('aria-expanded', 'false'); moreBtn.classList.toggle('has-current', !!menu.querySelector('a[aria-current="page"]')); }
    main.onclick = null; main.onsubmit = null; main.onchange = null;
    main.innerHTML = '<p class="loading">Loading…</p>';
    try { await view(); if (ev) window.scrollTo(0, 0); } catch (e) {
      console.error(e);
      cache = {};
      main.innerHTML = '<p class="error">Sorry, the tournament information could not be loaded. Please refresh the page or try again shortly.</p>';
    }
  }
  window.addEventListener('hashchange', route);
  document.getElementById('more-btn')?.addEventListener('click', (e) => { const open = document.getElementById('more-menu').classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(open)); });
  renderSponsorStrip();
  // Header: show the year, and a year picker once there is more than one tournament
  (async () => {
    try {
      const [all, s] = await Promise.all([getTournaments(), getSettings()]);
      const label = document.getElementById('brand-year'); if (label) label.textContent = 'Tournament ' + s.year;
      document.title = s.name;
      const pick = document.getElementById('year-pick');
      if (pick && all.length > 1) {
        pick.innerHTML = all.slice().reverse().map((t) => `<option value="${t.year}" ${t.id === s.id ? 'selected' : ''}>${t.year}${t.is_current ? '' : t.year > (all.find((x) => x.is_current)?.year ?? t.year) ? ' (coming)' : ' (past)'}</option>`).join('');
        pick.hidden = false;
        pick.addEventListener('change', () => { sessionStorage.setItem('lyfc-year', pick.value); sessionStorage.removeItem('lyfc-ag'); location.href = location.pathname + '?year=' + encodeURIComponent(pick.value) + '#/'; });
      }
    } catch (e) { /* header stays as it is */ }
  })();
  // Refresh scores and tables every minute while the page is open
  setInterval(() => { delete cache.matches; delete cache.standings; delete cache.teams; const k = location.hash.replace(/^#\/?/, ''); if (k === 'fixtures' || k === 'tables' || (k === '' && document.querySelector('.today')) || (k === 'my-team' && document.getElementById('change-team') && document.getElementById('team-qr')?.hidden !== false)) route(); }, 60000);
  route();
})();
