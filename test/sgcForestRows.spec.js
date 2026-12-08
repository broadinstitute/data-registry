import { describe, it, expect } from 'vitest';
import { cohortStatusLabel, cohortLabel, sortCohortRows, cohortNames, cohortCountText, firstRsid, expandableRunIds, buildPlotRows,
    hiddenAfterTick } from '../utils/sgcForestRows.js';
import { UNRESOLVED_NOTE } from '../utils/sgcForestDraw.js';

const pooled = { or: 1.93, or_ci_low: 1.89, or_ci_high: 1.98, se: 0.0119, orientation: 'as_reported', pvalue_str: '4.63e-667',
    i2: 93.5, n_cohorts: 3, direction: '+++' };
const c = (file_id, cohort, extra = {}) => ({ file_id, cohort, dataset: `${cohort}_v1`, status: 'found', in_meta: true,
    orientation: 'as_reported', or: 1.8, or_ci_low: 1.7, or_ci_high: 1.9, se: 0.03, weight_pct: 10, warnings: [], ...extra });
const cohortsA = [c('f1', 'AGD', { weight_pct: 60 }), c('f2', 'BBJ', { weight_pct: 40, or_ci_high: 900 }),
    c('f3', 'UKB', { status: 'absent', in_meta: true, or: null, weight_pct: null, warnings: ['in the meta-analysis but not in the file'] }),
    c('f4', 'FIN', { in_meta: false, weight_pct: null, warnings: ['not used by METAL'] })];
const run = (id, extra = {}) => ({ id, phenotype: 'PSOR', ancestry: 'Combined', sex: 'All', label: id, ...extra });
const okSummary = (p = pooled) => ({ state: 'ok', data: { variant: { marker: '6:1:T:A' }, groups: [{ pooled: p, cohorts: [] }], warnings: [] } });
const okCohorts = (rows = cohortsA) => ({ state: 'ok', data: { variant: { marker: '6:1:T:A' }, groups: [{ pooled, cohorts: rows }], warnings: [] } });
const base = { runs: [run('a')], summaries: { a: okSummary() }, cohorts: {}, open: new Set(), hidden: new Set(), mismatched: [] };

describe('cohort helpers', () => {
    it('status labels', () => {
        expect(cohortStatusLabel('absent')).toBe('not in file');
        expect(cohortStatusLabel('unavailable')).toBe('file unavailable');
        expect(cohortStatusLabel('error')).toBe("couldn't read");
        expect(cohortStatusLabel('found')).toBe('');
    });
    it('label shows cohort and dataset', () => expect(cohortLabel(cohortsA[0])).toBe('AGD (AGD_v1)'));
    it('orders found rows by weight, unweighted found next, missing rows last', () =>
        expect(sortCohortRows([cohortsA[2], cohortsA[3], cohortsA[1], cohortsA[0]]).map(r => r.cohort)).toEqual(['AGD', 'BBJ', 'FIN', 'UKB']));
    it('names across loaded MAs, sorted and unique', () =>
        expect(cohortNames({ a: okCohorts(), b: okCohorts([c('g1', 'AGD')]), c: { state: 'loading' } })).toEqual(['AGD', 'BBJ', 'FIN', 'UKB']));
    it('rsID: the first one across the loaded cohort rows, else null', () => {
        expect(firstRsid({})).toBeNull();
        expect(firstRsid({ a: { state: 'loading' }, b: { state: 'error', text: 'x' } })).toBeNull();
        expect(firstRsid({ a: okCohorts([c('f1', 'AGD', { rsid: null })]) })).toBeNull();
        expect(firstRsid({ a: { state: 'ok', data: { variant: { marker: null }, markers: ['6:1:T:A'], groups: [] } } })).toBeNull();
        expect(firstRsid({ a: { state: 'loading' }, b: okCohorts([c('f1', 'AGD', { rsid: null }), c('f2', 'BBJ', { rsid: 'rs12' })]),
            c: okCohorts([c('g1', 'UKB', { rsid: 'rs99' })]) })).toBe('rs12');
    });
    it('count text', () => {
        expect(cohortCountText(pooled, null, 0)).toBe('3 cohorts');
        expect(cohortCountText({ ...pooled, n_cohorts: 1 }, null, 0)).toBe('1 cohort');
        expect(cohortCountText(pooled, cohortsA, 0)).toBe('found 2 of 3');
        expect(cohortCountText(pooled, cohortsA, 2)).toBe('found 2 of 3 · 2 hidden');
    });
});

