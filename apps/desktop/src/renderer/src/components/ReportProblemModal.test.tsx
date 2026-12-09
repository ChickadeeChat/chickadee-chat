// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportSendError, ReportStatus } from '@chickadee/shared';
import { ReportProblemModal } from './ReportProblemModal';

const natCheck = vi.hoisted(() => ({ checkNetwork: vi.fn().mockResolvedValue('open') }));
vi.mock('../lib/natCheck', () => natCheck);

const report = { status: vi.fn(), takeCrash: vi.fn(), preview: vi.fn(), send: vi.fn(), discard: vi.fn() };
const writeClipboard = vi.fn().mockResolvedValue(undefined);

function mount(status: ReportStatus = { crashAt: null }) {
  report.status.mockResolvedValue(status);
  render(<ReportProblemModal onClose={vi.fn()} />);
}

const describe_ = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText('What were you doing, and what went wrong?'), { target: { value: text } });
const sendButton = () => screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  window.chickadee = { report, writeClipboard } satisfies BridgeStub as unknown as typeof window.chickadee;
});
afterEach(cleanup);

describe('ReportProblemModal', () => {
  it('checks the network once when it opens', () => {
    mount();
    expect(natCheck.checkNetwork).toHaveBeenCalledTimes(1);
  });

  it('keeps Send disabled until there is a description', () => {
    mount();
    expect(sendButton().disabled).toBe(true);
    describe_('   ');
    expect(sendButton().disabled).toBe(true);
    describe_('it broke');
    expect(sendButton().disabled).toBe(false);
  });

  it('shows the crash toggle only when a dump exists', async () => {
    mount();
    await waitFor(() => expect(report.status).toHaveBeenCalled());
    expect(screen.queryByText('Include crash report')).toBeNull();
    cleanup();
    mount({ crashAt: '2026-10-27T12:00:00.000Z' });
    expect(await screen.findByText('Include crash report')).toBeTruthy();
  });

  // The dump is the one part no scrub reaches, and nobody can review a binary.
  it('says a crash report can hold fragments of memory', async () => {
    mount({ crashAt: '2026-10-27T12:00:00.000Z' });
    expect(await screen.findByText(/May include fragments of memory, such as recent chat/)).toBeTruthy();
  });

  it('deletes what Show files wrote once the dialog closes', () => {
    mount();
    expect(report.discard).not.toHaveBeenCalled();
    cleanup();
    expect(report.discard).toHaveBeenCalledTimes(1);
  });

  it('sends the draft and shows the report ID', async () => {
    report.send.mockResolvedValue({ id: 'abc123' });
    mount();
    describe_('it broke');
    fireEvent.click(sendButton());
    expect(await screen.findByText('Report ID · abc123')).toBeTruthy();
    expect(report.send).toHaveBeenCalledWith({
      description: 'it broke',
      contact: '',
      includeLogs: true,
      includeCrash: false,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeClipboard).toHaveBeenCalledWith('abc123');
  });

  it.each<[ReportSendError, string]>([
    ['not-configured', "Problem reports aren't set up in this build."],
    ['offline', "Couldn't reach the report server. Check your connection and try again."],
    ['rate-limited', 'Too many reports from this network. Try again in a minute.'],
    ['too-large', 'The report is too large. Try again without the crash report.'],
    ['failed', "The report server didn't accept it. Try again later."],
  ])('shows the copy for %s and stays editable', async (error, copy) => {
    report.send.mockResolvedValue({ error });
    mount();
    describe_('it broke');
    fireEvent.click(sendButton());
    expect(await screen.findByText(copy)).toBeTruthy();
    expect(sendButton().disabled).toBe(false);
  });

  it('Show files previews the draft', () => {
    report.preview.mockResolvedValue('C:\\tmp');
    mount();
    describe_('it broke');
    fireEvent.click(screen.getByRole('button', { name: 'Show files' }));
    expect(report.preview).toHaveBeenCalledWith(expect.objectContaining({ description: 'it broke', includeLogs: true }));
  });
});
