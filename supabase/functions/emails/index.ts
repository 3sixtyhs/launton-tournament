// Sends the tournament's emails through Resend: entry received, payment received, and messages from the organisers to managers.
// Secret needed (Supabase > Edge Functions > Secrets): RESEND_API_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SITE = 'https://tournament.launtonfc.co.uk/';
const FROM = 'Launton Youth FC Tournament <committee@launtonfc.co.uk>';
const REPLY_TO = 'committee@launtonfc.co.uk';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'); if (legacy) return legacy;
  try { const v = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? 'null');
    if (v && typeof v === 'object') { const first: any = Array.isArray(v) ? v[0] : Object.values(v)[0]; return typeof first === 'string' ? first : (first?.api_key ?? first?.key ?? ''); } } catch (_) { /* fall through */ }
  return '';
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (p: number) => '£' + (p / 100).toFixed(p % 100 ? 2 : 0);
const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const carries = (n: unknown, ag: unknown) => String(n ?? '').toLowerCase().endsWith(String(ag ?? '').replace(/^\s*boys\s+/i, '').toLowerCase());
const agTail = (n: unknown, ag: unknown) => (carries(n, ag) ? '' : `, ${ag}`);
const agParen = (n: unknown, ag: unknown) => (carries(n, ag) ? '' : ` (${ag})`);
const firstName = (n: string) => (n || '').trim().split(/\s+/)[0] || 'there';
const when = (t: any) => (t.match_date ? `${day(t.match_date)}, ${t.session === 'PM' ? 'afternoon' : 'morning'}` : 'day to be confirmed');

// One plain layout for every email: club colours, readable on a phone, and a text version alongside
function layout(heading: string, inner: string, footer: string) {
  return `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#f4f5f8;font-family:Arial,Helvetica,sans-serif;color:#14202e;">
<div style="max-width:600px;margin:0 auto;padding:16px;">
<div style="background:#2c3564;border-bottom:4px solid #f7ec61;border-radius:10px 10px 0 0;padding:18px 22px;color:#ffffff;font-size:18px;font-weight:bold;">Launton Youth FC Tournament</div>
<div style="background:#ffffff;border:1px solid #dfe3ea;border-top:0;border-radius:0 0 10px 10px;padding:22px;font-size:15px;line-height:1.5;">
<h1 style="font-size:20px;margin:0 0 14px;">${esc(heading)}</h1>${inner}</div>
<p style="font-size:12px;color:#5b6776;padding:12px 6px;margin:0;">${footer}</p></div></body></html>`;
}
const button = (href: string, label: string) => `<p style="margin:18px 0;"><a href="${esc(href)}" style="background:#2c3564;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;display:inline-block;">${esc(label)}</a></p>`;
const list = (items: string[]) => `<ul style="margin:8px 0 14px;padding-left:20px;">${items.map((i) => `<li style="margin:0 0 4px;">${i}</li>`).join('')}</ul>`;
const FOOT = `Launton Youth FC · Launton Sports &amp; Social, Bicester Road, Launton · <a href="mailto:${REPLY_TO}" style="color:#5b6776;">${REPLY_TO}</a>`;

async function send(messages: { to: string; subject: string; html: string; text: string }[]) {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { sent: 0, failed: messages.length, error: 'Email is not set up yet.' };
  let sent = 0, failed = 0, error = '';
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const res = await fetch('https://api.resend.com/emails/batch', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(chunk.map((m) => ({ from: FROM, to: [m.to], reply_to: REPLY_TO, subject: m.subject, html: m.html, text: m.text }))) });
    if (res.ok) sent += chunk.length;
    else { failed += chunk.length; const b = await res.json().catch(() => ({})); error = b?.message || `Resend refused the email (${res.status}).`; console.error('resend', res.status, error); }
  }
  return { sent, failed, error };
}

