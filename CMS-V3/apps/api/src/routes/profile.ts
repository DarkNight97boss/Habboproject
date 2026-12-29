import { Hono } from 'hono';
import { dbQuery } from '../db/pool.js';
import { makeRateLimit } from '../middleware/rate-limit.js';

const profile = new Hono();

// Cache breve del profilo pubblico (pentest DoS 2026-09-20): /profile/:username
// esegue ~13 query (incl. 6 COUNT). Cache 20s per username per assorbire i burst;
// TTL corto = dati comunque freschi. Cap di dimensione per non crescere all'infinito.
const profileCache = new Map<string, { at: number; body: unknown }>();
const PROFILE_TTL_MS = 20_000;

/** Da chiamare quando l'utente nasconde il profilo: la copia pubblica non deve sopravvivere. */
export function invalidateProfile(username: string): void
{
    profileCache.delete(username.toLowerCase());
}

// =================================================================
// GET /profile/:username — info pubbliche profilo + stanze + foto
// =================================================================
// Pubblico (no auth). Ritorna 404 se l'utente non esiste.

profile.get('/:username', makeRateLimit('profile', 30, 60_000), async c =>
{
    const username = c.req.param('username');

    const cached = profileCache.get(username.toLowerCase());
    if(cached && Date.now() - cached.at < PROFILE_TTL_MS) return c.json(cached.body as object);

    const userRows = await dbQuery<{
        id: number;
        username: string;
        motto: string;
        look: string;
        rank: number;
        account_created: number;
        last_online: number;
        online: string;
        hidden: number;
    }>(
        `SELECT id, username, motto, look, rank,
                account_created, last_online, online, hidden
         FROM users WHERE username = ? LIMIT 1`,
        [username]
    );
    const u = userRows[0];
    if(!u) return c.json({ error: 'not_found' }, 404);

    // Privacy (security audit P2.2): il flag `hidden` impostato da PATCH /me/privacy
    // veniva scritto ma MAI onorato in lettura → "profilo nascosto" era una promessa
    // vuota. Profilo nascosto = visibile solo al proprietario e allo staff (rank>=5);
    // per tutti gli altri 403 esplicito (l'utente esiste, ma il profilo e' privato).
    if(u.hidden === 1)
    {
        const viewer = c.var.user;
        const isOwner = viewer !== undefined && Number(viewer.sub) === u.id;
        const isStaff = viewer !== undefined && typeof viewer.rank === 'number' && viewer.rank >= 5;
        if(!isOwner && !isStaff) return c.json({ error: 'profile_hidden' }, 403);
    }

    // Stanze posseduto dall'utente, escluse invisibili.
    const rooms = await dbQuery<{
        id: number; name: string; description: string;
        users: number; users_max: number; model: string;
    }>(
        `SELECT id, name, description, users, users_max, model
         FROM rooms
         WHERE owner_id = ? AND state <> 'invisible'
         ORDER BY users DESC, id DESC
         LIMIT 12`,
        [u.id]
    );

    // Amici: top 6 random tra le friendships.
    const friends = await dbQuery<{ id: number; username: string; look: string; online: string }>(
        `SELECT u2.id, u2.username, u2.look, u2.online
         FROM messenger_friendships mf
         INNER JOIN users u2 ON u2.id = CASE WHEN mf.user_one_id = ? THEN mf.user_two_id ELSE mf.user_one_id END
         WHERE (mf.user_one_id = ? OR mf.user_two_id = ?) AND u2.hidden = 0
         LIMIT 6`,
        [u.id, u.id, u.id]
    );

    // Gruppi: i guild a cui l'utente appartiene (membership).
    const groups = await dbQuery<{
        id: number; name: string; description: string;
        badge: string; colorOne: number; colorTwo: number;
    }>(
        `SELECT g.id, g.name, g.description, g.badge,
                g.color_one AS colorOne, g.color_two AS colorTwo
         FROM guilds_members gm
         INNER JOIN guilds g ON g.id = gm.guild_id
         WHERE gm.user_id = ?
         ORDER BY gm.member_since DESC
         LIMIT 8`,
        [u.id]
    );

    // Badge dell'utente: prima i 5 in slot pubblico (1-5), altrimenti i
    // primi 6 dell'inventario badge (per profili senza slot configurati).
    const badges = await dbQuery<{ badge_code: string; slot_id: number }>(
        `SELECT badge_code, slot_id FROM users_badges
         WHERE user_id = ?
         ORDER BY (slot_id BETWEEN 1 AND 5) DESC, slot_id ASC, id DESC
         LIMIT 6`,
        [u.id]
    );

    // Achievements: top 8 per progress (più giocato/avanzato).
    const achievements = await dbQuery<{ achievement_name: string; progress: number }>(
        `SELECT achievement_name, progress FROM users_achievements
         WHERE user_id = ?
         ORDER BY progress DESC
         LIMIT 8`,
        [u.id]
    );

    // Foto: ultime 8 dello user (come Avaren ufficiale).
    const photos = await dbQuery<{ id: number; timestamp: number; url: string }>(
        `SELECT id, timestamp, url FROM camera_web
         WHERE user_id = ?
         ORDER BY timestamp DESC
         LIMIT 8`,
        [u.id]
    );

    // Conteggi totali (stats card).
    const counts = await dbQuery<{
        photos: number; rooms: number; friends: number; groups: number;
        badges: number; achievements: number;
    }>(
        `SELECT
            (SELECT COUNT(*) FROM camera_web WHERE user_id = ?) AS photos,
            (SELECT COUNT(*) FROM rooms WHERE owner_id = ? AND state <> 'invisible') AS rooms,
            (SELECT COUNT(*) FROM messenger_friendships WHERE user_one_id = ? OR user_two_id = ?) AS friends,
            (SELECT COUNT(*) FROM guilds_members WHERE user_id = ?) AS \`groups\`,
            (SELECT COUNT(*) FROM users_badges WHERE user_id = ?) AS badges,
            (SELECT COUNT(*) FROM users_achievements WHERE user_id = ?) AS achievements`,
        [u.id, u.id, u.id, u.id, u.id, u.id, u.id]
    );

    const payload = {
        user: {
            id: u.id,
            username: u.username,
            motto: u.motto,
            look: u.look,
            rank: u.rank,
            accountCreated: u.account_created,
            lastOnline: u.last_online,
            online: u.online === '1'
        },
        rooms: rooms.map(r => ({
            id: r.id,
            name: r.name,
            description: r.description,
            users: r.users,
            maxUsers: r.users_max,
            model: r.model
        })),
        friends: friends.map(f => ({
            id: f.id,
            username: f.username,
            look: f.look,
            online: f.online === '1'
        })),
        groups,
        badges: badges.map(b => ({ code: b.badge_code, slot: b.slot_id })),
        achievements,
        photos: photos.map(p => ({ id: p.id, timestamp: p.timestamp, url: p.url })),
        counts: counts[0] ?? { photos: 0, rooms: 0, friends: 0, groups: 0, badges: 0, achievements: 0 }
    };
    if(profileCache.size > 5000) profileCache.clear();
    // Fix audit (H5): un profilo nascosto non va in cache, altrimenti il payload
    // completo visto dal proprietario/staff viene servito a chiunque per 20s.
    if(u.hidden !== 1) profileCache.set(u.username.toLowerCase(), { at: Date.now(), body: payload });
    return c.json(payload);
});

export default profile;
