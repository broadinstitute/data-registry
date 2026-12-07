// Helpers for the per-locus "Forest data (TSV)" download on the SGC MA page. Pure
// functions, unit-tested in test/sgcForest.spec.js and imported by pages/sgc/ma.vue.
import { canRunSgcMa } from './sgcMa';

// The variant id the API expects: chrom:pos:ref:alt, with the marker's REF and ALT
// as the top loci list them (the response is aligned to ALT).
export function forestVariant(locus) {
    return `${locus.chromosome}:${locus.position}:${locus.ref}:${locus.alt}`;
}

// Download filename. Built client-side so we do not depend on the API's
// Content-Disposition header being CORS-exposed.
export function forestFilename(phenotype, locus) {
    return `forest_${phenotype}_${locus.chromosome}_${locus.position}_${locus.ref}_${locus.alt}.tsv`;
}

// The endpoint is reviewer-only (sgc-review-data, same gate as the meta.tsv.gz
// download) and only runs whose summary.json carries `forest_index` can answer it.
export function canDownloadForest(permissions, summary) {
    return canRunSgcMa(permissions) && !!summary?.forest_index;
}