async function entryRows(db: any, token: string) {
  const { data } = await db.from('team_private')
    .select('team_id, manager_name, email, payment_status, entry_email_sent_at, paid_email_sent_at, amount_paid_pence, team:teams(id, name, status, age_group:age_groups(name, match_date, session, sort_order, tournament_id))').eq('entry_token', token);
  return (data ?? []).map((r: any) => ({ ...r, name: r.team?.name, status: r.team?.status, age_group: r.team?.age_group?.name, match_date: r.team?.age_group?.match_date, session: r.team?.age_group?.session,
    tournament_id: r.team?.age_group?.tournament_id })).sort((a: any, b: any) => String(a.age_group).localeCompare(String(b.age_group)) || String(a.name).localeCompare(String(b.name)));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* handled below */ }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey());
  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');

  // ---- Entry received: sent once, only to the address given on the entry
  if (body.action === 'entry') {
    if (!UUID.test(String(body.token ?? ''))) return reply({ error: 'Entry not found.' }, 400);
    const rows = await entryRows(db, body.token);
    if (!rows.length) return reply({ error: 'Entry not found.' }, 404);
    if (rows.every((r: any) => r.entry_email_sent_at)) return reply({ already: true });
    const { data: tour } = await db.from('tournaments').select('name, year').eq('id', rows[0].tournament_id).single();
    const today = new Date().toISOString().slice(0, 10);
    const { data: fee } = await db.from('fee_tiers').select('price_pence').eq('tournament_id', rows[0].tournament_id).gte('valid_until', today).order('valid_until').limit(1).maybeSingle();
    const held = rows.filter((r: any) => r.status === 'pending' && r.payment_status === 'unpaid'), waiting = rows.filter((r: any) => r.status === 'waiting_list');
    const link = `${SITE}?entry=${body.token}#/entry`, due = held.length * (fee?.price_pence ?? 0), name = tour?.name ?? 'Launton Youth FC Tournament';
    const line = (r: any) => `<strong>${esc(r.name)}</strong>${esc(agTail(r.name, r.age_group))} (${esc(when(r))})`;
    const html = layout('We have your entry', `
      <p>Hi ${esc(firstName(rows[0].manager_name))},</p><p>Thanks for entering the ${esc(name)}.</p>
      ${held.length ? `<p><strong>Your entry is not complete until you pay.</strong> We have reserved ${held.length === 1 ? 'this place' : 'these places'} for 45 minutes:</p>${list(held.map(line))}
        <p><strong>To pay: ${esc(money(due))}</strong> (${held.length} ${held.length === 1 ? 'team' : 'teams'} at ${esc(money(fee?.price_pence ?? 0))} each). Your ${held.length === 1 ? 'place is' : 'places are'} confirmed as soon as you have paid. If you do not pay in that time the ${held.length === 1 ? 'place is' : 'places are'} released, and you would need to enter again.</p>
        <p>If you have already paid, you can ignore this email. Your confirmation follows separately.</p>
        ${button(link, 'Pay by card')}` : ''}
      ${waiting.length ? `<p>${waiting.length === 1 ? 'This team is' : 'These teams are'} on the waiting list because the age group is full:</p>${list(waiting.map(line))}<p>There is nothing to pay for a waiting list team. We will email you if a place comes up.</p>` : ''}
      <p>You can come back to your entry page at any time to ${held.length ? 'pay or ' : ''}check your entry:<br><a href="${esc(link)}">${esc(link)}</a></p>
      <p>Please read the <a href="${SITE}#/rules">tournament rules</a> and the <a href="${SITE}#/refunds">refund policy</a>. If you have a question, reply to this email.</p>
      <p>Launton Youth FC</p>`, FOOT);
    const text = [`Hi ${firstName(rows[0].manager_name)},`, '', `Thanks for entering the ${name}.`, '',
      ...(held.length ? ['Your entry is not complete until you pay. Reserved for 45 minutes:', ...held.map((r: any) => `- ${r.name}${agTail(r.name, r.age_group)} (${when(r)})`), '', `To pay: ${money(due)}. Places are confirmed as soon as you have paid. If you do not pay in that time they are released and you would need to enter again.`, 'If you have already paid, you can ignore this email.', `Pay by card: ${link}`, ''] : []),
      ...(waiting.length ? ['On the waiting list (nothing to pay):', ...waiting.map((r: any) => `- ${r.name}${agTail(r.name, r.age_group)}`), ''] : []),
      `Your entry page: ${link}`, `Rules: ${SITE}#/rules`, `Refund policy: ${SITE}#/refunds`, '', 'If you have a question, reply to this email.', '', 'Launton Youth FC'].join('\n');
    const out = await send([{ to: rows[0].email, subject: held.length ? `Finish your ${tour?.year ?? ''} Launton tournament entry: ${money(due)} to pay`.replace('  ', ' ') : `Your ${tour?.year ?? ''} Launton tournament entry`.replace('  ', ' '), html, text }]);
    if (out.sent) await db.from('team_private').update({ entry_email_sent_at: new Date().toISOString() }).eq('entry_token', body.token);
    return reply(out.sent ? { sent: true } : { error: out.error }, out.sent ? 200 : 502);
  }

  // ---- Payment received: only the payment function may ask for this
  if (body.action === 'paid') {
    if (!bearer || bearer !== serverKey()) return reply({ error: 'Not allowed.' }, 403);
    if (!UUID.test(String(body.token ?? ''))) return reply({ error: 'Entry not found.' }, 400);
    const rows = (await entryRows(db, body.token)).filter((r: any) => r.payment_status === 'paid' && !r.paid_email_sent_at);
    if (!rows.length) return reply({ already: true });
    const { data: tour } = await db.from('tournaments').select('name, year, am_start, pm_start').eq('id', rows[0].tournament_id).single();
    const total = rows.reduce((n: number, r: any) => n + (r.amount_paid_pence ?? 0), 0), link = `${SITE}?entry=${body.token}#/entry`, name = tour?.name ?? 'Launton Youth FC Tournament';
    const hm = (t: string) => String(t ?? '').slice(0, 5);
    const arrive = (r: any) => (r.session === 'PM' ? `arrive from 13:00, first games ${hm(tour?.pm_start) || '14:00'}` : `arrive from 07:30, first games ${hm(tour?.am_start) || '09:00'}`);
    const teamLink = (r: any) => `${SITE}?team=${r.team_id}#/my-team`;
    const html = layout('Payment received. Your places are confirmed', `
      <p>Hi ${esc(firstName(rows[0].manager_name))},</p>
      <p>We have received your payment of <strong>${esc(money(total))}</strong> for the ${esc(name)}. Stripe will send your receipt separately.</p>
      <p>${rows.length === 1 ? 'This team is' : 'These teams are'} confirmed:</p>
      ${list(rows.map((r: any) => `<strong>${esc(r.name)}</strong>${esc(agTail(r.name, r.age_group))}<br>${esc(when(r))}: ${esc(arrive(r))}<br><a href="${esc(teamLink(r))}">Team page to share with parents</a>`))}
      <p><strong>One thing still to do:</strong> fill in a team sheet for each team on your entry page. It takes up to 8 players, no more than 2 of them guests, and needs each player's name and date of birth, plus their FAN number if you have it.</p>
      <p>On the day, register at the control hub when you arrive. Fixtures go up on the website before the tournament, and each team page shows its games, pitch, results and table.</p>
      ${button(link, 'Fill in my team sheet')}
      <p>If you have a question, reply to this email.</p><p>Launton Youth FC</p>`, FOOT);
    const text = [`Hi ${firstName(rows[0].manager_name)},`, '', `We have received your payment of ${money(total)} for the ${name}. Stripe will send your receipt separately.`, '', 'Confirmed:',
      ...rows.flatMap((r: any) => [`- ${r.name}${agTail(r.name, r.age_group)}: ${when(r)}, ${arrive(r)}`, `  Team page to share with parents: ${teamLink(r)}`]), '',
      'One thing still to do: fill in a team sheet for each team on your entry page (up to 8 players, no more than 2 guests; name and date of birth for each, plus their FAN number if you have it).', '',
      'On the day, register at the control hub when you arrive. Fixtures go up on the website before the tournament.', `Your entry and team sheets: ${link}`, '', 'If you have a question, reply to this email.', '', 'Launton Youth FC'].join('\n');
    const out = await send([{ to: rows[0].email, subject: `Payment received: ${rows.length === 1 ? rows[0].name + ' is' : 'your teams are'} confirmed for the Launton tournament`, html, text }]);
    if (out.sent) await db.from('team_private').update({ paid_email_sent_at: new Date().toISOString() }).in('team_id', rows.map((r: any) => r.team_id));
    return reply(out.sent ? { sent: true } : { error: out.error }, out.sent ? 200 : 502);
  }

  // ---- The waiting list: offer free places in order, lapse offers not paid in 24 hours, and send the emails.
  // Anyone may call this: it only carries out what the rules already say, and each email is sent once.
  if (body.action === 'waiting_list') {
    const { data: res, error } = await db.rpc('process_waiting_list');
    if (error) { console.error('waiting list failed', error.message); return reply({ error: 'Could not process the waiting list.' }, 500); }
    const cols = 'team_id, manager_name, email, entry_token, hold_expires_at, withdraw_reason, team:teams(name, status, age_group:age_groups(name, match_date, session, tournament_id))';
    const { data: offerRows } = await db.from('team_private').select(cols).not('offer_expires_at', 'is', null).is('offer_email_sent_at', null).eq('payment_status', 'unpaid').limit(25);
    const { data: lapsedRows } = await db.from('team_private').select(cols).not('offer_expires_at', 'is', null).is('lapsed_email_sent_at', null).eq('payment_status', 'unpaid').like('withdraw_reason', 'Waiting list offer%').limit(25);
    const today = new Date().toISOString().slice(0, 10), notes: string[] = [];
    let sent = 0;
    for (const r of (offerRows ?? []).filter((x: any) => x.team?.status === 'pending' && x.email)) {
      const a = (r as any).team.age_group, link = `${SITE}?entry=${r.entry_token}#/entry`;
      const { data: fee } = await db.from('fee_tiers').select('price_pence').eq('tournament_id', a.tournament_id).gte('valid_until', today).order('valid_until').limit(1).maybeSingle();
      const by = new Date(String(r.hold_expires_at)).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
      const out = await send([{ to: String(r.email), subject: `Waiting list update: ${(r as any).team.name} has been offered a place`,
        html: layout('You have been offered a place', `<p>Hi ${esc(firstName(r.manager_name ?? ''))},</p>
          <p><strong>${esc((r as any).team.name)}</strong> was on the waiting list for ${esc(a.name)} (${esc(when(a))}). A place is now available and your team is next in line.</p>
          <p><strong>To take the place, complete your entry by ${esc(by)}.</strong> That is 24 hours from now.${fee ? ` The entry fee is ${esc(money(fee.price_pence))}.` : ''} If your entry is not completed by then, the place passes to the next team on the waiting list.</p>
          ${button(link, 'Complete my entry')}
          <p>If you no longer want the place, you do not need to do anything. Please read the <a href="${SITE}#/refunds">refund policy</a> before you pay.</p><p>Launton Youth FC</p>`, FOOT),
        text: [`Hi ${firstName(r.manager_name ?? '')},`, '', `${(r as any).team.name} was on the waiting list for ${a.name} (${when(a)}). A place is now available and your team is next in line.`, '',
          `To take the place, complete your entry by ${by}.${fee ? ' The entry fee is ' + money(fee.price_pence) + '.' : ''} If your entry is not completed by then, the place passes to the next team on the waiting list.`, '', `Complete my entry: ${link}`, '', 'Launton Youth FC'].join('\n') }]);
      if (out.sent) { sent++; await db.from('team_private').update({ offer_email_sent_at: new Date().toISOString() }).eq('team_id', r.team_id); notes.push(`Offered: ${(r as any).team.name}, ${a.name} (pay by ${by})`); }
    }
    for (const r of (lapsedRows ?? []).filter((x: any) => x.team?.status === 'withdrawn' && x.email)) {
      const a = (r as any).team.age_group;
      const out = await send([{ to: String(r.email), subject: `Your waiting list place for ${(r as any).team.name} has passed to the next team`,
        html: layout('Your offer has run out', `<p>Hi ${esc(firstName(r.manager_name ?? ''))},</p>
          <p>We offered <strong>${esc((r as any).team.name)}</strong> a place in ${esc(a.name)}, but it was not paid for within 24 hours, so it has gone to the next team on the waiting list. Nothing has been charged.</p>
          <p>If you would still like to play, you are welcome to <a href="${SITE}#/enter">enter again</a>, and you will join the waiting list if the age group is full.</p><p>Launton Youth FC</p>`, FOOT),
        text: [`Hi ${firstName(r.manager_name ?? '')},`, '', `We offered ${(r as any).team.name} a place in ${a.name}, but it was not paid for within 24 hours, so it has gone to the next team on the waiting list. Nothing has been charged.`, '',
          `If you would still like to play, you can enter again: ${SITE}#/enter`, '', 'Launton Youth FC'].join('\n') }]);
      if (out.sent) { sent++; await db.from('team_private').update({ lapsed_email_sent_at: new Date().toISOString() }).eq('team_id', r.team_id); notes.push(`Offer not taken up: ${(r as any).team.name}, ${a.name}`); }
    }
    // tell the old address when an entry's email address has been changed
    const { data: changed } = await db.from('team_private').select('team_id, entry_token, previous_email, email, team:teams(name)').eq('email_notice_due', true).limit(25);
    const seen = new Set<string>();
    for (const r of changed ?? []) {
      if (r.previous_email && !seen.has(r.entry_token + r.previous_email)) {
        seen.add(r.entry_token + r.previous_email);
        const at = String(r.email ?? '').indexOf('@'), masked = String(r.email ?? '').slice(0, 1) + '***' + String(r.email ?? '').slice(at);
        await send([{ to: String(r.previous_email), subject: 'The email address on your Launton tournament entry was changed',
          html: layout('Your entry\'s email address was changed', `<p>The contact email for your Launton Youth FC tournament entry (${esc((r as any).team?.name ?? 'your team')}) has been changed to ${esc(masked)}, using your private entry link.</p>
            <p>If that was you, there is nothing to do. <strong>If it was not you, reply to this email straight away</strong> and we will put it right. For security, the team cannot be withdrawn online for 24 hours after a change like this.</p><p>Launton Youth FC</p>`, FOOT),
          text: [`The contact email for your Launton Youth FC tournament entry (${(r as any).team?.name ?? 'your team'}) has been changed to ${masked}, using your private entry link.`, '', 'If that was you, there is nothing to do. If it was not you, reply to this email straight away.', '', 'Launton Youth FC'].join('\n') }]);
      }
      await db.from('team_private').update({ email_notice_due: false }).eq('team_id', r.team_id);
    }
    // one short note to the committee when something happened
    if (Number((res as any)?.places_taken_over ?? 0) > 0) notes.push(`${(res as any).places_taken_over} late ${(res as any).places_taken_over === 1 ? 'team has' : 'teams have'} taken over a withdrawn team's place and fixtures`);
    if (Number((res as any)?.walkovers ?? 0) > 0) notes.push(`${(res as any).walkovers} ${(res as any).walkovers === 1 ? 'game' : 'games'} against a withdrawn team changed to 1-0 walkovers`);
    if (notes.length) await send([{ to: REPLY_TO, subject: `Waiting list: ${notes.length} ${notes.length === 1 ? 'update' : 'updates'}`,
      html: layout('Waiting list update', `<p>The website has worked through the waiting list.</p>${list(notes.map((n) => esc(n)))}<p>Teams offered a place have 24 hours to pay. If they do not, the place passes to the next team automatically.</p>`, FOOT),
      text: ['The website has worked through the waiting list.', '', ...notes.map((n) => '- ' + n)].join('\n') }]);
    return reply({ ...(res ?? {}), emails: sent });
  }

  // ---- A sponsor has paid: only the payment function may ask for this
  if (body.action === 'sponsor_paid') {
    if (!bearer || bearer !== serverKey()) return reply({ error: 'Not allowed.' }, 403);
    if (!UUID.test(String(body.token ?? ''))) return reply({ error: 'Not found.' }, 400);
    const { data: sp } = await db.from('sponsor_private')
      .select('sponsor_id, contact_name, email, phone, payment_status, amount_paid_pence, invoice_url, invoice_number, invoice_address, logo_path, sponsor:sponsors(name, kind, website, tournament_id, pitch:pitches(name), age_group:age_groups(name))').eq('pay_token', body.token).maybeSingle();
    const spo: any = sp?.sponsor;
    if (!sp || !spo || sp.payment_status !== 'paid') return reply({ error: 'Not found.' }, 404);
    const { data: tour } = await db.from('tournaments').select('name').eq('id', spo.tournament_id).single();
    const tname = tour?.name ?? 'Launton Youth FC Tournament', what = `${spo.kind === 'pitch' ? spo.pitch?.name : spo.age_group?.name} sponsorship`, amount = money(Number(sp.amount_paid_pence ?? 0));
    const invLine = sp.invoice_url ? `Your paid invoice${sp.invoice_number ? ` (${esc(sp.invoice_number)})` : ''} is here: <a href="${esc(sp.invoice_url)}">view or download the invoice</a>. Stripe, our card payment provider, also emails you a copy.` : 'Stripe, our card payment provider, emails your paid invoice separately. If it has not arrived within the hour, reply to this email and we will send it.';
    const msgs: { to: string; subject: string; html: string; text: string }[] = [];
    if (sp.email) msgs.push({ to: String(sp.email), subject: `Thank you for sponsoring the Launton tournament: ${what}`,
      html: layout('Thank you for your sponsorship', `<p>Hi ${esc(firstName(sp.contact_name ?? ''))},</p>
        <p>Thank you. <strong>${esc(spo.name)}</strong> is now the sponsor of <strong>${esc(what.replace(/ sponsorship$/, ''))}</strong> at the ${esc(tname)}. We have received your payment of ${esc(amount)}.</p>
        <p>${invLine}</p>
        <p>${sp.logo_path ? 'We have your logo. It goes on the site once we have checked it, usually within a day or two.' : 'To get your logo on the site, reply to this email with it attached (PNG or JPG is best).'}${spo.website ? ` We will link it to ${esc(spo.website)}.` : ''}</p>
        <p>Your business name is already showing on the <a href="${SITE}#/sponsors">sponsors page</a>. If anything needs changing, reply to this email.</p><p>Launton Youth FC</p>`, FOOT),
      text: [`Hi ${firstName(sp.contact_name ?? '')},`, '', `Thank you. ${spo.name} is now the sponsor of ${what.replace(/ sponsorship$/, '')} at the ${tname}. We have received your payment of ${amount}.`, '',
        sp.invoice_url ? `Your paid invoice: ${sp.invoice_url}` : 'Stripe, our card payment provider, emails your paid invoice separately.', '',
        sp.logo_path ? 'We have your logo. It goes on the site once we have checked it.' : 'To get your logo on the site, reply to this email with it attached.', '', 'Launton Youth FC'].join('\n') });
    const facts = [`<strong>Sponsoring:</strong> ${esc(what.replace(/ sponsorship$/, ''))}`, `<strong>Business:</strong> ${esc(spo.name)}${spo.website ? `, ${esc(spo.website)}` : ''}`,
      `<strong>Contact:</strong> ${esc(sp.contact_name)}, <a href="mailto:${esc(sp.email)}">${esc(sp.email)}</a>${sp.phone ? `, ${esc(sp.phone)}` : ''}`, `<strong>Paid:</strong> ${esc(amount)} by card`,
      ...(sp.invoice_url ? [`<strong>Invoice:</strong> <a href="${esc(sp.invoice_url)}">${esc(sp.invoice_number ?? 'view')}</a>`] : [])];
    msgs.push({ to: REPLY_TO, subject: `New sponsor paid: ${spo.name}, ${what.replace(/ sponsorship$/, '')}`,
      html: layout('A sponsor has paid', `<p>A sponsorship has been bought and paid for on the website.</p>${list(facts)}
        <p>The business name is showing on the site now. ${sp.logo_path ? '<strong>They uploaded a logo, which needs approving</strong> on the Sponsors page in the admin area.' : 'They did not upload a logo, and have been asked to email one.'}</p>`, FOOT),
      text: ['A sponsorship has been bought and paid for on the website.', '', `Sponsoring: ${what.replace(/ sponsorship$/, '')}`, `Business: ${spo.name}`, `Contact: ${sp.contact_name}, ${sp.email}${sp.phone ? ', ' + sp.phone : ''}`, `Paid: ${amount} by card`,
        sp.invoice_url ? `Invoice: ${sp.invoice_url}` : '', '', sp.logo_path ? 'They uploaded a logo, which needs approving in the admin area.' : 'They did not upload a logo.'].join('\n') });
    const out = await send(msgs);
    await db.from('email_log').insert({ tournament_id: Number(spo.tournament_id), kind: 'sponsor', subject: `New sponsor paid: ${spo.name}`, audience: 'Sponsor and committee', recipients: out.sent, failed: out.failed, sent_by: 'website' });
    return reply({ sent: out.sent, failed: out.failed });
  }

  // ---- "Email me my entry link": always gives the same answer, so nobody can use it to find out who has entered
  if (body.action === 'find_entry') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const done = reply({ ok: true });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) return done;
    const mark = 'link:' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lyfc:' + email)))).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    const since = new Date(Date.now() - 15 * 60000).toISOString(), hour = new Date(Date.now() - 3600000).toISOString();
    const [{ count: mine }, { count: all }] = await Promise.all([
      db.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', 'link').eq('audience', mark).gte('created_at', since),
      db.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', 'link').gte('created_at', hour)]);
    if ((mine ?? 0) >= 1 || (all ?? 0) >= 40) return done;   // one email per address every 15 minutes, 40 an hour in all
    const { data: rows } = await db.from('team_private').select('entry_token, manager_name, team:teams(name, status, deleted_at, age_group:age_groups(name, tournament_id, tournament:tournaments(name, archived)))').eq('email', email).not('entry_token', 'is', null);
    const live = (rows ?? []).filter((r: any) => r.team && !r.team.deleted_at && r.team.age_group?.tournament && !r.team.age_group.tournament.archived);
    if (!live.length) return done;
    const byToken: Record<string, any[]> = {}; live.forEach((r: any) => (byToken[r.entry_token] ||= []).push(r));
    const blocks = Object.entries(byToken).map(([tok, rs]) => ({ link: `${SITE}?entry=${tok}#/entry`, teams: rs.map((r: any) => `${r.team.name}, ${r.team.age_group.name}`) }));
    const out = await send([{ to: email, subject: 'Your Launton tournament entry link',
      html: layout('Your entry link', `<p>Hi ${esc(firstName(live[0].manager_name ?? ''))},</p><p>You asked for the link to your Launton Youth FC tournament entry.</p>
        ${blocks.map((b) => `${list(b.teams.map((t) => esc(t)))}${button(b.link, 'Open my entry')}`).join('')}
        <p>This link is private to you. Anyone who has it can see and change your entry, so only share it with people who need it.</p>
        <p>If you did not ask for this, you can ignore this email.</p><p>Launton Youth FC</p>`, FOOT),
      text: ['You asked for the link to your Launton Youth FC tournament entry.', '', ...blocks.flatMap((b) => [...b.teams.map((t) => '- ' + t), b.link, '']), 'This link is private to you. If you did not ask for this, you can ignore this email.', '', 'Launton Youth FC'].join('\n') }]);
    await db.from('email_log').insert({ tournament_id: Number(live[0].team.age_group.tournament_id), kind: 'link', subject: 'Entry link requested', audience: mark, recipients: out.sent, failed: out.failed, sent_by: 'website' });
    return done;
  }

  // ---- Step 1 of withdrawing: email the manager a link to confirm. Nothing is withdrawn until they open it.
  if (body.action === 'withdraw_request') {
    if (!UUID.test(String(body.token ?? '')) || !Number.isInteger(Number(body.team_id))) return reply({ error: 'Entry not found.' }, 400);
    const { data: w, error } = await db.rpc('request_withdrawal', { p_token: body.token, p_team_id: Number(body.team_id), p_reason: String(body.reason ?? '') });
    if (error) return reply({ error: error.code === 'P0001' ? error.message : 'Sorry, that did not work. Please email the committee.' }, 400);
    const refund = Number(w.refund_pence ?? 0), paid = Number(w.paid_pence ?? 0);
    const link = `${SITE}?entry=${body.token}&withdraw=${Number(body.team_id)}&code=${w.code}#/entry`;
    const money2 = paid === 0 ? 'Nothing has been paid for this team, so there is no refund.' : refund ? `Your refund will be ${money(refund)}${w.by_card ? ', sent back to the card you paid with' : ''}.` : 'Under the refund policy no refund is due.';
    const out = await send([{ to: String(w.email), subject: `Confirm: withdraw ${w.team} from the Launton tournament`,
      html: layout('Confirm your withdrawal', `<p>Hi ${esc(firstName(w.manager_name ?? ''))},</p>
        <p>Someone using your entry link has asked to withdraw <strong>${esc(w.team)}</strong>${esc(agParen(w.team, w.age_group))} from the ${esc(w.tournament)}.</p>
        <p><strong>Nothing has been withdrawn yet.</strong> To go ahead, press the button within 2 hours. ${esc(money2)}</p>
        ${button(link, 'Yes, withdraw this team')}
        <p>If you did not ask for this, do nothing and your team keeps its place. Please let us know by replying to this email.</p><p>Launton Youth FC</p>`, FOOT),
      text: [`Hi ${firstName(w.manager_name ?? '')},`, '', `Someone using your entry link has asked to withdraw ${w.team}${agParen(w.team, w.age_group)} from the ${w.tournament}.`, '',
        `Nothing has been withdrawn yet. To go ahead, open this link within 2 hours: ${link}`, money2, '', 'If you did not ask for this, do nothing and your team keeps its place.', '', 'Launton Youth FC'].join('\n') }]);
    if (!out.sent) return reply({ error: 'We could not send the confirmation email. Please try again, or email the committee.' }, 502);
    const at = String(w.email).indexOf('@'), masked = String(w.email).slice(0, 1) + '***' + String(w.email).slice(at);
    return reply({ sent: true, to: masked });
  }

  // ---- A manager withdraws a team: the team is removed, then the committee, the treasurer and the manager are told
  if (body.action === 'withdraw') {
    if (!UUID.test(String(body.token ?? '')) || !Number.isInteger(Number(body.team_id))) return reply({ error: 'Entry not found.' }, 400);
    if (!UUID.test(String(body.code ?? ''))) return reply({ error: 'That confirmation link is not valid. Please ask to withdraw again from your entry page.' }, 400);
    const { data: w, error } = await db.rpc('withdraw_team_confirmed', { p_token: body.token, p_team_id: Number(body.team_id), p_code: body.code });
    if (error) return reply({ error: error.code === 'P0001' ? error.message : 'Sorry, the team could not be withdrawn. Please email the committee.' }, 400);
    const refund = Number(w.refund_pence ?? 0), paid = Number(w.paid_pence ?? 0), pct = Number(w.percent ?? 0);
    // A card payment is refunded to the same card through Stripe. Anything else (or a refund Stripe turns down) is passed to the treasurer instead.
    let refunded = false;
    const sk = Deno.env.get('STRIPE_SECRET_KEY');
    if (refund > 0 && sk && w.payment_source === 'stripe' && w.stripe_payment_intent) {
      try {
        const rf = new URLSearchParams({ payment_intent: String(w.stripe_payment_intent), amount: String(refund), reason: 'requested_by_customer' });
        rf.set('metadata[team_id]', String(w.team_id)); rf.set('metadata[entry_token]', String(body.token));
        const r = await fetch('https://api.stripe.com/v1/refunds', { method: 'POST', headers: { Authorization: `Bearer ${sk}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `lyfc-withdraw-${w.team_id}` }, body: rf });
        const j = await r.json();
        if (r.ok && j.id && j.status !== 'failed' && j.status !== 'canceled') {
          refunded = true;
          await db.from('team_private').update({ refund_status: 'paid', payment_status: 'refunded', stripe_refund_id: j.id }).eq('team_id', Number(w.team_id));
        } else console.error('card refund failed', j?.error?.message ?? j?.status);
      } catch (e) { console.error('card refund failed', (e as Error).message); }
    }
    const sum = refund ? `${money(refund)} (${pct === 100 ? 'the full' : 'half of the'} ${money(paid)} paid${pct === 100 ? '' : `, which is ${money(Math.round(paid * pct / 100))}`}, less the £1 transaction fee)` : '';
    const why = paid === 0 ? 'Nothing had been paid for this team, so there is no refund.' : refund ? `Refund due: ${sum}.` : `No refund is due under the refund policy: the team paid ${money(paid)}, and the refund period ended on ${w.refund_half_until ? day(w.refund_half_until) : 'the published date'}.`;
    const facts = [`<strong>Team:</strong> ${esc(w.team)}${esc(agTail(w.team, w.age_group))} (${esc(when(w))})`, `<strong>Manager:</strong> ${esc(w.manager_name)}, <a href="mailto:${esc(w.email)}">${esc(w.email)}</a>, ${esc(w.mobile)}`,
      `<strong>Withdrawn:</strong> ${esc(new Date().toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'full', timeStyle: 'short' }))}`,
      `<strong>Paid:</strong> ${paid ? `${esc(money(paid))} by ${esc(w.payment_source === 'stripe' ? 'card through Stripe' : (w.payment_source ?? 'unknown'))}${w.paid_at ? ' on ' + esc(day(String(w.paid_at).slice(0, 10))) : ''}` : 'nothing'}`,
      ...(w.reason ? [`<strong>Reason given:</strong> ${esc(w.reason)}`] : [])];
    const factsText = [`Team: ${w.team}${agTail(w.team, w.age_group)} (${when(w)})`, `Manager: ${w.manager_name}, ${w.email}, ${w.mobile}`, `Paid: ${paid ? money(paid) : 'nothing'}`, ...(w.reason ? [`Reason given: ${w.reason}`] : [])];
    const msgs: { to: string; subject: string; html: string; text: string }[] = [];
    // the committee
    msgs.push({ to: REPLY_TO, subject: `Withdrawn: ${w.team}${agTail(w.team, w.age_group)}`,
      html: layout('A team has withdrawn', `<p>${esc(w.manager_name)} has withdrawn this team from the ${esc(w.tournament)} using their entry page. The place has been released.</p>${list(facts)}
        <p><strong>${esc(refunded ? `Refunded ${sum} to the card they paid with, through Stripe. There is nothing for anyone to do.` : why)}</strong>${refund && !refunded ? (w.refund_email ? ` It could not be refunded to a card automatically, so ${esc(w.refund_email)} has been asked to pay it by bank transfer.` : ' It could not be refunded to a card automatically and no refund contact is set in Settings, so it needs paying by hand.') : ''}</p>
        ${w.in_fixtures ? '<p><strong>This team was already in a group.</strong> Its fixtures are still in place, so the group and fixtures need redoing, or its games marking as not played.</p>' : ''}
        ${w.status === 'waiting_list' ? '' : '<p>If there is a waiting list for this age group, the place is offered automatically to the next team in line, who have 24 hours to pay.</p>'}`, FOOT),
      text: [`${w.manager_name} has withdrawn this team from the ${w.tournament}. The place has been released.`, '', ...factsText, '', refunded ? `Refunded ${sum} to the card they paid with, through Stripe.` : why, w.in_fixtures ? 'This team was already in a group, so the fixtures need attention.' : ''].join('\n') });
    // the person who pays refunds
    if (refund && !refunded && w.refund_email) msgs.push({ to: String(w.refund_email), subject: `Refund to pay: ${money(refund)} to ${w.manager_name} (${w.team})`,
      html: layout(`Please refund ${money(refund)}`, `<p>Hello,</p><p>A team has withdrawn from the ${esc(w.tournament)} and is due a refund under the refund policy. Please could you pay it by bank transfer.</p>
        <p style="font-size:18px;"><strong>Amount to refund: ${esc(money(refund))}</strong></p>
        <p>That is ${pct === 100 ? 'the full' : '50% of the'} ${esc(money(paid))} they paid${pct === 100 ? '' : ` (${esc(money(Math.round(paid * pct / 100)))})`}, less the £1 transaction fee.</p>${list(facts)}
        <p>We do not hold their bank details. Please contact ${esc(firstName(w.manager_name))} on the email or mobile above to get them. We have told them to expect to hear from you, and that refunds are paid within 14 business days.</p>
        <p>Once it is paid, please let the committee know so the entry can be marked as refunded.</p><p>Thank you,<br>Launton Youth FC Tournament</p>`, FOOT),
      text: [`A team has withdrawn from the ${w.tournament} and is due a refund. Please pay it by bank transfer.`, '', `Amount to refund: ${money(refund)} (${pct}% of ${money(paid)}, less the £1 transaction fee)`, '', ...factsText, '',
        `We do not hold their bank details. Please contact ${firstName(w.manager_name)} to get them. Refunds are paid within 14 business days.`, 'Once it is paid, please let the committee know so the entry can be marked as refunded.'].join('\n') });
    // the manager
    if (w.email) msgs.push({ to: String(w.email), subject: `${w.team} has been withdrawn from the Launton tournament`,
      html: layout('Your team has been withdrawn', `<p>Hi ${esc(firstName(w.manager_name))},</p><p>We have withdrawn <strong>${esc(w.team)}</strong>${esc(agParen(w.team, w.age_group))} from the ${esc(w.tournament)}, as you asked. Your place has been released.</p>
        <p>${refunded ? `<strong>Your refund is ${esc(sum)}.</strong> It has been sent back to the card you paid with. It usually shows on your statement within 5 to 10 working days.` : refund ? `<strong>Your refund is ${esc(sum)}.</strong> It will be paid by bank transfer within 14 business days. Our treasurer will contact you for your bank details, so please do not send them by replying to this email.` : esc(why)}</p>
        <p>The refund policy is on the <a href="${SITE}#/refunds">website</a>. If this was a mistake, reply to this email as soon as you can.</p><p>Launton Youth FC</p>`, FOOT),
      text: [`Hi ${firstName(w.manager_name)},`, '', `We have withdrawn ${w.team}${agParen(w.team, w.age_group)} from the ${w.tournament}, as you asked. Your place has been released.`, '',
        refunded ? `Your refund is ${sum}. It has been sent back to the card you paid with and usually shows within 5 to 10 working days.` : refund ? `Your refund is ${sum}. It will be paid by bank transfer within 14 business days. Our treasurer will contact you for your bank details.` : why, '', `Refund policy: ${SITE}#/refunds`, 'If this was a mistake, reply to this email as soon as you can.', '', 'Launton Youth FC'].join('\n') });
    const out = await send(msgs);
    await db.from('email_log').insert({ tournament_id: Number(w.tournament_id), kind: 'withdrawal', subject: `Withdrawn: ${w.team}${agTail(w.team, w.age_group)}`, audience: 'Committee, treasurer and manager', recipients: out.sent, failed: out.failed, sent_by: 'website' });
    return reply({ withdrawn: true, refund_pence: refund, refunded_to_card: refunded, emails_sent: out.sent, emails_failed: out.failed });
  }

  // ---- A message from the organisers to managers: signed-in admins only
  if (body.action === 'broadcast') {
    const asUser = createClient(Deno.env.get('SUPABASE_URL')!, req.headers.get('apikey') ?? '', { global: { headers: { Authorization: `Bearer ${bearer}` } } });
    const { data: isAdmin } = await asUser.rpc('is_admin');
    if (isAdmin !== true) return reply({ error: 'Please sign in to the admin area again.' }, 403);
    const { data: me } = await asUser.auth.getUser();
    const subject = String(body.subject ?? '').trim(), message = String(body.message ?? '').trim();
    if (subject.length < 3 || subject.length > 150) return reply({ error: 'Please give the email a subject.' }, 400);
    if (message.length < 10 || message.length > 5000) return reply({ error: 'Please write the message (up to 5,000 characters).' }, 400);
    const paras = message.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
    const html = layout(subject, `${paras}<p>Launton Youth FC</p>`, `You are receiving this because you entered a team in the Launton Youth FC tournament. ${FOOT}`);
    const text = `${message}\n\nLaunton Youth FC\n\nYou are receiving this because you entered a team in the Launton Youth FC tournament.`;
    if (body.test) {
      if (!me?.user?.email) return reply({ error: 'Could not find your own email address.' }, 400);
      const out = await send([{ to: me.user.email, subject: `[Test] ${subject}`, html, text }]);
      return reply(out.sent ? { sent: 1, test: true, to: me.user.email } : { error: out.error }, out.sent ? 200 : 502);
    }
    const { data: rows, error } = await db.from('team_private').select('team_id, email, team:teams!inner(status, age_group:age_groups!inner(id, tournament_id, match_date, session))');
    if (error) return reply({ error: 'Could not read the entries.' }, 500);
    const scope = String(body.scope ?? 'all'), statuses = body.include_pending ? ['confirmed', 'pending'] : ['confirmed'];
    const withSheet = new Set<number>();
    if (scope === 'nosheet') { const { data: pl } = await db.from('team_players').select('team_id'); (pl ?? []).forEach((x: any) => withSheet.add(x.team_id)); }
    const emails = [...new Set((rows ?? []).filter((r: any) => r.team?.age_group?.tournament_id === Number(body.tournament_id) && statuses.includes(r.team.status)
      && (scope === 'all' || (scope === 'nosheet' && !withSheet.has(r.team_id)) || scope === `${r.team.age_group.match_date}|${r.team.age_group.session}` || scope === `ag:${r.team.age_group.id}`))
      .map((r: any) => String(r.email ?? '').trim().toLowerCase()).filter((e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
    if (!emails.length) return reply({ error: 'Nobody matches that choice.' }, 400);
    const out = await send(emails.map((to) => ({ to, subject, html, text })));
    await db.from('email_log').insert({ tournament_id: Number(body.tournament_id), kind: 'broadcast', subject, audience: String(body.audience_label ?? scope).slice(0, 120), recipients: out.sent, failed: out.failed, sent_by: me?.user?.email ?? null });
    return reply({ sent: out.sent, failed: out.failed, error: out.error || undefined }, out.sent ? 200 : 502);
  }
  return reply({ error: 'Unknown request.' }, 400);
});
