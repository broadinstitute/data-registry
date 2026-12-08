// Geometry and text for the SGC forest plot. Pure functions, unit-tested in
// test/sgcForestDraw.spec.js: they turn API rows into the numbers the d3 component draws.

// The odds-ratio axis never goes beyond 1/50 .. 50, however extreme the data.
export const OR_CLAMP = [0.02, 50];

// Shown in place of a mark for a cohort whose alleles can't be matched to the variant.
export const UNRESOLVED_NOTE = "alleles don't match this variant; not drawn";

const DEFAULT_DOMAIN = [0.5, 2];
const MAX_TICKS = 9;
const MAX_SIDE = 14;
const MIN_SIDE = 3;

const ORIENTATION_NOTE = {
    as_reported: 'alleles as reported',
    flipped: 'flipped: the cohort reported the other allele, so its sign was turned',
    unresolved: "alleles don't match this variant",
};

function isMissing(x) {
    return x === null || x === undefined || Number.isNaN(x);
}

// Table cell text: 2 decimals in the everyday range, 3 significant figures outside it.
export function fmtNum(x) {
    if (isMissing(x)) return 'NA';
    if (x === 0) return '0';
    const abs = Math.abs(x);
    return abs >= 0.01 && abs < 1000 ? x.toFixed(2) : String(+x.toPrecision(3));
}

// Tooltip text: up to 4 significant figures.
export function fmtFull(x) {
    return isMissing(x) ? 'NA' : String(+x.toPrecision(4));
}

// "1.93 [1.89, 1.98]"
export function fmtOrCi(row) {
    return `${fmtNum(row.or)} [${fmtNum(row.or_ci_low)}, ${fmtNum(row.or_ci_high)}]`;
}

// Axis range covering every CI and OR 1, padded in log space, never beyond OR_CLAMP.
export function orDomain(rows) {
    const values = rows
        .flatMap((row) => [row.or, row.or_ci_low, row.or_ci_high])
        .filter((v) => Number.isFinite(v) && v > 0);
    if (!values.length) return [...DEFAULT_DOMAIN];
    const lnLo = Math.log(Math.min(1, ...values));
    const lnHi = Math.log(Math.max(1, ...values));
    const pad = Math.max(0.1 * (lnHi - lnLo), Math.log(1.05));
    return [Math.max(OR_CLAMP[0], Math.exp(lnLo - pad)), Math.min(OR_CLAMP[1], Math.exp(lnHi + pad))];
}

// Axis ticks at powers of 2 inside the domain; every other one when that would be crowded.
export function orTicks(domain) {
    const exponents = [];
    for (let e = Math.ceil(Math.log2(domain[0])); e <= Math.floor(Math.log2(domain[1])); e++) exponents.push(e);
    const kept = exponents.length > MAX_TICKS ? exponents.filter((e) => e % 2 === 0) : exponents;
    return kept.map((e) => 2 ** e);
}

export function tickLabel(v) {
    return String(+v.toPrecision(4));
}

// What to draw for a row on this axis:
//   { kind: 'none', reason }        nothing to draw
//   { kind: 'offscale', side }      the estimate itself is beyond the axis ('low' | 'high')
//   { kind: 'point', or, lo, hi, loClipped, hiClipped }  lo/hi are clamped to the domain
export function markFor(row, domain) {
    if (row.orientation === 'unresolved') return { kind: 'none', reason: UNRESOLVED_NOTE };
    if (!(row.or > 0)) return { kind: 'none', reason: 'no effect estimate' };
    if (row.or < domain[0]) return { kind: 'offscale', side: 'low' };
    if (row.or > domain[1]) return { kind: 'offscale', side: 'high' };
    if (isMissing(row.se)) return { kind: 'point', or: row.or, lo: row.or, hi: row.or, loClipped: false, hiClipped: false };
    // An overflowed (null) bound is treated as running off the axis.
    const loClipped = isMissing(row.or_ci_low) || row.or_ci_low < domain[0];
    const hiClipped = isMissing(row.or_ci_high) || row.or_ci_high > domain[1];
    return {
        kind: 'point',
        or: row.or,
        lo: loClipped ? domain[0] : row.or_ci_low,
        hi: hiClipped ? domain[1] : row.or_ci_high,
        loClipped,
        hiClipped,
    };
}

// Side of a cohort's square: its area is proportional to its weight, with a floor.
export function squareSide(weightPct, maxWeightPct) {
    if (!(weightPct > 0) || !(maxWeightPct > 0)) return MIN_SIDE;
    const side = Math.max(MIN_SIDE, MAX_SIDE * Math.sqrt(weightPct / maxWeightPct));
    return Math.round(side * 100) / 100;
}

// A line of tooltip text, or null when every value in it is missing.
function line(values, text) {
    return values.every(isMissing) ? null : text;
}

function count(n) {
    return isMissing(n) ? 'NA' : String(n);
}

// Lines for the hover text of a row, for a pooled ('ma') or a cohort row.
export function tooltipLines(row, level) {
    const lines = [
        line([row.or, row.or_ci_low, row.or_ci_high], `OR ${fmtOrCi(row)}`),
        line([row.beta, row.se], `beta ${fmtFull(row.beta)}, se ${fmtFull(row.se)}`),
        `p ${row.pvalue_str ?? 'NA'}`,
    ];
    if (level === 'ma') {
        lines.push(
            line([row.freq], `freq ${fmtFull(row.freq)}`),
            line([row.ncases, row.ncontrols], `cases ${count(row.ncases)}, controls ${count(row.ncontrols)}`),
            line([row.i2, row.het_p], `I² ${fmtFull(row.i2)}%, het p ${fmtFull(row.het_p)}`),
            line([row.direction], `direction ${row.direction}`),
        );
    } else {
        lines.push(
            line([row.eaf, row.info], `EAF ${fmtFull(row.eaf)}, info ${fmtFull(row.info)}`),
            line([row.cases, row.controls], `cases ${count(row.cases)}, controls ${count(row.controls)}`),
            line([row.weight_pct], `weight ${fmtFull(row.weight_pct)}%`),
            line([row.rsid], row.rsid),
            ORIENTATION_NOTE[row.orientation] ?? null,
        );
    }
    return lines.filter((l) => l !== null);
}

// The plot's title, which the SVG/PNG export carries (the page header is not in it):
// "6:31274954:T:A · effect allele A · rs12199223", the rsID only when one is known; '' with no marker.
export function plotTitle(marker, rsid) {
    if (!marker) return '';
    return [marker, `effect allele ${marker.split(':')[3]}`, rsid].filter(Boolean).join(' · ');
}

// "6:31274954:T:A" -> "forest_6_31274954_T_A.svg"
export function plotFilename(marker, ext) {
    return `forest_${marker.replace(/[^A-Za-z0-9]+/g, '_')}.${ext}`;
}
