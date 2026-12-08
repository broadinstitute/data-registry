<template>
    <div ref="wrap" style="width: 100%; overflow-x: auto">
        <svg ref="svgEl" />
    </div>
</template>

<script setup>
// The forest plot of the SGC forest page. It only draws: the page shapes the rows with
// buildPlotRows (utils/sgcForestRows.js) and acts on the toggle / retry / tsv events.
// Everything is styled with attributes and an inlined <style>, so svgMarkup() exports
// exactly what the page shows.
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { select, scaleLog } from 'd3';
import { orTicks, tickLabel } from '~/utils/sgcForestDraw';

const props = defineProps({
    rows: { type: Array, required: true },
    domain: { type: Array, required: true },
    title: { type: String, default: '' },
});
const emit = defineEmits(['toggle', 'retry', 'tsv']);
defineExpose({ svgMarkup });

const SVG_NS = 'http://www.w3.org/2000/svg';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const FONT = 'Helvetica, Arial, sans-serif';
const FONT_RULE = `.fp-svg text { font-family: ${FONT}; font-size: 12px; white-space: pre; }`;
// Layout, in px: outer padding, title line, one row, the axis band, the two fixed text
// columns and the gaps around the plot area, which takes the rest (at least MIN_PLOT).
const PAD = 8;
const TITLE_H = 30;
const ROW_H = 22;
const AXIS_H = 44;
const LABEL_W = 256;
const STATS_W = 416;
const GAP = 12;
const MIN_PLOT = 200;
const FIXED_W = 2 * PAD + LABEL_W + 2 * GAP + STATS_W;
// A container narrower than FIXED_W + MIN_PLOT shows the drawing scaled down to fit, but
// never below this factor (text stays near 10px); past that the wrapper scrolls instead.
const MIN_SCALE = 0.8;
// Inside the columns: label indents, room kept for the ⚠, where the count (or a cohort's
// note) starts in the stats column, and mark sizes.
const MA_INDENT = 16;
const COHORT_INDENT = 30;
const WARN_W = 16;
const COUNT_X = 240;
const RETRY_W = 44;
const DIAMOND_H = 6;
const HOLLOW_SIDE = 7;
const EDGE_ARROW = 9;
// Notes use #6b7280 (about 4.8:1 on white); #9ca3af is only for the label and stats of muted rows.
const COLOR = {
    text: '#1f2937', secondary: '#6b7280', note: '#6b7280', muted: '#9ca3af', ma: '#4338ca', cohort: '#1f2937',
    link: '#4f46e5', warn: '#b45309', rule: '#e5e7eb',
};
// Arrowhead markers, one per mark colour; ids are unique to this instance.
const uid = `fp${Math.random().toString(36).slice(2, 8)}`;
const ARROWS = { ma: COLOR.ma, cohort: COLOR.cohort, muted: COLOR.muted };

const wrap = ref(null);
const svgEl = ref(null);
const width = ref(0);
let observer = null;

onMounted(() => {
    width.value = Math.floor(wrap.value.clientWidth);
    observer = new ResizeObserver(([entry]) => { width.value = Math.floor(entry.contentRect.width); });
    observer.observe(wrap.value);
});
onBeforeUnmount(() => observer?.disconnect());
watch([() => props.rows, () => props.domain, () => props.title, width], draw, { flush: 'post' });

// Sets `full` as the node's text, cut with "…" to fit maxWidth (the full text then goes in a
// <title>). Returns the drawn width.
function fitText(node, full, maxWidth) {
    node.textContent = full;
    if (node.getComputedTextLength() <= maxWidth) return node.getComputedTextLength();
    let lo = 0;
    let hi = full.length - 1;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        node.textContent = `${full.slice(0, mid)}…`;
        if (node.getComputedTextLength() <= maxWidth) lo = mid;
        else hi = mid - 1;
    }
    node.textContent = `${full.slice(0, lo).trimEnd()}…`;
    const drawn = node.getComputedTextLength();
    select(node).append('title').text(full);
    return drawn;
}

const addText = (parent, x, text, fill) => parent.append('text').attr('x', x).attr('dy', '0.35em').attr('fill', fill).text(text);

