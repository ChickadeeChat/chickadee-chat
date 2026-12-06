import { beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  pushed: [] as string[],
  registered: [] as string[],
  packaged: true,
}));

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return env.packaged;
    },
    setAsDefaultProtocolClient: (scheme: string) => env.registered.push(scheme),
  },
}));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => env.handlers.set(channel, handler),
}));
vi.mock('./mainWindow', () => ({ pushToRenderer: (channel: string) => env.pushed.push(channel) }));

const LINK = 'chickadee-chat://join/#join=space-1%23key';
const take = () => env.handlers.get('chickadee:take-invite-link')!();

async function load(argv: string[]) {
  vi.resetModules();
  env.handlers.clear();
  env.pushed = [];
  env.registered = [];
  vi.spyOn(process, 'argv', 'get').mockReturnValue(argv);
  const mod = await import('./inviteLink');
  return { ...mod, invited: mod.configureInviteLinks() };
}

beforeEach(() => {
  env.packaged = true;
});

it("hands a launch's link to the renderer once, and registers the scheme only when packaged", async () => {
  const { invited } = await load(['chickadee.exe', LINK]);
  expect(invited).toBe(true);
  expect(env.registered).toEqual(['chickadee-chat']);
  expect(take()).toBe(LINK);
  expect(take()).toBeNull();
  env.packaged = false;
  expect((await load(['electron.exe', '.'])).invited).toBe(false);
  expect(env.registered).toEqual([]);
});

it("holds a second launch's link and tells the window, ignoring one with no link", async () => {
  const { receiveInviteLink } = await load(['chickadee.exe']);
  receiveInviteLink(['chickadee.exe', '--allow-file-access-from-files']);
  expect(env.pushed).toEqual([]);
  receiveInviteLink(['chickadee.exe', LINK]);
  expect(env.pushed).toEqual(['chickadee:invite-link']);
  expect(take()).toBe(LINK);
});

it('finds the link by its scheme in any case, and drops one past the bound', async () => {
  const { inviteLinkIn } = await load(['chickadee.exe']);
  expect(inviteLinkIn(['x', 'CHICKADEE-CHAT://join/#join=a'])).toBe('CHICKADEE-CHAT://join/#join=a');
  expect(inviteLinkIn(['x', `${LINK}${'a'.repeat(4096)}`])).toBeNull();
  expect(inviteLinkIn(['x', 'chickadee://app/index.html'])).toBeNull();
});
