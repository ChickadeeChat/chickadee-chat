import { describe, expect, it } from 'vitest';
import { REPORT_FORMAT, REPORT_LIMITS, parseReportManifest } from './report';

const valid = () => ({
  format: REPORT_FORMAT,
  appVersion: '0.7.1',
  electron: '45.0.0',
  os: '10.0.26200',
  gpu: 'NVIDIA',
  description: 'The stage froze',
  contact: 'me@example.com',
  hasLog: true,
  hasCrash: false,
  crashAt: null,
  createdAt: '2026-10-27T12:34:56.789Z',
});

describe('parseReportManifest', () => {
  it('round-trips a valid manifest', () => {
    expect(parseReportManifest(valid())).toEqual(valid());
    const withCrash = { ...valid(), hasCrash: true, crashAt: '2026-10-26T01:02:03Z' };
    expect(parseReportManifest(withCrash)).toEqual(withCrash);
  });

  it('drops unknown fields', () => {
    const out = parseReportManifest({ ...valid(), extra: 'x', nested: { a: 1 } });
    expect(out).toEqual(valid());
    expect(out).not.toHaveProperty('extra');
  });

  it('clamps short metadata strings', () => {
    expect(parseReportManifest({ ...valid(), gpu: 'g'.repeat(500) })?.gpu).toHaveLength(200);
  });

  it('rejects non-objects', () => {
    for (const v of [null, undefined, 'x', 3, []]) expect(parseReportManifest(v)).toBeNull();
  });

  it('rejects a wrong format', () => {
    expect(parseReportManifest({ ...valid(), format: 2 })).toBeNull();
    expect(parseReportManifest({ ...valid(), format: undefined })).toBeNull();
  });

  it('rejects wrong field types', () => {
    expect(parseReportManifest({ ...valid(), appVersion: 1 })).toBeNull();
    expect(parseReportManifest({ ...valid(), hasLog: 'yes' })).toBeNull();
    expect(parseReportManifest({ ...valid(), contact: null })).toBeNull();
    expect(parseReportManifest({ ...valid(), crashAt: 5 })).toBeNull();
  });

  it('rejects an empty or whitespace-only description', () => {
    expect(parseReportManifest({ ...valid(), description: '' })).toBeNull();
    expect(parseReportManifest({ ...valid(), description: '  \n ' })).toBeNull();
  });

  it('rejects an over-long description or contact', () => {
    expect(parseReportManifest({ ...valid(), description: 'x'.repeat(REPORT_LIMITS.descriptionChars + 1) })).toBeNull();
    expect(parseReportManifest({ ...valid(), description: 'x'.repeat(REPORT_LIMITS.descriptionChars) })).not.toBeNull();
    expect(parseReportManifest({ ...valid(), contact: 'x'.repeat(REPORT_LIMITS.contactChars + 1) })).toBeNull();
  });

  it('rejects dates that do not parse', () => {
    expect(parseReportManifest({ ...valid(), createdAt: 'yesterday' })).toBeNull();
    expect(parseReportManifest({ ...valid(), crashAt: 'soon' })).toBeNull();
  });
});
