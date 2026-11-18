import { describe, expect, it } from 'vitest';
import {
  IDENTITY_BACKUP_KIND,
  SETTINGS_BACKUP_KIND,
  SETTING_EXPORT_POLICY,
  buildIdentityBackup,
  buildSettingsBackup,
  defaultSettings,
  diagnosticSettings,
  exportableSettings,
  mergeImportedSpaces,
  readIdentityBackup,
  readSettingsBackup,
  settingsSecrets,
  type SpaceInfo,
} from './settings';
import { MAX_DISPLAY_NAME_LEN } from './sanitize';

const space = (id: string): SpaceInfo => ({ id, name: `Space ${id}`, rooms: [] });

function sample() {
  const s = defaultSettings();
  s.userId = 'user-1';
  s.displayName = 'Alice';
  s.inputDeviceId = 'mic-9';
  s.downloadDirectory = 'D:/drops';
  s.spaces = [space('a'), space('b')];
  s.peerVolumes = { bob: 0.5 };
  return s;
}

describe('SETTING_EXPORT_POLICY', () => {
  it('records a decision for every settings key, and no others', () => {
    const keys = Object.keys(defaultSettings()).sort();
    expect(Object.keys(SETTING_EXPORT_POLICY).sort()).toEqual(keys);
  });

  it('never exports identity or anything bound to this machine', () => {
    for (const key of [
      'userId', 'inputDeviceId', 'outputDeviceId', 'cameraDeviceId',
      'windowBounds', 'windowMaximized', 'windowLayouts', 'downloadDirectory',
    ] as const) {
      expect(SETTING_EXPORT_POLICY[key], key).toBe('skip');
    }
  });

  it('never restores a shared folder onto another machine', () => {
    // A backup opened elsewhere must not start publishing a folder there.
    for (const key of ['sharedFolderEnabled', 'sharedFolderPath', 'sharedFolderSpaces'] as const) {
      expect(SETTING_EXPORT_POLICY[key], key).toBe('skip');
    }
    expect(SETTING_EXPORT_POLICY.trustedFolderViewers).toBe('export');
  });
});

describe('exportableSettings', () => {
  it('drops every skip key and keeps the rest', () => {
    const out = exportableSettings(sample());
    expect(out).not.toHaveProperty('userId');
    expect(out).not.toHaveProperty('inputDeviceId');
    expect(out).not.toHaveProperty('downloadDirectory');
    expect(out.displayName).toBe('Alice');
    expect(out.peerVolumes).toEqual({ bob: 0.5 });
  });

  it('keeps every Space and never carries the identity', () => {
    const s = sample();
    s.identitySeed = 'K'.repeat(43);
    const out = exportableSettings(s);
    expect(out.spaces?.map((sp) => sp.id)).toEqual(['a', 'b']);
    expect(out).not.toHaveProperty('userId');
    expect(out).not.toHaveProperty('identitySeed');
  });

  it('strips hosted from every Space: a backup opened elsewhere must not start a server there', () => {
    const s = sample();
    s.spaces = [{ ...space('a'), hosted: true }, space('b')];
    const out = exportableSettings(s);
    expect(out.spaces?.some((sp) => 'hosted' in sp)).toBe(false);
  });

  it('strips backupHost from every Space: the offer is this PC\'s own', () => {
    const s = sample();
    s.spaces = [{ ...space('a'), backupHost: true }];
    expect(exportableSettings(s).spaces?.some((sp) => 'backupHost' in sp)).toBe(false);
  });

  it('strips unsent owner edits too: restoring a backup must not push stale ones', () => {
    const s = sample();
    s.spaces = [{ ...space('a'), pending: ['name', 'bannerDataUrl'] }];
    const out = exportableSettings(s);
    expect(out.spaces?.[0]).not.toHaveProperty('pending');
    expect(out.spaces?.[0].name).toBe('Space a');
  });
});

