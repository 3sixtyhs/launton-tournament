// League tables and knockout qualification. Pure functions shared by the public site and the admin area.
(function (root) {
  'use strict';
  const done = (m) => m.stage === 'group' && m.status === 'final' && m.home_score != null && m.away_score != null;

  // teams: [{id, name, group_id, manual_rank, final_position}], matches: all matches, s: settings
  // Returns { [group_id]: [row] } ordered; each row has position and levelWith (ids it cannot be separated from).
  function computeTables(teams, matches, s) {
    const sd = s.points_score_draw ?? s.points_draw;
    const pts = (gf, ga) => (gf > ga ? s.points_win : gf < ga ? 0 : gf > 0 ? sd : s.points_draw);
    const out = {};
    const byGroup = {};
    teams.forEach((t) => { if (t.group_id != null) (byGroup[t.group_id] ||= []).push(t); });
    Object.entries(byGroup).forEach(([gid, ts]) => {
      const rows = {};
      ts.forEach((t) => { rows[t.id] = { team_id: t.id, team_name: t.name, group_id: t.group_id, manual_rank: t.manual_rank ?? null, final_position: t.final_position ?? null,
        absent: t.attendance === 'absent', played: 0, won: 0, drawn: 0, lost: 0, goals_for: 0, goals_against: 0, goal_difference: 0, points: 0, mini: 0, levelWith: [],
        x_played: 0, x_points: 0, x_goal_difference: 0, x_goals_for: 0, x_goals_against: 0 }; });
      const gm = matches.filter((m) => done(m) && rows[m.home_team_id] && rows[m.away_team_id]);
      gm.forEach((m) => [[m.home_team_id, m.home_score, m.away_score], [m.away_team_id, m.away_score, m.home_score]].forEach(([id, gf, ga]) => {
        const r = rows[id]; r.played++; r.goals_for += gf; r.goals_against += ga; r.goal_difference += gf - ga; r.points += pts(gf, ga);
        if (gf > ga) r.won++; else if (gf < ga) r.lost++; else r.drawn++;
        // figures from games actually played (no walkovers), used to compare teams from different groups
        if (!m.walkover) { r.x_played++; r.x_points += pts(gf, ga); r.x_goal_difference += gf - ga; r.x_goals_for += gf; r.x_goals_against += ga; }
      }));
      const list = Object.values(rows);
      // head to head: points from the games between teams level on points
      const byPts = {}; list.forEach((r) => (byPts[r.points] ||= []).push(r));
      Object.values(byPts).forEach((tied) => {
        if (tied.length < 2) return;
        const ids = new Set(tied.map((r) => r.team_id));
        gm.forEach((m) => { if (ids.has(m.home_team_id) && ids.has(m.away_team_id)) { rows[m.home_team_id].mini += pts(m.home_score, m.away_score); rows[m.away_team_id].mini += pts(m.away_score, m.home_score); } });
      });
      const auto = (a, b) => b.points - a.points || b.mini - a.mini || b.goal_difference - a.goal_difference || b.goals_for - a.goals_for || a.goals_against - b.goals_against;
      const rank = (r) => (r.manual_rank == null ? Infinity : r.manual_rank);
      const confirmed = list.length && list.every((r) => r.final_position != null);
      list.sort((a, b) => (confirmed ? a.final_position - b.final_position : 0) || auto(a, b) || rank(a) - rank(b) || a.team_name.localeCompare(b.team_name));
      list.forEach((r, i) => {
        r.position = i + 1;
        if (!confirmed && r.played > 0) r.levelWith = list.filter((o) => o !== r && o.played > 0 && auto(r, o) === 0 && rank(r) === rank(o)).map((o) => o.team_id);
      });
      out[gid] = list;
    });
    return out;
  }

  // Rank teams from different groups (best runner-up, best third place). Uses per-game figures so uneven groups compare fairly,
  // and leaves walkovers out so a group with a missing team gains nothing over the others.
  function rankAcross(rows) {
    const per = (r, k) => { const p = r.x_played ?? r.played; return p ? (r['x_' + k] ?? r[k]) / p : 0; };
    const cmp = (a, b) => per(b, 'points') - per(a, 'points') || per(b, 'goal_difference') - per(a, 'goal_difference') || per(b, 'goals_for') - per(a, 'goals_for') || per(a, 'goals_against') - per(b, 'goals_against');
    const rank = (r) => (r.manual_rank == null ? Infinity : r.manual_rank);
    const list = rows.slice().sort((a, b) => cmp(a, b) || rank(a) - rank(b) || a.team_name.localeCompare(b.team_name));
    const level = list.filter((r) => list.some((o) => o !== r && cmp(r, o) === 0 && rank(r) === rank(o))).map((r) => r.team_id);
    return { list, level };
  }

  // Which teams go into which knockout games once the tables are confirmed.
  // groups: ordered [{id, name}] for one age group; tables from computeTables.
  // Returns { fill: { CODE: [homeRow|null, awayRow|null] }, order: [[code, label]], problems: [text] }. A null side is filled later by a winner.
  function qualifiers(groups, tables) {
    const gs = groups.filter((g) => (tables[g.id] || []).length >= 2);
    const at = (g, pos) => (tables[g.id] || [])[pos - 1] || null;
    const problems = [];
    const name = (id) => { for (const g of gs) { const r = (tables[g.id] || []).find((x) => x.team_id === id); if (r) return r.team_name; } return ''; };
    gs.forEach((g) => (tables[g.id] || []).forEach((r) => {
      if (r.position <= 4 && r.levelWith.length) problems.push(`${g.name}: ${r.team_name} is level with ${r.levelWith.map(name).join(' and ')}`);
    }));
    let fill = null, order = [];
    if (gs.length === 2) {
      const [a, b] = gs;
      fill = { CS1: [at(a, 1), at(b, 2)], CS2: [at(b, 1), at(a, 2)], PS1: [at(a, 3), at(b, 4)], PS2: [at(b, 3), at(a, 4)] };
      order = [['CS1', 'Cup semi-final 1'], ['CS2', 'Cup semi-final 2'], ['PS1', 'Plate semi-final 1'], ['PS2', 'Plate semi-final 2']];
    } else if (gs.length >= 3) {
      const three = gs.slice(0, 3);
      const seed = (pos, label) => { const r = rankAcross(three.map((g) => at(g, pos)).filter(Boolean)); if (r.level.length) problems.push(`${label} level across groups: ${r.level.map(name).join(', ')}`); return r.list; };
      const w = seed(1, 'Group winners'), ru = seed(2, 'Runners-up'), th = seed(3, 'Third-placed teams'), fo = seed(4, 'Fourth-placed teams');
      const g = (l, i) => l[i] || null;
      // Keep teams from the same group apart in the quarter-finals where possible
      const apart = (top, low) => { if (top[2] && low[2] && low[1] && top[2].group_id === low[2].group_id) [low[1], low[2]] = [low[2], low[1]]; };
      apart(w, ru); apart(th, fo);
      fill = { CQ1: [g(w, 2), g(ru, 2)], CQ2: [g(ru, 0), g(ru, 1)], CS1: [g(w, 0), null], CS2: [g(w, 1), null],
        PQ1: [g(th, 2), g(fo, 2)], PQ2: [g(fo, 0), g(fo, 1)], PS1: [g(th, 0), null], PS2: [g(th, 1), null] };
      order = [['CQ1', 'Cup quarter-final 1'], ['CQ2', 'Cup quarter-final 2'], ['CS1', 'Cup semi-final 1'], ['CS2', 'Cup semi-final 2'],
        ['PQ1', 'Plate quarter-final 1'], ['PQ2', 'Plate quarter-final 2'], ['PS1', 'Plate semi-final 1'], ['PS2', 'Plate semi-final 2']];
    }
    return { fill, order, problems: [...new Set(problems)] };
  }

  // Where the winner of each knockout game goes next: [game code, side]
  const ADVANCE = { CQ1: ['CS2', 'away'], CQ2: ['CS1', 'away'], PQ1: ['PS2', 'away'], PQ2: ['PS1', 'away'],
    CS1: ['CF', 'home'], CS2: ['CF', 'away'], PS1: ['PF', 'home'], PS2: ['PF', 'away'] };

  // Winner of a knockout game, or null if it is level with no penalties entered.
  function winner(m) {
    if (m.status !== 'final' || m.home_score == null || m.away_score == null) return null;
    if (m.home_score !== m.away_score) return m.home_score > m.away_score ? m.home_team_id : m.away_team_id;
    if (m.home_pens == null || m.away_pens == null || m.home_pens === m.away_pens) return null;
    return m.home_pens > m.away_pens ? m.home_team_id : m.away_team_id;
  }

  const api = { computeTables, rankAcross, qualifiers, winner, ADVANCE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LYFC_STANDINGS = api;
})(typeof window !== 'undefined' ? window : globalThis);
