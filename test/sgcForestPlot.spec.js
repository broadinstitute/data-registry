import { describe, it, expect } from 'vitest';
import { MAX_FOREST_RUNS, parseForestQuery, forestQuery, forestPlotRoute, compareRuns, forestRunOptions,
    maRowLabel, concurrencyLimit, createQueue, errorOutcome, variantErrorOf, reconcileMarkers } from '../utils/sgcForestPlot.js';

const flush = () => new Promise(r => setTimeout(r, 0));
const ok = (marker) => ({ state: 'ok', data: { variant: { marker }, groups: [{}], warnings: [] } });
const many = (markers) => ({ state: 'ok', data: { variant: { marker: null }, markers, groups: [], warnings: [] } });
const axiosErr = (status, detail) => ({ response: { status, data: { detail } } });

describe('parseForestQuery / forestQuery', () => {
    it('reads a single-valued query', () => {
        expect(parseForestQuery({ variant: ' 6:31274954 ', run: 'a', open: 'a' }))
            .toEqual({ variant: '6:31274954', runIds: ['a'], open: ['a'], truncated: false });
    });
    it('drops duplicate and empty runs, open ids not in run, and unknown params', () => {
        expect(parseForestQuery({ run: ['a', 'b', 'a', ''], open: ['b', 'z'], foo: 'x' }))
            .toEqual({ variant: '', runIds: ['a', 'b'], open: ['b'], truncated: false });
    });
    it('keeps the first 20 runs and says it truncated', () => {
        const ids = Array.from({ length: 22 }, (_, i) => `r${i}`);
        expect(parseForestQuery({ variant: '1:5', run: ids })).toMatchObject({ runIds: ids.slice(0, MAX_FOREST_RUNS), truncated: true });
    });
    it('takes the first variant when repeated', () => {
        expect(parseForestQuery({ variant: ['1:5', '2:6'] }).variant).toBe('1:5');
    });
    it('serialises, omitting empty fields, and round-trips', () => {
        const state = { variant: '6:1:T:A', runIds: ['a', 'b'], open: ['b'] };
        expect(forestQuery({ ...state, open: [] })).toEqual({ variant: '6:1:T:A', run: ['a', 'b'] });
        expect(parseForestQuery(forestQuery(state))).toEqual({ ...state, truncated: false });
    });
});

describe('forestPlotRoute', () => {
    it('opens the page on one run, expanded', () => {
        expect(forestPlotRoute('r1', { chromosome: '6', position: 31274954, ref: 'T', alt: 'A' })).toEqual(
            { path: '/sgc/forest', query: { variant: '6:31274954:T:A', run: ['r1'], open: ['r1'] } });
    });
});

describe('compareRuns / forestRunOptions', () => {
    const run = (id, phenotype, ancestry, sex, created_at, extra = {}) =>
        ({ id, phenotype, ancestry, sex, created_at, status: 'SUCCEEDED', meta_s3_key: `sgc/ma/${id}/metal.tbl.gz`, ...extra });
    it('orders by phenotype, ancestry with Combined last, sex with All first, then newest first', () => {
        const runs = [run('1', 'PSOR', 'Combined', 'All', '2026-11-01'), run('2', 'PSOR', 'EUR', 'All', '2026-11-01'),
            run('3', 'AD', 'Combined', 'Male', '2026-11-01'), run('4', 'PSOR', 'Combined', 'Female', '2026-11-01'),
            run('5', 'PSOR', 'AFR', 'All', '2026-11-01'), run('6', 'PSOR', 'Combined', 'All', '2026-12-01')];
        expect([...runs].sort(compareRuns).map(r => r.id)).toEqual(['3', '5', '2', '6', '1', '4']);
    });
    it('offers only SUCCEEDED METAL runs', () => {
        const results = [run('m', 'PSOR', 'EUR', 'All', '2026-11-01'),
            run('running', 'PSOR', 'EUR', 'All', '2026-11-01', { status: 'RUNNING' }),
            run('old', 'PSOR', 'EUR', 'All', '2026-08-01', { meta_s3_key: 'sgc/ma/old/meta.tsv.gz' }),
            run('mrmega', 'PSOR', 'EUR', 'All', '2026-11-01', { meta_s3_key: 'sgc/ma/x/mrmega.result.gz' }),
            run('nokey', 'PSOR', 'EUR', 'All', '2026-11-01', { meta_s3_key: null })];
        expect(forestRunOptions(results).map(r => r.id)).toEqual(['m']);
    });
});

describe('maRowLabel', () => {
    const base = { phenotype: 'PSOR', ancestry: 'Combined', sex: 'All', created_at: '2026-11-20T10:00:00' };
    it('uses the run label when set', () => expect(maRowLabel({ ...base, label: 'round 2' })).toBe('PSOR · Combined · All · round 2'));
    it('falls back to the created date so unlabelled twins differ', () =>
        expect(maRowLabel({ ...base, label: null })).toBe('PSOR · Combined · All · 2026-11-20'));
    it('joins only the parts present (stub for an unknown run)', () => expect(maRowLabel({ phenotype: 'run 4435fcbf' })).toBe('run 4435fcbf'));
});

