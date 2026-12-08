<template>
    <div class="grid">
        <div class="col-12">
            <div v-if="!canView" class="card">
                <p class="m-0">You need reviewer data access</p>
            </div>
            <template v-else>
                <div class="card">
                    <h5 class="mb-4">SGC Forest Plot</h5>
                    <div class="mb-3">
                        <label for="forest-variant" class="block font-medium mb-2">Variant</label>
                        <div class="flex flex-wrap align-items-center gap-3">
                            <InputText
                                id="forest-variant"
                                v-model="variantText"
                                class="w-20rem"
                                :class="{ 'p-invalid': variantError }"
                                placeholder="e.g. 6:31274954 or 6:31274954:T:A"
                                aria-describedby="forest-variant-error"
                                @keydown.enter="plot"
                            />
                            <Button label="Plot" icon="pi pi-chart-bar" :disabled="!canPlot" @click="plot" />
                            <span class="text-sm text-gray-600">{{ selection.length }} selected</span>
                            <small v-if="tooMany" class="p-error">Select at most 20 meta-analyses</small>
                        </div>
                        <small v-if="variantError" id="forest-variant-error" class="p-error block mt-2">{{ variantError }}</small>
                    </div>
                    <Message v-if="truncated" severity="warn" :closable="false">
                        Only the first 20 meta-analyses in the link are shown
                    </Message>

                    <DataTable
                        v-model:selection="selection"
                        v-model:filters="filters"
                        :value="options"
                        :loading="loadingOptions"
                        selectionMode="multiple"
                        :metaKeySelection="false"
                        dataKey="id"
                        filterDisplay="row"
                        :paginator="options.length > 10"
                        :rows="10"
                        responsiveLayout="scroll"
                        stripedRows
                        class="p-datatable-sm"
                    >
                        <template #empty>No finished METAL meta-analyses.</template>
                        <Column selectionMode="multiple" headerStyle="width: 3rem" />
                        <Column field="phenotype" header="Phenotype" :showFilterMenu="false">
                            <template #body="{ data }">
                                <span class="font-medium">{{ data.phenotype }}</span>
                            </template>
                            <template #filter="{ filterModel, filterCallback }">
                                <InputText
                                    v-model="filterModel.value"
                                    type="text"
                                    @input="filterCallback()"
                                    class="p-column-filter"
                                    placeholder="Search phenotype"
                                />
                            </template>
                        </Column>
                        <Column field="ancestry" header="Ancestry" :showFilterMenu="false" />
                        <Column field="sex" header="Sex" :showFilterMenu="false" />
                        <Column field="label" header="Label" :showFilterMenu="false">
                            <template #body="{ data }">{{ data.label || '—' }}</template>
                        </Column>
                        <Column field="created_at" header="Created" :showFilterMenu="false">
                            <template #body="{ data }">{{ formatDate(data.created_at) }}</template>
                        </Column>
                        <Column field="n_cohorts_used" header="Cohorts used" :showFilterMenu="false">
                            <template #body="{ data }">{{ data.n_cohorts_used ?? '—' }}</template>
                        </Column>
                    </DataTable>
                </div>

                <div v-if="runs.length && !variantError" class="card">
                    <div class="flex flex-wrap align-items-baseline gap-3 mb-3">
                        <span class="text-xl font-semibold">{{ marker ?? typed }}</span>
                        <span v-if="marker" class="text-gray-600">effect allele: {{ marker.split(':')[3] }}</span>
                        <span v-if="rsid" class="text-gray-600">{{ rsid }}</span>
                    </div>
                    <div v-if="choices.length">
                        <p>several variants at {{ choices[0].split(':').slice(0, 2).join(':') }}: pick one</p>
                        <div class="flex flex-wrap gap-2">
                            <Button v-for="choice in choices" :key="choice" :label="choice" outlined size="small" @click="pick(choice)" />
                        </div>
                    </div>
                    <template v-else>
                        <div class="flex flex-wrap align-items-center gap-3 mb-3">
                            <Button :label="allOpen ? 'Collapse all' : 'Expand all'" :icon="allOpen ? 'pi pi-angle-double-up' : 'pi pi-angle-double-down'"
                                    :disabled="!expandable.length" outlined size="small" @click="expandOrCollapseAll" />
                            <Button label="Download SVG" icon="pi pi-download" :disabled="!canExport" outlined size="small" @click="downloadSvg" />
                            <Button label="Download PNG" icon="pi pi-image" :disabled="!canExport" outlined size="small" @click="downloadPng" />
                            <template v-if="cohortOptions.length">
                                <label for="forest-cohorts" class="font-medium">Cohorts shown</label>
                                <MultiSelect v-model="shownCohorts" inputId="forest-cohorts" :options="cohortOptions" filter class="w-20rem"
                                             :maxSelectedLabels="1" :selectedItemsLabel="`{0} of ${cohortOptions.length}`" placeholder="None" />
                            </template>
                        </div>
                        <SGCForestPlot
                            ref="plotRef"
                            :rows="plotRows.rows"
                            :domain="plotRows.domain"
                            :title="plotTitle(marker, rsid)"
                            @toggle="toggle"
                            @retry="retry"
                            @tsv="downloadTsv"
                        />
                    </template>
                </div>
            </template>
        </div>
        <Toast position="top-center" />
    </div>
