import { describe, expect, it } from 'vitest';
import { closeAction, startsWindowless } from './windowLifecycleLogic';

describe('startsWindowless', () => {
  it('needs host only and a background arg', () => {
    expect(startsWindowless({ hostOnly: true, argv: ['app.exe', '--background'] })).toBe(true);
    expect(startsWindowless({ hostOnly: true, argv: ['app.exe', '--updated'] })).toBe(true);
    expect(startsWindowless({ hostOnly: true, argv: ['app.exe'] })).toBe(false);
    expect(startsWindowless({ hostOnly: false, argv: ['app.exe', '--background'] })).toBe(false);
  });
});

describe('closeAction', () => {
  const base = { quitting: false, hostOnly: false, closeToTray: false, hosting: false };

  it('closes when quitting or host only, whatever else is set', () => {
    expect(closeAction({ ...base, quitting: true, closeToTray: true, hosting: true })).toBe('close');
    expect(closeAction({ ...base, hostOnly: true, closeToTray: true, hosting: true })).toBe('close');
  });

  it('hides for close-to-tray or while hosting, else closes', () => {
    expect(closeAction({ ...base, closeToTray: true })).toBe('hide');
    expect(closeAction({ ...base, hosting: true })).toBe('hide');
    expect(closeAction(base)).toBe('close');
  });
});
