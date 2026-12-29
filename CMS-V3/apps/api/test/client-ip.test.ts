import { describe, expect, it } from 'vitest';
import { rateLimitIp } from '../src/security/client-ip.js';

describe('rateLimitIp', () =>
{
    it.each([
        ['203.0.113.7', '203.0.113.7'],
        ['::ffff:203.0.113.7', '203.0.113.7'],
        ['::FFFF:cb00:7107', '203.0.113.7'],
        ['2001:db8:1:2::5', '2001:db8:1:2::/64'],
        ['2001:DB8:1:2:ffff:0:0:9', '2001:db8:1:2::/64'],
        ['2001:0db8:0001:0002:0:0:0:1', '2001:db8:1:2::/64'],
        ['2001:db8::1', '2001:db8:0:0::/64'],
        ['::1', '0:0:0:0::/64'],
        ['fe80::1%eth0', 'fe80:0:0:0::/64'],
        ['unknown', 'unknown']
    ])('%s -> %s', (input, key) => expect(rateLimitIp(input)).toBe(key));

    it('tiene separate /64 diverse', () =>
        expect(rateLimitIp('2001:db8:1:2::1')).not.toBe(rateLimitIp('2001:db8:1:3::1')));
});
