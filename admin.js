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
    if (!el) { el = document.createElement('p'); el.id = 'admin-error'; el.className = 'error toast'; el.setAttribute('role', 'alert'); document.body.appendChild(el); }
    el.textContent = msg; el.hidden = false;
    clearTimeout(alertBox.t); alertBox.t = setTimeout(() => { el.hidden = true; }, 8000);
  }
  // Two-step delete buttons: first click arms, second click runs
  function armed(btn) {
    if (btn.classList.contains('armed')) return true;
    btn.classList.add('armed'); btn.dataset.label = btn.textContent; btn.textContent = 'Click again to confirm';
    setTimeout(() => { btn.classList.remove('armed'); btn.textContent = btn.dataset.label; }, 4000);
    return false;
  }

  // ---------- Which year is being worked on ----------
  let TID = null, AGIDS = [], TOURNAMENTS = [];
  async function loadYear() {
    TOURNAMENTS = await q(db.from('tournaments').select('id,year,name,is_current,archived').order('year'));
    const want = Number(sessionStorage.getItem('lyfc-admin-year'));
    const t = TOURNAMENTS.find((x) => x.year === want) || TOURNAMENTS.find((x) => x.is_current) || TOURNAMENTS[TOURNAMENTS.length - 1];
    TID = t ? t.id : null;
    AGIDS = TID ? (await q(db.from('age_groups').select('id').eq('tournament_id', TID))).map((x) => x.id) : [];
    const pick = document.getElementById('admin-year');
    pick.innerHTML = TOURNAMENTS.slice().reverse().map((x) => `<option value="${x.year}" ${x.id === TID ? 'selected' : ''}>${x.year}${x.is_current ? ' (live)' : x.archived ? ' (archived)' : ''}</option>`).join('');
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
      q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('teams').select('*, team_private(*), club:clubs(name), age_group:age_groups(name, sort_order)').in('age_group_id', AGIDS).order('created_at')),
      q(db.from('fee_tiers').select('*').eq('tournament_id', TID).order('valid_until')),
    ]);
    const playerRows = await q(db.from('team_players').select('team_id'));
    const squad = {}; playerRows.forEach((r) => { squad[r.team_id] = (squad[r.team_id] || 0) + 1; });
    // teams in the bin are kept out of every count and list, except the bin itself
    const binned = teams.filter((t) => t.deleted_at); { const live = teams.filter((t) => !t.deleted_at); teams.length = 0; teams.push(...live); }
    const inBin = entryFilter.status === 'bin';
    const needsSheet = (t) => ['pending', 'confirmed'].includes(t.status) && !squad[t.id];
    const today = new Date().toISOString().slice(0, 10);
    const fee = fees.find((f) => f.valid_until >= today) || fees[fees.length - 1];
    const count = (fn) => teams.filter(fn).length;
    const paidTotal = teams.reduce((n, t) => n + (t.team_private?.payment_status === 'paid' ? (t.team_private.amount_paid_pence || 0) : 0), 0);
    const list = (inBin ? binned : teams).filter((t) => (!entryFilter.ag || String(t.age_group_id) === entryFilter.ag) && (inBin || !entryFilter.status || (entryFilter.status === 'nosheet' ? needsSheet(t) : t.status === entryFilter.status)))
      .sort((a, b) => (a.age_group?.sort_order ?? 0) - (b.age_group?.sort_order ?? 0) || a.name.localeCompare(b.name));
    const row = (t) => {
      const p = t.team_private || {};
      const acts = [];
      if (t.status === 'pending') acts.push(`<button class="primary" data-act="paid" data-id="${t.id}">Mark paid</button>`, `<button data-act="free" data-id="${t.id}">Confirm free</button>`);
      if (t.status === 'confirmed' && p.payment_status === 'unpaid') acts.push(`<button class="primary" data-act="paid" data-id="${t.id}">Mark paid</button>`);
      if (t.status === 'waiting_list') acts.push(`<button data-act="offer" data-id="${t.id}">Give a place</button>`);
      if (t.status === 'withdrawn') acts.push(`<button data-act="restore" data-id="${t.id}">Restore</button>`);
      if (p.refund_status === 'due') acts.unshift(`<button class="primary" data-act="refunded" data-id="${t.id}">Refund paid</button>`);
      if (t.status !== 'withdrawn') acts.push(`<button class="danger" data-act="withdraw" data-id="${t.id}">Withdraw</button>`);
      if (p.entry_token) acts.push(`<button data-act="copylink" data-id="${t.id}" data-link="https://tournament.launtonfc.co.uk/?entry=${esc(p.entry_token)}#/entry">Copy entry link</button>`);
      acts.push(`<button class="danger" data-act="delete" data-id="${t.id}">Delete</button>`);
      if (t.deleted_at) { acts.length = 0; acts.push(`<button class="primary" data-act="unbin" data-id="${t.id}">Restore</button>`, `<button class="danger" data-act="purge" data-id="${t.id}">Delete for good</button>`); }
      return `<tr>
        <td>${esc(t.age_group?.name)}</td><td><strong>${esc(t.name)}</strong><br><span class="small">${esc(t.club?.name)}</span></td>
        <td>${esc(p.manager_name)}<br><span class="small">${p.email ? `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : ''} ${esc(p.mobile)}</span></td>
        <td>${t.deleted_at ? `<span class="badge withdrawn">In the bin</span><br><span class="small">Deleted ${esc(dayLabel(londonDate(new Date(t.deleted_at))))}. Removed for good after 30 days</span>` : badge(t.status)}${!t.deleted_at && t.status === 'withdrawn' && t.group_id ? '<br><span class="badge low">Still in the fixtures</span><br><span class="small">A late team takes over its games, or they become 1-0 walkovers on the day</span>' : ''}</td>
        <td>${squad[t.id] ? `<span class="badge confirmed">${squad[t.id]} ${squad[t.id] === 1 ? 'player' : 'players'}</span>` : needsSheet(t) ? '<span class="badge low">No team sheet</span>' : ''}</td>
        <td>${badge(p.payment_status || 'unpaid')} ${esc(money(p.amount_paid_pence))}${p.payment_source ? `<br><span class="small">${esc(p.payment_source === 'free' ? (t.is_host_team ? 'Launton team' : 'free entry') : p.payment_source)}</span>` : ''}${p.hold_expires_at && (p.payment_status || 'unpaid') === 'unpaid' && t.status === 'pending' ? (p.offer_expires_at ? `<br><span class="badge low">Offered from waiting list</span><br><span class="small">Pay by ${esc(dayLabel(londonDate(new Date(p.hold_expires_at))))} ${timeOf(p.hold_expires_at)}, then it passes on</span>` : `<br><span class="small">Reserved until ${timeOf(p.hold_expires_at)}, released if not paid</span>`) : ''}${p.refund_status === 'due' ? `<br><span class="badge low">Refund due ${esc(money(p.refund_due_pence))}</span>` : p.refund_status === 'paid' ? `<br><span class="badge confirmed">Refunded ${esc(money(p.refund_due_pence))}</span>` : ''}${p.withdrawn_at ? `<br><span class="small">Withdrew ${esc(dayLabel(londonDate(new Date(p.withdrawn_at))))}${p.withdraw_reason ? ': ' + esc(p.withdraw_reason) : ''}</span>` : ''}</td>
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
          <div class="field"><label>Team name (for example Yellow; leave blank if the club has one team in the age group)<input name="team" maxlength="40"></label></div>
          <div class="field"><label>Manager's name<input name="manager" maxlength="80"></label></div>
          <div class="field"><label>Email<input name="email" type="email" maxlength="120"></label></div>
          <div class="field"><label>Mobile<input name="mobile" maxlength="20"></label></div>
          <div class="field"><label>Payment<select name="pay">
            <option value="unpaid">Not paid yet</option><option value="mollie">Paid through Tournify</option>
            <option value="manual">Paid by bank transfer or cash</option><option value="free">Free entry (Launton team)</option><option value="free_other">Free entry (non-Launton team)</option></select></label></div>
          <div class="field"><label>Amount paid (£)<input name="amount" inputmode="decimal" placeholder="${fee ? fee.price_pence / 100 : ''}"></label></div>
        </div><button class="btn" type="submit">Add team</button>
        <p class="small">Teams added here skip the cap check, so you can add one even when the age group is full.</p></form>
      </details>
      <div class="toolbar">
        <div class="field"><label>Age group<select id="f-ag"><option value="">All age groups</option>${ags.map((a) => `<option value="${a.id}" ${String(a.id) === entryFilter.ag ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>
        <div class="field"><label>Status<select id="f-status"><option value="">All</option>${['pending', 'confirmed', 'waiting_list', 'withdrawn'].map((s) => `<option value="${s}" ${s === entryFilter.status ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}<option value="nosheet" ${entryFilter.status === 'nosheet' ? 'selected' : ''}>no team sheet yet</option><option value="bin" ${inBin ? 'selected' : ''}>the bin (${binned.length})</option></select></label></div>
        <button class="btn secondary" id="csv" type="button">Download as spreadsheet</button>
      </div>
      ${list.length ? `<div class="card table-scroll"><table class="admin"><thead><tr><th>Age group</th><th>Team</th><th>Manager</th><th>Status</th><th>Team sheet</th><th>Payment</th><th>Actions</th></tr></thead>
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
        // match the club ignoring endings like FC, and name the team the standard way: club, team name, age group
        let club = await q(db.rpc('find_club', { p_name: clubName }));
        if (!club) club = await q(db.from('clubs').insert({ name: clubName }).select('id,name').single());
        const agRow = ags.find((x) => x.id === Number(fd.get('ag')));
        const fullName = await q(db.rpc('standard_team_name', { p_club: club.name, p_part: fd.get('team') || '', p_age_group: agRow ? agRow.name : '' }));
        const payChoice = fd.get('pay'), pay = payChoice === 'free_other' ? 'free' : payChoice;
        const team = await q(db.from('teams').insert({ club_id: club.id, age_group_id: Number(fd.get('ag')), name: fullName,
          status: pay === 'unpaid' ? 'pending' : 'confirmed', is_host_team: payChoice === 'free' }).select('id').single());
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
      if (act === 'copylink') { try { await navigator.clipboard.writeText(btn.dataset.link); btn.textContent = 'Copied'; } catch (x) { window.prompt('Copy this link and send it to the manager:', btn.dataset.link); } setTimeout(() => { btn.textContent = 'Copy entry link'; }, 2000); return; }
      if ((act === 'delete' || act === 'withdraw' || act === 'purge') && !armed(btn)) return;
      try {
        if (act === 'paid') {
          await q(db.from('team_private').upsert({ team_id: id, payment_status: 'paid', payment_source: 'manual', amount_paid_pence: fee ? fee.price_pence : null, paid_at: new Date().toISOString() }));
          await q(db.from('teams').update({ status: 'confirmed' }).eq('id', id)); flash = 'Marked as paid and confirmed.';
        } else if (act === 'free') {
          await q(db.from('team_private').upsert({ team_id: id, payment_status: 'free', payment_source: 'free', amount_paid_pence: 0 }));
          await q(db.from('teams').update({ status: 'confirmed' }).eq('id', id)); flash = 'Confirmed as a free entry.';
        } else if (act === 'offer') { await q(db.from('teams').update({ status: 'pending' }).eq('id', id)); flash = 'Place given. The team is now awaiting payment.';
        } else if (act === 'refunded') { if (!armed(e.target.closest('button'))) return; await q(db.from('team_private').update({ refund_status: 'paid', payment_status: 'refunded' }).eq('team_id', id)); flash = 'Marked as refunded.';
        } else if (act === 'restore') { await q(db.from('teams').update({ status: 'pending' }).eq('id', id)); flash = 'Team restored as awaiting payment.';
        } else if (act === 'withdraw') { await q(db.from('teams').update({ status: 'withdrawn', group_id: null }).eq('id', id)); flash = 'Team withdrawn. Its place is free again.';
        } else if (act === 'delete') { const tm = teams.find((x) => x.id === id);
          await q(db.from('teams').update({ deleted_at: new Date().toISOString(), deleted_prev_status: tm ? tm.status : null, status: 'withdrawn' }).eq('id', id));
          flash = 'Team moved to the bin. You can restore it for 30 days: choose "the bin" in the Status filter.';
        } else if (act === 'unbin') { const tm = binned.find((x) => x.id === id);
          await q(db.from('teams').update({ deleted_at: null, deleted_prev_status: null, status: (tm && tm.deleted_prev_status) || 'withdrawn' }).eq('id', id)); flash = 'Team restored.';
        } else if (act === 'purge') { await q(db.from('teams').delete().eq('id', id)); flash = 'Team deleted for good.'; }
        await viewEntries();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Fixtures ----------
  const S = window.LYFC_SCHEDULE;
  // The session being worked on is remembered for this browser tab. On a tournament day it starts on today's session.
  let fxSession = ''; try { fxSession = sessionStorage.getItem('lyfc-admin-session') || ''; } catch (e) { /* private mode */ }
  const keepSession = () => { try { sessionStorage.setItem('lyfc-admin-session', fxSession); } catch (e) { /* private mode */ } };
  function pickSession(sessions) {
    if (sessions.includes(fxSession)) return fxSession;
    const now = new Date(), parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`, half = Number(parts.hour) >= 12 ? 'PM' : 'AM';
    return sessions.find((k) => k === today + '|' + half) || sessions.find((k) => k.startsWith(today + '|')) || sessions[0] || '';
  }
  const timeOf = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
  const dayLabel = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const STAGE = { group: 'Group', cup_qf: 'Cup quarter-final', plate_qf: 'Plate quarter-final', cup_sf: 'Cup semi-final', cup_final: 'Cup final', plate_sf: 'Plate semi-final', plate_final: 'Plate final' };

  async function viewFixtures() {
    const [s, ags, groups, teams, pitches, matches] = await Promise.all([
      q(db.from('tournaments').select('*').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('groups').select('*').in('age_group_id', AGIDS).order('sort_order')), q(db.from('teams').select('id,name,club_id,age_group_id,group_id,status,club:clubs(name)').in('age_group_id', AGIDS).eq('status', 'confirmed').order('name')),
      q(db.from('pitches').select('*').order('sort_order')), q(db.from('matches').select('*').in('age_group_id', AGIDS).order('kickoff').order('pitch_id'))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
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
      const clubOf = (t) => (t.club?.name && t.club.name.trim().toLowerCase() !== t.name.trim().toLowerCase() ? t.club.name : '');
      const teamLi = (t, i) => `<li><span class="tl-no">${i + 1}</span><span class="tl-name">${esc(t.name)}${clubOf(t) ? `<span class="small">${esc(clubOf(t))}</span>` : ''}</span>
        <select data-move="${t.id}" aria-label="Group for ${esc(t.name)}"><option value="">No group</option>${gs.map((g) => `<option value="${g.id}" ${t.group_id === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></li>`;
      return `<div class="card">
        <div class="ag-head"><h3>${esc(a.name)}</h3><span class="small">${ts.length} confirmed ${ts.length === 1 ? 'team' : 'teams'}</span></div>
        <div class="actions" style="margin:8px 0"><button class="primary" data-draw="${a.id}" ${ts.length < 2 ? 'disabled' : ''}>${ts.some((t) => t.group_id) ? 'Redraw groups' : 'Draw groups'}</button></div>
        <div class="group-panels">${gs.map((g) => { const gt = ts.filter((t) => t.group_id === g.id); return `<div class="group-panel"><div class="group-panel-head"><strong>${esc(g.name)}</strong><span class="small">${gt.length} ${gt.length === 1 ? 'team' : 'teams'}</span></div><ul class="team-list">${gt.map(teamLi).join('') || '<li class="small">Empty</li>'}</ul></div>`; }).join('')}
        ${undrawn.length ? `<div class="group-panel undrawn"><div class="group-panel-head"><strong>Not in a group yet</strong><span class="small">${undrawn.length}</span></div><ul class="team-list">${undrawn.map(teamLi).join('')}</ul></div>` : ''}</div>
      </div>`;
    };
    const opts = (list, sel, label) => list.map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x[label])}</option>`).join('');
    const matchRow = (m) => {
      const ts = teams.filter((t) => t.age_group_id === m.age_group_id);
      return `<tr data-id="${m.id}" class="${b2b[m.id] ? 'b2b' : ''}">
        <td><strong>${esc(m.match_code || '')}</strong>${b2b[m.id] ? `<br><span class="badge b2b-flag" title="${esc(b2b[m.id].join(', '))} played the game before">Back to back</span>` : ''}</td>
        <td><input type="time" name="time" value="${m.kickoff ? timeOf(m.kickoff) : ''}" aria-label="Kick-off"></td>
        <td><select name="pitch" aria-label="Pitch"><option value="">No pitch</option>${opts(pitches, m.pitch_id, 'name')}</select></td>
        <td>${esc(ags.find((a) => a.id === m.age_group_id)?.name)}<br><span class="small">${esc(m.stage === 'group' ? (groups.find((g) => g.id === m.group_id)?.name || '') : STAGE[m.stage])}${m.manually_edited ? ' · changed by hand' : ''}</span>${b2b[m.id] ? `<br><span class="small b2b-who">${esc(b2b[m.id].join(' and '))} also played the game before</span>` : ''}</td>
        <td><select name="home" aria-label="First team"><option value="">${esc(m.home_placeholder || 'To be decided')}</option>${opts(ts, m.home_team_id, 'name')}</select></td>
        <td><select name="away" aria-label="Second team"><option value="">${esc(m.away_placeholder || 'To be decided')}</option>${opts(ts, m.away_team_id, 'name')}</select></td>
        <td><div class="actions"><button class="primary" data-act="save">Save</button><button class="danger" data-act="delete">Delete</button></div></td></tr>`;
    };
    // Back-to-back: a team whose next game starts with less than one group game's rest after its last one
    const b2b = {}, b2bList = [];
    const byTeam = {};
    sMatches.forEach((m) => { if (!m.kickoff) return; [m.home_team_id, m.away_team_id].forEach((id) => { if (id) (byTeam[id] ||= []).push(m); }); });
    Object.entries(byTeam).forEach(([id, list]) => {
      list.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1], next = list[i];
        const rest = (new Date(next.kickoff) - new Date(prev.kickoff)) / 60000 - (prev.duration_mins || s.group_match_mins);
        if (rest < s.group_match_mins) { (b2b[next.id] ||= []).push(teamName(Number(id))); b2bList.push(`${teamName(Number(id))} (${prev.match_code || timeOf(prev.kickoff)} then ${next.match_code || timeOf(next.kickoff)})`); }
      }
    });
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
      ${b2bList.length ? `<div class="warn"><strong>${b2bList.length} back-to-back ${b2bList.length === 1 ? 'game' : 'games'}.</strong> These teams play again without a full game's rest. The fixture maker avoids this wherever it can, so it only happens in groups of three or four teams, or after a change by hand. The rows are highlighted below.<ul>${b2bList.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
        : (sMatches.length ? '<p class="small ok-note">No team plays back-to-back games in this session.</p>' : '')}
      ${sMatches.length ? `<p class="small">${sMatches.length} games. Change a time, pitch or team, then press Save on that row.</p>
        <div class="card table-scroll"><table class="admin fixtures"><thead><tr><th>Ref</th><th>Kick-off</th><th>Pitch</th><th>Age group</th><th>First team</th><th>Second team</th><th></th></tr></thead>
        <tbody>${sMatches.map(matchRow).join('')}</tbody></table></div>` : '<p class="empty">No fixtures for this session yet.</p>'}`;

    document.getElementById('fx-session').addEventListener('change', (e) => { fxSession = e.target.value; keepSession(); viewFixtures().catch(fail); });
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

  // ---------- Scores ----------
  const T = window.LYFC_STANDINGS;
  async function viewScores() {
    const [s, ags, groups, teams, pitches, allMatches] = await Promise.all([
      q(db.from('tournaments').select('*').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('groups').select('*').in('age_group_id', AGIDS).order('sort_order')), q(db.from('teams').select('id,name,age_group_id,group_id,status,manual_rank,final_position').in('age_group_id', AGIDS).eq('status', 'confirmed')),
      q(db.from('pitches').select('*').order('sort_order')), q(db.from('matches').select('*').in('age_group_id', AGIDS).order('kickoff').order('pitch_id'))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
    const [date, sess] = fxSession.split('|');
    const sAgs = ags.filter((a) => a.match_date === date && a.session === sess);
    const agIds = new Set(sAgs.map((a) => a.id));
    const matches = allMatches.filter((m) => agIds.has(m.age_group_id));
    const byId = Object.fromEntries(matches.map((m) => [m.id, m]));
    const teamName = (id) => teams.find((t) => t.id === id)?.name;
    const pitchName = (id) => pitches.find((p) => p.id === id)?.name || '';
    const agOf = (id) => ags.find((a) => a.id === id);
    const isKO = (m) => m.stage !== 'group';
    const num = (v) => (v == null ? '' : v);

    const rowHtml = (m) => {
      const ready = m.home_team_id && m.away_team_id;
      const level = isKO(m) && m.home_score != null && m.home_score === m.away_score;
      return `<tr data-id="${m.id}" data-ref="${esc((m.match_code || '').toLowerCase())}" class="${m.status === 'final' ? 'is-final' : ''}">
        <td><strong>${esc(m.match_code || '')}</strong></td><td>${m.kickoff ? timeOf(m.kickoff) : ''}</td><td>${esc(pitchName(m.pitch_id))}</td>
        <td>${esc(agOf(m.age_group_id)?.name)}<br><span class="small">${esc(m.stage === 'group' ? (groups.find((g) => g.id === m.group_id)?.name || '') : STAGE[m.stage])}</span></td>
        <td class="home">${esc(teamName(m.home_team_id) || m.home_placeholder || 'To be decided')}</td>
        <td class="score-cell">${ready ? `<input class="sc" name="hs" type="number" min="0" max="99" inputmode="numeric" value="${num(m.home_score)}" aria-label="Goals for ${esc(teamName(m.home_team_id))}">
          <span>–</span><input class="sc" name="as" type="number" min="0" max="99" inputmode="numeric" value="${num(m.away_score)}" aria-label="Goals for ${esc(teamName(m.away_team_id))}">
          ${isKO(m) ? `<div class="pens" ${level ? '' : 'hidden'}><span class="small">Penalties</span>
            <input class="sc" name="hp" type="number" min="0" max="99" inputmode="numeric" value="${num(m.home_pens)}" aria-label="Penalties for ${esc(teamName(m.home_team_id))}">
            <span>–</span><input class="sc" name="ap" type="number" min="0" max="99" inputmode="numeric" value="${num(m.away_pens)}" aria-label="Penalties for ${esc(teamName(m.away_team_id))}"></div>` : ''}`
          : '<span class="small">Waiting for teams</span>'}</td>
        <td>${esc(teamName(m.away_team_id) || m.away_placeholder || 'To be decided')}</td>
        <td><span class="badge ${m.walkover ? 'low' : m.status === 'final' ? 'confirmed' : 'waiting_list'} st">${m.walkover ? (m.home_score == null ? 'Not played' : 'Walkover') : m.status === 'final' ? 'Entered' : 'Not entered'}</span></td>
        <td>${ready ? `<div class="actions"><button class="primary" data-act="save">Save</button>${m.status === 'final' ? '<button data-act="clear" class="danger">Clear</button>' : ''}</div>` : ''}</td></tr>`;
    };

    const leagueHtml = () => sAgs.map((a) => {
      const gs = groups.filter((g) => g.age_group_id === a.id), ts = teams.filter((t) => t.age_group_id === a.id && t.group_id);
      const gm = matches.filter((m) => m.age_group_id === a.id && m.stage === 'group');
      const entered = gm.filter((m) => m.status === 'final').length;
      const tables = T.computeTables(ts, matches, s), qf = T.qualifiers(gs, tables);
      const complete = gm.length > 0 && entered === gm.length, confirmed = !!a.tables_confirmed_at;
      const semiPlayed = matches.some((m) => m.age_group_id === a.id && isKO(m) && m.status === 'final');
      const tbl = (g) => { const rows = tables[g.id] || []; return `<div><strong>${esc(g.name)}</strong><div class="table-scroll"><table class="admin">
        <thead><tr><th>#</th><th>Team</th><th class="num">P</th><th class="num">W</th><th class="num">D</th><th class="num">L</th><th class="num">GF</th><th class="num">GA</th><th class="num">GD</th><th class="num">Pts</th>${confirmed ? '' : '<th>Shoot-out order</th>'}</tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.levelWith.length ? 'level' : ''}"><td>${r.position}</td><td>${esc(r.team_name)}${r.levelWith.length ? ' <span class="badge low">Level</span>' : ''}</td>
          <td class="num">${r.played}</td><td class="num">${r.won}</td><td class="num">${r.drawn}</td><td class="num">${r.lost}</td><td class="num">${r.goals_for}</td><td class="num">${r.goals_against}</td><td class="num">${r.goal_difference}</td><td class="num"><strong>${r.points}</strong></td>
          ${confirmed ? '' : `<td>${r.levelWith.length || r.manual_rank != null ? `<input type="number" min="1" max="9" class="sc" data-rank="${r.team_id}" value="${num(r.manual_rank)}" aria-label="Shoot-out order for ${esc(r.team_name)}">` : ''}</td>`}</tr>`).join('')}</tbody></table></div></div>`; };
      const side = (r, code, i) => esc(r?.team_name || (qf.fill[code][i] === null && T.ADVANCE ? 'winner of an earlier game' : 'To be decided'));
      const pair = ([code, label]) => `<li><strong>${label}:</strong> ${side(qf.fill[code][0], code, 0)} v ${side(qf.fill[code][1], code, 1)}</li>`;
      return `<div class="card league" data-ag="${a.id}">
        <div class="ag-head"><h3>${esc(a.name)}</h3><span class="small">${entered} of ${gm.length} group games entered</span></div>
        <div class="grid league-tables" style="margin-top:8px">${gs.map(tbl).join('')}</div>
        ${!confirmed && qf.problems.length ? `<div class="error" style="margin-top:10px"><strong>Teams are level and need a penalty shoot-out:</strong><ul>${qf.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
          Give each level team a shoot-out order (1 for the winner, 2 for the next) and press Save shoot-out order.</div>` : ''}
        ${qf.fill ? `<p class="small" style="margin-top:10px"><strong>${confirmed ? 'Knockout games' : 'Knockout games if confirmed now'}</strong></p>
          <ul class="small">${qf.order.map(pair).join('')}</ul>` : `<p class="small" style="margin-top:10px">${ts.length ? 'Only one group has teams, so there are no knockout games to fill.' : 'No teams have been drawn into groups yet.'}</p>`}
        <div class="actions" style="margin-top:10px">
          ${confirmed ? `<span class="badge confirmed">Tables confirmed and knockout games published</span>${semiPlayed ? '' : '<button class="danger" data-lact="reopen">Reopen tables</button>'}`
            : `<button data-lact="ranks">Save shoot-out order</button>
               <button class="primary" data-lact="confirm" ${complete && !qf.problems.length && qf.fill ? '' : 'disabled'}>Confirm tables and publish knockout games</button>`}
        </div>
        ${!confirmed && !complete ? '<p class="small">You can confirm once every group game has a score.</p>' : ''}
      </div>`;
    }).join('');

    main.innerHTML = `
      <h1>Enter scores</h1>${notice()}
      <div class="toolbar">
        <div class="field"><label>Session<select id="sc-session">${sessions.map((k) => { const [d, x] = k.split('|'); return `<option value="${k}" ${k === fxSession ? 'selected' : ''}>${esc(dayLabel(d))}, ${x === 'AM' ? 'morning' : 'afternoon'}</option>`; }).join('')}</select></label></div>
        <div class="field"><label>Find a game by reference<input id="sc-find" placeholder="For example BU12-07" autocomplete="off"></label></div>
        <label class="check" style="margin:0 0 8px"><input type="checkbox" id="sc-todo"> Only show games without a score</label>
      </div>
      ${matches.length ? `<div class="card table-scroll"><table class="admin scores"><thead><tr><th>Ref</th><th>Time</th><th>Pitch</th><th>Game</th><th class="home">First team</th><th>Score</th><th>Second team</th><th></th><th></th></tr></thead>
        <tbody>${matches.map(rowHtml).join('')}</tbody></table></div>
        <p class="small">Type both scores and press Enter or Save. In a knockout game that ends level, penalty boxes appear.</p>` : '<p class="empty">No fixtures for this session yet. Make them in the Fixtures tab first.</p>'}
      <h2>League tables</h2>
      <p class="small">Quarter-finals and semi-finals stay hidden from the public site until you confirm an age group's tables.</p>
      <div class="grid" id="leagues">${leagueHtml()}</div>`;

    const leagues = document.getElementById('leagues');
    const refreshLeagues = () => { leagues.innerHTML = leagueHtml(); };
    const tbody = main.querySelector('table.scores tbody');
    const replaceRow = (m) => { const tr = tbody?.querySelector(`tr[data-id="${m.id}"]`); if (tr) tr.outerHTML = rowHtml(m); applyFilter(); };
    const applyFilter = () => {
      const f = document.getElementById('sc-find').value.trim().toLowerCase(), todo = document.getElementById('sc-todo').checked;
      tbody?.querySelectorAll('tr').forEach((tr) => { tr.hidden = (f && !tr.dataset.ref.includes(f)) || (todo && tr.classList.contains('is-final')); });
    };
    document.getElementById('sc-session').addEventListener('change', (e) => { fxSession = e.target.value; keepSession(); viewScores().catch(fail); });
    document.getElementById('sc-find').addEventListener('input', applyFilter);
    document.getElementById('sc-todo').addEventListener('change', applyFilter);

    // After a knockout game changes, put its winner into the next game (or take them out again)
    const codeOf = (m) => (m.match_code || '').split('-').pop();
    const nextGame = (m) => { const adv = T.ADVANCE[codeOf(m)]; if (!adv || !isKO(m)) return null;
      const target = matches.find((x) => x.age_group_id === m.age_group_id && isKO(x) && codeOf(x) === adv[0]); return target ? { target, side: adv[1] + '_team_id' } : null; };
    async function syncNext(m) {
      const nx = nextGame(m); if (!nx) return;
      const w = T.winner(m);
      if (nx.target[nx.side] === w) return;
      await q(db.from('matches').update({ [nx.side]: w, updated_at: new Date().toISOString() }).eq('id', nx.target.id));
      nx.target[nx.side] = w; replaceRow(nx.target);
    }

    tbody?.addEventListener('input', (e) => {
      const tr = e.target.closest('tr'), pens = tr?.querySelector('.pens'); if (!pens) return;
      const hs = tr.querySelector('[name=hs]').value, as = tr.querySelector('[name=as]').value;
      pens.hidden = !(hs !== '' && as !== '' && hs === as);
    });
    tbody?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); e.target.closest('tr').querySelector('button[data-act=save]')?.click(); } });
    tbody?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const tr = btn.closest('tr'), m = byId[Number(tr.dataset.id)];
      try {
        if (m.stage === 'group' && agOf(m.age_group_id).tables_confirmed_at) return alertBox(`The ${agOf(m.age_group_id).name} tables are confirmed. Reopen them below before changing a group score.`);
        let patch;
        if (btn.dataset.act === 'clear') {
          if (!armed(btn)) return;
          patch = { home_score: null, away_score: null, home_pens: null, away_pens: null, status: 'scheduled', walkover: false };
        } else {
          const v = (n) => { const el = tr.querySelector(`[name=${n}]`); return el && el.value !== '' ? Number(el.value) : null; };
          const hs = v('hs'), as = v('as');
          if (hs == null || as == null || hs < 0 || as < 0 || !Number.isInteger(hs) || !Number.isInteger(as)) return alertBox(`Enter both scores for ${m.match_code || 'this game'}.`);
          let hp = null, ap = null;
          if (isKO(m) && hs === as) {
            hp = v('hp'); ap = v('ap');
            if (hp == null || ap == null || hp === ap) return alertBox(`${m.match_code || 'This game'} ended level, so enter the penalty shoot-out score. It cannot be a draw.`);
          }
          patch = { home_score: hs, away_score: as, home_pens: hp, away_pens: ap, status: 'final', walkover: false };
        }
        const next = { ...m, ...patch };
        const nx = nextGame(m);
        if (nx && nx.target.status === 'final' && T.winner(next) !== T.winner(m)) return alertBox(`${nx.target.match_code} already has a score and depends on this game. Clear ${nx.target.match_code} first.`);
        await q(db.from('matches').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', m.id));
        Object.assign(m, patch);
        { const ae = document.getElementById('admin-error'); if (ae) ae.hidden = true; }
        replaceRow(m);
        await syncNext(m);
        refreshLeagues();
        const nextInput = tbody.querySelector('tr:not(.is-final):not([hidden]) input[name=hs]');
        if (btn.dataset.act === 'save' && nextInput) nextInput.focus();
      } catch (err) { fail(err); }
    });

    leagues.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-lact]'); if (!btn) return;
      const card = btn.closest('.league'), a = agOf(Number(card.dataset.ag)), act = btn.dataset.lact;
      const gs = groups.filter((g) => g.age_group_id === a.id), ts = teams.filter((t) => t.age_group_id === a.id && t.group_id);
      const koMatch = (code) => matches.find((m) => m.age_group_id === a.id && isKO(m) && codeOf(m) === code);
      try {
        if (act === 'ranks') {
          for (const inp of card.querySelectorAll('input[data-rank]')) {
            const id = Number(inp.dataset.rank), val = inp.value === '' ? null : Number(inp.value), t = teams.find((x) => x.id === id);
            if (t.manual_rank !== val) { await q(db.from('teams').update({ manual_rank: val }).eq('id', id)); t.manual_rank = val; }
          }
          refreshLeagues();
        } else if (act === 'confirm') {
          const tables = T.computeTables(ts, matches, s), qf = T.qualifiers(gs, tables);
          if (qf.problems.length || !qf.fill) return alertBox('Some teams are still level. Enter the shoot-out order first.');
          for (const code of Object.keys(qf.fill)) { if (!koMatch(code)) return alertBox(`The fixtures for ${a.name} have no ${code} game. Rebuild the fixtures for this session in the Fixtures tab.`); }
          for (const g of gs) for (const r of tables[g.id] || []) {
            await q(db.from('teams').update({ final_position: r.position }).eq('id', r.team_id)); teams.find((x) => x.id === r.team_id).final_position = r.position;
          }
          for (const code of Object.keys(qf.fill)) {
            const m = koMatch(code), [h, w] = qf.fill[code];
            const patch = { home_team_id: h?.team_id ?? null, away_team_id: w?.team_id ?? null, updated_at: new Date().toISOString() };
            await q(db.from('matches').update(patch).eq('id', m.id)); Object.assign(m, patch); replaceRow(m);
          }
          const now = new Date().toISOString();
          await q(db.from('age_groups').update({ tables_confirmed_at: now }).eq('id', a.id)); a.tables_confirmed_at = now;
          refreshLeagues();
        } else if (act === 'reopen') {
          if (!armed(btn)) return;
          const ko = matches.filter((m) => m.age_group_id === a.id && isKO(m));
          if (ko.some((m) => m.status === 'final')) return alertBox('A knockout game already has a score. Clear those scores first.');
          for (const m of ko) { const patch = { home_team_id: null, away_team_id: null }; await q(db.from('matches').update(patch).eq('id', m.id)); Object.assign(m, patch); replaceRow(m); }
          await q(db.from('teams').update({ final_position: null }).eq('age_group_id', a.id)); ts.forEach((t) => { t.final_position = null; });
          await q(db.from('age_groups').update({ tables_confirmed_at: null }).eq('id', a.id)); a.tables_confirmed_at = null;
          refreshLeagues();
        }
      } catch (err) { fail(err); }
    });
  }

  // ---------- Check-in on the day ----------
  const BYE = { win: 1, lose: 0 }; // a walkover is recorded as a 1-0 win, which earns the normal points for a win
  async function viewCheckin() {
    const [ags, teams, priv, matches] = await Promise.all([
      q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('teams').select('id,name,age_group_id,group_id,status,attendance,checked_in_at,club:clubs(name),grp:groups(name)').in('age_group_id', AGIDS).eq('status', 'confirmed').order('name')),
      q(db.from('team_private').select('team_id,manager_name,mobile')),
      q(db.from('matches').select('*').in('age_group_id', AGIDS).eq('stage', 'group'))]);
    const ciSquad = new Set((await q(db.from('team_players').select('team_id'))).map((r) => r.team_id));
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
    const [date, sess] = fxSession.split('|');
    const sAgs = ags.filter((a) => a.match_date === date && a.session === sess);
    const contact = Object.fromEntries(priv.map((x) => [x.team_id, x]));
    const sTeams = () => teams.filter((t) => sAgs.some((a) => a.id === t.age_group_id));
    const count = (st) => sTeams().filter((t) => t.attendance === st).length;
    const stats = () => `<span class="stat"><b>${count('arrived')}</b> of ${sTeams().length} arrived</span><span class="stat"><b>${count('expected')}</b> still to arrive</span><span class="stat ${count('absent') ? 'bad' : ''}"><b>${count('absent')}</b> not on site</span>`;
    const clubOf = (t) => (t.club?.name && t.club.name.trim().toLowerCase() !== t.name.trim().toLowerCase() ? t.club.name : '');
    const rowHtml = (t) => { const c = contact[t.id] || {}, who = [c.manager_name, c.mobile].filter(Boolean).join(' · ');
      return `<li data-team="${t.id}" data-name="${esc(t.name.toLowerCase())}" class="ci-row ci-${t.attendance}">
        <span class="ci-name"><strong>${esc(t.name)}</strong><span class="small">${esc([clubOf(t), t.grp?.name, who].filter(Boolean).join(' · '))}</span></span>
        <span class="ci-state">${ciSquad.has(t.id) ? '' : '<span class="badge low">No team sheet</span> '}${t.attendance === 'arrived' ? `<span class="badge confirmed">Arrived${t.checked_in_at ? ' ' + timeOf(t.checked_in_at) : ''}</span>` : t.attendance === 'absent' ? '<span class="badge low">Not on site · byes given</span>' : ''}</span>
        <span class="actions">${t.attendance === 'expected' ? '<button class="primary" data-ci="arrived">Arrived</button><button class="danger" data-ci="absent">Not on site</button>' : '<button data-ci="expected">Undo</button>'}</span></li>`; };
    const agCard = (a) => { const ts = teams.filter((t) => t.age_group_id === a.id), here = ts.filter((t) => t.attendance === 'arrived').length;
      return `<div class="card ci-card" data-ag="${a.id}"><div class="ag-head"><h3>${esc(a.name)}</h3><span class="small" data-agcount>${here} of ${ts.length} arrived</span></div>
        ${ts.length ? `<ul class="ci-list">${ts.map(rowHtml).join('')}</ul>` : '<p class="small">No confirmed teams.</p>'}</div>`; };
    main.innerHTML = `
      <h1>Check-in</h1>${notice()}
      <p class="lede">Tick each team off as it registers at the control hub. If a team has not turned up, mark it <strong>Not on site</strong>: its unplayed group games become walkovers, a ${BYE.win}-${BYE.lose} win and ${esc(String((await q(db.from('tournaments').select('points_win').eq('id', TID).single())).points_win))} points for the other team, and the public fixtures and tables update straight away. Undo puts everything back.</p>
      <div class="toolbar">
        <div class="field"><label>Session<select id="ci-session">${sessions.map((k) => { const [d, x] = k.split('|'); return `<option value="${k}" ${k === fxSession ? 'selected' : ''}>${esc(dayLabel(d))}, ${x === 'AM' ? 'morning' : 'afternoon'}</option>`; }).join('')}</select></label></div>
        <div class="field"><label>Find a team<input id="ci-find" placeholder="Start typing a team name" autocomplete="off"></label></div>
        <label class="check" style="margin:0 0 8px"><input type="checkbox" id="ci-todo"> Only teams still to arrive</label>
      </div>
      <div class="ci-stats" id="ci-stats">${stats()}</div>
      <div class="ci-grid" id="ci-grid">${sAgs.map(agCard).join('') || '<p class="empty">No age groups in this session.</p>'}</div>`;

    const grid = document.getElementById('ci-grid');
    const applyFilter = () => { const f = document.getElementById('ci-find').value.trim().toLowerCase(), todo = document.getElementById('ci-todo').checked;
      grid.querySelectorAll('.ci-row').forEach((li) => { li.hidden = (f && !li.dataset.name.includes(f)) || (todo && !li.classList.contains('ci-expected')); });
      grid.querySelectorAll('.ci-card').forEach((c) => { c.hidden = !!c.querySelector('.ci-row') && !c.querySelector('.ci-row:not([hidden])'); }); };
    document.getElementById('ci-session').addEventListener('change', (e) => { fxSession = e.target.value; keepSession(); viewCheckin().catch(fail); });
    document.getElementById('ci-find').addEventListener('input', applyFilter);
    document.getElementById('ci-todo').addEventListener('change', applyFilter);

    // Bring this team's unplayed group games into line with who is on site. Games with a real score are never touched.
    async function syncByes(team) {
      const att = (id) => teams.find((t) => t.id === id)?.attendance;
      let changed = 0;
      for (const m of matches.filter((x) => (x.home_team_id === team.id || x.away_team_id === team.id) && x.home_team_id && x.away_team_id && (x.walkover || x.status !== 'final'))) {
        const hOut = att(m.home_team_id) === 'absent', aOut = att(m.away_team_id) === 'absent';
        let patch = null;
        if (hOut && aOut) patch = { home_score: null, away_score: null, status: 'final', walkover: true };
        else if (hOut || aOut) patch = { home_score: hOut ? BYE.lose : BYE.win, away_score: hOut ? BYE.win : BYE.lose, status: 'final', walkover: true };
        else if (m.walkover) patch = { home_score: null, away_score: null, status: 'scheduled', walkover: false };
        if (!patch || (patch.walkover === m.walkover && patch.home_score === m.home_score && patch.away_score === m.away_score && patch.status === m.status)) continue;
        await q(db.from('matches').update({ ...patch, home_pens: null, away_pens: null, updated_at: new Date().toISOString() }).eq('id', m.id));
        Object.assign(m, patch); changed++;
      }
      return changed;
    }
    grid.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-ci]'); if (!btn) return;
      const li = btn.closest('.ci-row'), t = teams.find((x) => x.id === Number(li.dataset.team)), to = btn.dataset.ci, a = ags.find((x) => x.id === t.age_group_id);
      const byeChange = to === 'absent' || t.attendance === 'absent';
      if (byeChange && a.tables_confirmed_at) return alertBox(`The ${a.name} tables are confirmed. Reopen them on the Scores page before changing who is on site.`);
      if (to === 'absent' && !armed(btn)) return;
      try {
        btn.disabled = true;
        const patch = { attendance: to, checked_in_at: to === 'arrived' ? new Date().toISOString() : null };
        await q(db.from('teams').update(patch).eq('id', t.id));
        Object.assign(t, patch);
        const n = byeChange ? await syncByes(t) : 0;
        { const ae = document.getElementById('admin-error'); if (ae) ae.hidden = true; }
        li.outerHTML = rowHtml(t);
        const card = grid.querySelector(`.ci-card[data-ag="${a.id}"]`), ts = teams.filter((x) => x.age_group_id === a.id);
        card.querySelector('[data-agcount]').textContent = `${ts.filter((x) => x.attendance === 'arrived').length} of ${ts.length} arrived`;
        document.getElementById('ci-stats').innerHTML = stats() + (byeChange ? `<span class="stat note">${esc(t.name)}: ${n} ${n === 1 ? 'game' : 'games'} ${to === 'absent' ? 'changed to walkovers' : 'put back'}</span>` : '');
        applyFilter();
      } catch (err) { fail(err); }
    });
  }

  // The time now. Add ?now=2027-06-12T09:15 before the # in the address to rehearse a tournament day.
  const clock = () => { const x = new URLSearchParams(location.search).get('now'); const d = x ? new Date(x) : new Date(); return isNaN(d) ? new Date() : d; };
  const sessionPicker = (id, sessions) => `<div class="field"><label>Session<select id="${id}">${sessions.map((k) => { const [d, x] = k.split('|'); return `<option value="${k}" ${k === fxSession ? 'selected' : ''}>${esc(dayLabel(d))}, ${x === 'AM' ? 'morning' : 'afternoon'}</option>`; }).join('')}</select></label></div>`;

  // ---------- Live: what should be on each pitch now, and which scores are overdue ----------
  let liveTimer = null;
  async function viewLive() {
    const [s, ags, pitches, matches, teams] = await Promise.all([
      q(db.from('tournaments').select('*').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('pitches').select('*').order('sort_order')), q(db.from('matches').select('*').in('age_group_id', AGIDS).order('kickoff')),
      q(db.from('teams').select('id,name').in('age_group_id', AGIDS))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
    const [date, sess] = fxSession.split('|');
    const agIds = new Set(ags.filter((a) => a.match_date === date && a.session === sess).map((a) => a.id));
    const list = matches.filter((m) => agIds.has(m.age_group_id) && m.kickoff && m.pitch_id && !m.walkover);
    const now = clock(), t = now.getTime(), GRACE = 3 * 60000;
    const start = (m) => new Date(m.kickoff).getTime(), end = (m) => start(m) + (m.duration_mins || s.group_match_mins) * 60000;
    const name = (id, ph) => teams.find((x) => x.id === id)?.name || ph || 'To be decided';
    const sides = (m) => `${esc(name(m.home_team_id, m.home_placeholder))} v ${esc(name(m.away_team_id, m.away_placeholder))}`;
    const ago = (ms) => { const n = Math.round(ms / 60000); return n < 1 ? 'just now' : n + ' min ago'; };
    const overdue = list.filter((m) => m.status !== 'final' && end(m) + GRACE < t);
    const finished = list.filter((m) => end(m) <= t).length, entered = list.filter((m) => m.status === 'final').length;
    const game = (m) => `<strong>${esc(m.match_code || '')}</strong> ${sides(m)} <span class="small">${timeOf(m.kickoff)} · ${esc(ags.find((a) => a.id === m.age_group_id)?.name || '')}</span>`;
    const pitchCard = (p) => { const mine = list.filter((m) => m.pitch_id === p.id); if (!mine.length) return '';
      const on = mine.find((m) => start(m) <= t && t < end(m)), next = mine.find((m) => start(m) > t), late = mine.filter((m) => overdue.includes(m));
      return `<div class="card live-card ${late.length ? 'is-late' : ''}"><div class="ag-head"><h3>${esc(p.name)}</h3><span class="badge ${late.length ? 'low' : 'confirmed'}">${late.length ? late.length + (late.length === 1 ? ' score overdue' : ' scores overdue') : 'Up to date'}</span></div>
        <dl class="live-dl"><dt>Should be on now</dt><dd>${on ? game(on) + ` <span class="small">· ends ${timeOf(new Date(end(on)).toISOString())}</span>` : '<span class="small">Between games</span>'}</dd>
        <dt>Next</dt><dd>${next ? game(next) : '<span class="small">No more games this session</span>'}</dd>
        ${late.length ? `<dt>Waiting for a score</dt><dd><ul>${late.map((m) => `<li>${game(m)} <span class="late-note">finished ${ago(t - end(m))}</span></li>`).join('')}</ul></dd>` : ''}</dl></div>`; };
    main.innerHTML = `
      <h1>Live</h1>
      <p class="lede">What the timetable says should be happening on each pitch, and which score cards have not come back. This page refreshes itself every 30 seconds.</p>
      <div class="toolbar">${sessionPicker('live-session', sessions)}<a class="btn" href="#/scores">Enter scores</a></div>
      <div class="ci-stats"><span class="stat">Time <b>${timeOf(now.toISOString())}</b></span><span class="stat"><b>${entered}</b> of ${list.length} scores entered</span><span class="stat"><b>${finished}</b> games finished by the clock</span><span class="stat ${overdue.length ? 'bad' : ''}"><b>${overdue.length}</b> overdue</span></div>
      ${londonDate(now) === date ? '' : `<p class="small">This session is on ${esc(dayLabel(date))}, so nothing is live yet. To rehearse the day, add <code>?now=${esc(date)}T${sess === 'AM' ? '09:45' : '14:45'}</code> before the # in the address.</p>`}
      <div class="live-grid">${pitches.map(pitchCard).join('') || '<p class="empty">No fixtures for this session yet.</p>'}</div>`;
    document.getElementById('live-session').addEventListener('change', (e) => { fxSession = e.target.value; keepSession(); viewLive().catch(fail); });
    clearInterval(liveTimer);
    liveTimer = setInterval(() => { if (location.hash === '#/live') viewLive().catch(() => {}); else clearInterval(liveTimer); }, 30000);
  }
  const londonDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

  // ---------- Volunteers and referees ----------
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
  const ROLES = ['Car parking', 'BBQ', 'Slushies', 'Control hub', 'First aid', 'Set up', 'Pack down', 'General help', 'Referee'];
  const shortName = (full) => { const parts = full.trim().split(/\s+/); return parts[0].charAt(0).toUpperCase() + parts[0].slice(1) + (parts.length > 1 ? ' ' + parts[parts.length - 1].charAt(0).toUpperCase() + '.' : ''); };
  async function viewVolunteers() {
    const [s, ags, pitches, shifts, priv, matches] = await Promise.all([
      q(db.from('tournaments').select('*').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('pitches').select('*').order('sort_order')),
      q(db.from('volunteer_shifts').select('*, people:volunteer_signups(id,display_name,qualified,from_time,to_time)').eq('tournament_id', TID).order('shift_date').order('start_time').order('role').order('pitch_id')),
      q(db.from('volunteer_private').select('signup_id,full_name,mobile,email')), q(db.from('matches').select('age_group_id,pitch_id').in('age_group_id', AGIDS))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    const dates = [...new Set(sessions.map((k) => k.split('|')[0]))];
    const who = Object.fromEntries(priv.map((x) => [x.signup_id, x]));
    const hm = (v) => String(v).slice(0, 5), pName = (id) => pitches.find((x) => x.id === id)?.name || '';
    const pitchLabel = (x) => (x.pitch_id ? pName(x.pitch_id) + (x.pitch_id_2 ? ' and ' + pName(x.pitch_id_2).replace(/^Pitch\s*/i, '') : '') : '');
    // Which age groups a referee slot covers, and whether any of them is an older one (under 12s and up) where a qualified referee is preferred
    const OLDER_FROM = 12;
    const slotAges = (x) => { const sess = hm(x.start_time) < '12:30' ? 'AM' : 'PM', ps = [x.pitch_id, x.pitch_id_2].filter(Boolean);
      const ids = new Set(matches.filter((m) => ps.includes(m.pitch_id)).map((m) => m.age_group_id));
      return ags.filter((a) => ids.has(a.id) && a.match_date === x.shift_date && a.session === sess); };
    const isRef = (x) => /^referee/i.test(x.role);
    const wantsQualified = (x) => isRef(x) && slotAges(x).some((a) => Number((a.name.match(/U(\d+)/i) || [])[1]) >= OLDER_FROM);
    shifts.sort((x, y) => x.shift_date.localeCompare(y.shift_date) || Number(y.open_signup) - Number(x.open_signup) || x.role.localeCompare(y.role) || pName(x.pitch_id).localeCompare(pName(y.pitch_id), undefined, { numeric: true }) || String(x.start_time).localeCompare(String(y.start_time)));
    const covered = shifts.filter((x) => !gaps(x).length).length;
    const publicUrl = location.origin + location.pathname.replace(/admin\.html$/, '') + '#/volunteer';
    const person = (x, g) => { const w = who[g.id] || {}; return `<li><strong>${esc(w.full_name || g.display_name)}</strong>${hoursOf(x, g) ? ` <span class="small">${hoursOf(x, g)}</span>` : ''}${w.mobile ? ` <span class="small">${esc(w.mobile)}</span>` : ''}${w.email ? ` <span class="small">${esc(w.email)}</span>` : ''}${isRef(x) ? (g.qualified ? ' <span class="badge confirmed">Qualified</span>' : wantsQualified(x) ? ' <span class="badge low">Not qualified</span>' : '') : ''} <button type="button" class="link no-print" data-unsign="${g.id}">Remove</button></li>`; };
    const row = (x) => `<div class="rota-row ${gaps(x).length ? 'short' : 'full'}" data-id="${x.id}">
        <div class="r-job"><strong>${esc(x.role)}</strong>${x.pitch_id ? ` <span class="r-where">${esc(pitchLabel(x))}</span>` : ''}
          ${isRef(x) && slotAges(x).length ? `<span class="small">${esc(slotAges(x).map((a) => a.name).join(', '))}</span>` : ''}${x.notes ? `<span class="small">${esc(x.notes)}</span>` : ''}
          ${wantsQualified(x) ? '<span class="badge waiting_list">Qualified referees preferred</span>' : ''}</div>
        <div class="r-time"><input type="time" name="start" value="${hm(x.start_time)}" aria-label="Start"><span>to</span><input type="time" name="end" value="${hm(x.end_time)}" aria-label="End"></div>
        <div class="r-need"><label>Need <input type="number" name="needed" min="1" max="50" value="${x.needed}" aria-label="Number needed"></label><span class="badge ${gaps(x).length ? 'low' : 'confirmed'}">${gaps(x).length ? 'Gaps' : 'Covered'}</span></div>
        <label class="r-open no-print"><input type="checkbox" name="open" ${x.open_signup ? 'checked' : ''}> Public sign-up</label>
        <div class="actions no-print"><button class="primary" data-act="save">Save</button><button class="danger" data-act="delete">Delete</button></div>
        <div class="r-cover">${coverBar(x)}<span class="small">${gaps(x).length ? '<strong>Still needed:</strong> ' + gaps(x).map((g) => `${tText(g.from)} to ${tText(g.to)} (${x.needed - g.count} more)`).join(', ') : 'Fully covered'}</span></div>
        <div class="r-people"><ul class="vol-people">${x.people.map((g) => person(x, g)).join('') || '<li class="small">Nobody yet</li>'}</ul>
          <div class="add-person no-print"><input name="pname" placeholder="Add a name" maxlength="80" aria-label="Name to add"><input name="pmobile" placeholder="Mobile (optional)" maxlength="20" aria-label="Mobile"><input type="time" name="pfrom" value="${hm(x.start_time)}" aria-label="From"><span>to</span><input type="time" name="pto" value="${hm(x.end_time)}" aria-label="To">${isRef(x) ? '<label class="r-open"><input type="checkbox" name="pqual"> Qualified</label>' : ''}<button type="button" data-act="addp">Add</button></div></div>
      </div>`;
    // Overview: every job against every session, so the gaps across all the days show in one place
    const sessOf = (x) => x.shift_date + '|' + (hm(x.start_time) < '12:30' ? 'AM' : 'PM');
    const cols = [...new Set(sessions.concat(shifts.map(sessOf)))].sort();
    const roleNames = [...new Set(shifts.map((x) => x.role))].sort((a, b) => { const i = ROLES.findIndex((r) => r.toLowerCase() === a.toLowerCase()), j = ROLES.findIndex((r) => r.toLowerCase() === b.toLowerCase()); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b); });
    const shortHours = (x) => gaps(x).reduce((n, g) => n + (x.needed - g.count) * (g.to - g.from) / 60, 0);
    const hrs = (n) => (Number.isInteger(n) ? n : n.toFixed(1)) + (n === 1 ? ' hour' : ' hours');
    const cellFor = (role, k) => { const list = shifts.filter((x) => x.role === role && sessOf(x) === k);
      if (!list.length) return '<td class="ov-empty"><span class="small">No slot</span></td>';
      const short = list.reduce((n, x) => n + shortHours(x), 0), any = list.some((x) => x.people.length);
      return `<td class="${short ? (any ? 'ov-part' : 'ov-none') : 'ov-ok'}"><a href="#/volunteers" data-goto="${list[0].id}">${list.map(coverBar).join('')}<span class="ov-text">${short ? hrs(short) + ' to fill' : 'Covered'}</span></a></td>`; };
    const colShort = (k) => shifts.filter((x) => sessOf(x) === k).reduce((n, x) => n + shortHours(x), 0);
    const totalShort = shifts.reduce((n, x) => n + shortHours(x), 0);
    const colHead = (k) => { const [d, x] = k.split('|'); return `<th>${esc(dayLabel(d))}<br><span class="small">${x === 'AM' ? 'Morning' : 'Afternoon'}</span></th>`; };
    const overview = !cols.length ? '' : `<h2>Overview of all days</h2>
      <p class="small">Each box is one job in one session. Green is fully covered, amber is partly covered, red has nobody yet, and grey means no slot has been set up. Click a box to jump to it. ${totalShort ? `<strong>${hrs(totalShort)} of volunteer time still to fill in total.</strong>` : (shifts.length ? '<strong>Everything set up is covered.</strong>' : '')}</p>
      <div class="card table-scroll"><table class="admin overview"><thead><tr><th>Job</th>${cols.map(colHead).join('')}</tr></thead>
        <tbody>${roleNames.map((r) => `<tr><td><strong>${esc(r)}</strong></td>${cols.map((k) => cellFor(r, k)).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length + 1}" class="small">No slots yet.</td></tr>`}</tbody>
        <tfoot><tr><td><strong>Still to fill</strong></td>${cols.map((k) => { const has = shifts.some((x) => sessOf(x) === k), n = colShort(k); return `<td class="${!has ? 'ov-empty' : n ? 'ov-part' : 'ov-ok'}"><strong>${!has ? 'Not set up' : n ? hrs(n) : 'Covered'}</strong></td>`; }).join('')}</tr></tfoot></table></div>`;
    main.innerHTML = `
      <div class="no-print">
      <h1>Volunteers and referees</h1>${notice()}
      <p class="lede">Build the rota, share the sign-up page, and see who is doing what. Set the hours you need covered and how many people at a time. Volunteers put their own names down on the public page and can choose to do all of a slot or part of it, and the coloured bar shows where the gaps are. Slots with public sign-up switched off, such as referees, are filled in here by you. Three referees share each pair of pitches: each referees two games in a row on the same pitch, then rests for one, and the score cards show who has each game. Tick Qualified for paid referees: slots covering under 12s and older are flagged if a referee there is not qualified.</p>
      <div class="ci-stats"><span class="stat"><b>${covered}</b> of ${shifts.length} slots fully covered</span><span class="stat ${shifts.length - covered ? 'bad' : ''}"><b>${shifts.length - covered}</b> with gaps</span>
        <span class="stat">Sign-up page: <a href="${esc(publicUrl)}" target="_blank" rel="noopener">${esc(publicUrl.replace(/^https?:\/\//, ''))}</a> <button type="button" class="link" id="vol-copy" style="padding:0;margin:0 0 0 6px">Copy link</button></span>
        <button type="button" class="btn" id="vol-print" ${shifts.length ? '' : 'disabled'}>Print rota</button></div>
      <div class="card"><h3>Quick start for a session</h3>
        <p class="small">Adds the usual slots for one session in one go. You can change the times and numbers afterwards. Slots that already exist are not added twice.</p>
        <div class="toolbar">${sessionPicker('vol-session', sessions)}
          <button type="button" class="btn" id="vol-std">Add volunteer slots</button><button type="button" class="btn" id="vol-refs">Add referee slots (3 referees per 2 pitches)</button>
          <button type="button" class="btn secondary" id="vol-all">Set up every session at once</button></div></div>
      <form class="card" id="vol-add"><h3>Add one slot</h3>
        <div class="grid-form">
          <div class="field"><label>Job<input name="role" list="vol-roles" required maxlength="60" placeholder="For example, BBQ"></label><datalist id="vol-roles">${ROLES.map((r) => `<option value="${r}"></option>`).join('')}</datalist></div>
          <div class="field"><label>Day<select name="date">${dates.map((d) => `<option value="${d}">${esc(dayLabel(d))}</option>`).join('')}</select></label></div>
          <div class="field"><label>From<input type="time" name="start" required value="${hm(s.am_start)}"></label></div>
          <div class="field"><label>To<input type="time" name="end" required value="13:00"></label></div>
          <div class="field"><label>People needed<input type="number" name="needed" min="1" max="50" value="2" required></label></div>
          <div class="field"><label>Pitch (referees)<select name="pitch"><option value="">None</option>${pitches.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label></div>
          <div class="field"><label>Second pitch (referees)<select name="pitch2"><option value="">None</option>${pitches.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label></div>
          <div class="field" style="grid-column:1/-1"><label>Note shown to volunteers (optional)<input name="notes" maxlength="300" placeholder="For example, bring a hi-vis if you have one"></label></div>
        </div>
        <label class="check"><input type="checkbox" name="open" checked> Volunteers can sign up for this on the public page</label>
        <button class="btn" type="submit">Add slot</button></form>
      </div>
      ${overview}
      ${dates.concat([...new Set(shifts.map((x) => x.shift_date))].filter((d) => !dates.includes(d))).map((d) => { const day = shifts.filter((x) => x.shift_date === d); if (!day.length) return '';
        return `<h2>${esc(dayLabel(d))}</h2><div class="card rota-list">${day.map(row).join('')}</div>`; }).join('')
        || '<p class="empty">No slots yet. Use the quick start above.</p>'}`;

    const exists = (role, date, start, pitch) => shifts.some((x) => x.role.toLowerCase() === role.toLowerCase() && x.shift_date === date && (x.pitch_id || null) === (pitch || null) && (pitch ? true : hm(x.start_time) === start));
    const addMany = async (rows, what) => {
      const fresh = rows.filter((r) => !exists(r.role, r.shift_date, r.start_time, r.pitch_id));
      if (fresh.length) await q(db.from('volunteer_shifts').insert(fresh.map((r) => ({ tournament_id: TID, ...r }))));
      flash = fresh.length ? `${fresh.length} ${what} added.` : 'Those slots are already on the rota.'; await viewVolunteers();
    };
    const sessTimes = () => { const [d, x] = document.getElementById('vol-session').value.split('|'); return { d, x }; };
    document.getElementById('vol-session').addEventListener('change', (e) => { fxSession = e.target.value; keepSession(); });
    // Numbers and hours from the club's 2026 rota: car parking covers the two arrival rushes, the food stall runs in two shifts
    const stdRows = (d, x) => { const am = x === 'AM', from = am ? '07:30' : '13:00', to = am ? '13:00' : '18:30';
      return [['Car parking', 10, am ? '07:30' : '11:00', am ? '09:30' : '14:00'], ['Control hub', 2, from, to], ['BBQ', 9, am ? '08:00' : '13:00', am ? '13:00' : '17:00'],
        ['Slushies', 1, am ? '08:00' : '13:00', am ? '13:00' : '17:00'], ['General help', 4, from, to]]
        .map(([role, n, st, en]) => ({ role, shift_date: d, start_time: st, end_time: en, needed: n, open_signup: true })); };
    document.getElementById('vol-std').addEventListener('click', async () => { try { const { d, x } = sessTimes(); await addMany(stdRows(d, x), 'volunteer slots'); } catch (e) { fail(e); } });
    const refRows = (d, x) => {
      const agIds = ags.filter((a) => a.match_date === d && a.session === x).map((a) => a.id), used = [...new Set(matches.filter((m) => agIds.includes(m.age_group_id) && m.pitch_id).map((m) => m.pitch_id))];
      const ps = pitches.filter((pt) => !used.length || used.includes(pt.id)), from = hm(x === 'AM' ? s.am_start : s.pm_start), to = x === 'AM' ? '13:00' : '18:30';
      // pitches are paired in order (1 and 2, 3 and 4, 5 and 6); three referees share each pair so one is always resting
      const pairs = []; for (let i = 0; i < ps.length; i += 2) pairs.push(ps.slice(i, i + 2));
      return pairs.map((pr) => ({ role: 'Referee', shift_date: d, start_time: from, end_time: to, needed: pr.length === 2 ? 3 : 2, pitch_id: pr[0].id, pitch_id_2: pr[1]?.id || null, open_signup: false })); };
    document.getElementById('vol-refs').addEventListener('click', async () => { try { const { d, x } = sessTimes(); await addMany(refRows(d, x), 'referee slots'); } catch (e) { fail(e); } });
    document.getElementById('vol-all').addEventListener('click', async (e) => { if (!armed(e.currentTarget)) return;
      try { await addMany(sessions.flatMap((k) => { const [d, x] = k.split('|'); return stdRows(d, x).concat(refRows(d, x)); }), 'slots across all sessions'); } catch (err) { fail(err); } });
    main.querySelector('table.overview')?.addEventListener('click', (e) => { const a = e.target.closest('[data-goto]'); if (!a) return; e.preventDefault();
      const el = main.querySelector(`.rota-row[data-id="${a.dataset.goto}"]`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } });
    document.getElementById('vol-add').addEventListener('submit', async (e) => { e.preventDefault(); const fd = new FormData(e.target);
      try { if (fd.get('end') <= fd.get('start')) return alertBox('The finish time needs to be after the start time.');
        await q(db.from('volunteer_shifts').insert({ tournament_id: TID, role: fd.get('role').trim(), shift_date: fd.get('date'), start_time: fd.get('start'), end_time: fd.get('end'), needed: Number(fd.get('needed')),
          pitch_id: fd.get('pitch') ? Number(fd.get('pitch')) : null, pitch_id_2: fd.get('pitch') && fd.get('pitch2') && fd.get('pitch2') !== fd.get('pitch') ? Number(fd.get('pitch2')) : null, notes: fd.get('notes').trim() || null, open_signup: fd.get('open') === 'on' }));
        flash = 'Slot added.'; await viewVolunteers(); } catch (err) { fail(err); } });
    document.getElementById('vol-copy').addEventListener('click', async (e) => { try { await navigator.clipboard.writeText(publicUrl); e.target.textContent = 'Copied'; } catch (err) { alertBox(publicUrl); } });
    document.getElementById('vol-print').addEventListener('click', () => window.print());
    main.querySelectorAll('.rota-list').forEach((tb) => tb.addEventListener('click', async (e) => {
      const un = e.target.closest('[data-unsign]'), btn = e.target.closest('button[data-act]'); if (!un && !btn) return;
      const tr = e.target.closest('.rota-row'), id = Number(tr.dataset.id);
      try {
        if (un) { if (!armed(un)) return; await q(db.from('volunteer_signups').delete().eq('id', Number(un.dataset.unsign))); flash = 'Name removed.'; }
        else if (btn.dataset.act === 'delete') { if (!armed(btn)) return; await q(db.from('volunteer_shifts').delete().eq('id', id)); flash = 'Slot deleted.'; }
        else if (btn.dataset.act === 'save') { const v = (n) => tr.querySelector(`[name=${n}]`);
          if (v('end').value <= v('start').value) return alertBox('The finish time needs to be after the start time.');
          await q(db.from('volunteer_shifts').update({ start_time: v('start').value, end_time: v('end').value, needed: Number(v('needed').value), open_signup: v('open').checked }).eq('id', id)); flash = 'Slot saved.'; }
        else if (btn.dataset.act === 'addp') { const nm = tr.querySelector('[name=pname]').value.trim(), mob = tr.querySelector('[name=pmobile]').value.trim();
          if (nm.length < 2) return alertBox('Type the person\'s name first.');
          const pf = tr.querySelector('[name=pfrom]').value, pt = tr.querySelector('[name=pto]').value;
          if (!pf || !pt || pt <= pf) return alertBox('Check the hours for this person.');
          const g = await q(db.from('volunteer_signups').insert({ shift_id: id, display_name: shortName(nm), qualified: !!tr.querySelector('[name=pqual]')?.checked, from_time: pf, to_time: pt }).select('id').single());
          await q(db.from('volunteer_private').insert({ signup_id: g.id, full_name: nm, mobile: mob || null })); flash = `${nm} added.`; }
        await viewVolunteers();
      } catch (err) { fail(err); }
    }));
  }

  // ---------- Club badges ----------
  async function viewBadges() {
    const teams = await q(db.from('teams').select('club_id').in('age_group_id', AGIDS));
    const ids = [...new Set(teams.map((t) => t.club_id).filter(Boolean))];
    // clubs entered this year, plus every club we already hold a badge for (ready for when they enter)
    const entered = new Set(ids);
    const clubs = (await q(db.from('clubs').select('*').order('name'))).filter((c) => entered.has(c.id) || c.logo_url || c.logo_pending);
    const previews = {};
    await Promise.all(clubs.filter((c) => c.logo_pending).map(async (c) => { const r = await db.storage.from('logo-uploads').createSignedUrl(c.logo_pending, 900); if (!r.error) previews[c.id] = r.data.signedUrl; }));
    const waiting = clubs.filter((c) => c.logo_pending).length;
    const okUrl = (u) => /^https:\/\//i.test(u || '') || /^(?!.*\.\.)[\w./-]+\.(png|jpe?g|webp|svg)$/i.test(u || '');
    const initialsOf = (n) => n.replace(/[^A-Za-z0-9 &]/g, '').split(/\s+/).filter((w) => w && !/^(fc|afc|the|and|&)$/i.test(w)).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || n.slice(0, 2).toUpperCase();
    const crest = (c) => (okUrl(c.logo_url) ? `<img class="badge-img" src="${esc(c.logo_url)}" alt="">` : `<span class="badge-initials" style="background:${/^#[0-9a-f]{6}$/i.test(c.badge_colour || '') ? c.badge_colour : '#5b6776'}">${esc(initialsOf(c.name))}</span>`);
    const row = (c) => `<div class="badge-row ${c.logo_pending ? 'is-waiting' : ''}" data-id="${c.id}">
        ${crest(c)}
        <div class="b-name"><strong>${esc(c.name)}</strong><span class="small">${c.logo_pending ? 'The club has sent in a badge' : okUrl(c.logo_url) ? (entered.has(c.id) ? 'Badge in use' : 'Badge ready. Not entered this year yet') : 'Showing initials'}</span></div>
        ${c.logo_pending ? `<div class="b-pending">${previews[c.id] ? `<img class="badge-img" src="${esc(previews[c.id])}" alt="Badge sent in by ${esc(c.name)}">` : '<span class="small">Upload not found</span>'}
          <button class="primary" data-act="approve">Approve</button><button class="danger" data-act="reject">Reject</button></div>` : ''}
        <div class="actions"><input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden aria-label="Badge for ${esc(c.name)}">
          <button data-act="pick">${okUrl(c.logo_url) ? 'Replace badge' : 'Upload a badge'}</button>${c.logo_url ? '<button class="danger" data-act="clear">Remove</button>' : ''}</div></div>`;
    main.innerHTML = `
      <h1>Club badges</h1>${notice()}
      <p class="lede">Badges that clubs send in when they enter wait here until you approve them. Nothing is shown on the public site before that. You can also add a badge for any club yourself.</p>
      <div class="ci-stats"><span class="stat ${waiting ? 'note' : ''}"><b>${waiting}</b> waiting for approval</span><span class="stat"><b>${clubs.filter((c) => c.logo_url).length}</b> of ${clubs.length} clubs have a badge</span></div>
      <div class="toolbar no-print"><div class="field"><label>Find a club<input id="badge-find" placeholder="Start typing a club name" autocomplete="off"></label></div>
        <label class="check" style="margin:0 0 8px"><input type="checkbox" id="badge-none"> Only clubs without a badge</label></div>
      ${clubs.length ? `<div class="card badge-list">${clubs.slice().sort((a, b) => (b.logo_pending ? 1 : 0) - (a.logo_pending ? 1 : 0) || a.name.localeCompare(b.name)).map(row).join('')}</div>` : '<p class="empty">No clubs have entered this tournament yet.</p>'}`;
    const filterBadges = () => { const f = document.getElementById('badge-find').value.trim().toLowerCase(), none = document.getElementById('badge-none').checked;
      main.querySelectorAll('.badge-row').forEach((r) => { const c = clubs.find((x) => x.id === Number(r.dataset.id)); r.hidden = (f && !c.name.toLowerCase().includes(f)) || (none && !!c.logo_url && !c.logo_pending); }); };
    document.getElementById('badge-find').addEventListener('input', filterBadges); document.getElementById('badge-none').addEventListener('change', filterBadges);
    // choosing a file uploads it straight away
    main.querySelector('.badge-list')?.addEventListener('change', async (e) => {
      if (e.target.name !== 'file' || !e.target.files[0]) return;
      const r = e.target.closest('.badge-row'), c = clubs.find((x) => x.id === Number(r.dataset.id)), f = e.target.files[0];
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[f.type];
      if (!ext || f.size > 2097152) { e.target.value = ''; return alertBox('Use a PNG, JPG, WebP or SVG image up to 2 MB.'); }
      try { await setBadge(c, f, ext, f.type); flash = `Badge added for ${c.name}.`; await viewBadges(); } catch (err) { fail(err); }
    });
    const setBadge = async (c, blob, ext, type) => {
      const path = `clubs/${c.id}-${Date.now()}.${ext}`;
      const up = await db.storage.from('logos').upload(path, blob, { contentType: type, upsert: false }); if (up.error) throw up.error;
      await q(db.from('clubs').update({ logo_url: db.storage.from('logos').getPublicUrl(path).data.publicUrl, logo_status: 'confirmed', logo_pending: null }).eq('id', c.id));
    };
    main.querySelector('.badge-list')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const tr = btn.closest('.badge-row'), c = clubs.find((x) => x.id === Number(tr.dataset.id)), act = btn.dataset.act;
      if (act === 'pick') return tr.querySelector('[name=file]').click();
      try {
        if (act === 'approve') { btn.disabled = true;
          const dl = await db.storage.from('logo-uploads').download(c.logo_pending); if (dl.error) throw dl.error;
          const ext = c.logo_pending.split('.').pop(); await setBadge(c, dl.data, ext, dl.data.type || 'image/' + (ext === 'jpg' ? 'jpeg' : ext));
          await db.storage.from('logo-uploads').remove([c.logo_pending]); flash = `${c.name}'s badge is approved and now shows on the public site.`; }
        else if (act === 'reject') { if (!armed(btn)) return; await db.storage.from('logo-uploads').remove([c.logo_pending]);
          await q(db.from('clubs').update({ logo_pending: null, logo_status: c.logo_url ? 'confirmed' : 'none' }).eq('id', c.id)); flash = 'Badge rejected and deleted.'; }
        else if (act === 'clear') { if (!armed(btn)) return; await q(db.from('clubs').update({ logo_url: null, logo_status: 'none' }).eq('id', c.id)); flash = `Badge removed for ${c.name}. It goes back to initials.`; }
        await viewBadges();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Problem reports from the public ----------
  const PROBLEM = { parking: 'Parking', toilets: 'Toilets', behaviour: 'Behaviour', first_aid: 'First aid', litter: 'Litter or spillage', pitch: 'Pitch or equipment', other: 'Something else' };
  let reportTimer = null, reportsShowAll = false;
  async function viewReports() {
    const list = await q(db.from('problem_reports').select('*').eq('tournament_id', TID).order('created_at', { ascending: false }).limit(300));
    const open = list.filter((r) => r.status !== 'resolved'), shown = reportsShowAll ? list : open;
    const ago = (ts) => { const n = Math.round((Date.now() - new Date(ts)) / 60000); return n < 1 ? 'just now' : n < 60 ? n + ' min ago' : timeOf(ts) + ', ' + dayLabel(londonDate(new Date(ts))); };
    const card = (r) => `<div class="card report r-${r.status} ${['first_aid', 'behaviour'].includes(r.category) && r.status === 'open' ? 'urgent' : ''}" data-id="${r.id}">
        <div class="ag-head"><h3>${esc(PROBLEM[r.category] || r.category)}${r.location ? ' · ' + esc(r.location) : ''}</h3><span class="badge ${r.status === 'open' ? 'low' : r.status === 'in_hand' ? 'waiting_list' : 'confirmed'}">${r.status === 'open' ? 'New' : r.status === 'in_hand' ? 'Someone is on it' : 'Sorted'}</span></div>
        <p class="small" style="margin:2px 0 8px">${esc(ago(r.created_at))}${r.reporter_name || r.reporter_mobile ? ' · from ' + esc([r.reporter_name, r.reporter_mobile].filter(Boolean).join(', ')) : ' · no name left'}</p>
        ${r.details ? `<p style="margin:0 0 10px;white-space:pre-wrap">${esc(r.details)}</p>` : ''}
        <div class="report-actions"><input name="note" maxlength="300" placeholder="Note, for example who has gone" value="${esc(r.admin_note || '')}" aria-label="Note">
          <div class="actions">${r.status === 'open' ? '<button class="primary" data-act="in_hand">Someone is on it</button>' : ''}${r.status !== 'resolved' ? '<button data-act="resolved">Sorted</button>' : '<button data-act="open">Reopen</button>'}<button data-act="note">Save note</button></div></div></div>`;
    main.innerHTML = `
      <h1>Problem reports</h1>${notice()}
      <p class="lede">Problems sent in from the public site. New ones appear here within 30 seconds, and the menu shows how many are waiting.</p>
      <div class="ci-stats"><span class="stat ${list.filter((r) => r.status === 'open').length ? 'bad' : ''}"><b>${list.filter((r) => r.status === 'open').length}</b> new</span><span class="stat"><b>${list.filter((r) => r.status === 'in_hand').length}</b> being dealt with</span><span class="stat"><b>${list.filter((r) => r.status === 'resolved').length}</b> sorted</span>
        <label class="check" style="margin:0 0 0 auto"><input type="checkbox" id="rep-all" ${reportsShowAll ? 'checked' : ''}> Show sorted ones too</label></div>
      <div class="live-grid">${shown.map(card).join('') || '<p class="empty">Nothing waiting. </p>'}</div>`;
    document.getElementById('rep-all').addEventListener('change', (e) => { reportsShowAll = e.target.checked; viewReports().catch(fail); });
    main.querySelector('.live-grid').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const el = btn.closest('.report'), note = el.querySelector('[name=note]').value.trim() || null, act = btn.dataset.act;
      try { await q(db.from('problem_reports').update({ admin_note: note, ...(act === 'note' ? {} : { status: act }), updated_at: new Date().toISOString() }).eq('id', Number(el.dataset.id)));
        await viewReports(); pollReports(); } catch (err) { fail(err); }
    });
    clearInterval(reportTimer);
    reportTimer = setInterval(() => { if (location.hash !== '#/reports') return clearInterval(reportTimer); if (!document.activeElement || document.activeElement.name !== 'note') viewReports().catch(() => {}); }, 30000);
  }
  // The menu shows how many new reports are waiting, whichever page the hub is on
  async function pollReports() {
    if (nav.hidden || !TID) return;
    const { count, error } = await db.from('problem_reports').select('id', { count: 'exact', head: true }).eq('tournament_id', TID).eq('status', 'open');
    const link = nav.querySelector('a[data-route=reports]'); if (error || !link) return;
    link.textContent = count ? `Reports (${count})` : 'Reports'; link.classList.toggle('alert', !!count);
  }
  setInterval(() => { pollReports().catch(() => {}); }, 30000);

  // ---------- Team sheets ----------
  let sheetFilter = 'all';
  async function viewSheets() {
    const [s, ags, teams, priv, players] = await Promise.all([
      q(db.from('tournaments').select('year,players_deleted_at').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('teams').select('id,name,status,age_group_id,club:clubs(name)').in('age_group_id', AGIDS).in('status', ['pending', 'confirmed']).order('name')),
      q(db.from('team_private').select('team_id,manager_name,email,mobile,sheet_submitted_at')), q(db.from('team_players').select('*').order('id'))]);
    const who = Object.fromEntries(priv.map((x) => [x.team_id, x]));
    const squad = {}; players.forEach((pl) => { (squad[pl.team_id] ||= []).push(pl); });
    // earliest date of birth for an age group: under 8s in the 2027 tournament are born on or after 1 September 2018
    const cutoff = (a) => { const n = Number((a.name.match(/U(\d+)/i) || [])[1]); return n ? `${s.year - 1 - n}-09-01` : null; };
    const uk = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const missing = teams.filter((t) => !squad[t.id]), overage = (t) => { const c = cutoff(ags.find((a) => a.id === t.age_group_id)); return (squad[t.id] || []).filter((pl) => c && pl.dob < c); };
    const problems = teams.filter((t) => overage(t).length);
    const show = (t) => sheetFilter === 'all' || (sheetFilter === 'missing' && !squad[t.id]) || (sheetFilter === 'problems' && overage(t).length);
    const teamBlock = (t, a) => { const list = squad[t.id] || [], w = who[t.id] || {}, old = overage(t), c = cutoff(a);
      return `<div class="sheet-team ${list.length ? (old.length ? 'has-problem' : 'is-done') : 'is-missing'}">
        <div class="ag-head"><div><strong>${esc(t.name)}</strong> <span class="small">${esc([w.manager_name, w.mobile, w.email].filter(Boolean).join(' · '))}</span></div>
          ${list.length ? `<span class="badge ${old.length ? 'low' : 'confirmed'}">${list.length} ${list.length === 1 ? 'player' : 'players'}${list.filter((x) => x.is_guest).length ? `, ${list.filter((x) => x.is_guest).length} guest` : ''}${old.length ? ` · ${old.length} too old` : ''}</span>` : '<span class="badge low">No team sheet</span>'}</div>
        ${list.length ? `<table class="admin squad"><thead><tr><th>No.</th><th>Player</th><th>FAN</th><th>Date of birth</th><th>Notes</th></tr></thead><tbody>${list.map((pl, i) => `<tr class="${c && pl.dob < c ? 'level' : ''}"><td>${pl.shirt_number ?? i + 1}</td><td>${esc(pl.full_name)}</td><td>${esc(pl.fan || '')}</td><td>${esc(uk(pl.dob))}</td><td>${pl.is_guest ? `Guest${pl.guest_club ? ' from ' + esc(pl.guest_club) : ''}` : ''}${c && pl.dob < c ? `${pl.is_guest ? ' · ' : ''}<strong>Too old: must be born on or after ${esc(uk(c))}</strong>` : ''}</td></tr>`).join('')}</tbody></table>
          <p class="small" style="margin:6px 0 0">Sent in ${w.sheet_submitted_at ? esc(dayLabel(londonDate(new Date(w.sheet_submitted_at)))) + ' at ' + timeOf(w.sheet_submitted_at) : ''}</p>` : ''}</div>`; };
    main.innerHTML = `
      <div class="no-print"><h1>Team sheets</h1>${notice()}
      <p class="lede">Managers fill in a team sheet from their own entry page: up to 8 players and no more than 2 guests, with each player's name and date of birth, and their FAN number if they have it. Teams without one are flagged here, on the Entries list and at check-in. Dates of birth are checked against the age group.</p>
      <div class="ci-stats"><span class="stat"><b>${teams.length - missing.length}</b> of ${teams.length} team sheets in</span><span class="stat ${missing.length ? 'bad' : ''}"><b>${missing.length}</b> missing</span><span class="stat ${problems.length ? 'bad' : ''}"><b>${problems.length}</b> with a player too old</span>
        <span class="stat">Show <select id="sheet-filter" style="min-height:32px;margin-left:6px"><option value="all" ${sheetFilter === 'all' ? 'selected' : ''}>all teams</option><option value="missing" ${sheetFilter === 'missing' ? 'selected' : ''}>missing only</option><option value="problems" ${sheetFilter === 'problems' ? 'selected' : ''}>age problems only</option></select></span>
        <button type="button" class="btn" id="sheet-print">Print</button></div>
      ${missing.length ? `<p><a class="btn secondary" href="#/messages" id="sheet-remind">${((n) => `Email the ${n} ${n === 1 ? 'manager' : 'managers'} with no team sheet`)(new Set(missing.map((t) => (who[t.id] || {}).email).filter(Boolean)).size)}</a></p>` : ''}
      <p class="small">Players' details are children's personal data. Keep printouts at the control hub and shred them afterwards. Deleting a team removes its sheet.</p>
      ${(() => { const last = ags.map((a) => a.match_date).filter(Boolean).sort().pop(), over = last && last < londonDate(new Date());
        const auto = last ? dayLabel(londonDate(new Date(new Date(last + 'T12:00:00Z').getTime() + 15 * 86400000))) : '';
        return `<div class="card ${over && players.length ? 'warn-card' : ''}"><h3>Deleting players' details</h3>
          ${s.players_deleted_at ? `<p><strong>Players' details for this tournament were deleted on ${esc(dayLabel(londonDate(new Date(s.players_deleted_at))))}.</strong></p>` : ''}
          <p class="small">${players.length ? `${players.length} players' details are held.` : 'No players\' details are held.'} ${s.players_deleted_at ? '' : (last ? `They are deleted automatically on ${esc(auto)}, 14 days after the last day of the tournament. You can delete them sooner here.` : '')} ${over && players.length ? '<strong>The tournament is over, so these can be deleted now.</strong>' : ''}</p>
          ${players.length ? '<div class="share-row"><label class="small" for="players-confirm">To delete every player\'s details now, type DELETE:</label><input id="players-confirm" autocomplete="off" style="max-width:140px"><button type="button" class="danger" id="players-delete" disabled>Delete all players\' details</button></div>' : ''}</div>`; })()}</div>
      ${ags.map((a) => { const ts = teams.filter((t) => t.age_group_id === a.id && show(t)); if (!ts.length) return '';
        return `<h2>${esc(a.name)} <span class="small">born on or after ${cutoff(a) ? esc(uk(cutoff(a))) : 'not set'}</span></h2><div class="card sheet-group">${ts.sort((x, y) => (squad[x.id] ? 1 : 0) - (squad[y.id] ? 1 : 0) || x.name.localeCompare(y.name)).map((t) => teamBlock(t, a)).join('')}</div>`; }).join('') || '<p class="empty">Nothing to show.</p>'}`;
    document.getElementById('sheet-filter').addEventListener('change', (e) => { sheetFilter = e.target.value; viewSheets().catch(fail); });
    document.getElementById('sheet-print').addEventListener('click', () => window.print());
    document.getElementById('players-confirm')?.addEventListener('input', (e) => { document.getElementById('players-delete').disabled = e.target.value.trim() !== 'DELETE'; });
    document.getElementById('players-delete')?.addEventListener('click', async () => {
      if (document.getElementById('players-confirm').value.trim() !== 'DELETE') return;
      try { const n = await q(db.rpc('delete_player_details', { p_tournament_id: TID })); flash = `${n} players' details deleted. This cannot be undone.`; await viewSheets(); } catch (err) { fail(err); }
    });
    document.getElementById('sheet-remind')?.addEventListener('click', () => { msgPreset = { scope: 'nosheet', subject: 'Please send in your team sheet for the Launton tournament',
      message: 'Hello,\n\nWe do not have a team sheet yet for your team in the Launton Youth FC tournament.\n\nPlease open your entry page using the link in your entry email and fill it in: up to 8 players, with each player\'s name and date of birth, and their FAN number if you have it. No more than 2 can be guest players.\n\nIf you cannot find the link, reply to this email and we will send it again.\n\nThank you.' }; });
  }
  let msgPreset = null;

  // ---------- Messages to managers ----------
  async function viewMessages() {
    const [ags, teams, priv, log] = await Promise.all([
      q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('teams').select('id,status,age_group_id').in('age_group_id', AGIDS)),
      q(db.from('team_private').select('team_id,email')), q(db.from('email_log').select('*').eq('tournament_id', TID).order('created_at', { ascending: false }).limit(30))]);
    const hasSheet = new Set((await q(db.from('team_players').select('team_id'))).map((r) => r.team_id));
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    const mail = Object.fromEntries(priv.map((x) => [x.team_id, String(x.email || '').trim().toLowerCase()]));
    const count = (scope, pending) => new Set(teams.filter((t) => (pending ? ['confirmed', 'pending'] : ['confirmed']).includes(t.status)).filter((t) => { const a = ags.find((x) => x.id === t.age_group_id);
      return scope === 'all' || (scope === 'nosheet' && !hasSheet.has(t.id)) || scope === a.match_date + '|' + a.session || scope === 'ag:' + a.id; }).map((t) => mail[t.id]).filter(Boolean)).size;
    const me = (await db.auth.getUser()).data?.user?.email || 'your own address';
    main.innerHTML = `
      <h1>Messages to managers</h1>${notice()}
      <p class="lede">Email every manager, one session or one age group, for things like a weather call, a pitch change or a delayed start. It goes from committee@launtonfc.co.uk and replies come back there. Each manager gets their own copy, so nobody sees anyone else's address.</p>
      <form class="card" id="msg">
        <div class="grid-form">
          <div class="field"><label>Send to<select name="scope"><option value="all">All managers in this tournament</option><option value="nosheet">Managers who have not sent a team sheet</option>
            <optgroup label="One session">${sessions.map((k) => { const [d, x] = k.split('|'); return `<option value="${k}">${esc(dayLabel(d))}, ${x === 'AM' ? 'morning' : 'afternoon'}</option>`; }).join('')}</optgroup>
            <optgroup label="One age group">${ags.map((a) => `<option value="ag:${a.id}">${esc(a.name)}</option>`).join('')}</optgroup></select></label></div>
          <div class="field" style="grid-column:span 2"><label>Subject<input name="subject" required maxlength="150" placeholder="For example, Saturday morning: start delayed to 09:30"></label></div>
          <div class="field" style="grid-column:1/-1"><label>Message<textarea name="message" rows="8" required maxlength="5000" placeholder="Write the message here. Leave a blank line between paragraphs."></textarea></label></div>
        </div>
        <label class="check"><input type="checkbox" name="pending"> Also include teams that have not paid yet (teams you added by hand, or gave a place to from the waiting list)</label>
        <p id="msg-count" class="small" style="font-weight:700"></p>
        <div class="actions"><button type="button" id="msg-test">Send a test to ${esc(me)}</button><button type="submit" class="primary" id="msg-send">Send</button></div>
        <p class="small">The free email plan sends up to 100 emails a day and 3,000 a month. A message to everyone may be more than 100, so for the whole tournament send one session at a time, or ask about the paid plan.</p>
      </form>
      <h2>Sent messages</h2>
      ${log.length ? `<div class="card table-scroll"><table class="admin"><thead><tr><th>When</th><th>Subject</th><th>Sent to</th><th>Delivered to Resend</th><th>By</th></tr></thead><tbody>${log.map((l) => `<tr><td class="nowrap">${esc(dayLabel(londonDate(new Date(l.created_at))))} ${timeOf(l.created_at)}</td><td>${esc(l.subject || '')}</td><td>${esc(l.audience || '')}</td><td>${l.recipients}${l.failed ? ` <span class="badge low">${l.failed} failed</span>` : ''}</td><td>${esc(l.sent_by || '')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing sent yet.</p>'}`;
    const form = document.getElementById('msg'), cnt = document.getElementById('msg-count'), sendBtn = document.getElementById('msg-send');
    const refresh = () => { const n = count(form.scope.value, form.pending.checked); cnt.textContent = `${n} ${n === 1 ? 'manager' : 'managers'} will get this.`; sendBtn.textContent = `Send to ${n} ${n === 1 ? 'manager' : 'managers'}`; sendBtn.disabled = !n; return n; };
    if (msgPreset) { form.scope.value = msgPreset.scope; form.subject.value = msgPreset.subject; form.message.value = msgPreset.message; msgPreset = null; }
    form.scope.addEventListener('change', refresh); form.pending.addEventListener('change', refresh); refresh();
    const call = async (extra) => {
      const { data: s } = await db.auth.getSession();
      const res = await fetch(cfg.supabaseUrl + '/functions/v1/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey, Authorization: 'Bearer ' + (s?.session?.access_token || '') },
        body: JSON.stringify({ action: 'broadcast', tournament_id: TID, scope: form.scope.value, audience_label: form.scope.selectedOptions[0].textContent, include_pending: form.pending.checked, subject: form.subject.value, message: form.message.value, ...extra }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok && !out.sent) throw new Error(out.error || 'the email service did not accept it');
      return out;
    };
    document.getElementById('msg-test').addEventListener('click', async (e) => { if (!form.reportValidity()) return; e.target.disabled = true;
      try { const out = await call({ test: true }); alertBox(`Test sent to ${out.to}. Check how it looks before sending to everyone.`); } catch (err) { fail(err); } e.target.disabled = false; });
    form.addEventListener('submit', async (e) => { e.preventDefault(); if (!refresh() || !armed(sendBtn)) return; sendBtn.disabled = true;
      try { const out = await call({}); flash = `Sent to ${out.sent} ${out.sent === 1 ? 'manager' : 'managers'}.${out.failed ? ` ${out.failed} could not be sent: ${out.error || 'unknown reason'}` : ''}`; await viewMessages(); } catch (err) { fail(err); sendBtn.disabled = false; } });
  }

  // ---------- Score cards (print) ----------
  let cardPitch = '';
  async function viewScoreCards() {
    const [ags, groups, teams, pitches, allMatches, sponsors] = await Promise.all([
      q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')), q(db.from('groups').select('*').in('age_group_id', AGIDS)), q(db.from('teams').select('id,name').in('age_group_id', AGIDS)),
      q(db.from('pitches').select('*').order('sort_order')), q(db.from('matches').select('*').in('age_group_id', AGIDS).order('kickoff').order('pitch_id')), q(db.from('sponsors').select('kind,pitch_id,name,status').eq('tournament_id', TID))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
    const [date, sess] = fxSession.split('|');
    const agIds = new Set(ags.filter((a) => a.match_date === date && a.session === sess).map((a) => a.id));
    const matches = allMatches.filter((m) => agIds.has(m.age_group_id) && m.pitch_id && (!cardPitch || String(m.pitch_id) === cardPitch));
    const teamName = (id) => teams.find((t) => t.id === id)?.name;
    const pitchSponsor = (id) => sponsors.find((x) => x.kind === 'pitch' && x.pitch_id === id && x.status === 'approved' && x.name)?.name;
    // Referee for a game, from the rota: a Referee slot on that pitch covering the kick-off time
    const refSlots = await q(db.from('volunteer_shifts').select('shift_date,start_time,end_time,pitch_id,pitch_id_2,people:volunteer_signups(id,display_name,priv:volunteer_private(full_name))').eq('tournament_id', TID).ilike('role', 'referee%'));
    const refFor = (m) => { if (!m.kickoff) return ''; const hm = timeOf(m.kickoff);
      const slot = refSlots.find((x) => [x.pitch_id, x.pitch_id_2].includes(m.pitch_id) && x.shift_date === date && String(x.start_time).slice(0, 5) <= hm && hm < String(x.end_time).slice(0, 5) && x.people.length);
      if (!slot) return '';
      const ps = [slot.pitch_id, slot.pitch_id_2].filter(Boolean), people = slot.people.slice().sort((a, b) => a.id - b.id);
      const rounds = [...new Set(allMatches.filter((x) => agIds.has(x.age_group_id) && ps.includes(x.pitch_id) && x.kickoff).map((x) => x.kickoff))].sort();
      const r = rounds.indexOf(m.kickoff), j = ps.indexOf(m.pitch_id);
      // Three referees on two pitches: each does two games running on the SAME pitch, then rests one game.
      // The referee starting a pair of games takes the pitch the resting referee has just left.
      const g = people.length === 3 && ps.length === 2 ? people[j === r % 2 ? r % 3 : (r + 2) % 3] : people[(r * ps.length + j) % people.length];
      return (Array.isArray(g.priv) ? g.priv[0] : g.priv)?.full_name || g.display_name; };
    const nameCell = (id, ph) => (teamName(id) ? `<span class="sc-name">${esc(teamName(id))}</span>` : `<span class="sc-name sc-write"><small>${esc(ph || 'Team')}</small></span>`);
    const card = (m) => `<div class="scorecard ${m.stage === 'group' ? 'is-group' : 'is-ko'}">
        <div class="sc-top"><img src="crest.png" alt=""><div><strong>Launton Youth FC</strong><br>${esc(dayLabel(date))}, ${sess === 'AM' ? 'morning' : 'afternoon'}</div><div class="sc-ref">${esc(m.match_code || '')}</div></div>
        <div class="sc-meta"><span><b>${esc(pitches.find((p) => p.id === m.pitch_id)?.name || '')}</b>${pitchSponsor(m.pitch_id) ? ' · ' + esc(pitchSponsor(m.pitch_id)) : ''}</span><span>KO <b>${m.kickoff ? timeOf(m.kickoff) : ''}</b></span>${refFor(m) ? `<span>Ref: ${esc(refFor(m))}</span>` : ''}
          <span>${esc(ags.find((a) => a.id === m.age_group_id)?.name)} · ${esc(m.stage === 'group' ? (groups.find((g) => g.id === m.group_id)?.name || 'Group') : STAGE[m.stage])}</span></div>
        <div class="sc-score">
          <div class="sc-score-head"><span>${m.stage === 'group' ? 'Final score' : 'Final score, including any extra time'}</span><span>Goals</span></div>
          <div class="sc-team">${nameCell(m.home_team_id, m.home_placeholder)}<span class="sc-goal"></span></div>
          <div class="sc-team">${nameCell(m.away_team_id, m.away_placeholder)}<span class="sc-goal"></span></div>
        </div>
        ${m.stage === 'group' ? '' : `<div class="sc-pens">
          <div class="sc-pens-title"><b>Penalties</b> only if still level. First 3: mark &#10003; scored or &#10007; missed.</div>
          <div class="sc-pens-grid">
            <span></span><span class="sc-pens-lab three">First 3 kicks</span><span class="sc-pens-lab sd">Sudden death tally</span><span class="sc-pens-lab">Total</span>
            ${[m.home_team_id, m.away_team_id].map((id, i) => `<span class="sc-pens-team${teamName(id) ? '' : ' ph'}">${esc(teamName(id) || (i ? m.away_placeholder : m.home_placeholder) || '')}</span>
            <span class="sc-kicks three">${[1, 2, 3].map((n) => `<i>${n}</i>`).join('')}</span>
            <span class="sc-tally"></span>
            <span class="sc-pens-total"></span>`).join('')}
          </div>
        </div>`}
        <p class="sc-foot">${m.stage === 'group' ? 'Winning team takes this card to the control hub straight after the game. If it is a draw, the team named first takes it.' : 'Winning team takes this card to the control hub straight after the game.'}</p>
      </div>`;
    const byPitch = pitches.map((p) => ({ p, list: matches.filter((m) => m.pitch_id === p.id) })).filter((x) => x.list.length);
    main.innerHTML = `
      <div class="no-print">
        <h1>Score cards</h1>
        <div class="toolbar">
          <div class="field"><label>Session<select id="cd-session">${sessions.map((k) => { const [d, x] = k.split('|'); return `<option value="${k}" ${k === fxSession ? 'selected' : ''}>${esc(dayLabel(d))}, ${x === 'AM' ? 'morning' : 'afternoon'}</option>`; }).join('')}</select></label></div>
          <div class="field"><label>Pitch<select id="cd-pitch"><option value="">All pitches</option>${pitches.map((p) => `<option value="${p.id}" ${String(p.id) === cardPitch ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label></div>
          <button class="btn" id="cd-print" type="button" ${matches.length ? '' : 'disabled'}>Print ${matches.length} score cards</button>
        </div>
        <p class="small">Cards are grouped by pitch, in kick-off order, six to an A4 page. Each pitch starts on a new page. Knockout cards have a penalty shoot-out grid (three kicks each, then a tally box for sudden death). Until the tables are confirmed they show who qualifies in small print (for example "Winner Group A") above a line to write the team name on.</p>
      </div>
      ${byPitch.length ? byPitch.map((x) => `<section class="pitch-cards"><h2 class="no-print">${esc(x.p.name)} · ${x.list.length} games</h2><div class="card-grid">${x.list.map(card).join('')}</div></section>`).join('')
        : '<p class="empty no-print">No fixtures with a pitch for this session yet.</p>'}`;
    document.getElementById('cd-session').addEventListener('change', (e) => { fxSession = e.target.value; keepSession(); viewScoreCards().catch(fail); });
    document.getElementById('cd-pitch').addEventListener('change', (e) => { cardPitch = e.target.value; viewScoreCards().catch(fail); });
    document.getElementById('cd-print').addEventListener('click', () => window.print());
  }

  // ---------- Age groups ----------
  async function viewAgeGroups() {
    const [ags, teams] = await Promise.all([q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')), q(db.from('teams').select('age_group_id,status').in('age_group_id', AGIDS))]);
    const n = (id, ...st) => teams.filter((t) => t.age_group_id === id && st.includes(t.status)).length;
    main.innerHTML = `
      <h1>Age groups</h1>${notice()}
      <p class="lede">Change the day, session or number of places, or close entries for an age group. Press Save on the row. Moving an age group to another day does not move fixtures already made.</p>
      <div class="card table-scroll"><table class="admin"><thead><tr><th>Age group</th><th>Day</th><th class="num">Places taken</th><th class="num">Waiting</th><th>Places (cap)</th><th>Entries open</th><th>Waiting list</th><th></th></tr></thead>
      <tbody>${ags.map((a) => `<tr data-id="${a.id}">
        <td><strong>${esc(a.name)}</strong></td><td><input type="date" name="date" value="${esc(a.match_date || '')}" style="width:150px" aria-label="Day for ${esc(a.name)}">
          <select name="sess" aria-label="Session for ${esc(a.name)}"><option value="AM" ${a.session === 'AM' ? 'selected' : ''}>Morning</option><option value="PM" ${a.session === 'PM' ? 'selected' : ''}>Afternoon</option></select></td>
        <td class="num">${n(a.id, 'pending', 'confirmed')}</td><td class="num">${n(a.id, 'waiting_list')}</td>
        <td><input type="number" min="0" max="60" name="cap" value="${a.team_cap}" aria-label="Places for ${esc(a.name)}"></td>
        <td><input type="checkbox" name="open" ${a.entries_open ? 'checked' : ''} aria-label="Entries open for ${esc(a.name)}"></td>
        <td><input type="checkbox" name="wl" ${a.waiting_list ? 'checked' : ''} aria-label="Waiting list for ${esc(a.name)}"></td>
        <td><div class="actions"><button class="primary" data-act="save">Save</button></div></td></tr>`).join('')}</tbody></table></div>`;
    main.querySelector('table.admin').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act=save]'); if (!btn) return;
      const tr = btn.closest('tr');
      try {
        await q(db.from('age_groups').update({ match_date: tr.querySelector('[name=date]').value || null, session: tr.querySelector('[name=sess]').value, team_cap: Number(tr.querySelector('[name=cap]').value), entries_open: tr.querySelector('[name=open]').checked,
          waiting_list: tr.querySelector('[name=wl]').checked }).eq('id', Number(tr.dataset.id)));
        flash = 'Saved.'; await viewAgeGroups();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Sponsors ----------
  async function viewSponsors() {
    const [sponsors, ags, pitches] = await Promise.all([
      q(db.from('sponsors').select('*, sponsor_private(*)').eq('tournament_id', TID).order('id')), q(db.from('age_groups').select('id,name').eq('tournament_id', TID).order('sort_order')), q(db.from('pitches').select('id,name').order('sort_order'))]);
    const usedP = new Set(sponsors.map((s) => s.pitch_id)), usedA = new Set(sponsors.map((s) => s.age_group_id));
    const what = (s) => s.kind === 'pitch' ? pitches.find((p) => p.id === s.pitch_id)?.name : s.kind === 'age_group' ? ags.find((a) => a.id === s.age_group_id)?.name : 'General';
    const logoSrc = (u) => (/^sponsors\/[\w.-]+$/.test(u || '') || /^https:\/\//.test(u || '') ? u : '');
    // logos sponsors uploaded when they paid online: shown here from the private folder until approved
    const pendingLogos = {};
    await Promise.all(sponsors.filter((x) => x.sponsor_private?.logo_path).map(async (x) => { const r = await db.storage.from('logo-uploads').createSignedUrl(x.sponsor_private.logo_path, 900); if (!r.error) pendingLogos[x.id] = r.data.signedUrl; }));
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
        <td>${logoSrc(s.logo_url) ? `<img class="logo-thumb" src="${esc(logoSrc(s.logo_url))}" alt="">` : '<span class="small">None</span>'}
          ${p.logo_path && pendingLogos[s.id] ? `<br><img class="logo-thumb" src="${esc(pendingLogos[s.id])}" alt=""><br><span class="badge low">Uploaded, needs approving</span>` : ''}</td>
        <td>${badge(s.status)}</td><td>${badge(p.payment_status || 'unpaid')}${p.amount_paid_pence ? ' ' + esc(money(p.amount_paid_pence)) : ''}${p.payment_source ? `<br><span class="small">${esc(p.payment_source === 'stripe' ? 'card' : p.payment_source)}${p.paid_at ? ' ' + esc(dayLabel(londonDate(new Date(p.paid_at)))) : ''}</span>` : ''}
          ${/^https:\/\/[\w.-]*stripe\.com\//.test(p.invoice_url || '') ? `<br><a class="small" href="${esc(p.invoice_url)}" target="_blank" rel="noopener">Invoice ${esc(p.invoice_number || '')}</a>` : ''}
          ${p.hold_expires_at && (p.payment_status || 'unpaid') === 'unpaid' ? `<br><span class="small">Reserved until ${timeOf(p.hold_expires_at)}, released if not paid</span>` : ''}
          ${p.contact_name || p.email ? `<br><span class="small">${esc([p.contact_name, p.email, p.phone].filter(Boolean).join(' · '))}</span>` : ''}</td>
        <td><div class="actions">
          <button data-act="${s.status === 'approved' ? 'hide' : 'approve'}" data-id="${s.id}" class="${s.status === 'approved' ? '' : 'primary'}">${s.status === 'approved' ? 'Hide' : 'Approve'}</button>
          ${p.logo_path ? `<button class="primary" data-act="logo-ok" data-id="${s.id}">Approve logo</button><button data-act="logo-no" data-id="${s.id}">Reject logo</button>` : ''}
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
        const sp = await q(db.from('sponsors').insert({ tournament_id: TID, kind, pitch_id: kind === 'pitch' ? Number(tid) : null, age_group_id: kind === 'age_group' ? Number(tid) : null,
          name: fd.get('name').trim(), website: fd.get('website') || null, logo_url, status: fd.get('approved') === 'on' ? 'approved' : 'pending' }).select('id').single());
        await q(db.from('sponsor_private').insert({ sponsor_id: sp.id, contact_name: fd.get('contact') || null, email: fd.get('email') || null,
          payment_status: fd.get('pay'), payment_source: fd.get('pay') === 'paid' ? 'manual' : null }));
        flash = 'Sponsor added.'; await viewSponsors();
      } catch (err) { fail(err); }
    });
    main.querySelector('table.admin')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const id = Number(btn.dataset.id), act = btn.dataset.act;
      if ((act === 'delete' || act === 'logo-no') && !armed(btn)) return;
      try {
        const row = sponsors.find((x) => x.id === id), lp = row?.sponsor_private?.logo_path;
        if (act === 'logo-ok' && lp) { btn.disabled = true;
          const dl = await db.storage.from('logo-uploads').download(lp); if (dl.error) throw dl.error;
          const ext = lp.split('.').pop(), path = `sponsors/${Date.now()}-${(row.name || 'sponsor').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.${ext}`;
          const up = await db.storage.from('logos').upload(path, dl.data, { contentType: dl.data.type || 'image/' + (ext === 'jpg' ? 'jpeg' : ext), upsert: false }); if (up.error) throw up.error;
          await q(db.from('sponsors').update({ logo_url: db.storage.from('logos').getPublicUrl(path).data.publicUrl }).eq('id', id));
          await q(db.from('sponsor_private').update({ logo_path: null }).eq('sponsor_id', id)); await db.storage.from('logo-uploads').remove([lp]); }
        if (act === 'logo-no' && lp) { await q(db.from('sponsor_private').update({ logo_path: null }).eq('sponsor_id', id)); await db.storage.from('logo-uploads').remove([lp]); }
        if (act === 'approve') await q(db.from('sponsors').update({ status: 'approved' }).eq('id', id));
        if (act === 'hide') await q(db.from('sponsors').update({ status: 'pending' }).eq('id', id));
        if (act === 'paid') await q(db.from('sponsor_private').upsert({ sponsor_id: id, payment_status: 'paid', payment_source: 'manual' }));
        if (act === 'delete') await q(db.from('sponsors').delete().eq('id', id));
        flash = 'Saved.'; await viewSponsors();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Tournaments (one per year) ----------
  async function viewTournaments() {
    const all = await q(db.from('tournaments').select('*').order('year', { ascending: false }));
    const ags = await q(db.from('age_groups').select('id,tournament_id'));
    const counts = {};
    for (const t of all) { const ids = ags.filter((x) => x.tournament_id === t.id).map((x) => x.id);
      counts[t.id] = ids.length ? (await db.from('teams').select('id', { count: 'exact', head: true }).in('age_group_id', ids)).count || 0 : 0; }
    const base = location.origin + location.pathname.replace(/admin\.html$/, '');
    const status = (t) => (t.is_current ? '<span class="badge confirmed">Live on the public site</span>' : t.archived ? '<span class="badge waiting_list">Archived (hidden)</span>' : '<span class="badge low">Viewable as a past or future year</span>');
    const latest = all.length ? Math.max(...all.map((t) => t.year)) : new Date().getFullYear();
    main.innerHTML = `
      <h1>Tournaments</h1>${notice()}
      <p class="lede">Each year is its own tournament with its own page, teams, fixtures, results and sponsors. Nothing is ever wiped when you add a new one.</p>
      <div class="card form" style="margin-bottom:12px">
        <h3>Create a new tournament</h3>
        <p class="small">Copies the settings, age groups, caps and fee tiers from the year you choose, with dates moved on to the same weekends. Teams, fixtures, scores and sponsors are not copied. The new tournament is not shown as the live one until you choose to.</p>
        <form id="new-year" class="toolbar">
          <div class="field"><label>Year<input name="year" type="number" min="2020" max="2100" value="${latest + 1}" required></label></div>
          <div class="field"><label>Copy the setup from<select name="from">${all.map((t) => `<option value="${t.year}">${t.year}</option>`).join('')}</select></label></div>
          <button class="btn" type="submit">Create tournament</button></form>
      </div>
      <div class="card table-scroll"><table class="admin"><thead><tr><th>Year</th><th>Name</th><th class="num">Teams</th><th>Status</th><th>Public page</th><th>Actions</th></tr></thead>
      <tbody>${all.map((t) => `<tr data-id="${t.id}" data-year="${t.year}">
        <td><strong>${t.year}</strong></td><td>${esc(t.name)}</td><td class="num">${counts[t.id]}</td><td>${status(t)}</td>
        <td>${t.archived ? '<span class="small">Hidden</span>' : `<a href="${esc(base)}?year=${t.year}" target="_blank" rel="noopener">${esc(base.replace(/^https?:\/\//, ''))}?year=${t.year}</a>`}</td>
        <td><div class="actions">
          <button data-act="open" ${t.id === TID ? 'disabled' : ''}>${t.id === TID ? 'Working on this year' : 'Work on this year'}</button>
          ${t.is_current ? '' : `<button class="primary" data-act="live" ${t.archived ? 'disabled' : ''}>Make live</button>`}
          ${t.is_current ? '' : t.archived ? '<button data-act="restore">Restore</button>' : '<button data-act="archive">Archive</button>'}
        </div></td></tr>`).join('')}</tbody></table></div>
      <p class="small" style="margin-top:10px"><strong>Live</strong> is the year people see when they open the site. <strong>Archive</strong> hides a year from the public site and its year picker but keeps everything, and Restore brings it back. The live year cannot be archived.</p>`;
    document.getElementById('new-year').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), year = Number(fd.get('year'));
      const { error } = await db.rpc('start_tournament', { p_year: year, p_from_year: Number(fd.get('from')) });
      if (error) return fail(error);
      sessionStorage.setItem('lyfc-admin-year', String(year)); fxSession = '';
      flash = `The ${year} tournament is created and you are now working on it. Check the dates on the Age groups tab and the fee dates, then make it live when you are ready.`;
      await loadYear(); await viewTournaments();
    });
    main.querySelector('table.admin').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const tr = btn.closest('tr'), id = Number(tr.dataset.id), year = tr.dataset.year, act = btn.dataset.act;
      try {
        if (act === 'open') { sessionStorage.setItem('lyfc-admin-year', year); fxSession = ''; flash = `Now working on ${year}.`; }
        if (act === 'live') { if (!armed(btn)) return; await q(db.from('tournaments').update({ is_current: false }).eq('is_current', true)); await q(db.from('tournaments').update({ is_current: true }).eq('id', id)); flash = `${year} is now the live tournament on the public site.`; }
        if (act === 'archive') { if (!armed(btn)) return; await q(db.from('tournaments').update({ archived: true }).eq('id', id)); flash = `${year} is archived. It is hidden from the public site but nothing has been deleted.`; }
        if (act === 'restore') { await q(db.from('tournaments').update({ archived: false }).eq('id', id)); flash = `${year} is visible on the public site again.`; }
        await loadYear(); await viewTournaments();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Settings ----------
  async function viewSettings() {
    const s = await q(db.from('tournaments').select('*').eq('id', TID).single());
    const privateSettings = await q(db.from('tournament_private').select('refund_email').eq('tournament_id', TID).maybeSingle());
    const num = (name, label) => `<div class="field"><label>${label}<input type="number" min="0" max="120" name="${name}" value="${esc(s[name])}"></label></div>`;
    main.innerHTML = `
      <h1>Settings</h1>${notice()}
      <p class="lede">These settings are for the ${esc(s.year)} tournament. Create or archive tournaments on the Tournaments tab.</p>
      <form id="set" class="card form">
        <h3>Tournament</h3>
        <div class="field"><label>Name<input name="name" value="${esc(s.name)}" required maxlength="100"></label></div>
        <div class="field"><label>Venue<input name="venue" value="${esc(s.venue)}" required maxlength="200"></label></div>
        <div class="grid-form">
          <div class="field"><label>Full refund until<input name="refund_full_until" type="date" value="${esc(s.refund_full_until || '')}"></label></div>
          <div class="field"><label>Half refund until<input name="refund_half_until" type="date" value="${esc(s.refund_half_until || '')}"></label></div>
        </div>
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
        <div class="field"><label>Refunds are paid by (email)<input name="refund_email" type="email" value="${esc(privateSettings?.refund_email || '')}" placeholder="The person who makes refund bank transfers"></label></div>
        <button class="btn" type="submit">Save settings</button>
      </form>
      <h2>Backup</h2>
      <div class="card"><p>Download a copy of everything the site holds: every year's teams, contacts, team sheets, fixtures, scores, sponsors, volunteers and reports. Do this before each tournament day, and after any big change.</p>
        <p class="small">The file contains personal details, including children's. Keep it somewhere safe and delete old copies. It is a record to fall back on; putting it back into the site is a job for whoever looks after the site.</p>
        <button type="button" class="btn" id="backup">Download backup</button> <span class="small" id="backup-note"></span></div>`;
    document.getElementById('backup').addEventListener('click', async (e) => {
      const btn = e.target, note = document.getElementById('backup-note'); btn.disabled = true;
      const tables = ['tournaments', 'tournament_private', 'age_groups', 'fee_tiers', 'groups', 'pitches', 'clubs', 'teams', 'team_private', 'team_players', 'matches', 'sponsors', 'sponsor_private', 'volunteer_shifts', 'volunteer_signups', 'volunteer_private', 'problem_reports', 'email_log'];
      const out = { made_at: new Date().toISOString(), site: 'tournament.launtonfc.co.uk', tables: {} }; let total = 0;
      try {
        for (const t of tables) {
          note.textContent = `Reading ${t.replace(/_/g, ' ')}…`;
          const rows = [];
          for (let from = 0; ; from += 1000) { const { data, error } = await db.from(t).select('*').range(from, from + 999); if (error) throw error; rows.push(...data); if (data.length < 1000) break; }
          out.tables[t] = rows; total += rows.length;
        }
        const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }), a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = `launton-tournament-backup-${londonDate(new Date())}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        note.textContent = `Saved ${total} records to your downloads.`;
      } catch (err) { note.textContent = ''; fail(err); }
      btn.disabled = false;
    });
    document.getElementById('set').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await q(db.from('tournament_private').upsert({ tournament_id: TID, refund_email: (fd.get('refund_email') || '').trim() || null }));
      const patch = { name: fd.get('name').trim(), venue: fd.get('venue').trim(), refund_full_until: fd.get('refund_full_until') || null, refund_half_until: fd.get('refund_half_until') || null, signup_open: fd.get('signup_open') === 'on', external_signup_url: fd.get('external_signup_url') || null, sponsor_form_url: fd.get('sponsor_form_url') || null };
      ['group_match_mins', 'knockout_match_mins', 'gap_mins', 'gap_before_semis_mins', 'gap_before_finals_mins', 'points_win', 'points_score_draw', 'points_draw'].forEach((k) => { patch[k] = Number(fd.get(k)); });
      try { await q(db.from('tournaments').update(patch).eq('id', TID)); flash = 'Settings saved.'; await viewSettings(); } catch (err) { fail(err); }
    });
  }

  // ---------- Router ----------

  // ---------- Big screen: league tables, latest results and what is coming up, for a TV or projector ----------
  let screenTimer = null, screenPage = 0;
  async function viewScreen() {
    const [s, ags, groups, teams, matches, clubs, pitches, sponsors] = await Promise.all([
      q(db.from('tournaments').select('*').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('groups').select('*').in('age_group_id', AGIDS).order('sort_order')), q(db.from('teams').select('*').in('age_group_id', AGIDS)),
      q(db.from('matches').select('*').in('age_group_id', AGIDS).order('kickoff')), q(db.from('clubs').select('id,name,logo_url,badge_colour')),
      q(db.from('pitches').select('id,name').order('sort_order')), q(db.from('sponsors').select('name,logo_url,status').eq('tournament_id', TID).eq('status', 'approved').order('id'))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
    const [date, sess] = (fxSession || '|').split('|');
    const sAgs = ags.filter((a) => a.match_date === date && a.session === sess);
    const short = (n) => String(n || '').replace(/^Boys /i, 'B ').replace(/^Girls /i, 'G ');
    const leagues = [], nextRound = {}; let threeGroups = false;
    sAgs.forEach((a) => { const ts = teams.filter((t) => t.age_group_id === a.id && t.group_id); const tables = T.computeTables(ts, matches, s);
      // with three groups, the two best in each competition go straight to the semi-finals and the rest play a quarter-final
      const qf = T.qualifiers(groups.filter((g) => g.age_group_id === a.id), tables);
      if (qf.fill && qf.fill.CQ1) { threeGroups = true;
        if (ts.length && Object.values(tables).some((rows) => rows.some((r) => r.played > 0))) Object.entries(qf.fill).forEach(([code, sides]) => sides.forEach((r) => { if (r) nextRound[r.team_id] = code[1] === 'S' ? 'SF' : 'QF'; })); }
      groups.filter((g) => g.age_group_id === a.id).forEach((g) => leagues.push({ title: `${a.name} ${g.name}`, ag: a.name, group: g.name, rows: tables[g.id] || [] })); });
    const pages = Math.max(1, Math.ceil(leagues.length / 6)); if (screenPage >= pages) screenPage = 0;
    const shown = leagues.slice(screenPage * 6, screenPage * 6 + 6);
    const nm = (id, ph) => teams.find((x) => x.id === id)?.name || ph || 'To be decided';
    const agIds = new Set(sAgs.map((a) => a.id));
    const sMatches = matches.filter((m) => agIds.has(m.age_group_id) && m.kickoff);
    const results = sMatches.filter((m) => m.status === 'final' && m.home_score != null && m.away_score != null && !m.walkover)
      .sort((a, b) => new Date(b.kickoff || 0) - new Date(a.kickoff || 0)).slice(0, 9);
    const now = clock(), hh = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }), ss = String(now.getSeconds()).padStart(2, '0');
    const dayTxt = date ? new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
    let retro = false; try { retro = localStorage.getItem('lyfc-screen-style') === 'classic'; } catch (x) { /* ignore */ }
    const controls = `<div class="tt-ctl"><select id="tt-session" aria-label="Session">${sessions.map((x) => { const [d, se] = x.split('|'); return `<option value="${x}" ${x === fxSession ? 'selected' : ''}>${esc(dayLabel(d))} ${se === 'PM' ? 'afternoon' : 'morning'}</option>`; }).join('')}</select>
        <button type="button" id="tt-style">${retro ? 'Modern style' : 'Teletext style'}</button><button type="button" id="tt-full">Full screen</button><a href="#/live">Close</a></div>`;
    document.body.classList.add('tt-on');
    if (retro) {
      const league = (l) => `<section class="tt-league"><h2>${esc(l.title)}</h2>
        <div class="tt-row tt-head"><span></span><span></span><span>P</span><span>W</span><span>D</span><span>L</span><span>F</span><span>A</span><span>PTS</span></div>
        ${l.rows.length ? l.rows.map((r, i) => `<div class="tt-row ${i % 2 ? 'tt-w' : 'tt-c'}"><span>${i + 1}</span><span class="tt-name">${esc(r.team_name)}</span><span>${r.played}</span><span>${r.won}</span><span>${r.drawn}</span><span>${r.lost}</span><span>${r.goals_for}</span><span>${r.goals_against}</span><span>${r.points}</span></div>`).join('')
          : '<div class="tt-row tt-w"><span></span><span class="tt-name">Draw not made yet</span></div>'}</section>`;
      main.innerHTML = `<div class="tt" id="tt">
      <div class="tt-top"><span>P315 LYFC 315 &nbsp; ${esc(dayTxt)}</span><span class="tt-y">${hh}/${ss}</span></div>
      <div class="tt-title"><span class="tt-big">Launton</span><span class="tt-sub">YOUTH FC<br>TOURNAMENT ${esc(String(s.year || ''))}</span><span class="tt-page">${sess === 'PM' ? 'AFTERNOON' : 'MORNING'}<br>${screenPage + 1}/${pages}</span></div>
      <div class="tt-main">
        <div class="tt-leagues">${shown.length ? shown.map(league).join('') : '<p class="tt-w">No leagues for this session yet.</p>'}</div>
        <aside class="tt-results"><h2 class="tt-bar">LATEST RESULTS</h2>
          ${results.length ? results.map((m, i) => `<div class="tt-res ${i % 2 ? 'tt-w' : 'tt-c'}"><span class="tt-y">${esc(m.match_code || short(ags.find((a) => a.id === m.age_group_id)?.name))}</span>
            <span class="tt-name">${esc(nm(m.home_team_id, m.home_placeholder))}</span><b>${m.home_score}-${m.away_score}</b><span class="tt-name">${esc(nm(m.away_team_id, m.away_placeholder))}</span>
            ${m.home_pens != null && m.away_pens != null ? `<em>${m.home_pens}-${m.away_pens} pens</em>` : ''}</div>`).join('') : '<p class="tt-w">Results appear here as scores are entered.</p>'}
        </aside>
      </div>
      <div class="tt-foot"><span class="tt-r">Fixtures</span><span class="tt-g">Tables</span><span class="tt-y">Results</span><span class="tt-c">tournament.launtonfc.co.uk</span></div>
      ${controls}
    </div>`;
    } else {
      // club badge, or the club's initials on its colour; Launton's own teams wear the badge in their team colour
      const clubOf = Object.fromEntries(clubs.map((c) => [c.id, c])), teamOf = Object.fromEntries(teams.map((t) => [t.id, t]));
      const okUrl = (u) => /^https:\/\//i.test(u || '') || /^(?!.*\.\.)[\w./-]+\.(png|jpe?g|webp|svg)$/i.test(u || '');
      const crest = (teamId) => { const t = teamOf[teamId], c = t && clubOf[t.club_id]; if (!c) return '<span class="bs-crest bs-none"></span>';
        const colour = /^launton\b/i.test(c.name) ? ((t.name || '').match(/\b(yellow|blue|green)s?\b/i) || [])[1] : null;
        const logo = colour ? `badges/launton-${colour.toLowerCase()}.png` : (okUrl(c.logo_url) ? c.logo_url : '');
        if (logo) return `<img class="bs-crest" src="${esc(logo)}" alt="">`;
        const col = /^#[0-9a-f]{6}$/i.test(c.badge_colour || '') ? c.badge_colour : '#5b6776';
        return `<span class="bs-crest bs-init" style="background:${col}"><span class="bs-init-t">${esc((c.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span></span>`; };
      const gd = (n) => (n > 0 ? '+' + n : String(n));
      const league = (l) => `<section class="bs-card bs-league"><header><h2>${esc(l.ag)}</h2><span>${esc(l.group)}</span></header>
        <div class="bs-row bs-head"><span></span><span></span><span>P</span><span>W</span><span>D</span><span>L</span><span>GD</span><span>Pts</span></div>
        ${l.rows.length ? l.rows.map((r, i) => `<div class="bs-row ${i < 2 ? 'is-cup' : i < 4 ? 'is-plate' : ''}"><span class="bs-pos">${i + 1}</span><span class="bs-team">${crest(r.team_id)}<span class="bs-name">${esc(r.team_name)}</span>${nextRound[r.team_id] ? `<em class="bs-tag ${nextRound[r.team_id] === 'SF' ? 'is-sf' : ''}">${nextRound[r.team_id]}</em>` : ''}</span><span>${r.played}</span><span>${r.won}</span><span>${r.drawn}</span><span>${r.lost}</span><span>${gd(r.goal_difference)}</span><span class="bs-pts">${r.points}</span></div>`).join('')
          : '<p class="bs-empty">The draw has not been made yet.</p>'}</section>`;
      const upcoming = sMatches.filter((m) => m.status !== 'final' && m.home_team_id && m.away_team_id && new Date(m.kickoff).getTime() >= now.getTime() - 60000).slice(0, 4);
      const pName = (id) => pitches.find((x) => x.id === id)?.name || '';
      const logos = sponsors.filter((x) => okUrl(x.logo_url)).slice(0, 8);
      main.innerHTML = `<div class="bs" id="tt">
        <header class="bs-top">
          <img class="bs-logo" src="crest.png" alt="">
          <div class="bs-title"><strong>${esc(s.name || 'Launton Youth FC Tournament')}</strong><span>${esc(dayTxt)} · ${sess === 'PM' ? 'Afternoon session' : 'Morning session'}</span></div>
          <div class="bs-live"><i></i> Live tables</div>
          ${pages > 1 ? `<div class="bs-dots">${Array.from({ length: pages }, (_, i) => `<b class="${i === screenPage ? 'on' : ''}"></b>`).join('')}</div>` : ''}
          <div class="bs-clock">${hh}</div>
        </header>
        <div class="bs-main">
          <div class="bs-leagues">${shown.length ? shown.map(league).join('') : '<p class="bs-empty">No leagues for this session yet.</p>'}</div>
          <aside class="bs-side">
            <section class="bs-card"><header><h2>Latest results</h2></header>
              ${results.length ? results.slice(0, upcoming.length ? 4 : 7).map((m) => `<div class="bs-res"><span class="bs-name bs-h">${esc(nm(m.home_team_id, m.home_placeholder))}</span><b>${m.home_score}<i>-</i>${m.away_score}</b><span class="bs-name">${esc(nm(m.away_team_id, m.away_placeholder))}</span>
                <em>${esc(m.match_code || short(ags.find((a) => a.id === m.age_group_id)?.name))}${m.home_pens != null && m.away_pens != null ? ` · ${m.home_pens}-${m.away_pens} on penalties` : ''}</em></div>`).join('') : '<p class="bs-empty">Results appear here as scores are entered.</p>'}
            </section>
            ${upcoming.length ? `<section class="bs-card bs-next"><header><h2>Coming up</h2></header>
              ${upcoming.map((m) => `<div class="bs-up"><time>${timeOf(m.kickoff)}</time><span class="bs-name">${esc(nm(m.home_team_id))} v ${esc(nm(m.away_team_id))}</span><em>${esc(pName(m.pitch_id))}</em></div>`).join('')}</section>` : ''}
            <section class="bs-card bs-qr"><img src="qr-site.svg" alt="QR code for tournament.launtonfc.co.uk"><div><h2>Scan for live scores</h2><p>Fixtures, tables and results on your phone</p><strong>tournament.launtonfc.co.uk</strong></div></section>
          </aside>
        </div>
        <footer class="bs-foot"><span class="bs-key"><i class="k-cup"></i> Top two go to the Cup <i class="k-plate"></i> Third and fourth go to the Plate${threeGroups ? ' <em class="bs-tag is-sf">SF</em> Best two in each go straight to the semi-finals <em class="bs-tag">QF</em> The rest play a quarter-final. As it stands.' : ''}</span>
          ${logos.length ? `<span class="bs-sponsors">${logos.map((x) => `<img src="${esc(x.logo_url)}" alt="${esc(x.name || '')}">`).join('')}</span>` : ''}</footer>
        ${controls}
      </div>`;
    }
    document.getElementById('tt-session').addEventListener('change', (e) => { fxSession = e.target.value; try { sessionStorage.setItem('lyfc-admin-session', fxSession); } catch (x) { /* ignore */ } screenPage = 0; viewScreen().catch(() => {}); });
    document.getElementById('tt-style').addEventListener('click', () => { try { localStorage.setItem('lyfc-screen-style', retro ? 'modern' : 'classic'); } catch (x) { /* ignore */ } viewScreen().catch(() => {}); });
    document.getElementById('tt-full').addEventListener('click', () => { const el = document.documentElement; if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); });
    clearInterval(screenTimer);
    // every 15 seconds: fetch the latest scores, and move on a page when there are more than six leagues
    screenTimer = setInterval(() => { if (location.hash !== '#/screen') { clearInterval(screenTimer); return; } screenPage++; viewScreen().catch(() => {}); }, 15000);
  }

  // ---------- Print pack: the paper fallback for one session (fixtures, and league tables to fill in by hand) ----------
  async function viewPack() {
    const [s, ags, groups, teams, matches, pitches] = await Promise.all([
      q(db.from('tournaments').select('*').eq('id', TID).single()), q(db.from('age_groups').select('*').eq('tournament_id', TID).order('sort_order')),
      q(db.from('groups').select('*').in('age_group_id', AGIDS).order('sort_order')), q(db.from('teams').select('id,name,age_group_id,group_id,status').in('age_group_id', AGIDS).order('name')),
      q(db.from('matches').select('*').in('age_group_id', AGIDS).order('kickoff')), q(db.from('pitches').select('*').order('sort_order'))]);
    const sessions = [...new Set(ags.filter((a) => a.match_date && a.session).map((a) => a.match_date + '|' + a.session))].sort();
    fxSession = pickSession(sessions);
    const [date, sess] = (fxSession || '|').split('|');
    const sAgs = ags.filter((a) => a.match_date === date && a.session === sess), agIds = new Set(sAgs.map((a) => a.id));
    const nm = (id, ph) => teams.find((x) => x.id === id)?.name || ph || 'To be decided';
    const list = matches.filter((m) => agIds.has(m.age_group_id) && m.kickoff);
    const agName = (id) => ags.find((a) => a.id === id)?.name || '', pName = (id) => pitches.find((x) => x.id === id)?.name || '';
    const title = `${date ? dayLabel(date) : ''} ${sess === 'PM' ? 'afternoon' : 'morning'}`;
    const fixtureRows = (ms) => ms.map((m) => `<tr><td>${timeOf(m.kickoff)}</td><td>${esc(pName(m.pitch_id))}</td><td><strong>${esc(m.match_code || '')}</strong></td><td>${esc(agName(m.age_group_id))}</td>
      <td class="pk-team">${esc(nm(m.home_team_id, m.home_placeholder))}</td><td class="pk-box"></td><td class="pk-box"></td><td class="pk-team">${esc(nm(m.away_team_id, m.away_placeholder))}</td><td class="pk-box pk-pens"></td></tr>`).join('');
    const head = '<thead><tr><th>Time</th><th>Pitch</th><th>Ref</th><th>Age group</th><th>Home</th><th colspan="2">Score</th><th>Away</th><th>Pens</th></tr></thead>';
    main.innerHTML = `
      <div class="no-print"><h1>Print pack</h1>${notice()}
        <p class="lede">The paper copy to fall back on if the signal or the site fails: every fixture for the session with space for the score, and league tables to fill in by hand.</p>
        <div class="toolbar">${sessionPicker('pack-session', sessions)}<button type="button" class="btn" id="pack-print">Print</button></div>
        <p class="small">Print it the evening before, once the fixtures are final. Landscape fits best.</p></div>
      ${list.length ? `
      <section class="pack"><h2>${esc(s.name || 'Tournament')}: fixtures, ${esc(title)}</h2>
        <table class="admin pk">${head}<tbody>${fixtureRows(list)}</tbody></table></section>
      ${pitches.filter((pt) => list.some((m) => m.pitch_id === pt.id)).map((pt) => `<section class="pack pk-break"><h2>${esc(pt.name)}: ${esc(title)}</h2>
        <table class="admin pk">${head}<tbody>${fixtureRows(list.filter((m) => m.pitch_id === pt.id))}</tbody></table></section>`).join('')}
      <section class="pack pk-break"><h2>League tables to fill in: ${esc(title)}</h2>
        <p class="small">Win ${s.points_win} points, scoring draw ${s.points_score_draw ?? s.points_draw}, 0-0 draw ${s.points_draw}.</p>
        <div class="pk-tables">${sAgs.map((a) => groups.filter((g) => g.age_group_id === a.id).map((g) => { const ts = teams.filter((t) => t.group_id === g.id);
          return `<div class="pk-table"><h3>${esc(a.name)} ${esc(g.name)}</h3><table class="admin pk"><thead><tr><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>F</th><th>A</th><th>Pts</th><th>Pos</th></tr></thead>
            <tbody>${ts.map((t) => `<tr><td class="pk-team">${esc(t.name)}${t.status === 'withdrawn' ? ' (withdrawn)' : ''}</td>${'<td class="pk-box"></td>'.repeat(8)}</tr>`).join('')}</tbody></table></div>`; }).join('')).join('')}</div></section>`
      : '<p class="empty">There are no fixtures for this session yet. Build them on the Fixtures page first.</p>'}`;
    document.getElementById('pack-session').addEventListener('change', (e) => { fxSession = e.target.value; try { sessionStorage.setItem('lyfc-admin-session', fxSession); } catch (x) { /* ignore */ } viewPack().catch(fail); });
    document.getElementById('pack-print').addEventListener('click', () => window.print());
  }

  // ---------- How to: a plain guide to running the tournament with this site ----------
  async function viewHelp() {
    const step = (t, items) => `<details class="card help-card"><summary>${t}</summary><ol>${items.map((i) => `<li>${i}</li>`).join('')}</ol></details>`;
    main.innerHTML = `
      <div class="no-print"><h1>How to run the tournament</h1>${notice()}
      <p class="lede">A short guide to every job, in the order you will need them. Tap a heading to open it.</p>
      <p><button type="button" class="btn secondary" id="help-open">Open all</button> <button type="button" class="btn" id="help-print">Print</button></p></div>
      <h2>Before entries open</h2>
      ${step('Set up the year', ['Go to <a href="#/tournaments">Tournaments</a> and check the right year is live. Use <strong>Create</strong> for a new year. Old years are kept.',
        'In <a href="#/settings">Settings</a>, check the dates, game lengths, refund dates, sponsor prices and who pays refunds that cannot go back to a card.',
        'In <a href="#/age-groups">Age groups</a>, set the day, session and number of places for each age group, and the entry fees with their deadlines.',
        'When you are ready, tick <strong>Teams can enter on this site</strong> in Settings.'])}
      ${step('Sponsors', ['Sponsors can buy a pitch or an age group themselves on the public Sponsors page and are emailed an invoice.',
        'In <a href="#/sponsors">Sponsors</a> you see who has paid. If they uploaded a logo, press <strong>Approve logo</strong> to show it.',
        'To add a sponsor who paid another way, use <strong>Add a sponsor</strong>.'])}
      <h2>While entries are open</h2>
      ${step('Entries and payments', ['Teams enter and pay by card on the public site. A place is only theirs once it is paid for. An unpaid entry disappears after 45 minutes.',
        '<a href="#/entries">Entries</a> lists every team, who has paid and how. Use the filters at the top to find a team.',
        'To add a team by hand (a Launton team, a free entry, or someone paying another way), use <strong>Add a team</strong> and choose how it is paid.',
        'When an age group is full, new entries join the waiting list. When a place comes up, the site offers it to the next team in line and gives them 24 hours to pay. If they do not, it moves to the next team. You do not need to do anything.'])}
      ${step('Withdrawals and refunds', ['A manager can withdraw their team from their own entry page. They are emailed a link and the team is only withdrawn when they open it. The refund is worked out from the refund dates and sent back to their card automatically.',
        'If the team was already in the fixtures, the next team to take a place in that age group takes over its games. If nobody does, its opponents are given 1-0 wins on the day.',
        'You get an email each time. If a refund could not go to a card, the email says so and the refund contact is asked to pay it. Press <strong>Refund paid</strong> in Entries once that is done.',
        'To withdraw a team yourself, use <strong>Withdraw</strong> in Entries. That does not refund anything, so arrange the refund separately.'])}
      ${step('Team sheets', ['Each manager fills in their players from their entry page: up to 8 players, no more than 2 guests.',
        '<a href="#/sheets">Team sheets</a> shows who has not sent one and flags any player who looks too old for the age group.',
        'Use the button there to email only the managers who have not sent one.',
        'Players\' details are deleted automatically 14 days after the tournament. You can delete them sooner from the same page.'])}
      ${step('Messages to managers', ['In <a href="#/messages">Messages</a>, choose who it goes to: everyone, one session, one age group, or teams with no team sheet.',
        'Press <strong>Send a test</strong> first to see it in the committee inbox.',
        'The free email plan sends 100 emails a day, so send to one session or age group at a time.'])}
      <h2>The week before</h2>
      ${step('Groups and fixtures', ['In <a href="#/fixtures">Fixtures</a>, pick the session, then <strong>Draw the groups</strong>. You can move teams between groups before you go on.',
        'Press <strong>Build fixtures</strong>. The site sets the pitches and times and warns you if any team plays two games in a row.',
        'Change any game by hand if you need to. Every game has a reference, such as BU8-07.',
        'Fixtures show on the public site as soon as they are built.'])}
      ${step('Referees and volunteers', ['In <a href="#/volunteers">Volunteers</a>, use <strong>Set up every session at once</strong> to create the jobs.',
        'Volunteers sign up themselves from the public Volunteer page and choose their hours. Add paid referees yourself.',
        'The overview at the top shows the gaps across all three days. Print the rota from the same page.'])}
      ${step('Print', ['<a href="#/scorecards">Score cards</a>: one card per game, six to a page, grouped by pitch.',
        '<a href="#/sheets">Team sheets</a> and the volunteer rota.',
        '<a href="#/pack">Print pack</a>: every fixture for the session with space for scores, and league tables to fill in by hand. This is your fallback if the signal fails.', 'In <a href="#/settings">Settings</a>, press <strong>Download backup</strong> the evening before each day.'])}
      <h2>On the day</h2>
      ${step('Check teams in', ['In <a href="#/checkin">Check-in</a>, tick each team as it arrives. Teams with no team sheet are flagged.',
        'If a team has not turned up, mark it <strong>Not on site</strong>. Its opponents are given a 1-0 win and the public pages update.',
        'If they arrive late, press <strong>Undo</strong> and their games go back to normal.'])}
      ${step('Enter scores', ['In <a href="#/scores">Scores</a>, games are listed in kick-off order. Type the score from the referee\'s card and press <strong>Save</strong>. Tables update straight away.',
        'If teams finish exactly level, the page tells you which teams need a penalty shoot-out. Enter the order to settle it.',
        'When a group is finished, press <strong>Confirm tables</strong>. Only then are the knockout games filled in and shown to the public.',
        'For knockout games that end level, enter the penalty score as well.'])}
      ${step('Keep an eye on things', ['<a href="#/live">Live</a> shows what should be on each pitch now and which scores are overdue.',
        '<a href="#/screen">Big screen</a> shows the league tables and latest results for a TV or projector. Press <strong>Full screen</strong>.',
        '<a href="#/reports">Reports</a> shows problems sent in by the public, such as parking or behaviour. Mark each one in hand, then sorted.'])}
      <h2>Afterwards</h2>
      ${step('Close the year', ['Check every refund is marked paid in Entries.',
        'Players\', volunteers\' and reports\' details are deleted automatically after 14 days. Results and tables stay on the site.',
        'Next year, create the new tournament in <a href="#/tournaments">Tournaments</a>. This year stays available from the year menu.'])}
      <h2>If something goes wrong</h2>
      <div class="card"><ul>
        <li><strong>No signal at the hub:</strong> carry on with the printed score cards and fixtures, and enter the scores when the signal returns.</li>
        <li><strong>A wrong score was saved:</strong> find the game in Scores, correct it and save again.</li>
        <li><strong>A manager has lost their entry link:</strong> point them to <strong>Find my entry</strong> on the Enter a team page, which emails it to them. Or find the team in Entries, press <strong>Copy entry link</strong> and send it to the manager only.</li>
        <li><strong>A team was deleted by mistake:</strong> in Entries, choose <strong>the bin</strong> in the Status filter and press <strong>Restore</strong>. Teams stay in the bin for 30 days.</li>
        <li><strong>A payment is missing:</strong> check the payment in Stripe. If it was paid, press <strong>Mark paid</strong> on the team in Entries.</li>
        <li><strong>Anything else:</strong> the site, database and payments are listed below.</li>
      </ul></div>
      <h2>Where everything lives</h2>
      <div class="card"><ul>
        <li><strong>Public site:</strong> tournament.launtonfc.co.uk. <strong>Admin:</strong> tournament.launtonfc.co.uk/admin.html</li>
        <li><strong>Payments:</strong> the club's Stripe account, "Launton Youth FC".</li>
        <li><strong>Database and sign-ins:</strong> Supabase, organisation "Launton Youth FC", project "launton-tournament". New admin users are added there.</li>
        <li><strong>Emails:</strong> Resend, account "launtonfc". They are sent from the committee address.</li>
        <li><strong>The site's code:</strong> GitHub, repository "launton-tournament".</li>
        <li><strong>Web address:</strong> set in the club's Wix account, under the launtonfc.co.uk domain.</li>
      </ul><p class="small">Passwords for these are not kept on this site. Keep them somewhere the committee can get to.</p></div>`;
    document.getElementById('help-open').addEventListener('click', () => main.querySelectorAll('details.help-card').forEach((d) => { d.open = true; }));
    document.getElementById('help-print').addEventListener('click', () => { main.querySelectorAll('details.help-card').forEach((d) => { d.open = true; }); window.print(); });
  }

  const routes = { screen: viewScreen, help: viewHelp, pack: viewPack, entries: viewEntries, sheets: viewSheets, messages: viewMessages, reports: viewReports, live: viewLive, volunteers: viewVolunteers, badges: viewBadges, checkin: viewCheckin, fixtures: viewFixtures, scores: viewScores, scorecards: viewScoreCards, tournaments: viewTournaments, 'age-groups': viewAgeGroups, sponsors: viewSponsors, settings: viewSettings };
  async function route() {
    if (nav.hidden) return;
    const key = location.hash.replace(/^#\/?/, '') || 'entries';
    nav.querySelectorAll('a').forEach((a) => { if (a.dataset.route === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.body.classList.toggle('tt-on', key === 'screen');
    if (key !== 'screen') main.innerHTML = '<p class="loading">Loading…</p>';
    try { await loadYear(); pollReports().catch(() => {}); await (routes[key] || viewEntries)(); } catch (e) { console.error(e); main.innerHTML = '<p class="error">Sorry, that page could not be loaded. Please refresh.</p>'; }
  }
  window.addEventListener('hashchange', route);
  document.getElementById('admin-year').addEventListener('change', (e) => { sessionStorage.setItem('lyfc-admin-year', e.target.value); fxSession = ''; route(); });
  start();
})();
