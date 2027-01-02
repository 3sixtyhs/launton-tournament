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
  let token = '';
  try { token = String((await req.json()).token ?? ''); } catch (_) { /* handled below */ }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return reply({ error: 'Entry not found.' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey());
  const { data: rows, error } = await db.from('team_private')
    .select('team_id, email, payment_status, team:teams(id, name, status, age_group:age_groups(name, tournament_id))').eq('entry_token', token);
  if (error) return reply({ error: 'Sorry, something went wrong.' }, 500);
  const due = (rows ?? []).filter((r: any) => r.team?.status === 'pending' && r.payment_status === 'unpaid');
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

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  const session = await res.json();
  if (!res.ok || !session.url) { console.error('stripe error', session?.error?.message); return reply({ error: 'The payment page could not be opened. Please try again.' }, 502); }
  await db.from('team_private').update({ stripe_session_id: session.id }).in('team_id', due.map((r: any) => r.team_id));
  return reply({ url: session.url });
});
