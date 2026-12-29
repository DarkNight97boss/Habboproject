import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ writes: [] as string[], muteBy: null as number | null }));
const calls = vi.hoisted(() => [] as string[]);
const users = [
    { id: 10, username: 'Mod5', rank: 5 }, { id: 11, username: 'Pari5', rank: 5 },
    { id: 20, username: 'Admin20', rank: 20 }, { id: 30, username: 'Player1', rank: 1 }
];

vi.mock('../src/env.js', () => ({ env: { REDIS_URL: '' } }));
vi.mock('../src/db/pool.js', () => ({
    dbExecute: vi.fn(async (sql: string) =>
    {
        if(!sql.includes('cms_v3_audit_log')) db.writes.push(sql);
        return { affectedRows: 1 };
    }),
    dbQuery: vi.fn(async (sql: string, args: unknown[] = []) =>
    {
        if(sql.includes('AS crank')) return db.muteBy === null ? [] : [{ crank: users.find(u => u.id === db.muteBy)?.rank ?? null }];
        if(sql.includes('FROM bans')) return [];
        return users.filter(u => sql.includes('username = ?') ? u.username === args[0] : u.id === Number(args[0]));
    })
}));
vi.mock('../src/services/rcon.js', () => ({
    rcon: new Proxy({}, { get: (_t, name) => async (id: number) => { calls.push(`${String(name)}:${id}`); return { ok: true }; } })
}));

const actions = (username: string, id: number): [string, string, string, unknown?][] => [
    ['POST', '/staff/alert', 'alertUser', { username, message: 'x' }],
    ['POST', '/staff/credits', 'giveCredits', { username, amount: -1_000_000 }],
    ['POST', '/staff/duckets', 'giveDuckets', { username, amount: -1 }],
    ['POST', '/staff/diamonds', 'giveDiamonds', { username, amount: -1 }],
    ['POST', '/staff/badge', 'giveBadge', { username, badge: 'X' }],
    ['POST', '/staff/disconnect', 'disconnect', { username }],
    ['POST', '/staff/mute', 'muteUser', { username, minutes: 5 }],
    ['POST', `/staff/user/${id}/strike`, 'cms_v3_strikes', { reason: 'x' }],
    ['DELETE', `/moderation/shadow-mutes/${id}`, 'cms_v3_shadow_mutes']
];

let app: Hono;
const send = async (method: string, path: string, body?: unknown) =>
    await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });

beforeEach(async () =>
{
    db.writes.length = 0; calls.length = 0; db.muteBy = null;
    app = new Hono();
    app.use('*', async (c, next) => { c.set('user' as never, { sub: '10', username: 'Mod5', rank: 5 } as never); await next(); });
    app.route('/staff', (await import('../src/routes/staff.js')).default);
    app.route('/moderation', (await import('../src/routes/moderation.js')).default);
});

describe('tetto di grado staff (attore rank 5)', () =>
{
    for(const [name, id] of [['Admin20', 20], ['Pari5', 11]] as const)
        it.each(actions(name, id))(`%s %s su ${name} -> 403 senza effetti`, async (method, path, _effect, body) =>
        {
            const r = await send(method, path, body);
            expect(r.status).toBe(403);
            expect(await r.json()).toEqual({ error: 'target_rank_too_high' });
            expect(calls).toEqual([]);
            expect(db.writes).toEqual([]);
        });

    it.each(actions('Player1', 30))('%s %s su un giocatore -> 200', async (method, path, effect, body) =>
    {
        expect((await send(method, path, body)).status).toBe(200);
        expect([...calls, ...db.writes].join()).toContain(effect);
    });

    it('su sé stessi: RCON sì, strike e rimozione della propria shadow-mute no', async () =>
    {
        const res = await Promise.all(actions('Mod5', 10).map(([m, p, , b]) => send(m, p, b)));
        expect(res.map(r => r.status)).toEqual([200, 200, 200, 200, 200, 200, 200, 403, 403]);
    });

    it('una shadow-mute messa da un superiore non si toglie né si sovrascrive', async () =>
    {
        db.muteBy = 20;
        const res = [
            await send('DELETE', '/moderation/shadow-mutes/30'),
            await send('PUT', '/moderation/shadow-mutes/30', { minutes: 1 }),
            await send('POST', '/moderation/shadow-mutes', { username: 'Player1', minutes: 1 })
        ];
        expect(res.map(r => r.status)).toEqual([403, 403, 403]);
        expect(db.writes).toEqual([]);
        db.muteBy = 11;
        expect((await send('DELETE', '/moderation/shadow-mutes/30')).status).toBe(200);
    });

    it('utente inesistente -> 404', async () =>
    {
        expect((await send('POST', '/staff/credits', { username: 'boh', amount: 1 })).status).toBe(404);
        expect((await send('POST', '/staff/user/999/strike', { reason: 'x' })).status).toBe(404);
    });
});
