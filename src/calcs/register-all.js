/**
 * @file OI-0297 P1/PR-1 — imports every module that calls registerCalc(), for its side effect, so the
 * registry is complete wherever it is read: the Calculations screen, the connector calc_catalog
 * tool, scripts/gen-calc-index.mjs and the sync test. All of these modules are store-free (the
 * connector server already imports several of them). tests/unit/calc-catalog-sync.test.js fails
 * when a src/calcs file calls registerCalc() and is missing here.
 */
import './advanced.js';
import './bale-grazed.js';
import './bale-npk.js';
import './budget-batch-flag.js';
import './bull-exposure.js';
import './capacity.js';
import './core.js';
import './dmi-by-group-report.js';
import './event-dmi-actual.js';
import './event-feed-days.js';
import './event-npk-core.js';
import './f1-close-allocation.js';
import './farm-nutrient-balance.js';
import './feed-check-plausibility.js';
import './feed-forage.js';
import './feed-run-rate.js';
import './fertility-response.js';
import './fertilizer-equivalents.js';
import './trample-npk.js';
import './hay-harvested.js';
import './imported-fertility.js';
import './lactation.js';
import './location-metrics-reg.js';
import './location-report.js';
import './manure-capture.js';
import './map-data-report.js';
import './map-heat.js';
import './milk-calcs-reg.js';
import './stored-feed-inventory-report.js';
import './stored-feed-trace-report.js';
import './stored-feed-plan.js';
import './stored-forage-cost.js';
import './stored-forage-fill.js';
import './stored-forage-forecast.js';
import './stored-forage-lock.js';
import './stored-forage-scorecard.js';
import './survey-bale-ring.js';
import './winter-history.js';
import './dmi-by-animal-report.js';