describe('hiddenAfterTick (Ruling 17)', () => {
    const options = ['AGD', 'BBJ', 'UKB'];
    it('a name hidden earlier that is not among the options now stays hidden', () => {
        expect([...hiddenAfterTick(new Set(['HUNT']), options, options)]).toEqual(['HUNT']);
        expect([...hiddenAfterTick(new Set(['HUNT', 'BBJ']), options, ['AGD', 'UKB'])].sort()).toEqual(['BBJ', 'HUNT']);
    });
    it('unticking an option hides it', () =>
        expect([...hiddenAfterTick(new Set(), options, ['AGD', 'UKB'])]).toEqual(['BBJ']));
    it('re-ticking an option un-hides it', () =>
        expect([...hiddenAfterTick(new Set(['BBJ', 'HUNT']), options, options)]).toEqual(['HUNT']));
    it('an empty tick list hides every option', () =>
        expect([...hiddenAfterTick(new Set(['HUNT']), options, [])].sort()).toEqual(['AGD', 'BBJ', 'HUNT', 'UKB']));
    it('returns a new Set and leaves the old one alone', () => {
        const before = new Set(['HUNT']);
        const after = hiddenAfterTick(before, options, ['AGD']);
        expect(after).not.toBe(before);
        expect([...before]).toEqual(['HUNT']);
    });
});

describe('expandableRunIds', () => {
    it('runs with a drawn pooled row only, in run order', () => {
        const runs = ['ok1', 'loading', 'error', 'mismatched', 'nopooled', 'ok2'].map(id => run(id));
        const summaries = {
            ok1: okSummary(), loading: { state: 'loading' }, mismatched: okSummary(), ok2: okSummary(),
            error: { state: 'error', status: 503, detail: 'x', text: "Couldn't read this run; retry", retry: true },
            nopooled: { state: 'ok', data: { variant: { marker: null }, markers: ['6:1:T:A'], groups: [] } },
        };
        expect(expandableRunIds({ runs, summaries, mismatched: ['mismatched'] })).toEqual(['ok1', 'ok2']);
        expect(expandableRunIds({ runs: [run('x')], summaries: {}, mismatched: [] })).toEqual([]);
    });
    it('agrees with the rows buildPlotRows marks expandable', () => {
        const runs = [run('a'), run('b'), run('c')];
        const summaries = { a: okSummary(), b: okSummary(), c: { state: 'loading' } };
        const { rows } = buildPlotRows({ ...base, runs, summaries, mismatched: ['b'] });
        expect(expandableRunIds({ runs, summaries, mismatched: ['b'] })).toEqual(rows.filter(r => r.expandable).map(r => r.runId));
    });
});

