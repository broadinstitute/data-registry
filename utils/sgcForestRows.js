// Plot rows for the SGC forest plot page. Pure functions, unit-tested in
// test/sgcForestRows.spec.js: they turn the per-run API answers (see sgcForestPlot.js for
// the outcome shapes) into the flat list of rows that components/SGCForestPlot.vue draws.
import { maRowLabel } from './sgcForestPlot';
import { markFor, orDomain, squareSide, fmtOrCi, fmtFull, tooltipLines } from './sgcForestDraw';

const NOT_AVAILABLE = 'Forest data not available for this run';
const STATUS_LABEL = { absent: 'not in file', unavailable: 'file unavailable', error: "couldn't read" };

const nameOf = (row) => row.cohort ?? row.file_id;
const isDrawable = (row) => row.orientation !== 'unresolved' && row.or !== null && row.or !== undefined;

// Why a cohort row has no estimate: "not in file", "file unavailable", "couldn't read"; '' when found.
export function cohortStatusLabel(status) {
    return STATUS_LABEL[status] ?? '';
}

// "AGD (AGD_v1)": the cohort (its file id when unnamed) and its dataset.
export function cohortLabel(row) {
    return row.dataset ? `${nameOf(row)} (${row.dataset})` : nameOf(row);
}

// Found rows by weight (largest first), then found rows without one, then every other
// status; ties go by cohort name. Returns a sorted copy.
export function sortCohortRows(rows) {
    const rank = (r) => (r.status !== 'found' ? 2 : r.weight_pct === null || r.weight_pct === undefined ? 1 : 0);
    return [...rows].sort((a, b) => rank(a) - rank(b)
        || (rank(a) === 0 ? b.weight_pct - a.weight_pct : 0)
        || nameOf(a).localeCompare(nameOf(b)));
}

// Every cohort row of the loaded (ok) cohort answers, run by run.
const loadedRows = (cohortOutcomes) => Object.values(cohortOutcomes)
    .flatMap(o => (o.state === 'ok' ? o.data.groups?.[0]?.cohorts ?? [] : []));