</template>

<script setup>
import { onBeforeUnmount } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { useToast } from "primevue/usetoast";
import { FilterMatchMode } from 'primevue/api';
import { useUserStore } from "~/stores/UserStore";
import {
    MAX_FOREST_RUNS, parseForestQuery, forestQuery, forestRunOptions, compareRuns, concurrencyLimit,
    createQueue, errorOutcome, variantErrorOf, reconcileMarkers,
} from "~/utils/sgcForestPlot";
import { buildPlotRows, cohortNames, expandableRunIds, firstRsid, hiddenAfterTick } from "~/utils/sgcForestRows";
import { plotFilename, plotTitle } from "~/utils/sgcForestDraw";
import { forestFilename } from "~/utils/sgcForest";

definePageMeta({
    layout: 'sgc'
});

const toast = useToast();
const config = useRuntimeConfig();
const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const sgcAxios = useSGCAxios(config, undefined, (error) => Promise.reject(error));

// Cohort-level effects are reviewer-only (sgc-review-data), like the MA page's forest TSV.
const canView = computed(() => userStore.canRunSgcMa());

// The API host is small and shared, so the page keeps at most this many /api/sgc/forest
// requests in flight: summaries (cohorts=false) and cohort loads (cohorts=true).
const summaryQueue = createQueue(concurrencyLimit(config.public.sgcForestSummaryConcurrency, 4));
const cohortQueue = createQueue(concurrencyLimit(config.public.sgcForestCohortConcurrency, 2));
// Loaded cohort answers, kept for the page's life (across redraws): `${marker}|${runId}` -> outcome.
const cohortCache = new Map();

// Inputs: the MA picker and the variant box. Changing them does not redraw until Plot.
const options = ref([]);
const loadingOptions = ref(false);
const selection = ref([]);
const variantText = ref('');
const truncated = ref(false);
const filters = ref({ phenotype: { value: null, matchMode: FilterMatchMode.CONTAINS } });

// The plot being drawn. `generation` counts draws, so answers to an earlier draw are dropped.
const generation = ref(0);
const typed = ref('');          // the variant the draw asks for; the full marker once it settles
const runs = ref([]);           // run objects, in plot order
const summaries = ref({});      // { [runId]: outcome } of the cohorts=false requests
const cohorts = ref({});        // { [runId]: outcome } of the cohorts=true requests
const open = ref(new Set());    // run ids expanded to their cohorts
const hidden = ref(new Set());  // cohort names not shown
const marker = ref(null);       // the chrom:pos:ref:alt every drawn row is for
const chosen = ref(null);       // the marker the user picked from `choices`
const choices = ref([]);
const mismatched = ref([]);
const variantError = ref(null);
const plotRef = ref(null);