// A control's accessible name: its action and the row it acts on ("Show cohorts for <MA label>"),
// so a plot of many MAs has no two alike. The row under an expanded MA has no label of its own,
// so it is named after its MA.
function controlName(action, row) {
    const label = row.label || props.rows.find((r) => r.level === 'ma' && r.runId === row.runId)?.label;
    return label ? `${action} for ${label}` : action;
}

// A clickable, focusable text control; it is left out of exports (class fp-control).
function addControl(parent, x, text, event, runId, ariaLabel) {
    const fire = () => emit(event, runId);
    const g = parent.append('g').attr('class', 'fp-control').attr('role', 'button').attr('tabindex', 0)
        .attr('aria-label', ariaLabel).attr('transform', `translate(${x},0)`).style('cursor', 'pointer')
        .on('click', fire)
        .on('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fire();
            }
        });
    const t = addText(g, 0, text, COLOR.link);
    // A white backing: the hit area, and it keeps the OR 1 line from running through the text.
    g.insert('rect', 'text').attr('x', -3).attr('y', -9).attr('width', t.node().getComputedTextLength() + 6).attr('height', 18).attr('fill', '#ffffff');
    return { g, t };
}

function addDefs(svg, w, h) {
    svg.append('style').text(FONT_RULE);
    svg.append('rect').attr('width', w).attr('height', h).attr('fill', '#ffffff');
    const defs = svg.append('defs');
    for (const [name, color] of Object.entries(ARROWS)) {
        defs.append('marker').attr('id', `${uid}-${name}`).attr('viewBox', '0 0 10 10').attr('refX', 9).attr('refY', 5)
            .attr('markerWidth', 8).attr('markerHeight', 8).attr('markerUnits', 'userSpaceOnUse')
            .attr('orient', 'auto-start-reverse')
            .append('path').attr('d', 'M0,0L10,5L0,10Z').attr('fill', color);
    }
}

// A grey note (why there is no mark, or a placeholder's status), with a retry link if asked.
// A note that already ends in "retry" gets that word drawn as the link, in place.
function drawNote(parent, row, x, maxWidth) {
    const g = parent.append('g').attr('class', 'fp-note');
    if (row.tooltip.length) g.append('title').text(row.tooltip.join('\n'));
    const inPlace = row.retry && /\bretry$/.test(row.note);
    const text = inPlace ? row.note.slice(0, -'retry'.length) : row.note;
    const t = addText(g, x, '', COLOR.note);
    const drawn = fitText(t.node(), text, maxWidth - (row.retry ? RETRY_W : 0));
    g.insert('rect', 'text').attr('x', x - 3).attr('y', -9).attr('width', drawn + 6).attr('height', 18).attr('fill', '#ffffff');
    if (row.retry) addControl(parent, x + drawn + (inPlace ? 0 : 8), 'retry', 'retry', row.runId, controlName('Retry', row)).t.attr('text-decoration', 'underline');
}

function drawLabel(g, row, isMa, ink) {
    const x = PAD + (isMa ? MA_INDENT : COHORT_INDENT);
    if (row.expandable) {
        const c = addControl(g, PAD, row.expanded ? '▾' : '▸', 'toggle', row.runId, controlName(row.expanded ? 'Hide cohorts' : 'Show cohorts', row));
        c.g.attr('aria-expanded', String(row.expanded));
        c.t.attr('fill', COLOR.text);
    }
    const warn = row.warnings.length > 0;
    const right = PAD + LABEL_W - (warn ? WARN_W : 0);
    const label = addText(g, x, '', ink).attr('font-weight', isMa ? 700 : null);
    const drawn = fitText(label.node(), row.label, right - x);
    if (warn) addText(g, x + drawn + 4, '⚠', COLOR.warn).append('title').text(row.warnings.join('\n'));
}

