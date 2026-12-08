// Page-state helpers for the reviewer-only SGC forest plot page (/sgc/forest). Pure
// functions, unit-tested in test/sgcForestPlot.spec.js and imported by pages/sgc/forest.vue.
// Per-run answers are kept in an object keyed by run id, each one of:
//   { state: 'loading' } | { state: 'ok', data } | errorOutcome(...)
import { forestVariant } from './sgcForest';

// The most meta-analyses one plot will draw.
export const MAX_FOREST_RUNS = 20;

const asList = (value) => (Array.isArray(value) ? value : [value]);
const textsOf = (value) => asList(value).filter(v => typeof v === 'string' && v !== '');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Page state from the route query. Tolerates hand-edited links: repeated or empty
// values, duplicate runs, `open` ids that are not in `run`, more than MAX_FOREST_RUNS runs.
export function parseForestQuery(query) {
    const variant = (textsOf(query?.variant)[0] ?? '').trim();
    const unique = [...new Set(textsOf(query?.run))];
    const runIds = unique.slice(0, MAX_FOREST_RUNS);
    const open = [...new Set(textsOf(query?.open))].filter(id => runIds.includes(id));
    return { variant, runIds, open, truncated: unique.length > MAX_FOREST_RUNS };
}

// The route query for a page state; empty fields are left out of the URL.
export function forestQuery({ variant, runIds, open }) {
    const query = {};
    if (variant) query.variant = variant;
    if (runIds?.length) query.run = runIds;
    if (open?.length) query.open = open;
    return query;
}

// The route that opens the forest page on one run, already expanded, from a top-locus row.
export function forestPlotRoute(runId, locus) {
    return { path: '/sgc/forest', query: { variant: forestVariant(locus), run: [runId], open: [runId] } };
}

// Picker order: phenotype, then ancestry (Combined after the single ancestries), then
// sex (All first), then newest first. Ties fall back to the id so the order is stable.
export function compareRuns(a, b) {
    return (a.phenotype ?? '').localeCompare(b.phenotype ?? '')
        || (a.ancestry === 'Combined') - (b.ancestry === 'Combined')
        || (a.ancestry ?? '').localeCompare(b.ancestry ?? '')
        || (b.sex === 'All') - (a.sex === 'All')
        || (a.sex ?? '').localeCompare(b.sex ?? '')
        || compare(b.created_at ?? '', a.created_at ?? '')
        || compare(a.id, b.id);
}

// The runs the picker offers: finished METAL meta-analyses only, in picker order.
// Returns a sorted copy; the input is left alone.
export function forestRunOptions(results) {
    return results
        .filter(r => r.status === 'SUCCEEDED' && typeof r.meta_s3_key === 'string' && r.meta_s3_key.endsWith('metal.tbl.gz'))
        .sort(compareRuns);
}

// Row label for a meta-analysis: "phenotype · ancestry · sex · label". An unlabelled run
// shows its created date instead, so two otherwise identical runs can be told apart.
export function maRowLabel(run) {
    const created = typeof run.created_at === 'string' ? run.created_at.slice(0, 10) : '';
    return [run.phenotype, run.ancestry, run.sex, run.label || created].filter(Boolean).join(' · ');
}

// A request limit from runtime config (which may arrive as a string): a positive
// integer, else the fallback.
export function concurrencyLimit(value, fallback) {
    const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    return Number.isInteger(n) && n > 0 ? n : fallback;
}

// A FIFO queue that runs at most `limit` tasks at once. Each task is a function returning
// a promise; the queue returns that task's own promise. A rejected task frees its slot.
export function createQueue(limit) {
    const pending = [];
    let active = 0;
    function pump() {
        while (active < limit && pending.length) {
            const { task, resolve, reject } = pending.shift();
            active++;
            new Promise(start => start(task())).then(resolve, reject).finally(() => {
                active--;
                pump();
            });
        }
    }
    return (task) => new Promise((resolve, reject) => {
        pending.push({ task, resolve, reject });
        pump();
    });
}

// The outcome kept for a run whose /api/sgc/forest request failed, with the text its row shows.
export function errorOutcome(error) {
    const status = error?.response?.status ?? null;
    const body = error?.response?.data?.detail;
    const detail = typeof body === 'string' ? body : null;
    let text = detail || 'Something went wrong reading this run';
    let retry = false;
    if (!error?.response) {
        text = "Couldn't reach the server; retry";
        retry = true;
    } else if (status === 403) {
        text = 'You need reviewer data access';
    } else if (status === 422 && detail?.endsWith('not indexed')) {
        text = 'Forest data not available for this run';
    } else if (status === 422 && detail?.includes('cohort files requested')) {
        text = 'too many cohort files to expand in one request';
    } else if (status === 503) {
        text = "Couldn't read this run; retry";
        retry = true;
    }
    return { state: 'error', status, detail, text, retry };
}

// The API's message when the variant text itself was rejected (the same for every run),
// so the page can show it once at the search box. Null when no run says so.
export function variantErrorOf(outcomes) {
    const bad = Object.values(outcomes).find(o =>
        o.state === 'error' && o.status === 422 && o.detail?.startsWith('cannot read variant'));
    return bad ? bad.detail : null;
}

// Which marker (chrom:pos:ref:alt) the plot draws. Without `chosen`, the runs that have
// answered must agree on one marker, else `choices` lists the candidates to pick from.
// With `chosen`, that marker is used and `mismatched` lists the runs that answered with another.
// `preferred` (the variant the draw asked for) is taken as chosen when it is among the
// choices, so a link to a picked marker reopens on the plot rather than asking again.
export function reconcileMarkers(outcomes, chosen = null, preferred = null) {
    const answered = Object.entries(outcomes).filter(([, o]) => o.state === 'ok');
    if (chosen) {
        const mismatched = answered.filter(([, o]) => o.data?.variant?.marker !== chosen).map(([id]) => id);
        return { marker: chosen, choices: [], mismatched };
    }
    const candidates = new Set();
    let severalFromOneRun = false;
    for (const [, o] of answered) {
        const marker = o.data?.variant?.marker;
        const markers = o.data?.markers;
        if (marker) candidates.add(marker);
        if (Array.isArray(markers) && markers.length) {
            severalFromOneRun = true;
            markers.forEach(m => candidates.add(m));
        }
    }
    if (severalFromOneRun || candidates.size > 1) {
        const choices = [...candidates].sort();
        if (preferred && choices.includes(preferred)) return reconcileMarkers(outcomes, preferred);
        return { marker: null, choices, mismatched: [] };
    }
    return { marker: candidates.size ? [...candidates][0] : null, choices: [], mismatched: [] };
}