describe('concurrencyLimit', () => {
    it('accepts positive integers, numeric strings included', () => {
        expect(concurrencyLimit(2, 4)).toBe(2);
        expect(concurrencyLimit('1', 4)).toBe(1);
    });
    it('falls back on anything else', () => {
        for (const v of [undefined, null, 0, -1, 2.5, 'abc', '']) expect(concurrencyLimit(v, 4)).toBe(4);
    });
});

describe('createQueue', () => {
    it('never runs more than limit tasks at once, in order', async () => {
        const run = createQueue(2);
        let active = 0, peak = 0;
        const started = [], release = [];
        const task = i => () => new Promise(resolve => {
            active++; peak = Math.max(peak, active); started.push(i);
            release[i] = () => { active--; resolve(i); };
        });
        const results = [0, 1, 2, 3, 4].map(i => run(task(i)));
        await flush(); expect(started).toEqual([0, 1]);
        release[1](); await flush(); expect(started).toEqual([0, 1, 2]);
        release[0](); release[2](); await flush(); expect(started).toEqual([0, 1, 2, 3, 4]);
        release[3](); release[4]();
        expect(await Promise.all(results)).toEqual([0, 1, 2, 3, 4]);
        expect(peak).toBe(2);
    });
    it('keeps going after a task rejects', async () => {
        const run = createQueue(1);
        const a = run(() => Promise.reject(new Error('x')));
        const b = run(() => Promise.resolve('ok'));
        await expect(a).rejects.toThrow('x');
        expect(await b).toBe('ok');
    });
});

describe('errorOutcome / variantErrorOf', () => {
    it('maps API errors to row text', () => {
        expect(errorOutcome(axiosErr(422, 'abc: not indexed'))).toEqual(
            { state: 'error', status: 422, detail: 'abc: not indexed', text: 'Forest data not available for this run', retry: false });
        expect(errorOutcome(axiosErr(422, '160 cohort files requested; at most 150 per request')).text)
            .toBe('too many cohort files to expand in one request');
        expect(errorOutcome(axiosErr(503, 'could not read meta-analysis results for run x; try again')))
            .toMatchObject({ text: "Couldn't read this run; retry", retry: true });
        expect(errorOutcome({ message: 'Network Error' })).toMatchObject({ status: null, text: "Couldn't reach the server; retry", retry: true });
        expect(errorOutcome(axiosErr(403, 'nope')).text).toBe('You need reviewer data access');
        expect(errorOutcome(axiosErr(404, 'no meta-analysis has variant 6:1:T:A'))).toMatchObject(
            { text: 'no meta-analysis has variant 6:1:T:A', retry: false });
        expect(errorOutcome(axiosErr(500, undefined)).text).toBe('Something went wrong reading this run');
    });
    it('finds a bad-variant 422 among the outcomes', () => {
        const bad = errorOutcome(axiosErr(422, "cannot read variant 'x': use chrom:pos or chrom:pos:ref:alt"));
        expect(variantErrorOf({ a: { state: 'loading' }, b: bad })).toBe(bad.detail);
        expect(variantErrorOf({ a: errorOutcome(axiosErr(422, 'a: not indexed')) })).toBeNull();
    });
});

describe('reconcileMarkers', () => {
    it('settles on the one marker the answered runs agree on', () =>
        expect(reconcileMarkers({ a: ok('6:1:T:A'), b: ok('6:1:T:A'), c: { state: 'loading' }, d: errorOutcome(axiosErr(404, 'x')) }))
            .toEqual({ marker: '6:1:T:A', choices: [], mismatched: [] }));
    it('asks when two runs resolve to different markers', () =>
        expect(reconcileMarkers({ a: ok('6:1:T:A'), b: ok('6:1:T:C') })).toEqual({ marker: null, choices: ['6:1:T:A', '6:1:T:C'], mismatched: [] }));
    it('asks when a run returns several markers (union of candidates)', () =>
        expect(reconcileMarkers({ a: ok('6:1:T:A'), b: many(['6:1:T:A', '6:1:T:G']) }))
            .toEqual({ marker: null, choices: ['6:1:T:A', '6:1:T:G'], mismatched: [] }));
    it('after a choice, flags runs with another marker instead of asking again', () =>
        expect(reconcileMarkers({ a: ok('6:1:T:A'), b: ok('6:1:A:T') }, '6:1:T:A')).toEqual({ marker: '6:1:T:A', choices: [], mismatched: ['b'] }));
    it('has no marker until something answers', () =>
        expect(reconcileMarkers({ a: { state: 'loading' } })).toEqual({ marker: null, choices: [], mismatched: [] }));
    it('keeps a preferred marker (a linked pick) when it is among the choices', () =>
        expect(reconcileMarkers({ a: ok('6:1:A:T'), b: ok('6:1:T:A') }, null, '6:1:A:T'))
            .toEqual({ marker: '6:1:A:T', choices: [], mismatched: ['b'] }));
    it('still asks when the preferred marker is not among the choices', () =>
        expect(reconcileMarkers({ a: ok('6:1:A:T'), b: ok('6:1:T:A') }, null, '6:1:A:G'))
            .toEqual({ marker: null, choices: ['6:1:A:T', '6:1:T:A'], mismatched: [] }));
    it('ignores the preferred marker once one is chosen', () =>
        expect(reconcileMarkers({ a: ok('6:1:A:T'), b: ok('6:1:T:A') }, '6:1:T:A', '6:1:A:T'))
            .toEqual({ marker: '6:1:T:A', choices: [], mismatched: ['a'] }));
});