// A diamond (MA) or a CI line plus square (cohort), or an arrow at the edge when off-scale.
function drawMark(plot, row, isMa, x, plotW) {
    const tone = row.muted ? 'muted' : isMa ? 'ma' : 'cohort';
    const color = ARROWS[tone];
    const arrow = `url(#${uid}-${tone})`;
    const m = row.mark;
    const g = plot.append('g').attr('class', 'fp-mark');
    if (row.tooltip.length) g.append('title').text(row.tooltip.join('\n'));
    if (m.kind === 'offscale') {
        const tip = m.side === 'high' ? plotW : 0;
        const base = m.side === 'high' ? plotW - EDGE_ARROW : EDGE_ARROW;
        g.append('rect').attr('x', Math.min(tip, base) - 3).attr('y', -ROW_H / 2).attr('width', EDGE_ARROW + 6).attr('height', ROW_H).attr('fill', 'transparent');
        g.append('path').attr('d', `M${tip},0L${base},-5L${base},5Z`).attr('fill', color);
        return;
    }
    const [xl, xo, xh] = [x(m.lo), x(m.or), x(m.hi)];
    g.append('rect').attr('x', xl - 3).attr('y', -ROW_H / 2 + 2).attr('width', xh - xl + 6).attr('height', ROW_H - 4).attr('fill', 'transparent');
    // A hollow square has no fill, so the CI line stops at its sides.
    const half = row.hollow ? HOLLOW_SIDE / 2 : 0;
    const segments = row.hollow
        ? [[xl, xo - half, m.loClipped, false], [xo + half, xh, false, m.hiClipped]]
        : [[xl, xh, m.loClipped, m.hiClipped]];
    for (const [x1, x2, start, end] of segments) {
        if (x2 - x1 <= 0 && !start && !end) continue;
        g.append('line').attr('x1', x1).attr('x2', Math.max(x1, x2)).attr('stroke', color).attr('stroke-width', 1.5)
            .attr('marker-start', start ? arrow : null).attr('marker-end', end ? arrow : null);
    }
    if (isMa) {
        const [l, r] = [Math.min(xl, xo - 2), Math.max(xh, xo + 2)];
        g.append('polygon').attr('points', `${l},0 ${xo},${-DIAMOND_H} ${r},0 ${xo},${DIAMOND_H}`).attr('fill', color);
        return;
    }
    const side = row.hollow ? HOLLOW_SIDE : row.size;
    g.append('rect').attr('x', xo - side / 2).attr('y', -side / 2).attr('width', side).attr('height', side)
        .attr('fill', row.hollow ? 'none' : color).attr('stroke', row.hollow ? color : null).attr('stroke-width', row.hollow ? 1.5 : null);
}

// `stats`, then the MA's cohort count (or a drawn cohort's note) at a common offset, then
// the MA's TSV link.
function drawStats(g, row, isMa, ink, statsX) {
    let end = statsX;
    if (row.stats) end += addText(g, statsX, row.stats, ink).node().getComputedTextLength();
    const extra = isMa ? row.count : row.mark.kind !== 'none' ? row.note : '';
    const tone = !isMa ? COLOR.note : row.muted ? COLOR.muted : COLOR.secondary;
    if (extra) {
        const x = Math.max(statsX + COUNT_X, end + GAP);
        end = x + addText(g, x, extra, tone).node().getComputedTextLength();
    }
    if (row.tsv) addControl(g, end + GAP, 'TSV', 'tsv', row.runId, controlName('Download TSV', row)).t.attr('text-decoration', 'underline');
}

function drawRow(svg, row, i, lay, x) {
    const isMa = row.level === 'ma';
    const g = svg.append('g').attr('class', 'fp-row').attr('transform', `translate(0,${TITLE_H + (i + 0.5) * ROW_H})`);
    if (isMa && i > 0) {
        g.append('line').attr('x1', PAD).attr('x2', lay.svgW - PAD).attr('y1', -ROW_H / 2).attr('y2', -ROW_H / 2).attr('stroke', COLOR.rule);
    }
    if (row.key.endsWith(':status')) {
        drawNote(g, row, PAD + COHORT_INDENT, lay.svgW - 2 * PAD - COHORT_INDENT);
        return;
    }
    const ink = row.muted ? COLOR.muted : COLOR.text;
    drawLabel(g, row, isMa, ink);
    const plot = g.append('g').attr('transform', `translate(${lay.plotX},0)`);
    if (row.mark.kind === 'none') drawNote(plot, row, 0, lay.plotW + (row.stats || row.count ? 0 : GAP + STATS_W));
    else drawMark(plot, row, isMa, x, lay.plotW);
    drawStats(g, row, isMa, ink, lay.statsX);
}

