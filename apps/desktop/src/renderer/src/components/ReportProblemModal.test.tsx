// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportSendError, ReportStatus } from '@chickadee/shared';
import { ReportProblemModal } from './ReportProblemModal';

const report = { status: vi.fn(), crashSeen: vi.fn(), preview: vi.fn(), send: vi.fn() };
const writeClipboard = vi.fn().mockResolvedValue(undefined);

function mount(status: ReportStatus = { crashAt: null, unseen: false }) {
  report.status.mockResolvedValue(status);
  render(<ReportProblemModal onClose={vi.fn()} />);
}

const describe_ = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText('What were you doing, and what went wrong?'), { target: { value: text } });
const sendButton = () => screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  window.chickadee = { report, writeClipboard } as unknown as typeof window.chickadee;
});
afterEach(cleanup);

describe('ReportProblemModal', () => {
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
    mount({ crashAt: '2026-10-27T12:00:00.000Z', unseen: true });
    expect(await screen.findByText('Include crash report')).toBeTruthy();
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
    report.preview.mockResolvedValue('C:\tmp');
    mount();
    describe_('it broke');
    fireEvent.click(screen.getByRole('button', { name: 'Show files' }));
    expect(report.preview).toHaveBeenCalledWith(expect.objectContaining({ description: 'it broke', includeLogs: true }));
  });
});