// The sorted, unique cohort names across every loaded cohort answer (the hide-cohort choices).
export function cohortNames(cohortOutcomes) {
    const names = loadedRows(cohortOutcomes).map(nameOf);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

// The hidden cohort names after the user ticks `ticked` in Cohorts shown, whose `options` are
// the names loaded now (Ruling 17): a name hidden earlier that is not among `options` stays
// hidden, and every option not ticked is hidden. Returns a new Set.
export function hiddenAfterTick(hidden, options, ticked) {
    const listed = new Set(options);
    const shown = new Set(ticked);
    return new Set([...[...hidden].filter(name => !listed.has(name)), ...options.filter(name => !shown.has(name))]);
}

// The variant's rsID for the page header: the first one in the loaded cohort rows, else null.
export function firstRsid(cohortOutcomes) {
    return loadedRows(cohortOutcomes).find(r => r.rsid)?.rsid ?? null;
}

// "3 cohorts" until the MA's cohort rows are loaded, then "found 2 of 3", plus " · 2 hidden".
export function cohortCountText(pooled, cohortRows, hiddenCount) {
    const n = pooled.n_cohorts ?? 'NA';
    if (!cohortRows) return `${n} ${n === 1 ? 'cohort' : 'cohorts'}`;
    const found = cohortRows.filter(r => r.status === 'found' && r.in_meta).length;
    return `found ${found} of ${n}${hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ''}`;
}

// What an MA row can show: that it is loading, why it is not drawn, or its pooled row.
function maStatus(summary, isMismatched) {
    if (!summary || summary.state === 'loading') return { loading: true, note: 'loading…' };
    if (summary.state === 'error') return { note: summary.text, retry: Boolean(summary.retry) };
    const pooled = summary.data?.groups?.[0]?.pooled;
    const marker = summary.data?.variant?.marker;
    if (isMismatched && marker) return { note: `has this variant as ${marker}; not drawn` };
    if (isMismatched || !pooled) return { note: NOT_AVAILABLE };
    return { pooled };
}

// The runs whose MA row draws a pooled row, so it can expand to its cohorts (what Expand all
// opens): an ok summary, not answered with another marker. In `runs` order.
export function expandableRunIds({ runs, summaries, mismatched }) {
    const wrong = new Set(mismatched);
    return runs.filter(run => maStatus(summaries[run.id], wrong.has(run.id)).pooled).map(run => run.id);
}

// A PlotRow with every field present; `fields` supplies the ones that differ from "empty".
const plotRow = (fields) => ({
    stats: '', count: '', note: '', size: 0, hollow: false, muted: false, warnings: [], tooltip: [],
    expandable: false, expanded: false, loading: false, retry: false, tsv: false, ...fields,
});

function maRow(item, domain) {
    const { run, label, status, expanded, loaded, hiddenCount } = item;
    const { pooled } = status;
    const common = { key: run.id, level: 'ma', runId: run.id, label, expanded };
    if (!pooled) {
        return plotRow({ ...common, mark: { kind: 'none', reason: status.note }, note: status.note,
            loading: Boolean(status.loading), retry: Boolean(status.retry), muted: !status.loading });
    }
    const mark = markFor(pooled, domain);
    // No I² part when METAL gave none.
    const i2 = Number.isFinite(pooled.i2) ? `  I² ${fmtFull(pooled.i2)}%` : '';
    return plotRow({
        ...common, mark, note: mark.kind === 'none' ? mark.reason : '',
        stats: `${fmtOrCi(pooled)}  p ${pooled.pvalue_str ?? 'NA'}${i2}`,
        count: cohortCountText(pooled, loaded, hiddenCount), tooltip: tooltipLines(pooled, 'ma'),
        muted: pooled.orientation === 'unresolved', expandable: true, tsv: true,
    });
}

function cohortRow(run, r, maxWeight, domain) {
    const found = r.status === 'found';
    const mark = found ? markFor(r, domain) : { kind: 'none', reason: cohortStatusLabel(r.status) };
    let note = '';
    if (!found) note = cohortStatusLabel(r.status);
    else if (!r.in_meta) note = 'not used by METAL';
    else if (mark.kind === 'none') note = mark.reason;
    return plotRow({
        key: `${run.id}:${r.file_id}`, level: 'cohort', runId: run.id, label: cohortLabel(r), mark, note,
        stats: !found ? '' : r.weight_pct === null || r.weight_pct === undefined ? fmtOrCi(r) : `${fmtOrCi(r)}  ${fmtFull(r.weight_pct)}%`,
        size: squareSide(found ? r.weight_pct : null, maxWeight), hollow: found && !r.in_meta,
        muted: !found || r.orientation === 'unresolved',
        warnings: r.warnings ?? [], tooltip: tooltipLines(r, 'cohort'),
    });
}

// The single row shown under an expanded MA while its cohorts load or if they fail.
function placeholderRow(run, outcome) {
    const loading = !outcome || outcome.state === 'loading';
    const note = loading ? 'loading cohorts…' : outcome.text;
    return plotRow({ key: `${run.id}:status`, level: 'cohort', runId: run.id, label: '', mark: { kind: 'none', reason: note },
        note, loading, retry: !loading && Boolean(outcome.retry), muted: !loading });
}

// The rows to draw, top to bottom, and the OR axis domain they share. `runs` are in display
// order; `summaries` and `cohorts` are { [runId]: outcome }; `open` is a Set of run ids and
// `hidden` a Set of cohort names; `mismatched` lists run ids that answered with another marker.
// Hiding a cohort only removes its row (and its place on the axis): pooled values, the
// "found x of n" count and the square sizes always come from every loaded cohort.
export function buildPlotRows({ runs, summaries, cohorts, open, hidden, mismatched }) {
    const wrong = new Set(mismatched);
    const labels = runs.map(maRowLabel);
    const items = runs.map((run, i) => {
        const status = maStatus(summaries[run.id], wrong.has(run.id));
        const expanded = Boolean(status.pooled) && open.has(run.id);
        const outcome = expanded ? cohorts[run.id] : undefined;
        const loaded = outcome?.state === 'ok' ? (outcome.data.groups?.[0]?.cohorts ?? []) : null;
        const shown = loaded ? sortCohortRows(loaded).filter(r => !hidden.has(nameOf(r))) : [];
        const twin = labels.filter(l => l === labels[i]).length > 1;
        return { run, status, expanded, outcome, loaded, shown, hiddenCount: loaded ? loaded.length - shown.length : 0,
            label: twin ? `${labels[i]} · #${run.id.slice(0, 8)}` : labels[i] };
    });
    const domain = orDomain(items.flatMap(({ status, shown }) =>
        [status.pooled, ...shown.filter(r => r.status === 'found')].filter(r => r && isDrawable(r))));
    const rows = items.flatMap((item) => {
        const { run, expanded, outcome, loaded, shown } = item;
        const maxWeight = Math.max(0, ...(loaded ?? []).filter(r => r.status === 'found').map(r => r.weight_pct ?? 0));
        const children = !expanded ? [] : loaded ? shown.map(r => cohortRow(run, r, maxWeight, domain)) : [placeholderRow(run, outcome)];
        return [maRow(item, domain), ...children];
    });
    return { rows, domain };
}
