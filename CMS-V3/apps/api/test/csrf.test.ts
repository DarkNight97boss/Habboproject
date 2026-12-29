import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/env.js', () => ({ env: { ALLOWED_ORIGINS: ['https://hotel.test'] } }));
const { csrfGuard } = await import('../src/middleware/csrf.js');

const app = new Hono();
app.use('*', csrfGuard);
app.all('*', c => c.text('ok'));
const send = async (headers: Record<string, string>, path = '/api/v2/auth/login', method = 'POST') =>
    (await app.request(`http://api.test${path}`, { method, headers })).status;
const cookie = 'cms_v3_refresh=x';

describe('csrfGuard', () =>
{
    it.each([
        ['login da sito terzo senza cookie', { origin: 'https://evil.test' }],
        ['origine opaca (iframe sandbox)', { origin: 'null' }],
        ['solo Referer estraneo', { referer: 'https://evil.test/x' }],
        ['Referer illeggibile', { referer: '::' }],
        ['origine estranea con cookie', { origin: 'https://evil.test', cookie }],
        ['cookie senza origine', { cookie }]
    ])('%s -> 403', async (_n, h) => { expect(await send(h as Record<string, string>)).toBe(403); });

    it.each([
        ['stessa origine senza cookie', { origin: 'https://hotel.test' }],
        ['stessa origine con cookie', { origin: 'https://hotel.test', cookie }],
        ['Referer valido con cookie', { referer: 'https://hotel.test/login', cookie }],
        ['client non-browser', {}],
        ['Bearer da app', { authorization: 'Bearer x' }]
    ])('%s -> 200', async (_n, h) => { expect(await send(h as Record<string, string>)).toBe(200); });

    it('GET e webhook firmato restano esenti', async () =>
    {
        expect(await send({ origin: 'https://evil.test', cookie }, '/api/v2/me', 'GET')).toBe(200);
        expect(await send({ origin: 'https://evil.test' }, '/api/v2/shop/webhook')).toBe(200);
    });
});
