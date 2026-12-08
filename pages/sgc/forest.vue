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
                    <SGCForestPlot
                        v-else
                        ref="plotRef"
                        :rows="plotRows.rows"
                        :domain="plotRows.domain"
                        :title="marker ?? ''"
                        @retry="retry"
                    />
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
import { buildPlotRows } from "~/utils/sgcForestRows";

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
// eslint-disable-next-line no-unused-vars -- cohort loads (expanding an MA) go through it
const cohortQueue = createQueue(concurrencyLimit(config.public.sgcForestCohortConcurrency, 2));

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
// The variant's rsID, from the first loaded cohort row that has one.
const rsid = computed(() => Object.values(cohorts.value)
    .flatMap(o => (o.state === 'ok' ? o.data.groups?.[0]?.cohorts ?? [] : []))
    .find(row => row.rsid)?.rsid ?? null);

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
    marker.value = found.marker;
    choices.value = found.choices;
    mismatched.value = found.mismatched;
    const answered = Object.values(summaries.value).every(o => o.state !== 'loading');
    if (found.marker && answered && found.marker !== typed.value) {
        if (variantText.value.trim() === typed.value) variantText.value = found.marker;
        typed.value = found.marker;
        writeUrl();
    }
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

// The retry link on an MA row whose summary failed asks again, within the same draw.
function retry(runId) {
    if (summaries.value[runId]?.state !== 'error') return;
    summaries.value[runId] = { state: 'loading' };
    requestSummary(runId);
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
    variantText.value = link.variant;
    selection.value = options.value.filter(run => link.runIds.includes(run.id));
    if (link.variant && link.runIds.length) {
        draw({ variant: link.variant, runIds: link.runIds, open: link.open, chosen: null });
    }
});
</script>