// The page stops once a navigation away starts: queued requests are skipped and late answers
// dropped (the generation bump), and nothing writes the URL. The next page's auth check and
// code load run before this page unmounts, and a router.replace in that window would cancel
// the user's navigation; after it, the replace would land on the next page's URL.
let leaving = false;
function stop() {
    leaving = true;
    generation.value += 1;
}
onBeforeRouteLeave(stop);
onBeforeUnmount(stop);

const tooMany = computed(() => selection.value.length > MAX_FOREST_RUNS);
const canPlot = computed(() => variantText.value.trim() !== '' && selection.value.length > 0 && !tooMany.value);
const optionById = computed(() => new Map(options.value.map(run => [run.id, run])));
const plotRows = computed(() => buildPlotRows({
    runs: runs.value, summaries: summaries.value, cohorts: cohorts.value,
    open: open.value, hidden: hidden.value, mismatched: mismatched.value,
}));
const rsid = computed(() => firstRsid(cohorts.value));
// The runs that can expand to their cohorts; the button reads Collapse all once they all are.
const expandable = computed(() => expandableRunIds({ runs: runs.value, summaries: summaries.value, mismatched: mismatched.value }));
const allOpen = computed(() => expandable.value.length > 0 && expandable.value.every(id => open.value.has(id)));
// Cohorts shown: every cohort in the loaded answers, ticked unless hidden. Newly loaded
// cohorts are shown; `hidden` outlives redraws but is not in the URL. Ticking only changes the
// names listed now: a cohort hidden earlier that is not loaded at the moment stays hidden.
const cohortOptions = computed(() => cohortNames(cohorts.value));
const shownCohorts = computed({
    get: () => cohortOptions.value.filter(name => !hidden.value.has(name)),
    set: (ticked) => { hidden.value = hiddenAfterTick(hidden.value, cohortOptions.value, ticked); },
});

