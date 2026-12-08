import { describe, it, expect } from 'vitest';
import { OR_CLAMP, UNRESOLVED_NOTE, fmtNum, fmtFull, fmtOrCi, orDomain, orTicks, tickLabel, markFor, squareSide,
    tooltipLines, plotFilename, plotTitle } from '../utils/sgcForestDraw.js';

const pooled = { or: 1.932278738558605, or_ci_low: 1.887731795190467, or_ci_high: 1.9778769065596598, se: 0.0119, beta: 0.6587,
    orientation: 'as_reported', pvalue_str: '4.63e-667', freq: 0.0808, i2: 93.5, het_p: 2.114e-40, direction: '++++++++++++++++',
    ncases: 41753, ncontrols: 1498050 };
const bbj = { or: 1.33810174310546, or_ci_low: 0.143727576649122, or_ci_high: 12.457708650254407, se: 1.13831, beta: 0.291252,
    orientation: 'flipped', pvalue_str: '0.798056', eaf: 0.007966, info: 0.997675, cases: 55, controls: 181465,
    weight_pct: 0.010943791913418708, rsid: 'rs12199223' };

describe('formatting', () => {
    it('fmtNum: 2 decimals in the everyday range, 3 significant figures outside it', () => {
        expect(fmtNum(1.932278)).toBe('1.93');
        expect(fmtNum(0.143727)).toBe('0.14');
        expect(fmtNum(12.4577)).toBe('12.46');
        expect(fmtNum(0.001234)).toBe('0.00123');
        expect(fmtNum(null)).toBe('NA');
    });
    it('fmtFull: up to 4 significant figures', () => {
        expect(fmtFull(0.6587)).toBe('0.6587');
        expect(fmtFull(2.114e-40)).toBe('2.114e-40');
        expect(fmtFull(undefined)).toBe('NA');
    });
    it('fmtOrCi', () => expect(fmtOrCi(pooled)).toBe('1.93 [1.89, 1.98]'));
    it('tick labels', () => {
        expect(tickLabel(0.25)).toBe('0.25');
        expect(tickLabel(0.0625)).toBe('0.0625');
        expect(tickLabel(16)).toBe('16');
    });
    it('plotFilename', () => expect(plotFilename('6:31274954:T:A', 'svg')).toBe('forest_6_31274954_T_A.svg'));
    it('plotTitle names the effect allele, and the rsID when one is known', () => {
        expect(plotTitle('6:31274954:T:A', 'rs12199223')).toBe('6:31274954:T:A · effect allele A · rs12199223');
        expect(plotTitle('6:31274954:T:A', null)).toBe('6:31274954:T:A · effect allele A');
        expect(plotTitle('2:2000:C:T', '')).toBe('2:2000:C:T · effect allele T');
    });
    it('plotTitle is empty with no marker', () => {
        expect(plotTitle(null, null)).toBe('');
        expect(plotTitle(null, 'rs12199223')).toBe('');
    });
});

describe('orDomain / orTicks', () => {
    it('covers every CI and 1, padded', () => {
        const [lo, hi] = orDomain([pooled, bbj]);
        expect(lo).toBeLessThan(0.1437); expect(lo).toBeGreaterThan(0.08);
        expect(hi).toBeGreaterThan(12.46); expect(hi).toBeLessThan(25);
    });
    it('clamps to 1/50..50 and ignores null bounds', () => {
        expect(orDomain([{ or: 3, or_ci_low: 1e-5, or_ci_high: 900 }])).toEqual(OR_CLAMP);
        expect(orDomain([{ or: 1.2, or_ci_low: null, or_ci_high: 1.5 }])[1]).toBeLessThan(2);
    });
    it('defaults when nothing is drawable', () => expect(orDomain([])).toEqual([0.5, 2]));
    it('ticks at powers of 2, every other one when crowded', () => {
        expect(orTicks([0.4, 3])).toEqual([0.5, 1, 2]);
        expect(orTicks([0.02, 50])).toEqual([0.0625, 0.25, 1, 4, 16]);
        expect(orTicks([0.9, 1.2])).toEqual([1]);
    });
});

describe('markFor', () => {
    it('places a point with its CI', () =>
        expect(markFor(pooled, [0.5, 4])).toEqual({ kind: 'point', or: pooled.or, lo: pooled.or_ci_low, hi: pooled.or_ci_high, loClipped: false, hiClipped: false }));
    it('clips a CI beyond the domain', () =>
        expect(markFor(bbj, [0.5, 4])).toMatchObject({ kind: 'point', lo: 0.5, hi: 4, loClipped: true, hiClipped: true }));
    it('treats an overflowed (null) CI bound as clipped', () =>
        expect(markFor({ or: 3, se: 9, or_ci_low: 0.01, or_ci_high: null }, [0.02, 50])).toMatchObject({ hi: 50, hiClipped: true }));
    it('draws no CI when se is missing', () =>
        expect(markFor({ or: 1.5, se: null, or_ci_low: null, or_ci_high: null }, [0.5, 4])).toMatchObject({ lo: 1.5, hi: 1.5, loClipped: false, hiClipped: false }));
    it('never places an estimate outside the domain', () => {
        expect(markFor({ or: 80, se: 2, or_ci_low: 1.6, or_ci_high: 4000 }, OR_CLAMP)).toEqual({ kind: 'offscale', side: 'high' });
        expect(markFor({ or: 0.01, se: 2, or_ci_low: 0.0002, or_ci_high: 0.5 }, OR_CLAMP)).toEqual({ kind: 'offscale', side: 'low' });
    });
    it('does not draw an unresolved row or one without an estimate', () => {
        expect(markFor({ ...pooled, orientation: 'unresolved' }, [0.5, 4])).toEqual({ kind: 'none', reason: UNRESOLVED_NOTE });
        expect(markFor({ or: null }, [0.5, 4]).kind).toBe('none');
    });
});

describe('squareSide', () => {
    it('area is proportional to weight, with a floor', () => {
        expect(squareSide(12.5, 12.5)).toBe(14);
        expect(squareSide(12.5 / 4, 12.5)).toBe(7);
        expect(squareSide(0.0109, 12.5)).toBe(3);
        expect(squareSide(null, 12.5)).toBe(3);
    });
});

describe('tooltipLines', () => {
    it('MA rows show METAL numbers, p verbatim', () => {
        const lines = tooltipLines(pooled, 'ma');
        expect(lines).toContain('p 4.63e-667');
        expect(lines).toContain('beta 0.6587, se 0.0119');
        expect(lines).toContain('I² 93.5%, het p 2.114e-40');
    });
    it('cohort rows explain a flip and show rsID and weight', () => {
        const lines = tooltipLines(bbj, 'cohort');
        expect(lines).toContain('flipped: the cohort reported the other allele, so its sign was turned');
        expect(lines).toContain('rs12199223');
        expect(lines).toContain('weight 0.01094%');
    });
});
