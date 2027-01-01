(function () {
  'use strict';
  const cfg = window.LYFC_CONFIG;
  const db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
  const main = document.getElementById('main');
  const nav = document.getElementById('admin-nav');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (p) => (p == null ? '' : '£' + (p / 100).toFixed(p % 100 ? 2 : 0));
  const badge = (v) => `<span class="badge ${esc(v)}">${esc(String(v).replace('_', ' '))}</span>`;
  const q = async (promise) => { const { data, error } = await promise; if (error) throw error; return data; };
  let flash = '';
  const notice = () => { const n = flash; flash = ''; return n ? `<p class="notice" role="status">${esc(n)}</p>` : ''; };
  const fail = (e) => { console.error(e); alertBox('Sorry, that did not work: ' + (e.message || 'unknown error')); };
  function alertBox(msg) {
    let el = document.getElementById('admin-error');
    if (!el) { el = document.createElement('p'); el.id = 'admin-error'; el.className = 'error'; el.setAttribute('role', 'alert'); main.prepend(el); }
    el.textContent = msg; el.scrollIntoView({ block: 'nearest' });
  }
  // Two-step delete buttons: first click arms, second click runs
  function armed(btn) {
    if (btn.classList.contains('armed')) return true;
    btn.classList.add('armed'); btn.dataset.label = btn.textContent; btn.textContent = 'Click again to confirm';
    setTimeout(() => { btn.classList.remove('armed'); btn.textContent = btn.dataset.label; }, 4000);
    return false;
  }

  // ---------- Sign in ----------
  function viewLogin(message) {
    nav.hidden = true;
    main.innerHTML = `
      <form id="login" class="card form login">
        <h1>Admin sign in</h1>
        ${message ? `<p class="error" role="alert">${esc(message)}</p>` : ''}
        <div class="field"><label>Email<input name="email" type="email" required autocomplete="username"></label></div>
        <div class="field"><label>Password<input name="password" type="password" required autocomplete="current-password"></label></div>
        <button class="btn" type="submit">Sign in</button>
      </form>`;
    document.getElementById('login').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const { error } = await db.auth.signInWithPassword({ email: fd.get('email'), password: fd.get('password') });
      if (error) return viewLogin('That email or password is not right.');
      start();
    });
  }

  async function start() {
    const { data: { session } } = await db.auth.getSession();
    if (!session) return viewLogin();
    const { data: ok, error } = await db.rpc('is_admin');
    if (error || !ok) { await db.auth.signOut(); return viewLogin('This login is not an admin for the tournament.'); }
    nav.hidden = false;
    if (!location.hash) location.hash = '#/entries';
    route();
  }
  document.getElementById('signout').addEventListener('click', async () => { await db.auth.signOut(); viewLogin(); });

  // ---------- Entries ----------
  let entryFilter = { ag: '', status: '' };
  async function viewEntries() {
    const [ags, teams, fees] = await Promise.all([
      q(db.from('age_groups').select('*').order('sort_order')),
      q(db.from('teams').select('*, team_private(*), club:clubs(name), age_group:age_groups(name, sort_order)').order('created_at')),
      q(db.from('fee_tiers').select('*').order('valid_until')),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const fee = fees.find((f) => f.valid_until >= today) || fees[fees.length - 1];
    const count = (fn) => teams.filter(fn).length;
    const paidTotal = teams.reduce((n, t) => n + (t.team_private?.payment_status === 'paid' ? (t.team_private.amount_paid_pence || 0) : 0), 0);
    const list = teams.filter((t) => (!entryFilter.ag || String(t.age_group_id) === entryFilter.ag) && (!entryFilter.status || t.status === entryFilter.status))
      .sort((a, b) => (a.age_group?.sort_order ?? 0) - (b.age_group?.sort_order ?? 0) || a.name.localeCompare(b.name));
    const row = (t) => {
      const p = t.team_private || {};
      const acts = [];
      if (t.status === 'pending') acts.push(`<button class="primary" data-act="paid" data-id="${t.id}">Mark paid</button>`, `<button data-act="free" data-id="${t.id}">Confirm free</button>`);
      if (t.status === 'confirmed' && p.payment_status === 'unpaid') acts.push(`<button class="primary" data-act="paid" data-id="${t.id}">Mark paid</button>`);
      if (t.status === 'waiting_list') acts.push(`<button data-act="offer" data-id="${t.id}">Give a place</button>`);
      if (t.status === 'withdrawn') acts.push(`<button data-act="restore" data-id="${t.id}">Restore</button>`);
      if (t.status !== 'withdrawn') acts.push(`<button class="danger" data-act="withdraw" data-id="${t.id}">Withdraw</button>`);
      acts.push(`<button class="danger" data-act="delete" data-id="${t.id}">Delete</button>`);
      return `<tr>
        <td>${esc(t.age_group?.name)}</td><td><strong>${esc(t.name)}</strong><br><span class="small">${esc(t.club?.name)}</span></td>
        <td>${esc(p.manager_name)}<br><span class="small">${p.email ? `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : ''} ${esc(p.mobile)}</span></td>
        <td>${badge(t.status)}</td>
        <td>${badge(p.payment_status || 'unpaid')} ${esc(money(p.amount_paid_pence))}${p.payment_source ? `<br><span class="small">${esc(p.payment_source)}</span>` : ''}</td>
        <td><div class="actions">${acts.join('')}</div></td></tr>`;
    };
    main.innerHTML = `
      <h1>Entries</h1>${notice()}
      <div class="stats">
        <div class="stat"><b>${count((t) => t.status === 'confirmed')}</b><span>Confirmed</span></div>
        <div class="stat"><b>${count((t) => t.status === 'pending')}</b><span>Awaiting payment</span></div>
        <div class="stat"><b>${count((t) => t.status === 'waiting_list')}</b><span>Waiting list</span></div>
        <div class="stat"><b>${count((t) => t.status === 'withdrawn')}</b><span>Withdrawn</span></div>
        <div class="stat"><b>${esc(money(paidTotal) || '£0')}</b><span>Paid so far</span></div>
      </div>
      <details class="card" id="add-team"><summary>Add a team by hand</summary>
        <form id="add-form" class="form"><div class="grid-form">
          <div class="field"><label>Age group<select name="ag" required>${ags.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></label></div>
          <div class="field"><label>Club name<input name="club" required maxlength="80"></label></div>
          <div class="field"><label>Team name<input name="team" required maxlength="80"></label></div>
          <div class="field"><label>Manager's name<input name="manager" maxlength="80"></label></div>
          <div class="field"><label>Email<input name="email" type="email" maxlength="120"></label></div>
          <div class="field"><label>Mobile<input name="mobile" maxlength="20"></label></div>
          <div class="field"><label>Payment<select name="pay">
            <option value="unpaid">Not paid yet</option><option value="mollie">Paid through Tournify</option>
            <option value="manual">Paid by bank transfer or cash</option><option value="free">Free entry (Launton team)</option></select></label></div>
          <div class="field"><label>Amount paid (£)<input name="amount" inputmode="decimal" placeholder="${fee ? fee.price_pence / 100 : ''}"></label></div>
        </div><button class="btn" type="submit">Add team</button>
        <p class="small">Teams added here skip the cap check, so you can add one even when the age group is full.</p></form>
      </details>
      <div class="toolbar">
        <div class="field"><label>Age group<select id="f-ag"><option value="">All age groups</option>${ags.map((a) => `<option value="${a.id}" ${String(a.id) === entryFilter.ag ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>
        <div class="field"><label>Status<select id="f-status"><option value="">All</option>${['pending', 'confirmed', 'waiting_list', 'withdrawn'].map((s) => `<option value="${s}" ${s === entryFilter.status ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}</select></label></div>
        <button class="btn secondary" id="csv" type="button">Download as spreadsheet</button>
      </div>
      ${list.length ? `<div class="card table-scroll"><table class="admin"><thead><tr><th>Age group</th><th>Team</th><th>Manager</th><th>Status</th><th>Payment</th><th>Actions</th></tr></thead>
        <tbody>${list.map(row).join('')}</tbody></table></div>` : '<p class="empty">No entries match.</p>'}`;

    document.getElementById('f-ag').addEventListener('change', (e) => { entryFilter.ag = e.target.value; viewEntries().catch(fail); });
    document.getElementById('f-status').addEventListener('change', (e) => { entryFilter.status = e.target.value; viewEntries().catch(fail); });
    document.getElementById('csv').addEventListener('click', () => {
      const cell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const lines = [['Age group', 'Club', 'Team', 'Manager', 'Email', 'Mobile', 'Status', 'Payment', 'Amount paid', 'Entered'].map(cell).join(',')]
        .concat(list.map((t) => { const p = t.team_private || {}; return [t.age_group?.name, t.club?.name, t.name, p.manager_name, p.email, p.mobile, t.status, p.payment_status,
          p.amount_paid_pence != null ? (p.amount_paid_pence / 100).toFixed(2) : '', t.created_at?.slice(0, 10)].map(cell).join(','); }));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }));
      a.download = 'launton-entries.csv'; a.click(); URL.revokeObjectURL(a.href);
    });
    document.getElementById('add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const clubName = fd.get('club').trim();
        let club = (await q(db.from('clubs').select('id').ilike('name', clubName.replace(/[%_]/g, '\\$&')).limit(1)))[0];
        if (!club) club = await q(db.from('clubs').insert({ name: clubName }).select('id').single());
        const pay = fd.get('pay');
        const team = await q(db.from('teams').insert({ club_id: club.id, age_group_id: Number(fd.get('ag')), name: fd.get('team').trim(),
          status: pay === 'unpaid' ? 'pending' : 'confirmed', is_host_team: pay === 'free' }).select('id').single());
        const amount = fd.get('amount') ? Math.round(parseFloat(fd.get('amount')) * 100) : null;
        await q(db.from('team_private').insert({ team_id: team.id, manager_name: fd.get('manager') || null, email: (fd.get('email') || '').toLowerCase() || null,
          mobile: fd.get('mobile') || null, eligibility_confirmed: true,
          payment_status: pay === 'unpaid' ? 'unpaid' : pay === 'free' ? 'free' : 'paid', payment_source: pay === 'unpaid' ? null : pay,
          amount_paid_pence: pay === 'free' ? 0 : (pay === 'unpaid' ? null : amount), paid_at: pay === 'mollie' || pay === 'manual' ? new Date().toISOString() : null }));
        flash = 'Team added.'; await viewEntries();
      } catch (err) { fail(err.code === '23505' ? { message: 'a team with that name is already in that age group.' } : err); }
    });
    main.querySelector('table.admin')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const id = Number(btn.dataset.id), act = btn.dataset.act;
      if ((act === 'delete' || act === 'withdraw') && !armed(btn)) return;
      try {
        if (act === 'paid') {
          await q(db.from('team_private').upsert({ team_id: id, payment_status: 'paid', payment_source: 'manual', amount_paid_pence: fee ? fee.price_pence : null, paid_at: new Date().toISOString() }));
          await q(db.from('teams').update({ status: 'confirmed' }).eq('id', id)); flash = 'Marked as paid and confirmed.';
        } else if (act === 'free') {
          await q(db.from('team_private').upsert({ team_id: id, payment_status: 'free', payment_source: 'free', amount_paid_pence: 0 }));
          await q(db.from('teams').update({ status: 'confirmed', is_host_team: true }).eq('id', id)); flash = 'Confirmed as a free entry.';
        } else if (act === 'offer') { await q(db.from('teams').update({ status: 'pending' }).eq('id', id)); flash = 'Place given. The team is now awaiting payment.';
        } else if (act === 'restore') { await q(db.from('teams').update({ status: 'pending' }).eq('id', id)); flash = 'Team restored as awaiting payment.';
        } else if (act === 'withdraw') { await q(db.from('teams').update({ status: 'withdrawn', group_id: null }).eq('id', id)); flash = 'Team withdrawn. Its place is free again.';
        } else if (act === 'delete') { await q(db.from('teams').delete().eq('id', id)); flash = 'Team deleted.'; }
        await viewEntries();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Fixtures ----------
  const S = window.LYFC_SCHEDULE;
  let fxSession = '';
  const timeOf = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
  const dayLabel = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const STAGE = { group: 'Group', cup_sf: 'Cup semi-final', cup_final: 'Cup final', plate_sf: 'Plate semi-final', plate_final: 'Plate final' };

  async function viewFixtures() {
    const [s, ags, groups, teams, pitches, matches] = await Promise.all([
      q(db.from('tournament_settings').select('*').single()), q(db.from('age_groups').select('*').order('sort_order')),
      q(db.from('groups').select('*').order('sort_order')), q(db.from('teams').select('id,name,club_id,age_group_id,group_id,status,club:clubs(name)').eq('status', 'confirmed').order('name')),
      q(db.from('pitches').select('*').order('sort_order')), q(db.from('matches').select('*').order('kickoff').order('pitch_id'))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    if (!sessions.includes(fxSession)) fxSession = sessions[0] || '';
    const [date, sess] = fxSession.split('|');
    const sAgs = ags.filter((a) => a.match_date === date && a.session === sess);
    const agIds = new Set(sAgs.map((a) => a.id));
    const sMatches = matches.filter((m) => agIds.has(m.age_group_id));
    const played = sMatches.some((m) => m.status !== 'scheduled' || m.home_score != null);
    const teamName = (id) => teams.find((t) => t.id === id)?.name;
    const pitchName = (id) => pitches.find((p) => p.id === id)?.name || '';

    const agBlock = (a) => {
      const gs = groups.filter((g) => g.age_group_id === a.id), ts = teams.filter((t) => t.age_group_id === a.id);
      const undrawn = ts.filter((t) => !t.group_id);
      const teamLi = (t) => `<li>${esc(t.name)} <span class="small">${esc(t.club?.name || '')}</span>
        <select data-move="${t.id}" aria-label="Group for ${esc(t.name)}"><option value="">No group</option>${gs.map((g) => `<option value="${g.id}" ${t.group_id === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></li>`;
      return `<div class="card">
        <div class="ag-head"><h3>${esc(a.name)}</h3><span class="small">${ts.length} confirmed ${ts.length === 1 ? 'team' : 'teams'}</span></div>
        <div class="actions" style="margin:8px 0"><button class="primary" data-draw="${a.id}" ${ts.length < 2 ? 'disabled' : ''}>${ts.some((t) => t.group_id) ? 'Redraw groups' : 'Draw groups'}</button></div>
        <div class="grid cols-3">${gs.map((g) => `<div><strong>${esc(g.name)}</strong><ul class="team-list">${ts.filter((t) => t.group_id === g.id).map(teamLi).join('') || '<li class="small">Empty</li>'}</ul></div>`).join('')}</div>
        ${undrawn.length ? `<p class="small" style="margin-top:8px"><strong>Not in a group yet:</strong></p><ul class="team-list">${undrawn.map(teamLi).join('')}</ul>` : ''}
      </div>`;
    };
    const opts = (list, sel, label) => list.map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x[label])}</option>`).join('');
    const matchRow = (m) => {
      const ts = teams.filter((t) => t.age_group_id === m.age_group_id);
      return `<tr data-id="${m.id}">
        <td><strong>${esc(m.match_code || '')}</strong></td>
        <td><input type="time" name="time" value="${m.kickoff ? timeOf(m.kickoff) : ''}" aria-label="Kick-off"></td>
        <td><select name="pitch" aria-label="Pitch"><option value="">No pitch</option>${opts(pitches, m.pitch_id, 'name')}</select></td>
        <td>${esc(ags.find((a) => a.id === m.age_group_id)?.name)}<br><span class="small">${esc(m.stage === 'group' ? (groups.find((g) => g.id === m.group_id)?.name || '') : STAGE[m.stage])}${m.manually_edited ? ' · changed by hand' : ''}</span></td>
        <td><select name="home" aria-label="First team"><option value="">${esc(m.home_placeholder || 'To be decided')}</option>${opts(ts, m.home_team_id, 'name')}</select></td>
        <td><select name="away" aria-label="Second team"><option value="">${esc(m.away_placeholder || 'To be decided')}</option>${opts(ts, m.away_team_id, 'name')}</select></td>
        <td><div class="actions"><button class="primary" data-act="save">Save</button><button class="danger" data-act="delete">Delete</button></div></td></tr>`;
    };
    const clashes = [];
    const seen = {};
    sMatches.forEach((m) => { if (!m.kickoff || !m.pitch_id) return; const k = m.pitch_id + '@' + m.kickoff; if (seen[k]) clashes.push(`${pitchName(m.pitch_id)} at ${timeOf(m.kickoff)}`); seen[k] = 1; });

    main.innerHTML = `
      <h1>Groups and fixtures</h1>${notice()}
      <div class="toolbar"><div class="field"><label>Session<select id="fx-session">${sessions.map((k) => { const [d, x] = k.split('|'); return `<option value="${k}" ${k === fxSession ? 'selected' : ''}>${esc(dayLabel(d))}, ${x === 'AM' ? 'morning' : 'afternoon'}</option>`; }).join('')}</select></label></div></div>
      <h2>1. Draw the groups</h2>
      <p class="small">Only confirmed teams are drawn. The draw spreads teams evenly and keeps teams from the same club apart where it can. You can move any team afterwards.</p>
      <div class="grid" id="fx-groups">${sAgs.map(agBlock).join('')}</div>
      <h2>2. Make the fixtures</h2>
      <p class="small">Builds every group game, semi-final and final for this session from ${esc(String(s[sess === 'AM' ? 'am_start' : 'pm_start']).slice(0, 5))}, one group per pitch, using the timings in Settings. Making them again replaces this session's fixtures.</p>
      ${played ? '<p class="error">Scores have been entered for this session, so the fixtures can no longer be rebuilt here.</p>'
        : `<div class="actions"><button class="primary" id="fx-build">${sMatches.length ? 'Rebuild fixtures for this session' : 'Make fixtures for this session'}</button></div>`}
      ${clashes.length ? `<p class="error" style="margin-top:12px">Two games share a pitch and time: ${esc([...new Set(clashes)].join('; '))}.</p>` : ''}
      <h2>3. Check and change</h2>
      ${sMatches.length ? `<p class="small">${sMatches.length} games. Change a time, pitch or team, then press Save on that row.</p>
        <div class="card table-scroll"><table class="admin fixtures"><thead><tr><th>Ref</th><th>Kick-off</th><th>Pitch</th><th>Age group</th><th>First team</th><th>Second team</th><th></th></tr></thead>
        <tbody>${sMatches.map(matchRow).join('')}</tbody></table></div>` : '<p class="empty">No fixtures for this session yet.</p>'}`;

    document.getElementById('fx-session').addEventListener('change', (e) => { fxSession = e.target.value; viewFixtures().catch(fail); });
    document.getElementById('fx-groups').addEventListener('change', async (e) => {
      const sel = e.target.closest('select[data-move]'); if (!sel) return;
      try { await q(db.from('teams').update({ group_id: sel.value ? Number(sel.value) : null }).eq('id', Number(sel.dataset.move))); flash = 'Team moved.'; await viewFixtures(); } catch (err) { fail(err); }
    });
    main.querySelectorAll('button[data-draw]').forEach((btn) => btn.addEventListener('click', async () => {
      const agId = Number(btn.dataset.draw), ts = teams.filter((t) => t.age_group_id === agId), gs = groups.filter((g) => g.age_group_id === agId);
      if (ts.some((t) => t.group_id) && !armed(btn)) return;
      try {
        const draw = S.drawGroups(ts.map((t) => ({ id: t.id, club_id: t.club_id })), gs.map((g) => g.id));
        for (const g of gs) {
          const ids = Object.keys(draw).filter((id) => draw[id] === g.id).map(Number);
          if (ids.length) await q(db.from('teams').update({ group_id: g.id }).in('id', ids));
        }
        flash = 'Groups drawn.'; await viewFixtures();
      } catch (err) { fail(err); }
    }));
    document.getElementById('fx-build')?.addEventListener('click', async (e) => {
      if (sMatches.length && !armed(e.currentTarget)) return;
      try {
        const input = { date, start: String(s[sess === 'AM' ? 'am_start' : 'pm_start']).slice(0, 5), settings: s, pitchIds: pitches.map((p) => p.id),
          ageGroups: sAgs.map((a) => ({ id: a.id, name: a.name, code: (a.gender === 'girls' ? 'G' : 'B') + 'U' + a.age, groups: groups.filter((g) => g.age_group_id === a.id)
            .map((g) => ({ id: g.id, name: g.name, teamIds: teams.filter((t) => t.group_id === g.id).map((t) => t.id) })) })) };
        const built = S.buildSession(input);
        if (!built.rows.length) return alertBox('There are no drawn groups with at least two teams in this session yet. Draw the groups first.');
        await q(db.from('matches').delete().in('age_group_id', [...agIds]));
        for (let i = 0; i < built.rows.length; i += 200) await q(db.from('matches').insert(built.rows.slice(i, i + 200)));
        flash = `${built.rows.length} games made. The last final ends at ${timeOf(S.londonISO(date, input.start, built.finalEnd))}.`;
        await viewFixtures();
      } catch (err) { fail(err); }
    });
    main.querySelector('table.fixtures')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const tr = btn.closest('tr'), id = Number(tr.dataset.id);
      try {
        if (btn.dataset.act === 'delete') { if (!armed(btn)) return; await q(db.from('matches').delete().eq('id', id)); flash = 'Game deleted.'; }
        else {
          const v = (n) => tr.querySelector(`[name=${n}]`).value;
          if (v('home') && v('home') === v('away')) return alertBox('A team cannot play itself.');
          await q(db.from('matches').update({ kickoff: v('time') ? S.londonISO(date, v('time')) : null, pitch_id: v('pitch') ? Number(v('pitch')) : null,
            home_team_id: v('home') ? Number(v('home')) : null, away_team_id: v('away') ? Number(v('away')) : null, manually_edited: true, updated_at: new Date().toISOString() }).eq('id', id));
          flash = 'Game saved.';
        }
        await viewFixtures();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Age groups ----------
  async function viewAgeGroups() {
    const [ags, teams] = await Promise.all([q(db.from('age_groups').select('*').order('sort_order')), q(db.from('teams').select('age_group_id,status'))]);
    const n = (id, ...st) => teams.filter((t) => t.age_group_id === id && st.includes(t.status)).length;
    main.innerHTML = `
      <h1>Age groups</h1>${notice()}
      <p class="lede">Change the number of places, or close entries for an age group. Changes apply straight away.</p>
      <div class="card table-scroll"><table class="admin"><thead><tr><th>Age group</th><th>Day</th><th class="num">Places taken</th><th class="num">Waiting</th><th>Places (cap)</th><th>Entries open</th><th>Waiting list</th><th></th></tr></thead>
      <tbody>${ags.map((a) => `<tr data-id="${a.id}">
        <td><strong>${esc(a.name)}</strong></td><td>${esc(a.match_date || '')} ${esc(a.session || '')}</td>
        <td class="num">${n(a.id, 'pending', 'confirmed')}</td><td class="num">${n(a.id, 'waiting_list')}</td>
        <td><input type="number" min="0" max="60" name="cap" value="${a.team_cap}" aria-label="Places for ${esc(a.name)}"></td>
        <td><input type="checkbox" name="open" ${a.entries_open ? 'checked' : ''} aria-label="Entries open for ${esc(a.name)}"></td>
        <td><input type="checkbox" name="wl" ${a.waiting_list ? 'checked' : ''} aria-label="Waiting list for ${esc(a.name)}"></td>
        <td><div class="actions"><button class="primary" data-act="save">Save</button></div></td></tr>`).join('')}</tbody></table></div>`;
    main.querySelector('table.admin').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act=save]'); if (!btn) return;
      const tr = btn.closest('tr');
      try {
        await q(db.from('age_groups').update({ team_cap: Number(tr.querySelector('[name=cap]').value), entries_open: tr.querySelector('[name=open]').checked,
          waiting_list: tr.querySelector('[name=wl]').checked }).eq('id', Number(tr.dataset.id)));
        flash = 'Saved.'; await viewAgeGroups();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Sponsors ----------
  async function viewSponsors() {
    const [sponsors, ags, pitches] = await Promise.all([
      q(db.from('sponsors').select('*, sponsor_private(*)').order('id')), q(db.from('age_groups').select('id,name').order('sort_order')), q(db.from('pitches').select('id,name').order('sort_order'))]);
    const usedP = new Set(sponsors.map((s) => s.pitch_id)), usedA = new Set(sponsors.map((s) => s.age_group_id));
    const what = (s) => s.kind === 'pitch' ? pitches.find((p) => p.id === s.pitch_id)?.name : s.kind === 'age_group' ? ags.find((a) => a.id === s.age_group_id)?.name : 'General';
    const logoSrc = (u) => (/^sponsors\/[\w.-]+$/.test(u || '') || /^https:\/\//.test(u || '') ? u : '');
    main.innerHTML = `
      <h1>Sponsors</h1>${notice()}
      <p class="lede">Only approved sponsors are shown on the public site.</p>
      <details class="card"><summary>Add a sponsor</summary>
        <form id="sp-form" class="form"><div class="grid-form">
          <div class="field"><label>What are they sponsoring?<select name="target" required>
            <optgroup label="Pitches">${pitches.filter((p) => !usedP.has(p.id)).map((p) => `<option value="pitch:${p.id}">${esc(p.name)}</option>`).join('')}</optgroup>
            <optgroup label="Age groups">${ags.filter((a) => !usedA.has(a.id)).map((a) => `<option value="age_group:${a.id}">${esc(a.name)}</option>`).join('')}</optgroup>
          </select></label></div>
          <div class="field"><label>Business name<input name="name" required maxlength="80"></label></div>
          <div class="field"><label>Website<input name="website" type="url" placeholder="https://"></label></div>
          <div class="field"><label>Logo (PNG, JPG or SVG, up to 2 MB)<input name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml"></label></div>
          <div class="field"><label>Contact name<input name="contact" maxlength="80"></label></div>
          <div class="field"><label>Contact email<input name="email" type="email"></label></div>
          <div class="field"><label>Payment<select name="pay"><option value="unpaid">Not paid yet</option><option value="paid">Paid</option></select></label></div>
        </div>
        <label class="check"><input type="checkbox" name="approved" checked> Show on the public site straight away</label>
        <button class="btn" type="submit">Add sponsor</button></form>
      </details>
      ${sponsors.length ? `<div class="card table-scroll" style="margin-top:12px"><table class="admin"><thead><tr><th>Sponsoring</th><th>Business</th><th>Logo</th><th>Shown</th><th>Payment</th><th>Actions</th></tr></thead>
      <tbody>${sponsors.map((s) => { const p = s.sponsor_private || {}; return `<tr>
        <td>${esc(what(s))}</td><td><strong>${esc(s.name || 'Name not added')}</strong>${s.website ? `<br><span class="small">${esc(s.website)}</span>` : ''}</td>
        <td>${logoSrc(s.logo_url) ? `<img class="logo-thumb" src="${esc(logoSrc(s.logo_url))}" alt="">` : '<span class="small">None</span>'}</td>
        <td>${badge(s.status)}</td><td>${badge(p.payment_status || 'unpaid')}</td>
        <td><div class="actions">
          <button data-act="${s.status === 'approved' ? 'hide' : 'approve'}" data-id="${s.id}" class="${s.status === 'approved' ? '' : 'primary'}">${s.status === 'approved' ? 'Hide' : 'Approve'}</button>
          ${p.payment_status === 'paid' ? '' : `<button data-act="paid" data-id="${s.id}">Mark paid</button>`}
          <button class="danger" data-act="delete" data-id="${s.id}">Delete</button></div></td></tr>`; }).join('')}</tbody></table></div>` : '<p class="empty">No sponsors yet.</p>'}`;
    document.getElementById('sp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const [kind, tid] = fd.get('target').split(':');
        let logo_url = null;
        const file = fd.get('logo');
        if (file && file.size) {
          const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
          const path = `sponsors/${Date.now()}-${fd.get('name').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.${ext}`;
          const up = await db.storage.from('logos').upload(path, file, { contentType: file.type, upsert: false });
          if (up.error) throw up.error;
          logo_url = db.storage.from('logos').getPublicUrl(path).data.publicUrl;
        }
        const sp = await q(db.from('sponsors').insert({ kind, pitch_id: kind === 'pitch' ? Number(tid) : null, age_group_id: kind === 'age_group' ? Number(tid) : null,
          name: fd.get('name').trim(), website: fd.get('website') || null, logo_url, status: fd.get('approved') === 'on' ? 'approved' : 'pending' }).select('id').single());
        await q(db.from('sponsor_private').insert({ sponsor_id: sp.id, contact_name: fd.get('contact') || null, email: fd.get('email') || null,
          payment_status: fd.get('pay'), payment_source: fd.get('pay') === 'paid' ? 'manual' : null }));
        flash = 'Sponsor added.'; await viewSponsors();
      } catch (err) { fail(err); }
    });
    main.querySelector('table.admin')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const id = Number(btn.dataset.id), act = btn.dataset.act;
      if (act === 'delete' && !armed(btn)) return;
      try {
        if (act === 'approve') await q(db.from('sponsors').update({ status: 'approved' }).eq('id', id));
        if (act === 'hide') await q(db.from('sponsors').update({ status: 'pending' }).eq('id', id));
        if (act === 'paid') await q(db.from('sponsor_private').upsert({ sponsor_id: id, payment_status: 'paid', payment_source: 'manual' }));
        if (act === 'delete') await q(db.from('sponsors').delete().eq('id', id));
        flash = 'Saved.'; await viewSponsors();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Settings ----------
  async function viewSettings() {
    const s = await q(db.from('tournament_settings').select('*').single());
    const num = (name, label) => `<div class="field"><label>${label}<input type="number" min="0" max="120" name="${name}" value="${esc(s[name])}"></label></div>`;
    main.innerHTML = `
      <h1>Settings</h1>${notice()}
      <form id="set" class="card form">
        <h3>Entries</h3>
        <label class="switch"><input type="checkbox" name="signup_open" ${s.signup_open ? 'checked' : ''}> Teams can enter on this site</label>
        <p class="small">When this is off, the Enter page sends people to the link below.</p>
        <div class="field"><label>Link to use while entries are closed here<input name="external_signup_url" type="url" value="${esc(s.external_signup_url || '')}"></label></div>
        <h3>Match timings (minutes)</h3>
        <div class="grid-form">${num('group_match_mins', 'Group game')}${num('knockout_match_mins', 'Knockout game')}${num('gap_mins', 'Gap between games')}
          ${num('gap_before_semis_mins', 'Gap before semi-finals')}${num('gap_before_finals_mins', 'Gap before finals')}</div>
        <h3>Points</h3>
        <div class="grid-form">${num('points_win', 'Win')}${num('points_score_draw', 'Scoring draw')}${num('points_draw', 'Goalless draw')}</div>
        <h3>Sponsorship</h3>
        <div class="field"><label>Sponsor form link<input name="sponsor_form_url" type="url" value="${esc(s.sponsor_form_url || '')}"></label></div>
        <button class="btn" type="submit">Save settings</button>
      </form>`;
    document.getElementById('set').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), patch = { signup_open: fd.get('signup_open') === 'on', external_signup_url: fd.get('external_signup_url') || null, sponsor_form_url: fd.get('sponsor_form_url') || null };
      ['group_match_mins', 'knockout_match_mins', 'gap_mins', 'gap_before_semis_mins', 'gap_before_finals_mins', 'points_win', 'points_score_draw', 'points_draw'].forEach((k) => { patch[k] = Number(fd.get(k)); });
      try { await q(db.from('tournament_settings').update(patch).eq('id', true)); flash = 'Settings saved.'; await viewSettings(); } catch (err) { fail(err); }
    });
  }

  // ---------- Router ----------
  const routes = { entries: viewEntries, fixtures: viewFixtures, 'age-groups': viewAgeGroups, sponsors: viewSponsors, settings: viewSettings };
  async function route() {
    if (nav.hidden) return;
    const key = location.hash.replace(/^#\/?/, '') || 'entries';
    nav.querySelectorAll('a').forEach((a) => { if (a.dataset.route === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    main.innerHTML = '<p class="loading">Loading…</p>';
    try { await (routes[key] || viewEntries)(); } catch (e) { console.error(e); main.innerHTML = '<p class="error">Sorry, that page could not be loaded. Please refresh.</p>'; }
  }
  window.addEventListener('hashchange', route);
  start();
})();