// Labels for every power of 2 if they fit, else for every 2nd, 4th, … (1 is always kept).
function labelledTicks(ticks, x) {
    const exp = (t) => Math.round(Math.log2(t));
    const roomFor = (a, b) => 3.5 * (tickLabel(a).length + tickLabel(b).length) + 8;
    for (let step = 1; step <= 64; step *= 2) {
        const kept = ticks.filter((t) => exp(t) % step === 0);
        if (kept.every((t, j) => j === 0 || x(t) - x(kept[j - 1]) >= roomFor(t, kept[j - 1]))) return new Set(kept);
    }
    return new Set([1]);
}

// The dashed line at OR 1, drawn before the rows so marks and notes sit on top of it.
function drawReference(svg, x, lay, rowCount) {
    const [lo, hi] = props.domain;
    if (!(lo <= 1 && hi >= 1)) return;
    svg.append('line').attr('class', 'fp-ref').attr('x1', lay.plotX + x(1)).attr('x2', lay.plotX + x(1))
        .attr('y1', TITLE_H).attr('y2', TITLE_H + rowCount * ROW_H + 4)
        .attr('stroke', COLOR.secondary).attr('stroke-dasharray', '4 3');
}

function drawAxis(svg, x, lay, rowCount) {
    const y0 = TITLE_H + rowCount * ROW_H + 4;
    const g = svg.append('g').attr('class', 'fp-axis').attr('transform', `translate(${lay.plotX},0)`);
    g.append('line').attr('x2', lay.plotW).attr('y1', y0).attr('y2', y0).attr('stroke', COLOR.secondary);
    const ticks = orTicks(props.domain);
    const labelled = labelledTicks(ticks, x);
    for (const t of ticks) {
        g.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', y0).attr('y2', y0 + 4).attr('stroke', COLOR.secondary);
        if (labelled.has(t)) addText(g, x(t), tickLabel(t), COLOR.secondary).attr('y', y0 + 12).attr('text-anchor', 'middle');
    }
    addText(g, lay.plotW / 2, 'Odds ratio (log scale)', COLOR.secondary).attr('y', y0 + 28).attr('text-anchor', 'middle');
}

function draw() {
    if (!svgEl.value || !width.value) return;
    const svgW = Math.max(width.value, FIXED_W + MIN_PLOT);
    const plotW = svgW - FIXED_W;
    const lay = { svgW, plotW, plotX: PAD + LABEL_W + GAP, statsX: PAD + LABEL_W + GAP + plotW + GAP };
    const svgH = TITLE_H + props.rows.length * ROW_H + AXIS_H;
    const x = scaleLog().domain(props.domain).range([0, plotW]);
    const svg = select(svgEl.value);
    svg.selectAll('*').remove();
    svg.attr('class', 'fp-svg').attr('width', svgW).attr('height', svgH).attr('viewBox', `0 0 ${svgW} ${svgH}`)
        // 'group', not 'img': an img's children are presentational, which would hide the controls.
        .attr('role', 'group').attr('aria-label', props.title).attr('font-family', FONT).attr('font-size', 12)
        .style('display', 'block').style('max-width', '100%').style('height', 'auto')
        .style('min-width', `${Math.round(svgW * MIN_SCALE)}px`);
    addDefs(svg, svgW, svgH);
    fitText(addText(svg, PAD, '', COLOR.text).attr('y', TITLE_H / 2).attr('font-weight', 700).node(), props.title, svgW - 2 * PAD);
    drawReference(svg, x, lay, props.rows.length);
    props.rows.forEach((row, i) => drawRow(svg, row, i, lay, x));
    drawAxis(svg, x, lay, props.rows.length);
}

// The plot as a standalone SVG document: the live drawing at its own size, minus its controls
// and the on-page sizing style. With no controls left it is a plain image (role="img").
function svgMarkup() {
    if (!svgEl.value) return '';
    const clone = svgEl.value.cloneNode(true);
    clone.querySelectorAll('.fp-control').forEach((n) => n.remove());
    clone.removeAttribute('style');
    clone.setAttribute('role', 'img');
    clone.setAttributeNS(XMLNS_NS, 'xmlns', SVG_NS);
    return new XMLSerializer().serializeToString(clone);
}
</script>
