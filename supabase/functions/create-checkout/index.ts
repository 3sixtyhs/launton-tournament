// Starts a Stripe Checkout payment for one entry. The amount is worked out here from the database, never taken from the browser.
// Secrets needed (Supabase > Edge Functions > Secrets): STRIPE_SECRET_KEY. Optional: SITE_URL.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Where to send people back to after paying: the address they came from if it is one of ours, otherwise the main one
const SITES: Record<string, string> = { 'https://tournament.launtonfc.co.uk': 'https://tournament.launtonfc.co.uk/', 'https://3sixtyhs.github.io': 'https://3sixtyhs.github.io/launton-tournament/' };
const DEFAULT_SITE = (Deno.env.get('SITE_URL') ?? 'https://tournament.launtonfc.co.uk/').replace(/\/?$/, '/');
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// The server-side key: the long-standing variable if present, otherwise the first of the newer secret keys
function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'); if (legacy) return legacy;
  try { const v = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? 'null');
    if (v && typeof v === 'object') { const first: any = Array.isArray(v) ? v[0] : Object.values(v)[0]; return typeof first === 'string' ? first : (first?.api_key ?? first?.key ?? ''); } } catch (_) { /* fall through */ }
  return '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const SITE = SITES[req.headers.get('origin') ?? ''] ?? DEFAULT_SITE;
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) return reply({ error: 'Card payment is not set up yet.' }, 503);
  let token = '', sponsorToken = '';
  try { const b = await req.json(); token = String(b.token ?? ''); sponsorToken = String(b.sponsor_token ?? ''); } catch (_) { /* handled below */ }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey());
  // The payment page closes after 31 minutes; the place is reserved a little longer so a payment can never arrive for a released place
  const expiresAt = Math.floor(Date.now() / 1000) + 31 * 60, holdUntil = new Date(Date.now() + 45 * 60000).toISOString();
  const openCheckout = async (form: URLSearchParams) => {
    form.set('expires_at', String(expiresAt));
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    const session = await res.json();
    if (!res.ok || !session.url) { console.error('stripe error', session?.error?.message); return null; }
    return session;
  };

  // ---- A sponsor paying for a pitch or age group. Stripe makes a paid invoice and emails it to them.
  if (sponsorToken) {
    if (!UUID.test(sponsorToken)) return reply({ error: 'Sponsorship not found.' }, 400);
    const { data: sp } = await db.from('sponsor_private')
      .select('sponsor_id, email, payment_status, sponsor:sponsors(id, name, kind, status, tournament_id, pitch:pitches(name), age_group:age_groups(name))').eq('pay_token', sponsorToken).maybeSingle();
    const spo: any = sp?.sponsor;
    if (!sp || !spo) return reply({ error: 'That reservation has run out. Please choose your sponsorship again.' }, 404);
    if (sp.payment_status !== 'unpaid') return reply({ error: 'This sponsorship has already been paid for.' }, 400);
    const { data: tour } = await db.from('tournaments').select('name, pitch_sponsor_pence, age_group_sponsor_pence').eq('id', spo.tournament_id).single();
    const price = spo.kind === 'pitch' ? tour?.pitch_sponsor_pence : spo.kind === 'age_group' ? tour?.age_group_sponsor_pence : 0;
    if (!price || price <= 0) return reply({ error: 'This sponsorship cannot be bought online. Please email the committee.' }, 400);
    const what = `${spo.kind === 'pitch' ? spo.pitch?.name : spo.age_group?.name} sponsorship`, tname = tour?.name ?? 'Launton Youth FC Tournament';
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('allowed_payment_method_types[0]', 'card');
    form.set('success_url', `${SITE}?sponsor=${sponsorToken}&paid=1#/sponsors`);
    form.set('cancel_url', `${SITE}?sponsor=${sponsorToken}#/sponsors`);
    form.set('client_reference_id', sponsorToken);
    form.set('metadata[sponsor_token]', sponsorToken);
    form.set('payment_intent_data[metadata][sponsor_token]', sponsorToken);
    form.set('payment_intent_data[description]', `${what}, ${tname}`);
    form.set('billing_address_collection', 'required');
    form.set('customer_creation', 'always');
    if (sp.email) form.set('customer_email', sp.email);
    form.set('invoice_creation[enabled]', 'true');
    form.set('invoice_creation[invoice_data][description]', `${what}, ${tname}`);
    form.set('invoice_creation[invoice_data][footer]', 'Launton Youth FC. Thank you for supporting grassroots football in Launton. Questions: committee@launtonfc.co.uk');
    form.set('invoice_creation[invoice_data][custom_fields][0][name]', 'Business');
    form.set('invoice_creation[invoice_data][custom_fields][0][value]', String(spo.name ?? '').slice(0, 140));
    form.set('invoice_creation[invoice_data][metadata][sponsor_token]', sponsorToken);
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', 'gbp');
    form.set('line_items[0][price_data][unit_amount]', String(price));
    form.set('line_items[0][price_data][product_data][name]', what);
    form.set('line_items[0][price_data][product_data][description]', `${tname}, sponsor: ${String(spo.name ?? '').slice(0, 80)}`);
    const session = await openCheckout(form);
    if (!session) return reply({ error: 'The payment page could not be opened. Please try again.' }, 502);
    await db.from('sponsor_private').update({ stripe_session_id: session.id, hold_expires_at: holdUntil }).eq('sponsor_id', sp.sponsor_id).eq('payment_status', 'unpaid');
    return reply({ url: session.url });
  }

  if (!UUID.test(token)) return reply({ error: 'Entry not found.' }, 400);
  const { data: rows, error } = await db.from('team_private')
    .select('team_id, email, payment_status, team:teams(id, name, status, age_group:age_groups(name, tournament_id))').eq('entry_token', token);
  if (error) return reply({ error: 'Sorry, something went wrong.' }, 500);
  const due = (rows ?? []).filter((r: any) => r.team?.status === 'pending' && r.payment_status === 'unpaid');
  if (!(rows ?? []).length) return reply({ error: 'This entry was not paid in time, so the place was released. Please enter again.' }, 404);
  if (!due.length) return reply({ error: 'There is nothing to pay on this entry.' }, 400);
  const tournamentId = (due[0] as any).team.age_group.tournament_id;
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: fee }, { data: tour }] = await Promise.all([
    db.from('fee_tiers').select('price_pence, label').eq('tournament_id', tournamentId).gte('valid_until', today).order('valid_until').limit(1).maybeSingle(),
    db.from('tournaments').select('name, year').eq('id', tournamentId).single()]);
  if (!fee) return reply({ error: 'Entries have closed, so this can no longer be paid online.' }, 400);

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  // cards only, which is also what Apple Pay and Google Pay use; no buy-now-pay-later or other wallets
  form.set('allowed_payment_method_types[0]', 'card');
  form.set('success_url', `${SITE}?entry=${token}&paid=1#/entry`);
  form.set('cancel_url', `${SITE}?entry=${token}#/entry`);
  form.set('client_reference_id', token);
  form.set('metadata[entry_token]', token);
  form.set('payment_intent_data[metadata][entry_token]', token);
  form.set('payment_intent_data[description]', `${tour?.name ?? 'Launton Youth FC Tournament'} entry`);
  const email = (due[0] as any).email;
  if (email) { form.set('customer_email', email); form.set('payment_intent_data[receipt_email]', email); }
  due.forEach((r: any, i: number) => {
    form.set(`line_items[${i}][quantity]`, '1');
    form.set(`line_items[${i}][price_data][currency]`, 'gbp');
    form.set(`line_items[${i}][price_data][unit_amount]`, String(fee.price_pence));
    form.set(`line_items[${i}][price_data][product_data][name]`, `${r.team.name}, ${r.team.age_group.name}`);
    form.set(`line_items[${i}][price_data][product_data][description]`, `Team entry, ${tour?.name ?? 'tournament'}`);
  });
  form.set('metadata[team_ids]', due.map((r: any) => r.team_id).join(','));
  form.set('metadata[fee_pence]', String(fee.price_pence));

  const session = await openCheckout(form);
  if (!session) return reply({ error: 'The payment page could not be opened. Please try again.' }, 502);
  const ids = due.map((r: any) => r.team_id);
  await db.from('team_private').update({ stripe_session_id: session.id }).in('team_id', ids);
  // keep the reservation alive while the payment page is open (entries added by the organisers have no time limit)
  // (only ever made later, so a 24-hour waiting-list offer is not cut short)
  await db.from('team_private').update({ hold_expires_at: holdUntil }).in('team_id', ids).not('hold_expires_at', 'is', null).lt('hold_expires_at', holdUntil);
  return reply({ url: session.url });
});