function formatDate(value) {
    if (!value) return '—';
    return new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// A run from the picker, or a stand-in for an id the picker doesn't offer (an old or
// hand-edited link): it is still requested, so its row shows the API's 404/422 text.
function runFor(id) {
    return optionById.value.get(id) ?? { id, phenotype: `run ${id.slice(0, 8)}` };
}

function writeUrl() {
    if (leaving) return;
    const query = forestQuery({ variant: typed.value, runIds: runs.value.map(r => r.id), open: [...open.value] });
    router.replace({ path: '/sgc/forest', query });
}

// Starts a plot of `runIds` at `variant`: every run's summary is requested afresh and its
// row fills in as the answer lands. `open` ids that are not among the runs are dropped.
function draw({ variant, runIds, open: openIds, chosen: pick }) {
    generation.value += 1;
    runs.value = runIds.map(runFor).sort(compareRuns);
    const ids = runs.value.map(r => r.id);
    typed.value = variant;
    summaries.value = Object.fromEntries(ids.map(id => [id, { state: 'loading' }]));
    cohorts.value = {};
    open.value = new Set(openIds.filter(id => ids.includes(id)));
    marker.value = null;
    chosen.value = pick;
    settle();
    writeUrl();
    ids.forEach(requestSummary);
}

// Queues one run's summary request for the current draw. The queue can't cancel, so the
// request is skipped if another draw has started by its turn (a new Plot never waits behind
// an old one's queue), and its answer is dropped if one started while it was out.
function requestSummary(runId) {
    const gen = generation.value;
    const variant = typed.value;
    summaryQueue(async () => {
        if (gen !== generation.value) return;
        let outcome;
        try {
            const { data } = await sgcAxios.get('/api/sgc/forest', { params: { variant, run_id: runId, cohorts: false } });
            outcome = { state: 'ok', data };
        } catch (error) {
            outcome = errorOutcome(error);
        }
        if (gen !== generation.value) return;
        summaries.value[runId] = outcome;
        settle();
    });
}

// After each answer: the variant error for the box, and which marker the plot draws (or
// the markers to choose from; a full marker that is among them, as from a link to a picked
// marker, is kept as if picked). Once every run has answered, a typed position or differently
// written variant is replaced by the full marker, in the URL and in the box.
function settle() {
    variantError.value = variantErrorOf(summaries.value);
    const found = reconcileMarkers(summaries.value, chosen.value, typed.value);
    // Cohort rows are for one marker: if a later answer moves it, those loaded go.
    if (found.marker !== marker.value) cohorts.value = {};
    marker.value = found.marker;
    choices.value = found.choices;
    mismatched.value = found.mismatched;
    const answered = Object.values(summaries.value).every(o => o.state !== 'loading');
    if (found.marker && answered && found.marker !== typed.value) {
        if (variantText.value.trim() === typed.value) variantText.value = found.marker;
        typed.value = found.marker;
        writeUrl();
    }
    loadOpenCohorts();
}

// Expanded runs that can show cohorts but have none yet load them: a link's `open` once the
// marker settles, and an expanded run whose summary lands later.
function loadOpenCohorts() {
    expandable.value.filter(id => open.value.has(id) && !cohorts.value[id]).forEach(id => loadCohorts(id));
}

// Puts a run's cohort rows for the current marker in `cohorts`: from the cache, else from a
// cohorts=true request on the cohort queue (2 at a time). Like a summary request, it is skipped
// if the draw or the marker has moved on by its turn, and its answer is not shown if they moved
// on while it was out. Only ok answers are cached, so a failed load is asked again; the key is
// the request's own, so an ok answer is cached even when it arrives late, and a load whose key
// was cached while it waited uses that answer without asking.
function loadCohorts(runId) {
    const variant = marker.value;
    const state = cohorts.value[runId]?.state;
    if (!variant || state === 'ok' || state === 'loading') return;
    const key = `${variant}|${runId}`;
    if (cohortCache.has(key)) {
        cohorts.value[runId] = cohortCache.get(key);
        return;
    }
    cohorts.value[runId] = { state: 'loading' };
    const gen = generation.value;
    const current = () => gen === generation.value && variant === marker.value;
    cohortQueue(async () => {
        if (!current()) return;
        if (cohortCache.has(key)) {
            cohorts.value[runId] = cohortCache.get(key);
            return;
        }
        let outcome;
        try {
            const { data } = await sgcAxios.get('/api/sgc/forest', { params: { variant, run_id: runId, cohorts: true } });
            outcome = { state: 'ok', data };
        } catch (error) {
            outcome = errorOutcome(error);
        }
        if (outcome.state === 'ok') cohortCache.set(key, outcome);
        if (!current()) return;
        cohorts.value[runId] = outcome;
    });
}

// ▸/▾ on an MA row, and Expand all / Collapse all. Both write `open` to the URL; expanding
// loads cohorts. Nothing happens once a navigation away has started.
function toggle(runId) {
    if (leaving) return;
    const next = new Set(open.value);
    if (!next.delete(runId)) next.add(runId);
    open.value = next;
    writeUrl();
    if (next.has(runId) && expandable.value.includes(runId)) loadCohorts(runId);
}

function expandOrCollapseAll() {
    if (leaving) return;
    const expand = !allOpen.value;
    open.value = expand ? new Set([...open.value, ...expandable.value]) : new Set();
    writeUrl();
    if (expand) expandable.value.forEach(id => loadCohorts(id));
}

// Plot and the marker buttons act on this page, so a navigation away that never completed
// is over.
function plot() {
    if (!canPlot.value) return;
    leaving = false;
    truncated.value = false;
    draw({ variant: variantText.value.trim(), runIds: selection.value.map(r => r.id), open: [...open.value], chosen: null });
}

function pick(choice) {
    leaving = false;
    variantText.value = choice;
    draw({ variant: choice, runIds: runs.value.map(r => r.id), open: [...open.value], chosen: choice });
}

// The retry link asks again within the same draw: on an MA row whose summary failed, for the
// summary; on the row under an expanded MA whose cohorts failed, for its cohorts.
function retry(runId) {
    if (leaving) return;
    if (summaries.value[runId]?.state === 'error') {
        summaries.value[runId] = { state: 'loading' };
        requestSummary(runId);
    } else if (cohorts.value[runId]?.state === 'error' && expandable.value.includes(runId)) {
        loadCohorts(runId);
    }
}

// Exports. With no marker yet, or no pooled mark (before the first answer, or only error
// rows), there is no plot worth saving; while a row is still loading, it would be saved as
// "loading…".
const canExport = computed(() => Boolean(marker.value)
    && plotRows.value.rows.some(row => row.level === 'ma' && row.mark?.kind === 'point')
    && !plotRows.value.rows.some(row => row.loading));

// Saves a blob through a temporary anchor, as the MA page's downloadForest does.
function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Some Firefox/Safari versions cancel a download whose URL is revoked at once.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function downloadFailed(what, error) {
    console.error(`Error downloading ${what}:`, error);
    toast.add({ severity: 'error', summary: 'Error', detail: `Failed to download ${what}. Please try again.`, life: 5000 });
}

// The plot as the page shows it (expanded rows, hidden cohorts), without its controls.
const plotSvgBlob = () => new Blob([plotRef.value.svgMarkup()], { type: 'image/svg+xml' });
const downloadSvg = () => saveBlob(plotSvgBlob(), plotFilename(marker.value, 'svg'));

// The same SVG drawn on a white canvas at twice its size.
async function downloadPng() {
    const filename = plotFilename(marker.value, 'png');
    const url = URL.createObjectURL(plotSvgBlob());
    try {
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = 2 * image.naturalWidth;
        canvas.height = 2 * image.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(2, 2);
        ctx.drawImage(image, 0, 0);
        const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!png) throw new Error('the canvas could not be saved as a PNG');
        saveBlob(png, filename);
    } catch (error) {
        downloadFailed('plot image', error);
    } finally {
        URL.revokeObjectURL(url);
    }
}

