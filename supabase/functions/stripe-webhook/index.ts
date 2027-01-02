// Stripe tells us here when a payment has gone through. Teams are only marked paid after the message is proved to come from Stripe.
// Secrets needed (Supabase > Edge Functions > Secrets): STRIPE_WEBHOOK_SECRET.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

async function verified(body: string, header: string | null, secret: string) {
  if (!header) return false;
  let t = ''; const sigs: string[] = [];
  for (const part of header.split(',')) { const i = part.indexOf('='); if (i < 0) continue; const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim(); if (k === 't') t = v; else if (k === 'v1') sigs.push(v); }
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
  return sigs.some((s) => same(s, want));
}

// The server-side key: the long-standing variable if present, otherwise the first of the newer secret keys
function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'); if (legacy) return legacy;
  try { const v = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? 'null');
    if (v && typeof v === 'object') { const first: any = Array.isArray(v) ? v[0] : Object.values(v)[0]; return typeof first === 'string' ? first : (first?.api_key ?? first?.key ?? ''); } } catch (_) { /* fall through */ }
  return '';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!secret) return new Response('Not configured', { status: 503 });
  const body = await req.text();
  if (!(await verified(body, req.headers.get('stripe-signature'), secret))) return new Response('Bad signature', { status: 400 });
  const event = JSON.parse(body);
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') return new Response('ignored', { status: 200 });
  const s = event.data.object;
  if (s.payment_status !== 'paid') return new Response('not paid yet', { status: 200 });
  const token = s.metadata?.entry_token;
  const ids = String(s.metadata?.team_ids ?? '').split(',').map(Number).filter(Boolean);
  if (!token || !ids.length) return new Response('no entry reference', { status: 200 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey());
  const each = Math.round((s.amount_total ?? 0) / ids.length);
  // only the teams this payment was for, and only if they belong to this entry and are still unpaid
  const { data: paid, error } = await db.from('team_private')
    .update({ payment_status: 'paid', payment_source: 'stripe', amount_paid_pence: each, paid_at: new Date().toISOString(), stripe_session_id: s.id, stripe_payment_intent: typeof s.payment_intent === 'string' ? s.payment_intent : null })
    .eq('entry_token', token).in('team_id', ids).eq('payment_status', 'unpaid').select('team_id');
  if (error) { console.error('update failed', error.message); return new Response('database error', { status: 500 }); }
  const paidIds = (paid ?? []).map((r: any) => r.team_id);
  if (paidIds.length) {
    const { error: e2 } = await db.from('teams').update({ status: 'confirmed' }).in('id', paidIds).eq('status', 'pending');
    if (e2) { console.error('confirm failed', e2.message); return new Response('database error', { status: 500 }); }
  }
  // the confirmation email: a failure here must not make Stripe think the payment was not recorded
  if (paidIds.length) {
    try { await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/emails`, { method: 'POST', headers: { Authorization: `Bearer ${serverKey()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'paid', token }) }); }
    catch (e) { console.error('confirmation email failed', (e as Error).message); }
  }
  return new Response(JSON.stringify({ confirmed: paidIds.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
});
