// Group draw and fixture scheduling. Pure functions, used by the admin area.
(function (root) {
  'use strict';

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // Spread teams evenly across groups, keeping teams from the same club apart where possible.
  // teams: [{id, club_id}], groupIds: [id]. Returns { teamId: groupId }.
  function drawGroups(teams, groupIds, rng = Math.random) {
    const maxSize = Math.ceil(teams.length / groupIds.length);
    const byClub = new Map();
    shuffle(teams, rng).forEach((t) => { const k = t.club_id ?? 't' + t.id; if (!byClub.has(k)) byClub.set(k, []); byClub.get(k).push(t); });
    const clubs = shuffle([...byClub.values()], rng).sort((a, b) => b.length - a.length);
    const groups = groupIds.map((id) => ({ id, teams: [] }));
    const out = {};
    clubs.forEach((clubTeams) => clubTeams.forEach((t) => {
      const ranked = shuffle(groups, rng).map((g) => ({ g, full: g.teams.length >= maxSize ? 1 : 0,
        same: g.teams.filter((x) => x.club_id != null && x.club_id === t.club_id).length, size: g.teams.length }))
        .sort((a, b) => a.full - b.full || a.same - b.same || a.size - b.size);
      ranked[0].g.teams.push(t); out[t.id] = ranked[0].g.id;
    }));
    return out;
  }

  // Everyone plays everyone once. Returns rounds, each a list of [home, away].
  function roundRobin(ids) {
    const list = ids.slice();
    if (list.length % 2) list.push(null);
    const n = list.length, rounds = [];
    for (let r = 0; r < n - 1; r++) {
      const round = [];
      for (let i = 0; i < n / 2; i++) {
        const a = list[i], b = list[n - 1 - i];
        if (a != null && b != null) round.push((r + i) % 2 ? [b, a] : [a, b]);
      }
      rounds.push(round);
      list.splice(1, 0, list.pop());
    }
    return rounds;
  }

  // Play the rounds one after another on a single pitch, avoiding a team playing two games in a row where possible.
  function orderMatches(rounds) {
    const out = [];
    rounds.forEach((round) => {
      const rest = round.slice();
      while (rest.length) {
        const last = out[out.length - 1] || [];
        let i = rest.findIndex((m) => !last.includes(m[0]) && !last.includes(m[1]));
        if (i < 0) i = 0;
        out.push(rest.splice(i, 1)[0]);
      }
    });
    // Share out who is named first, as that team changes kit in a clash and brings the ball
    const firsts = {};
    out.forEach((m, i) => {
      if ((firsts[m[0]] || 0) > (firsts[m[1]] || 0)) out[i] = m = [m[1], m[0]];
      firsts[m[0]] = (firsts[m[0]] || 0) + 1;
    });
    return out;
  }

  // A clock time in Europe/London on a given date, as a UTC ISO string.
  function londonISO(dateStr, timeStr, addMinutes = 0) {
    const [y, mo, d] = dateStr.split('-').map(Number), [h, mi] = timeStr.split(':').map(Number);
    const guess = Date.UTC(y, mo - 1, d, h, mi);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
    const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    return new Date(guess - (wall - guess) + addMinutes * 60000).toISOString();
  }

  // Build every match for one session (a date plus a morning or afternoon start).
  // input: { date, start, settings, pitchIds: [id], ageGroups: [{ id, name, groups: [{ id, name, teamIds: [] }] }] }
  function buildSession(input) {
    const s = input.settings, P = input.pitchIds.length, rows = [];
    const at = (mins) => londonISO(input.date, input.start, mins);
    const pitchNext = input.pitchIds.map(() => 0);
    const agPitches = {};
    let gi = 0;
    input.ageGroups.forEach((ag) => ag.groups.forEach((g) => {
      if (g.teamIds.length < 2) return;
      const p = gi++ % P;
      (agPitches[ag.id] ||= []).includes(p) || agPitches[ag.id].push(p);
      orderMatches(roundRobin(g.teamIds)).forEach(([home, away], i) => {
        rows.push({ age_group_id: ag.id, stage: 'group', group_id: g.id, match_code: null,
          home_team_id: home, away_team_id: away, home_placeholder: null, away_placeholder: null,
          pitch_id: input.pitchIds[p], kickoff: at(pitchNext[p]), duration_mins: s.group_match_mins });
        pitchNext[p] += s.group_match_mins + s.gap_mins;
      });
    }));
    const groupEnd = Math.max(0, ...pitchNext) - (rows.length ? s.gap_mins : 0);
    // Game references: age group code plus a running number in kick-off order, for example BU12-07
    const codeOf = (ag) => ag.code || String(ag.name).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    input.ageGroups.forEach((ag) => {
      const order = input.pitchIds;
      rows.filter((m) => m.age_group_id === ag.id).sort((a, b) => a.kickoff.localeCompare(b.kickoff) || order.indexOf(a.pitch_id) - order.indexOf(b.pitch_id))
        .forEach((m, i) => { m.match_code = `${codeOf(ag)}-${String(i + 1).padStart(2, '0')}`; });
    });

    const quarters = [], semis = [], finals = [];
    input.ageGroups.forEach((ag) => {
      const gs = ag.groups.filter((g) => g.teamIds.length >= 2);
      if (gs.length < 2) return;
      const n = (g) => g.name;
      const add = (list, stage, code, m) => list.push({ ag, stage, code, m });
      if (gs.length === 2) {
        add(semis, 'cup_sf', 'CS1', [`Winner ${n(gs[0])}`, `Runner-up ${n(gs[1])}`]); add(semis, 'cup_sf', 'CS2', [`Winner ${n(gs[1])}`, `Runner-up ${n(gs[0])}`]);
        add(semis, 'plate_sf', 'PS1', [`3rd ${n(gs[0])}`, `4th ${n(gs[1])}`]); add(semis, 'plate_sf', 'PS2', [`3rd ${n(gs[1])}`, `4th ${n(gs[0])}`]);
      } else {
        // Three groups: six teams in each competition. The two best-ranked go straight to the semi-finals.
        add(quarters, 'cup_qf', 'CQ1', ['3rd best group winner', '3rd best runner-up']); add(quarters, 'cup_qf', 'CQ2', ['Best runner-up', '2nd best runner-up']);
        add(quarters, 'plate_qf', 'PQ1', ['3rd best 3rd place', '3rd best 4th place']); add(quarters, 'plate_qf', 'PQ2', ['Best 4th place', '2nd best 4th place']);
        add(semis, 'cup_sf', 'CS1', ['Best group winner', 'Winner cup quarter-final 2']); add(semis, 'cup_sf', 'CS2', ['2nd best group winner', 'Winner cup quarter-final 1']);
        add(semis, 'plate_sf', 'PS1', ['Best 3rd place', 'Winner plate quarter-final 2']); add(semis, 'plate_sf', 'PS2', ['2nd best 3rd place', 'Winner plate quarter-final 1']);
      }
      add(finals, 'cup_final', 'CF', ['Winner cup semi-final 1', 'Winner cup semi-final 2']);
      add(finals, 'plate_final', 'PF', ['Winner plate semi-final 1', 'Winner plate semi-final 2']);
    });
    const slot = s.knockout_match_mins + s.gap_mins;
    const row = (k, p, mins) => rows.push({ age_group_id: k.ag.id, stage: k.stage, group_id: null, match_code: `${codeOf(k.ag)}-${k.code}`,
      home_team_id: null, away_team_id: null, home_placeholder: k.m[0], away_placeholder: k.m[1],
      pitch_id: input.pitchIds[p], kickoff: at(mins), duration_mins: s.knockout_match_mins });
    const firstKo = groupEnd + s.gap_before_semis_mins;
    // Knockout games stay on the pitches that age group used for its groups, unless age groups had to share pitches
    const used = Object.values(agPitches).flat(), shared = new Set(used).size !== used.length;
    const place = (list, startMins) => {
      let slots = 0;
      if (shared) { list.forEach((k, i) => row(k, i % P, startMins + Math.floor(i / P) * slot)); slots = Math.ceil(list.length / P); }
      else {
        const seen = {};
        list.forEach((k) => { const ps = agPitches[k.ag.id], i = seen[k.ag.id] = (seen[k.ag.id] ?? -1) + 1;
          row(k, ps[i % ps.length], startMins + Math.floor(i / ps.length) * slot); slots = Math.max(slots, Math.floor(i / ps.length) + 1); });
      }
      return list.length ? startMins + slots * slot - s.gap_mins : startMins;
    };
    const quarterEnd = quarters.length ? place(quarters, firstKo) : null;
    const semiStart = quarterEnd == null ? firstKo : quarterEnd + s.gap_before_semis_mins;
    const semiEnd = place(semis, semiStart);
    const finalEnd = place(finals, semiEnd + s.gap_before_finals_mins);
    return { rows, groupEnd, semiStart, finalEnd: finals.length ? finalEnd : groupEnd };
  }

  const api = { drawGroups, roundRobin, orderMatches, londonISO, buildSession };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LYFC_SCHEDULE = api;
})(typeof window !== 'undefined' ? window : globalThis);