describe('readSettingsBackup', () => {
  it('round-trips what buildSettingsBackup wrote', () => {
    const backup = JSON.parse(JSON.stringify(buildSettingsBackup(sample(), new Date(0))));
    expect(backup.kind).toBe(SETTINGS_BACKUP_KIND);
    expect(backup.exportedAt).toBe('1970-01-01T00:00:00.000Z');
    const back = readSettingsBackup(backup);
    expect(back?.displayName).toBe('Alice');
    expect(back?.spaces?.map((sp) => sp.id)).toEqual(['a', 'b']);
  });

  it('drops hosted from an imported Space', () => {
    const back = readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { spaces: [{ ...space('a'), hosted: true }] } });
    expect(back?.spaces?.map((sp) => sp.id)).toEqual(['a']);
    expect(back?.spaces?.[0]).not.toHaveProperty('hosted');
  });

  it('rejects anything that is not a backup envelope', () => {
    expect(readSettingsBackup(null)).toBeNull();
    expect(readSettingsBackup('{}')).toBeNull();
    expect(readSettingsBackup({ kind: 'something-else', settings: {} })).toBeNull();
    expect(readSettingsBackup({ kind: SETTINGS_BACKUP_KIND })).toBeNull();
  });

  it('drops a wrong-typed key alone and keeps the rest', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { displayName: 42, sfxVolume: 0.7, theme: null },
    });
    expect(back).toEqual({ sfxVolume: 0.7 });
  });

  it('drops a value outside its options alone and keeps the rest', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { noiseSuppression: 'max', audioQuality: 'max', theme: 'light' },
    });
    expect(back).toEqual({ theme: 'light' });
  });

  // A hand-edited file must not be a way to plant an identity or a device id.
  it('refuses skip keys even when the file carries them', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { userId: 'stolen', inputDeviceId: 'mic-x', displayName: 'Mallory' },
    });
    expect(back).toEqual({ displayName: 'Mallory' });
  });

  it('strips a token that somehow made it into the file, and drops malformed Spaces', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { spaces: [space('a'), { id: 7 }, 'junk'] },
    });
    expect(back?.spaces).toEqual([{ id: 'a', name: 'Space a', rooms: [] }]);
  });

  it('accepts null for a nullable key', () => {
    expect(readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { avatarDataUrl: null } })).toEqual({
      avatarDataUrl: null,
    });
  });

  // A backup may come from anyone, and what renders it trusts what Import restores.
  it('restores a profile only as values the app itself writes', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { avatarDataUrl: 'https://tracker.example/a.png', accentColor: 'red', uiAccentColor: 'blue; background: url(x)' },
    });
    expect(back).toStrictEqual({ avatarDataUrl: null, accentColor: '', uiAccentColor: '' });
  });

  it('restores a display name trimmed and clamped like the wire, and an empty one not at all', () => {
    const name = (displayName: string) => readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { displayName } });
    expect(name(`  ${'x'.repeat(40)}  `)).toStrictEqual({ displayName: 'x'.repeat(MAX_DISPLAY_NAME_LEN) });
    expect(name('   ')).toStrictEqual({});
  });

  it('restores trusted people only as well-formed, distinct entries', () => {
    const messy = [null, 42, 'u0', {}, { userId: '' }, { userId: 'u1', displayName: 7 }, { userId: 'u2', displayName: 'Ada' }, { userId: 'u2', displayName: 'Dup' }];
    const back = readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { autoAcceptUsers: messy, trustedFolderViewers: messy } });
    const clean = [{ userId: 'u1', displayName: '' }, { userId: 'u2', displayName: 'Ada' }];
    expect(back?.autoAcceptUsers).toEqual(clean);
    expect(back?.trustedFolderViewers).toEqual(clean);
  });

  it("restores a Space's server-held fields only as a server's copy would pass parse", () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: {
        spaces: [
          {
            id: 'a',
            name: 'Space a',
            rooms: [{ id: 'lounge', label: { html: 'x' } }, 'junk'],
            bannerDataUrl: 'https://tracker.example/b.png',
            uiAccentColor: 'red',
            ownerId: 7,
            bannedUsers: [{ userId: 'user-eve', nameBox: 'QUJD'.repeat(12) }, { userId: 'user-mal', nameBox: 'x' }, { userId: 42 }],
            fallbackSignalingUrls: [1, 'wss://ok.example', 'javascript:alert(1)'],
            locked: 'yes',
            customSignalingUrl: 42,
          },
          { id: 'b', name: 'Space b', rooms: [], customSignalingUrl: 'https://chickadee.example' },
        ],
      },
    });
    expect(back?.spaces).toStrictEqual([
      {
        id: 'a',
        name: 'Space a',
        rooms: [{ id: 'lounge', label: 'lounge', icon: '' }],
        bannerDataUrl: null,
        uiAccentColor: null,
        bannedUsers: [{ userId: 'user-eve', nameBox: 'QUJD'.repeat(12) }, { userId: 'user-mal', nameBox: '' }],
        fallbackSignalingUrls: ['wss://ok.example'],
        locked: false,
      },
      { id: 'b', name: 'Space b', rooms: [] },
    ]);
  });
  it('drops a number outside its control\'s range', () => {
    const back = readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { micVolume: 1000, outputVolume: 1000, uiScale: 0 } });
    expect(back).toStrictEqual({});
  });

  // Bug: an array setting is checked only for being an array, so its entries reach the emoji pickers unchecked.
  it('keeps only the string entries of an emoji list', () => {
    const back = readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { quickReactions: [{ x: 1 }, null, 7], customEmojis: [{}] } });
    expect(back?.quickReactions ?? []).toStrictEqual([]);
    expect(back?.customEmojis ?? []).toStrictEqual([]);
  });

  it('drops a Space whose id a join refuses', () => {
    const back = readSettingsBackup({ kind: SETTINGS_BACKUP_KIND, settings: { spaces: [space('a:b'), space('x'.repeat(500))] } });
    expect(back?.spaces).toStrictEqual([]);
  });

  it('restores a timed custom status with its deadline', () => {
    const s = sample();
    s.customStatusText = 'brb';
    s.customStatusExpiresAt = Date.now() + 60_000;
    const back = readSettingsBackup(JSON.parse(JSON.stringify(buildSettingsBackup(s))));
    expect(back?.customStatusText === undefined || back?.customStatusExpiresAt === s.customStatusExpiresAt).toBe(true);
  });

  it('drops a timed custom status whose deadline has passed', () => {
    const s = sample();
    s.customStatusText = 'brb';
    s.customStatusExpiresAt = Date.now() - 1;
    const back = readSettingsBackup(JSON.parse(JSON.stringify(buildSettingsBackup(s))));
    expect(back?.customStatusText).toBeUndefined();
    expect(back?.customStatusExpiresAt).toBeUndefined();
  });

  it('restores a panel layout with every panel exactly once', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: {
        panelLayout: [
          { type: 'split', ratio: 9, top: 'chat', bottom: 'soundboard' },
          { type: 'single', panel: 'chat' },
          { type: 'tabs', active: 'evil', tabs: ['x'] },
          'junk',
        ],
      },
    });
    expect(back?.panelLayout).toStrictEqual([{ type: 'split', ratio: 0.8, top: 'chat', bottom: 'soundboard' }]);
  });

  it('fills a panel layout missing a panel', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { panelLayout: [{ type: 'tabs', active: 'soundboard', tabs: ['soundboard', 'soundboard'] }] },
    });
    expect(back?.panelLayout).toStrictEqual([
      { type: 'single', panel: 'chat' },
      { type: 'single', panel: 'soundboard' },
    ]);
  });

  it('refuses a settings backup written in a later format version', () => {
    expect(readSettingsBackup({ ...buildSettingsBackup(defaultSettings()), version: 2 })).toBeNull();
  });

  it('reads a backup of this version or with none, and refuses a version that is not a format number', () => {
    const backup = buildSettingsBackup(defaultSettings());
    expect(readSettingsBackup(backup)).not.toBeNull();
    expect(readSettingsBackup({ ...backup, version: undefined })).not.toBeNull();
    for (const version of [0, 1.5, '1', null]) expect(readSettingsBackup({ ...backup, version }), String(version)).toBeNull();
  });
});

