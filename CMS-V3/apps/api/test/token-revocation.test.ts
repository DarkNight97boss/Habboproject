import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secrets = { JWT_SECRET: 'a'.repeat(40), REFRESH_TOKEN_SECRET: 'b'.repeat(40) };
vi.mock('../src/env.js', () => ({ env: { ...secrets, REDIS_URL: '', JWT_ISSUER: 'i', JWT_AUDIENCE: 'a', JWT_ACCESS_TTL_SECONDS: 3600, REFRESH_TOKEN_TTL_DAYS: 14 } }));
const writes = vi.hoisted(() => [] as string[]);
vi.mock('../src/db/pool.js', () => ({
    dbExecute: vi.fn(async (sql: string) => { writes.push(sql); return { affectedRows: 1 }; }),
    dbQuery: vi.fn(async (sql: string, args: unknown[] = []) =>
        sql.includes('FROM bans') ? [] : [{ id: args[0], rank: Number(args[0]) === 10 ? 10 : 1 }])
}));
const disconnect = vi.hoisted(() => vi.fn(async () => ({ ok: true, response: '' })));
vi.mock('../src/services/rcon.js', () => ({ rcon: { disconnect } }));
vi.mock('../src/security/password.js', () => ({ hashPassword: async () => 'hash', verifyPassword: vi.fn() }));

const { signAccessToken } = await import('../src/security/jwt.js');
const { populateAuth, requireAuth } = await import('../src/middleware/auth.js');
const { denylistAccessToken } = await import('../src/security/redis.js');

const app = new Hono();
app.use('*', populateAuth);
app.get('/whoami', requireAuth, c => c.text(c.var.user!.sub));
app.route('/staff', (await import('../src/routes/staff.js')).default);
const whoami = async (token: string) => (await app.request('/whoami', { headers: { authorization: `Bearer ${token}` } })).status;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(1_800_000_000_000); writes.length = 0; });
afterEach(() => { vi.useRealTimers(); });

describe('revoca dei token senza Redis', () =>
{
    it('il logout nega subito quel solo access token', async () =>
    {
        const a = await signAccessToken({ sub: '7', username: 'u', rank: 1 });
        const b = await signAccessToken({ sub: '7', username: 'u', rank: 1 });
        await denylistAccessToken(a.jti, 3600);
        expect([await whoami(a.token), await whoami(b.token)]).toEqual([401, 200]);
    });

    it('il reset da staff revoca refresh, access e sessione di gioco del bersaglio, non degli altri', async () =>
    {
        const stolen = await signAccessToken({ sub: '30', username: 'vittima', rank: 1 });
        const other = await signAccessToken({ sub: '31', username: 'altro', rank: 1 });
        const staff = await signAccessToken({ sub: '10', username: 'staff', rank: 10 });
        expect(await whoami(stolen.token)).toBe(200);

        const r = await app.request('/staff/user/30/reset-password', {
            method: 'POST',
            headers: { authorization: `Bearer ${staff.token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ newPassword: 'nuova-password' })
        });
        expect(r.status).toBe(200);
        expect(writes.some(s => s.includes('UPDATE cms_v3_refresh_tokens SET revoked_at'))).toBe(true);
        expect(disconnect).toHaveBeenCalledWith(30);
        expect([await whoami(stolen.token), await whoami(other.token), await whoami(staff.token)]).toEqual([401, 200, 200]);

        vi.setSystemTime(Date.now() + 1000);
        expect(await whoami((await signAccessToken({ sub: '30', username: 'vittima', rank: 1 })).token)).toBe(200);
    });
});
