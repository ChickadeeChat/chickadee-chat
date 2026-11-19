import { describe, expect, it } from 'vitest';
import { MAX_COMMUNITY_SERVERS, parseCommunityList } from './communityServers';

describe('parseCommunityList', () => {
  it('reads entries, normalized, with their backups', () => {
    const list = { servers: [{ name: ' EU ', url: 'WSS://Eu.Example/', backups: ['wss://b.example', 'wss://b.example/'], extra: 1 }] };
    expect(parseCommunityList(list)).toEqual([{ name: 'EU', url: 'wss://eu.example', backups: ['wss://b.example'] }]);
  });

  it('takes nothing from a document that is not a list', () => {
    for (const raw of [null, 'x', 7, {}, { servers: 'x' }]) expect(parseCommunityList(raw)).toEqual([]);
  });

  it('skips an entry with no name, a non-wss or private address, or a repeated address, and keeps the rest', () => {
    const list = {
      servers: [
        null,
        { url: 'wss://noname.example' },
        { name: 'Plain', url: 'ws://plain.example' },
        { name: 'Bare', url: 'bare.example:8080' },
        { name: 'Loop', url: 'wss://localhost:8080' },
        { name: 'Lan', url: 'wss://192.168.1.5:8080' },
        { name: 'Long', url: `wss://${'a'.repeat(300)}.example` },
        { name: 'Good', url: 'wss://good.example' },
        { name: 'Again', url: 'wss://good.example/' },
      ],
    };
    expect(parseCommunityList(list).map((s) => s.name)).toEqual(['Good']);
  });

  it('drops backups that are not public wss or repeat the main address', () => {
    const list = { servers: [{ name: 'A', url: 'wss://a.example', backups: ['wss://a.example', 'ws://b.example', 'wss://10.0.0.2', 'javascript:x', 'wss://c.example'] }] };
    expect(parseCommunityList(list)[0].backups).toEqual(['wss://c.example']);
  });

  it('strips controls from a name and caps the list', () => {
    const many = Array.from({ length: MAX_COMMUNITY_SERVERS + 5 }, (_, i) => ({ name: `S\u0007${i}`, url: `wss://s${i}.example` }));
    const parsed = parseCommunityList({ servers: many });
    expect(parsed).toHaveLength(MAX_COMMUNITY_SERVERS);
    expect(parsed[0].name).toBe('S 0');
  });
});