describe('buildPlotRows', () => {
    it('draws one MA row per run, p verbatim, no cohort rows while collapsed', () => {
        const { rows } = buildPlotRows({ ...base, cohorts: { a: okCohorts() } });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ key: 'a', level: 'ma', mark: { kind: 'point' }, expandable: true, expanded: false, tsv: true });
        expect(rows[0].stats).toContain('p 4.63e-667');
    });
    it('the MA stats show I² when METAL gave it, and leave it out when it is null or not finite', () => {
        expect(buildPlotRows(base).rows[0].stats).toBe('1.93 [1.89, 1.98]  p 4.63e-667  I² 93.5%');
        for (const i2 of [null, undefined, NaN, Infinity]) {
            const { rows } = buildPlotRows({ ...base, summaries: { a: okSummary({ ...pooled, i2 }) } });
            expect(rows[0].stats).toBe('1.93 [1.89, 1.98]  p 4.63e-667');
        }
    });
    it('one run failing does not stop the others', () => {
        const { rows } = buildPlotRows({ ...base, runs: [run('a'), run('b')],
            summaries: { a: { state: 'error', status: 422, detail: 'b: not indexed', text: 'Forest data not available for this run', retry: false }, b: okSummary() } });
        expect(rows[0]).toMatchObject({ note: 'Forest data not available for this run', muted: true, mark: { kind: 'none' }, tsv: false });
        expect(rows[1].mark.kind).toBe('point');
    });
    it('a 503 row offers retry; a loading row says so', () => {
        const { rows } = buildPlotRows({ ...base, runs: [run('a'), run('b')],
            summaries: { a: { state: 'error', status: 503, detail: 'x', text: "Couldn't read this run; retry", retry: true }, b: { state: 'loading' } } });
        expect(rows[0].retry).toBe(true);
        expect(rows[1]).toMatchObject({ loading: true, mark: { kind: 'none' } });
    });
    it('an unresolved pooled row keeps METAL numbers as text but has no mark', () => {
        const { rows } = buildPlotRows({ ...base, summaries: { a: okSummary({ ...pooled, orientation: 'unresolved' }) } });
        expect(rows[0]).toMatchObject({ mark: { kind: 'none' }, note: UNRESOLVED_NOTE, muted: true });
        expect(rows[0].stats).toContain('1.93 [1.89, 1.98]');
    });
    it('a mismatched run is not drawn', () => {
        const { rows } = buildPlotRows({ ...base, summaries: { a: { state: 'ok', data: { variant: { marker: '6:1:A:T' }, groups: [{ pooled, cohorts: [] }] } } }, mismatched: ['a'] });
        expect(rows[0]).toMatchObject({ mark: { kind: 'none' }, note: 'has this variant as 6:1:A:T; not drawn', tsv: false });
    });
    it('expanded: cohort rows in weight order with status, hollow and size', () => {
        const { rows, domain } = buildPlotRows({ ...base, cohorts: { a: okCohorts() }, open: new Set(['a']) });
        expect(rows.map(r => r.key)).toEqual(['a', 'a:f1', 'a:f2', 'a:f4', 'a:f3']);
        expect(rows[0]).toMatchObject({ expanded: true, count: 'found 2 of 3' });
        expect(rows[1]).toMatchObject({ level: 'cohort', size: 14, hollow: false });
        expect(rows[3]).toMatchObject({ hollow: true, note: 'not used by METAL' });
        expect(rows[4]).toMatchObject({ muted: true, note: 'not in file', mark: { kind: 'none' }, warnings: ['in the meta-analysis but not in the file'] });
        expect(domain[1]).toBe(50);
        expect(rows[2].mark).toMatchObject({ hiClipped: true });
    });
    it('an unresolved cohort row is listed, not drawn', () => {
        const { rows } = buildPlotRows({ ...base, cohorts: { a: okCohorts([c('f1', 'AGD', { orientation: 'unresolved' })]) }, open: new Set(['a']) });
        expect(rows[1]).toMatchObject({ mark: { kind: 'none' }, note: UNRESOLVED_NOTE, muted: true });
        expect(rows[1].stats).toContain('1.80 [1.70, 1.90]');
    });
    it('hiding a cohort changes neither the diamond nor the stats', () => {
        const shown = buildPlotRows({ ...base, cohorts: { a: okCohorts() }, open: new Set(['a']) }).rows;
        const hid = buildPlotRows({ ...base, cohorts: { a: okCohorts() }, open: new Set(['a']), hidden: new Set(['BBJ']) }).rows;
        expect(hid[0].stats).toBe(shown[0].stats);
        expect(hid[0].mark.or).toBe(shown[0].mark.or);
        expect(hid[0].count).toBe('found 2 of 3 · 1 hidden');
        expect(hid.map(r => r.key)).not.toContain('a:f2');
    });
    it('a cohort load that fails shows one placeholder row with the error', () => {
        const { rows } = buildPlotRows({ ...base, open: new Set(['a']),
            cohorts: { a: { state: 'error', status: 422, detail: 'x', text: 'too many cohort files to expand in one request', retry: false } } });
        expect(rows[1]).toMatchObject({ key: 'a:status', level: 'cohort', note: 'too many cohort files to expand in one request' });
        expect(rows[0].mark.kind).toBe('point');
    });
    it('disambiguates MA rows whose labels would be identical', () => {
        const twin = (id) => ({ id, phenotype: 'PSOR', ancestry: 'Combined', sex: 'All', label: null, created_at: '2026-11-20T10:00:00' });
        const { rows } = buildPlotRows({ ...base, runs: [twin('4435fcbf5ee0'), twin('9a1b2c3d4e5f'), run('solo')],
            summaries: { '4435fcbf5ee0': okSummary(), '9a1b2c3d4e5f': okSummary(), solo: okSummary() } });
        expect(rows.map(r => r.label)).toEqual([
            'PSOR · Combined · All · 2026-11-20 · #4435fcbf',
            'PSOR · Combined · All · 2026-11-20 · #9a1b2c3d',
            'PSOR · Combined · All · solo']);
    });
});