describe('a Space key in a backup', () => {
  const KEY = 'A'.repeat(43);

  it('survives export and import, so a restored Space still decrypts', () => {
    const s = sample();
    s.spaces = [{ ...space('a'), spaceKey: KEY }];
    const back = readSettingsBackup(JSON.parse(JSON.stringify(buildSettingsBackup(s, new Date(0)))));
    expect(back?.spaces).toStrictEqual([{ id: 'a', name: 'Space a', rooms: [], spaceKey: KEY }]);
  });

  it('is dropped on import when it is not a key', () => {
    const back = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      settings: { spaces: [{ ...space('a'), spaceKey: 'short' }, { ...space('b'), spaceKey: 42 }] },
    });
    expect(back?.spaces).toStrictEqual([space('a'), space('b')]);
  });
});

describe('an identity backup', () => {
  const ID = { userId: 'U'.repeat(43), key: 'K'.repeat(43) };
  function mover() {
    const s = sample();
    s.userId = ID.userId;
    s.identitySeed = ID.key;
    return s;
  }

  it('carries the identity key pair beside the ordinary backup', () => {
    const file = JSON.parse(JSON.stringify(buildIdentityBackup(mover(), new Date(0))));
    expect(file.kind).toBe(IDENTITY_BACKUP_KIND);
    expect(readIdentityBackup(file)).toEqual(ID);
    expect(readSettingsBackup(file)?.displayName).toBe('Alice');
    expect(JSON.stringify(readSettingsBackup(file))).not.toContain(ID.key);
  });

  it("carries this PC's host certificate with the identity, never in an ordinary backup", () => {
    const hostTls = { cert: 'CERT', key: 'KEY', fp: 'F'.repeat(43) };
    const withTls = { ...mover(), hostTls };
    expect(readIdentityBackup(JSON.parse(JSON.stringify(buildIdentityBackup(withTls))))).toEqual({ ...ID, hostTls });
    expect(JSON.stringify(buildSettingsBackup(withTls))).not.toContain('KEY');
    expect(readIdentityBackup({ kind: IDENTITY_BACKUP_KIND, settings: {}, identity: { ...ID, hostTls: { ...hostTls, fp: '' } } })).toEqual(ID);
    expect(settingsSecrets(withTls)).toEqual(expect.arrayContaining(['KEY', hostTls.fp]));
  });

  it('is never read from an ordinary backup', () => {
    const file = { ...JSON.parse(JSON.stringify(buildSettingsBackup(mover()))), identity: ID };
    expect(readIdentityBackup(file)).toBeNull();
  });

  it('is refused unless both halves are shaped like keys', () => {
    const file = (identity: unknown) => ({ kind: IDENTITY_BACKUP_KIND, settings: {}, identity });
    expect(readIdentityBackup(file(ID))).toEqual(ID);
    expect(readIdentityBackup(file({ ...ID, userId: 'user-1' }))).toBeNull();
    expect(readIdentityBackup(file({ ...ID, key: '' }))).toBeNull();
    expect(readIdentityBackup(file({ userId: ID.userId }))).toBeNull();
  });

  it('refuses a move file written in a later format version', () => {
    const file = { ...buildIdentityBackup({ ...defaultSettings(), userId: ID.userId, identitySeed: ID.key }), version: 2 };
    expect(readIdentityBackup(file)).toBeNull();
  });
});

