import { describe, it, expect } from 'vitest';
import { forestVariant, forestFilename, canDownloadForest } from '../utils/sgcForest.js';

const locus = { chromosome: '6', position: 31274954, ref: 'T', alt: 'A' };

describe('forestVariant', () => {
    it('builds the chrom:pos:ref:alt variant string', () => {
        expect(forestVariant(locus)).toBe('6:31274954:T:A');
    });
});

describe('forestFilename', () => {
    it('builds the download filename client-side', () => {
        expect(forestFilename('PSOR', locus)).toBe('forest_PSOR_6_31274954_T_A.tsv');
    });
});

describe('canDownloadForest', () => {
    it('needs review-data and an indexed run', () => {
        expect(canDownloadForest(['sgc-review-data'], { forest_index: 'metal.pos.tsv.gz' })).toBe(true);
        expect(canDownloadForest(['sgc-review-ma'], { forest_index: 'metal.pos.tsv.gz' })).toBe(false);
        expect(canDownloadForest(['sgc-review-data'], {})).toBe(false);
        expect(canDownloadForest(['sgc-review-data'], null)).toBe(false);
    });
    it('is false while permissions or the summary have not loaded', () => {
        expect(canDownloadForest(undefined, { forest_index: 'metal.pos.tsv.gz' })).toBe(false);
        expect(canDownloadForest(['sgc-review-data'], undefined)).toBe(false);
    });
});
