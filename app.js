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
    const byTeam = {}; teams.forEach((t) => { byTeam[t.id] = clubOf[t.club_id]; });
    return (teamId) => { const c = byTeam[teamId]; if (!c) return '<span class="crest empty" aria-hidden="true"></span>';
      const logo = imgPath(c.logo_url);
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
    const [s, ags, teams, fees] = await Promise.all([getSettings(), getAgeGroups(), getTeams(), getFees()]);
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
        <div class="field"><label>Team name<input name="team_name" required maxlength="80" placeholder="For example, Launton Lions"></label></div>
        <button type="button" class="link remove" aria-label="Remove this team">Remove</button>
      </div>`;
    main.innerHTML = `
      <h1>Enter a team</h1>
      <p class="lede">${esc(fmtMoney(fee.price_pence))} per team until ${esc(fmtDate(fee.valid_until))}. You can enter several teams at once.</p>
      <form id="enter" class="card form" novalidate>
        <h3>Your details</h3>
        <div class="field"><label>Club name<input name="club" required maxlength="80" autocomplete="organization"></label></div>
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
        <button type="submit" class="btn" id="go">Enter</button>
        <p class="small">We use your details only to run the tournament and contact you about your entry.</p>
      </form>`;
    const form = document.getElementById('enter'), rows = document.getElementById('teams'), err = document.getElementById('err');
    document.getElementById('add').addEventListener('click', () => {
      if (rows.children.length >= 10) return;
      rows.insertAdjacentHTML('beforeend', teamRow());
    });
    rows.addEventListener('click', (e) => { if (e.target.classList.contains('remove') && rows.children.length > 1) e.target.closest('.team-row').remove(); });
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
        err.hidden = false; go.disabled = false; go.textContent = 'Enter';
        return;
      }
      delete cache.teams;
      const held = data.teams.filter((t) => t.status === 'pending'), waiting = data.teams.filter((t) => t.status === 'waiting_list');
      main.innerHTML = `
        <h1>Entry received</h1>
        ${held.length ? `<div class="card"><h3>Places held</h3><ul>${held.map((t) => `<li>${esc(t.name)}, ${esc(t.age_group)}</li>`).join('')}</ul>
          <p><strong>Amount due: ${esc(fmtMoney(data.total_due_pence))}</strong></p>
          <p>Online card payment is being set up. The club will email you with how to pay, and your place is confirmed once payment is received.</p></div>` : ''}
        ${waiting.length ? `<h2>Waiting list</h2><div class="card"><ul>${waiting.map((t) => `<li>${esc(t.name)}, ${esc(t.age_group)}</li>`).join('')}</ul>
          <p>These age groups are full. There is nothing to pay now. We will email you if a place becomes available.</p></div>` : ''}
        <p style="margin-top:16px"><a href="#/age-groups">See all age groups</a></p>`;
      window.scrollTo(0, 0);
    });
  }

  // ---------- Sponsors ----------
  async function viewSponsors() {
    const [s, ags, pitches, sponsors] = await Promise.all([getSettings(), getAgeGroups(), getPitches(), getSponsors()]);
    const byPitch = {}, byAg = {};
    sponsors.forEach((sp) => { if (sp.kind === 'pitch') byPitch[sp.pitch_id] = sp; if (sp.kind === 'age_group') byAg[sp.age_group_id] = sp; });
    const form = safeUrl(s.sponsor_form_url);
    const cta = form ? `<a class="btn" href="${esc(form)}" target="_blank" rel="noopener">Become a sponsor</a>` : '';
    const item = (label, sp) => `<li><span>${esc(label)}</span>${sp
      ? `<span class="badge full">${sponsorName(sp) ? 'Sponsored by ' + esc(sponsorName(sp)) : 'Sold'}</span>`
      : '<span class="badge open">Available</span>'}</li>`;
    const pitchLeft = pitches.filter((p) => !byPitch[p.id]).length, agLeft = ags.filter((a) => !byAg[a.id]).length;
    main.innerHTML = `
      <h1>Sponsor the tournament</h1>
      <p class="lede">Put your business in front of hundreds of visiting families, coaches and players over three days, and support grassroots football in Launton.</p>
      <div class="grid cols-2">
        <div class="card">
          <h3>Pitch sponsor · ${esc(fmtMoney(s.pitch_sponsor_pence))}</h3>
          <p>One business per pitch, covering all three tournament days.</p>
          <ul><li>Your business name on your pitch in the fixtures and results.</li>
            <li>Your logo and website link on every page of this site.</li>
            <li>You are welcome to display your own banner beside your pitch.</li></ul>
          <p class="small" style="margin-top:10px">${pitchLeft} of ${pitches.length} available</p>
          <ul class="avail">${pitches.map((p) => item(p.name, byPitch[p.id])).join('')}</ul>
        </div>
        <div class="card">
          <h3>Age group sponsor · ${esc(fmtMoney(s.age_group_sponsor_pence))}</h3>
          <p>One business or club per age group.</p>
          <ul><li>Your name shown against that age group.</li>
            <li>Your logo and website link on every page of this site.</li></ul>
          <p class="small" style="margin-top:10px">${agLeft} of ${ags.length} available</p>
          <ul class="avail">${ags.map((a) => item(a.name, byAg[a.id])).join('')}</ul>
        </div>
      </div>
      <h2>How to sponsor</h2>
      <div class="card">
        <p>Sponsorship is first come, first served. Tell us which pitch or age group you would like and send us your logo and website address.</p>
        <p>${cta}</p>
        <p class="small">Or email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>
      </div>`;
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
  }

  // ---------- Rules and refunds ----------
  async function viewRules() { const s = await getSettings(); main.innerHTML = window.LYFC_CONTENT.rules(s); }
  async function viewRefunds() { const s = await getSettings(); main.innerHTML = window.LYFC_CONTENT.refunds(s); }

  // ---------- Router ----------
  const routes = { '': ['home', viewHome], 'age-groups': ['age-groups', viewAgeGroups], fixtures: ['fixtures', viewFixtures], tables: ['tables', viewTables], enter: ['enter', viewEnter], 'my-team': ['my-team', viewMyTeam], sponsors: ['sponsors', viewSponsors], rules: ['rules', viewRules], refunds: ['refunds', viewRefunds] };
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
  setInterval(() => { delete cache.matches; delete cache.standings; delete cache.teams; const k = location.hash.replace(/^#\/?/, ''); if (k === 'fixtures' || k === 'tables' || (k === 'my-team' && document.getElementById('change-team'))) route(); }, 60000);
  route();
})();