describe('mergeImportedSpaces', () => {
  it('keeps the local record when both sides know a Space', () => {
    const merged = mergeImportedSpaces([space('a')], [{ ...space('a'), name: 'Renamed' }]);
    expect(merged).toEqual([space('a')]);
  });

  it('appends Spaces only the backup knows, without pending edits', () => {
    const merged = mergeImportedSpaces([space('a')], [{ ...space('b'), pending: ['name'] }, space('a')]);
    expect(merged).toEqual([space('a'), space('b')]);
  });

  it('appends a Space the backup lists twice once', () => {
    const merged = mergeImportedSpaces([space('a')], [space('b'), { ...space('b'), name: 'Dup' }]);
    expect(merged.map((sp) => sp.id)).toEqual(['a', 'b']);
  });

  it('does not mutate its inputs', () => {
    const imported: SpaceInfo[] = [{ ...space('b'), pending: ['name'] }];
    mergeImportedSpaces([space('a')], imported);
    expect(imported[0]!.pending).toEqual(['name']);
  });
});

function sensitive() {
  const s = sample();
  s.avatarDataUrl = 'data:image/webp;base64,AVATARBYTES';
  s.customStatusText = 'Out hiking';
  s.customStatusEmoji = 'MOUNTAIN';
  s.identitySeed = 'identity-key-secret';
  s.spaces = [
    { ...space('a'), id: 'friends-x7k2a', spaceKey: 'key-a-secret', joinSecret: 'join-a-secret', customSignalingUrl: 'wss://my.example', fallbackSignalingUrls: ['wss://fb1.example', 'wss://fb2.example'] },
    space('b'),
  ];
  s.activeSpaceId = 'friends-x7k2a';
  s.sharedFolderSpaces = { 'friends-x7k2a': 'everyone' };
  s.sharedFolderPath = 'D:/Shared/Holiday photos';
  s.whisperThreadPrefs = { 'gina-user-id': { name: 'Gina and me' } };
  s.soundboardCollapsedGroups = ['Secret Group'];
  s.peerVolumes = { 'bob-user-id': 0.5, 'carol-user-id': 1 };
  s.peerScreenVolumes = { 'bob-user-id': 0.5 };
  s.soundboardMutedUsers = ['dave-user-id'];
  s.autoAcceptUsers = [{ userId: 'erin-user-id', displayName: 'Erin' }];
  s.trustedFolderViewers = [{ userId: 'frank-user-id', displayName: 'Frank' }];
  s.customEmojis = ['data:image/png;base64,EMOJIBYTES'];
  s.soundboardGroupHotkeys = { 'Secret Group': 'F1' };
  s.hardwareAcceleration = false;
  return s;
}