// The TSV icon on an MA row: the MA page's forest TSV for this run, at the plot's marker. Like
// a cohort load it reads every cohort file, so it waits its turn on the cohort queue, and it is
// skipped if a navigation away has started by then.
const tsvBusy = new Set();
async function downloadTsv(runId) {
    const variant = marker.value;
    if (leaving || !variant || tsvBusy.has(runId)) return;
    const run = runs.value.find(r => r.id === runId);
    tsvBusy.add(runId);
    try {
        const data = await cohortQueue(async () => {
            if (leaving) return null;
            const response = await sgcAxios.get('/api/sgc/forest', { params: { variant, run_id: runId, format: 'tsv' }, responseType: 'blob' });
            return response.data;
        });
        if (!data) return;
        // (Not named `ref`: a local of that name stops Nuxt auto-importing Vue's ref in this file.)
        const [chromosome, position, refAllele, altAllele] = variant.split(':');
        saveBlob(data, forestFilename(run.phenotype, { chromosome, position, ref: refAllele, alt: altAllele }));
    } catch (error) {
        downloadFailed('forest data', error);
    } finally {
        tsvBusy.delete(runId);
    }
}

async function loadOptions() {
    loadingOptions.value = true;
    try {
        const { data } = await sgcAxios.get('/api/sgc/ma/results');
        options.value = forestRunOptions(data);
    } catch (error) {
        console.error('Error loading meta-analysis results:', error);
        toast.add({
            severity: 'error',
            summary: 'Error',
            detail: 'Failed to load meta-analysis results. Please try again.',
            life: 5000
        });
    } finally {
        loadingOptions.value = false;
    }
}

// A link fills the inputs and draws at once.
onMounted(async () => {
    if (!canView.value) return;
    await loadOptions();
    if (leaving) return;
    const link = parseForestQuery(route.query);
    truncated.value = link.truncated;
    // A link without a variant leaves alone what was typed while the picker loaded.
    if (link.variant) variantText.value = link.variant;
    selection.value = options.value.filter(run => link.runIds.includes(run.id));
    if (link.variant && link.runIds.length) {
        draw({ variant: link.variant, runIds: link.runIds, open: link.open, chosen: null });
    }
});
</script>
