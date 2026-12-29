import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.REDIS_URL = ''; });

const users: Record<string, { id: number; username: string; password: string; rank: number; mail: string }> = {
    victim: { id: 1, username: 'Victim', password: 'giusta', rank: 1, mail: 'v@example.test' }
};
const verify = vi.hoisted(() => vi.fn());

vi.mock('../src/env.js', () => ({ env: new Proxy({ REDIS_URL: '', RATE_LIMIT_LOGIN_PER_MIN: 5, COOKIE_SAMESITE: 'lax', JWT_ACCESS_TTL_SECONDS: 900, REFRESH_TOKEN_TTL_DAYS: 7 } as Record<string, unknown>, { get: (t, k) => t[k as string] ?? '' }) }));
vi.mock('../src/db/pool.js', () => ({
    dbExecute: vi.fn(async () => ({ affectedRows: 1, insertId: 1 })),
    dbQuery: vi.fn(async (sql: string, args: unknown[] = []) =>
    {
        if(!sql.includes('FROM users WHERE username')) return [];
        // Simula la collation case-insensitive di MariaDB.
        const u = users[String(args[0]).toLowerCase()];
        return u ? [u] : [];
    })
}));
vi.mock('../src/security/password.js', () => ({
    verifyPassword: verify,
    timingSafeDummyVerify: vi.fn(async () => false),
    hashPassword: vi.fn(), isArgon2Hash: vi.fn(), isPasswordPwned: vi.fn()
}));
vi.mock('../src/security/jwt.js', () => ({
    signAccessToken: vi.fn(async () => ({ token: 'a', exp: 0, jti: 'a' })),
    signRefreshToken: vi.fn(async () => ({ token: 'r', exp: 0, jti: 'r' })),
    verifyAccessToken: vi.fn(), verifyRefreshToken: vi.fn()
}));

let app: Hono;
let n = 0;
const login = async (username: string, password: string, ip = `198.51.${(++n) >> 8}.${n & 255}`) =>
    (await app.request('/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ username, password })
    })).status;

beforeEach(async () =>
{
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.resetModules();
    verify.mockReset().mockImplementation(async (hash: string, plain: string) => hash === plain);
    app = new Hono().route('/', (await import('../src/routes/auth.js')).default);
});
afterEach(() => { vi.useRealTimers(); });

describe('login senza Redis', () =>
{
    it('blocca l\'account dopo 15 fallimenti da IP sempre diversi, poi lo sblocca', async () =>
    {
        for(let i = 0; i < 15; i++) expect(await login('Victim', 'no')).toBe(401);
        expect(await login('Victim', 'giusta')).toBe(429);
        expect(await login('VICTIM', 'giusta')).toBe(429);
        expect(verify).toHaveBeenCalledTimes(15);

        vi.setSystemTime(Date.now() + 901_000);
        expect(await login('Victim', 'giusta')).toBe(200);
    });

    it('richieste parallele non superano la soglia', async () =>
    {
        verify.mockImplementation(async () => { await new Promise(r => setTimeout(r, 20)); return false; });
        const res = await Promise.all(Array.from({ length: 60 }, () => login('Victim', 'no')));
        expect(verify).toHaveBeenCalledTimes(15);
        expect(res.filter(s => s === 429)).toHaveLength(45);
    });

    it('un login riuscito azzera il conteggio', async () =>
    {
        for(let i = 0; i < 14; i++) await login('Victim', 'no');
        expect(await login('Victim', 'giusta')).toBe(200);
        for(let i = 0; i < 14; i++) expect(await login('Victim', 'no')).toBe(401);
        expect(await login('Victim', 'giusta')).toBe(200);
    });

    it('username inesistenti si comportano allo stesso modo', async () =>
    {
        for(let i = 0; i < 15; i++) expect(await login('nessuno', 'no')).toBe(401);
        expect(await login('nessuno', 'no')).toBe(429);
    });

    it('ruotare indirizzo nella stessa /64 non aggira il limite per IP', async () =>
    {
        const res: number[] = [];
        for(let i = 1; i <= 8; i++) res.push(await login(`utente${i}`, 'no', `2001:db8:1:2:${i}::5`));
        expect(res).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
    });
});