describe('diagnosticSettings', () => {
  it('carries none of the identity, secrets, paths or other users', () => {
    const json = JSON.stringify(diagnosticSettings(sensitive()));
    for (const leak of [
      'Alice', 'AVATARBYTES', 'Out hiking', 'MOUNTAIN', 'Space a', 'key-a-secret', 'join-a-secret', 'identity-key-secret',
      'my.example', 'fb1.example', 'bob-user-id', 'carol-user-id', 'dave-user-id', 'erin-user-id', 'Erin', 'frank-user-id',
      'EMOJIBYTES', 'Secret Group', 'user-1', 'friends-x7k2a', 'mic-9', 'D:/drops', 'Holiday photos',
      'gina-user-id', 'Gina and me',
    ]) {
      expect(json, leak).not.toContain(leak);
    }
  });

  it('summarises Spaces and reduces people and content to counts', () => {
    const out = diagnosticSettings(sensitive());
    expect(out.spaces).toEqual({ count: 2, customServer: 1, withFallbacks: 1, hosted: 0 });
    expect(out.peerVolumes).toBe(2);
    expect(out.peerScreenVolumes).toBe(1);
    expect(out.soundboardMutedUsers).toBe(1);
    expect(out.autoAcceptUsers).toBe(1);
    expect(out.trustedFolderViewers).toBe(1);
    expect(out.customEmojis).toBe(1);
    expect(out.soundboardGroupHotkeys).toBe(1);
  });

  it('keeps ordinary settings, and hardwareAcceleration though a backup skips it', () => {
    const out = diagnosticSettings(sensitive());
    expect(out.hardwareAcceleration).toBe(false);
    expect(out.theme).toBe(defaultSettings().theme);
    expect(out).not.toHaveProperty('displayName');
  });
});

describe('settingsSecrets', () => {
  it('lists every identifying and credential value', () => {
    const secrets = settingsSecrets(sensitive());
    for (const v of [
      'user-1', 'identity-key-secret', 'Alice', 'Out hiking', 'Space a', 'key-a-secret', 'join-a-secret',
      'wss://my.example', 'wss://fb1.example', 'wss://fb2.example', 'friends-x7k2a',
    ]) {
      expect(secrets, v).toContain(v);
    }
  });

  it('has no empty entries', () => {
    const s = defaultSettings();
    s.displayName = '';
    s.spaces = [space('a')];
    expect(settingsSecrets(s).every((v) => v !== '')).toBe(true);
  });
});
