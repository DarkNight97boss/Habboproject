import { Hono } from 'hono';
import { z } from 'zod';
import { dbExecute, dbQuery } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../security/password.js';
import { invalidateProfile } from './profile.js';

const me = new Hono();

me.use('*', requireAuth);

// =================================================================
// GET /me/notifications — counters per badge user-menu real-time
// =================================================================
// Cheap polling endpoint (chiamato ogni 15s dal frontend). Conta:
//   - messaggi privati ricevuti offline (Arcturus messenger_offline)
//   - richieste amicizia pending (messenger_friendrequests user_to_id=me)
// La somma è il badge red-dot sul user-menu.

me.get('/notifications', async c =>
{
    const user = c.var.user!;
    const userId = Number(user.sub);

    const rows = await dbQuery<{ unread_messages: number; friend_requests: number }>(
        `SELECT
            (SELECT COUNT(*) FROM messenger_offline WHERE user_id = ?) AS unread_messages,
            (SELECT COUNT(*) FROM messenger_friendrequests WHERE user_to_id = ?) AS friend_requests`,
        [userId, userId]
    );

    const r = rows[0] ?? { unread_messages: 0, friend_requests: 0 };
    return c.json({
        unreadMessages: r.unread_messages,
        friendRequests: r.friend_requests,
        total: r.unread_messages + r.friend_requests
    });
});

me.get('/', async c =>
{
    const user = c.var.user!;
    const rows = await dbQuery<{
        id: number; username: string; mail: string; motto: string;
        look: string; gender: string; credits: number; rank: number;
        last_online: number; account_created: number;
    }>(
        'SELECT id, username, mail, motto, look, gender, credits, rank, last_online, account_created FROM users WHERE id = ? LIMIT 1',
        [Number(user.sub)]
    );
    const u = rows[0];
    if(!u) return c.json({ error: 'not_found' }, 404);
    return c.json(u);
});

// =================================================================
// PATCH /me/email — cambio email
// =================================================================
me.patch('/email', async c =>
{
    const user = c.var.user!;
    const body = await c.req.json().catch(() => null);
    // Accetta sia `email` che `newEmail` (nome usato dal frontend settings).
    const parsed = z.object({
        email: z.string().email().max(500).optional(),
        newEmail: z.string().email().max(500).optional(),
        currentPassword: z.string().min(1).max(256)
    }).refine(d => Boolean(d.email ?? d.newEmail), { message: 'email richiesta' }).safeParse(body);
    if(!parsed.success) return c.json({ error: 'invalid_email' }, 400);
    const email = (parsed.data.email ?? parsed.data.newEmail)!;

    // Re-auth (security audit P2.5): il cambio email e' un'operazione sensibile
    // (ancora di piu' quando esistera' il recovery via mail): richiede la password
    // corrente, esattamente come /me/password. Una sessione dirottata o un CSRF
    // non devono poter riassegnare l'account a un indirizzo dell'attaccante.
    const rows = await dbQuery<{ password: string }>('SELECT password FROM users WHERE id = ? LIMIT 1', [Number(user.sub)]);
    const hash = rows[0]?.password;
    if(!hash || !(await verifyPassword(hash, parsed.data.currentPassword))) return c.json({ error: 'invalid_password' }, 403);

    await dbExecute('UPDATE users SET mail = ? WHERE id = ?', [email, Number(user.sub)]);
    return c.json({ ok: true });
});

// =================================================================
// PATCH /me/password — cambio password (con verifica della vecchia)
// =================================================================
me.patch('/password', async c =>
{
    const user = c.var.user!;
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({
        currentPassword: z.string().min(1).max(256),
        newPassword: z.string().min(6).max(72)
    }).safeParse(body);
    if(!parsed.success) return c.json({ error: 'bad_request' }, 400);

    const rows = await dbQuery<{ password: string }>(
        'SELECT password FROM users WHERE id = ? LIMIT 1',
        [Number(user.sub)]
    );
    if(rows.length === 0) return c.json({ error: 'not_found' }, 404);
    const ok = await verifyPassword(rows[0]!.password, parsed.data.currentPassword);
    if(!ok) return c.json({ error: 'invalid_current_password' }, 401);

    const newHash = await hashPassword(parsed.data.newPassword);
    await dbExecute('UPDATE users SET password = ? WHERE id = ?', [newHash, Number(user.sub)]);
    // Fix audit: cambio password = invalidare le altre sessioni (refresh token).
    await dbExecute('UPDATE cms_v3_refresh_tokens SET revoked_at = UNIX_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [Number(user.sub)]);
    return c.json({ ok: true });
});

// =================================================================
// PATCH /me/motto — cambio motto
// =================================================================
me.patch('/motto', async c =>
{
    const user = c.var.user!;
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ motto: z.string().max(127) }).safeParse(body);
    if(!parsed.success) return c.json({ error: 'invalid_motto' }, 400);
    await dbExecute('UPDATE users SET motto = ? WHERE id = ?', [parsed.data.motto, Number(user.sub)]);
    return c.json({ ok: true });
});

// =================================================================
// GET /me/privacy — stato attuale dei flag (Fix audit: il form partiva da false
// e sovrascriveva le preferenze salvate).
me.get('/privacy', async c =>
{
    const user = c.var.user;
    if(!user) return c.json({ error: 'unauthorized' }, 401);
    const row = (await dbQuery<{ hidden: number; cms_currency_private: number }>(
        'SELECT hidden, cms_currency_private FROM users WHERE id = ? LIMIT 1', [Number(user.sub)]))[0];
    return c.json({ profileHidden: row?.hidden === 1, currencyPrivate: row?.cms_currency_private === 1 });
});

// PATCH /me/privacy — visibilità profilo (cms_currency_private)
// =================================================================
me.patch('/privacy', async c =>
{
    const user = c.var.user!;
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({
        profileHidden: z.boolean().optional(),
        currencyPrivate: z.boolean().optional()
    }).safeParse(body);
    if(!parsed.success) return c.json({ error: 'bad_request' }, 400);

    const updates: string[] = [];
    const params: unknown[] = [];
    if(parsed.data.profileHidden !== undefined)
    {
        updates.push('hidden = ?');
        params.push(parsed.data.profileHidden ? 1 : 0);
    }
    if(parsed.data.currencyPrivate !== undefined)
    {
        updates.push('cms_currency_private = ?');
        params.push(parsed.data.currencyPrivate ? 1 : 0);
    }
    if(updates.length === 0) return c.json({ ok: true });
    params.push(Number(user.sub));
    await dbExecute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    if(parsed.data.profileHidden) invalidateProfile(user.username);
    return c.json({ ok: true });
});

export default me;
