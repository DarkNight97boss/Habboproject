import { isIPv6 } from 'node:net';

/**
 * IP del client canonico dietro Cloudflare + nginx.
 *
 * `CF-Connecting-IP` è impostato da Cloudflare all'edge e NON è falsificabile dal
 * client: Cloudflare lo sovrascrive a ogni richiesta e l'origin accetta 80/443
 * SOLO dagli IP Cloudflare (ufw), quindi nessuno può raggiungere nginx con un
 * CF-Connecting-IP arbitrario. È presente sia in prod sia in dev.
 *
 * Pentest 2026-09-20: il vecchio codice prendeva il PRIMO valore di
 * `X-Forwarded-For`, che il client controlla (nginx-dev lo APPENDE) → chiave
 * rate-limit spoofabile e limiti login/register annullati. Fallback ordinati e
 * tutti "a monte" del client: X-Real-IP (impostato da nginx), poi l'ULTIMO hop
 * di XFF (aggiunto dal proxy fidato, non il primo), infine 'unknown'.
 */
export function clientIp(req: Request): string
{
    const cf = req.headers.get('cf-connecting-ip')?.trim();
    if(cf) return cf;

    const real = req.headers.get('x-real-ip')?.trim();
    if(real) return real;

    const xff = req.headers.get('x-forwarded-for');
    if(xff)
    {
        const parts = xff.split(',').map(s => s.trim()).filter(Boolean);
        if(parts.length) return parts[parts.length - 1]!;
    }
    return 'unknown';
}

/**
 * Forma canonica dell'IP da usare come CHIAVE di rate-limit (non per i log).
 * Un singolo host IPv6 dispone di norma di un'intera /64: chiavando sull'indirizzo
 * completo basta cambiarlo a ogni richiesta per avere un contatore nuovo. Quindi
 * IPv6 -> prefisso /64, IPv4-mapped (::ffff:a.b.c.d) -> IPv4.
 */
export function rateLimitIp(ip: string): string
{
    const s = ip.trim().toLowerCase().split('%')[0]!;
    if(!isIPv6(s)) return s;

    // URL normalizza ogni grafia (zeri, maiuscole, coda IPv4) in esadecimale compresso.
    const [head = '', tail = ''] = new URL(`http://[${s}]/`).hostname.slice(1, -1).split('::');
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    const full = [...h, ...Array<string>(8 - h.length - t.length).fill('0'), ...t];

    if(full.slice(0, 5).every(x => x === '0') && full[5] === 'ffff')
    {
        const hi = parseInt(full[6]!, 16), lo = parseInt(full[7]!, 16);
        return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    }
    return `${full.slice(0, 4).join(':')}::/64`;
}
