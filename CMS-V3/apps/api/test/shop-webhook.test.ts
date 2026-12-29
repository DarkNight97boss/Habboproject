import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({
    order: { steps: '', delivered: false, log: '' },
    item: null as null | Record<string, unknown>,
    owned: false,
    calls: [] as string[],
    fail: new Map<string, string>(),
    alerts: [] as string[]
}));
vi.mock('../src/env.js', () => ({ env: { ALLOWED_ORIGINS: [], REDIS_URL: '' } }));
vi.mock('../src/middleware/auth.js', () => ({ requireAuth: vi.fn() }));
vi.mock('../src/services/stripe.js', () => ({
    getStripe: async () => ({ webhooks: { constructEvent: (b: string) => JSON.parse(b) } }),
    getStripeWebhookSecret: () => 's', getStripePublishableKey: () => '', isStripeConfigured: () => true
}));
vi.mock('../src/services/activity.js', () => ({ emitActivity: async (e: { payload: { reason: string } }) => { st.alerts.push(e.payload.reason); } }));
vi.mock('../src/db/pool.js', () => ({
    dbExecute: vi.fn(async (sql: string, a: unknown[]) =>
    {
        if(sql.includes('delivery_lock = UNIX_TIMESTAMP()')) return { affectedRows: st.order.delivered ? 0 : 1 };
        if(sql.includes('SET delivery_steps')) st.order.steps = String(a[0]);
        if(sql.includes('delivered_at = NOW()')) st.order.delivered = true;
        if(sql.includes('delivery_log')) st.order.log = String(a[0]);
        return { affectedRows: 1 };
    }),
    dbQuery: vi.fn(async (sql: string) =>
    {
        if(sql.includes('users_badges')) return st.owned ? [{ 1: 1 }] : [];
        if(sql.includes('delivery_steps')) return [{ delivery_steps: st.order.steps }];
        return st.item ? [st.item] : [];
    })
}));
vi.mock('../src/services/rcon.js', () => ({
    rcon: new Proxy({}, { get: (_t, n: string) => async () =>
    {
        st.calls.push(n);
        const e = st.fail.get(n);
        return e ? { ok: false, response: '', errorMessage: e } : { ok: true, response: 'OK' };
    } })
}));

const shop = (await import('../src/routes/shop.js')).default;
const deliver = async () => (await shop.request('/webhook', {
    method: 'POST', headers: { 'stripe-signature': 'x' },
    body: JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs', payment_status: 'paid', metadata: { user_id: '7', item_id: '1' } } } })
})).status;

beforeEach(() =>
{
    st.order = { steps: '', delivered: false, log: '' };
    st.item = { credits_amount: 5000, diamonds_amount: 300, name: 'Pro', badge_code: 'PRO', category: 'subscription' };
    st.owned = false; st.calls.length = 0; st.alerts.length = 0; st.fail.clear();
});

describe('webhook Stripe', () =>
{
    it('un passo fallito fa ritentare solo quel passo e i successivi non ancora riusciti', async () =>
    {
        st.fail.set('giveBadge', 'rcon_error: ECONNREFUSED');
        expect([await deliver(), await deliver(), await deliver()]).toEqual([500, 500, 500]);
        st.fail.clear();
        expect(await deliver()).toBe(200);
        expect(await deliver()).toBe(200);
        const count = (n: string) => st.calls.filter(x => x === n).length;
        expect([count('giveCredits'), count('giveDiamonds'), count('modifySubscription'), count('giveBadge')]).toEqual([1, 1, 1, 4]);
        expect(st.order.delivered).toBe(true);
    });

    it('badge già posseduto: ordine consegnato al primo colpo', async () =>
    {
        st.owned = true;
        expect(await deliver()).toBe(200);
        expect(st.calls).toEqual(['giveCredits', 'giveDiamonds', 'modifySubscription']);
        expect(st.order.delivered).toBe(true);
    });

    it('timeout: esito ignoto, niente secondo accredito e staff avvisato', async () =>
    {
        st.fail.set('giveCredits', 'rcon_timeout').set('giveDiamonds', 'rcon_error: ECONNREFUSED');
        expect(await deliver()).toBe(500);
        st.fail.clear();
        expect(await deliver()).toBe(200);
        expect(st.calls.filter(x => x === 'giveCredits')).toHaveLength(1);
        expect(st.alerts).toEqual(['unknown_outcome:credits']);
        expect(st.order.log).toContain('VERIFICARE +5000 crediti');
    });

    it('articolo inesistente: 200 senza retry, staff avvisato, non marcato consegnato', async () =>
    {
        st.item = null;
        expect(await deliver()).toBe(200);
        expect(st.alerts).toEqual(['undeliverable_order']);
        expect(st.order.delivered).toBe(false);
    });
});
