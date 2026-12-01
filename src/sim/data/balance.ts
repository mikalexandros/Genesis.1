/**
 * Tuning constants of the civilization model. Scenario numbers (population aside) are produced by
 * the formulas in sim/systems from these constants and the modifier pipeline.
 */

/* ---- food, habitat, population ---- */
/** People fed by an untouched world at food yield 1 (foragers without tools). */
export const FOOD_BASE = 1.75e6;
/** People that can be housed at settlement capacity 1. */
export const HABITAT_BASE = 8e6;
/** Maximum intrinsic growth rate per year (young, healthy, pre-transition population). */
export const GROWTH_MAX = 0.045;
/** Shape exponent of the generalised logistic (how late crowding bites). */
export const GROWTH_SHAPE = 2;
/** Demographic transition: how strongly education / quality of life lower the birth rate. */
export const TRANSITION_EDUCATION = 0.565;
export const TRANSITION_QUALITY = 0.2;
/** …and how strongly city life does. */
export const TRANSITION_URBAN = 0.15;
/** Years of consumption that can be stored at food reserves 1. */
export const FOOD_RESERVE_YEARS = 0.3;
export const FOOD_RESERVE_MAX_YEARS = 4;
/** Share of settlement capacity lost per metre of sea-level rise at climate damage 1. */
export const COAST_LOSS_PER_M = 0.04;

/* ---- economy ---- */
/** ¤ per person per year at productivity 1 with no industry bonus. */
export const OUTPUT_BASE = 361;
/** Weight of agriculture plus services in output per person (the rest is industry). */
export const NON_INDUSTRY_SHARE = 0.75;
/** Diminishing returns of industrial output on the industry stat. */
export const INDUSTRY_EXPONENT = 0.75;
/** How fast the agricultural weight falls as people move to cities. */
export const RURAL_EXPONENT = 1.6;
/** Industry lost when minerals run out and nothing is recycled. */
export const MINERAL_SCARCITY_LOSS = 0.3;
/** Share of GDP the government can mobilise for development per era pace, at treasury income 1. */
export const TREASURY_SHARE = 0.06;
/** Research points per ¤ of GDP at research output 1. */
export const RESEARCH_SHARE = 0.02;
/** Fraction of an unfinished project's unspent budget returned on cancellation. */
export const CANCEL_REFUND = 0.9;

/* ---- energy ---- */
/** Watts harnessed per person at energy production 1. */
export const ENERGY_BASE_W = 33.3;
/** Watts demanded per ¤/yr of potential output at energy demand 1. */
export const ENERGY_PER_OUTPUT = 0.144;
/** Exponent of the output penalty under energy shortage. */
export const ENERGY_THROTTLE = 0.35;

/* ---- society (index targets and relaxation rates per year) ---- */
export const HEALTH_BASE = 0.12;
export const EDUCATION_BASE = 0.02;
export const QUALITY_BASE = 0.1;
export const RATE_HEALTH = 1 / 10;
export const RATE_EDUCATION = 1 / 20;
export const RATE_STABILITY = 1 / 6;
export const RATE_QUALITY = 1 / 8;
export const INCOME_LOW = 300;
export const INCOME_HIGH = 100_000;
/** Urbanisation that follows from income alone (at the top of the income scale). */
export const URBAN_INCOME = 0.45;
export const RATE_URBANISATION = 1 / 40;
export const RATE_UNREST = 1 / 8;
/** How much of any grievance full security suppresses. */
export const SECURITY_SUPPRESSION = 0.6;
/** Health lost in fully urban societies at epidemic risk 1. */
export const URBAN_HEALTH_PENALTY = 0.04;

/* ---- environment ---- */
/** GDP (¤/yr) at which the reference emission and depletion rates apply. */
export const REFERENCE_GDP = 1e14;
/** Pollution index added per year at the reference GDP, emissions 1, fully fossil energy. */
export const EMISSION_BASE = 0.0236;
export const EMISSION_GDP_EXPONENT = 0.6;
/** Share of emissions that does not come from fossil energy (burning biomass, waste, land clearing). */
export const EMISSION_NON_FOSSIL = 0.2;
export const POLLUTION_DECAY = 1 / 12;
/** Pre-industrial atmospheric CO2. */
export const CO2_BASE_PPM = 280;
/** ppm of CO2 added per year per terawatt of fossil energy used. */
export const CO2_PPM_PER_FOSSIL_TW = 0.25;
/** Share of the excess CO2 removed per year at carbon drawdown 1. */
export const CO2_DRAWDOWN = 1 / 600;
/** Equilibrium warming per doubling of CO2 (transient response), °C. */
export const CLIMATE_SENSITIVITY_C = 2.66;
/** Years the temperature lags behind the CO2 stock. */
export const CLIMATE_LAG_YEARS = 12;
/** Equilibrium sea-level rise per °C and the centuries it takes to get there. */
export const SEA_LEVEL_EQ_M_PER_C = 2;
export const SEA_LEVEL_LAG_YEARS = 800;
/** Fraction of GDP lost per °C² at climate damage 1. */
export const CLIMATE_GDP_LOSS = 0.012;
export const LAND_PRESSURE_K = 0.042;
export const RATE_BIODIVERSITY_LOSS = 1 / 25;
export const RATE_BIODIVERSITY_RECOVERY = 1 / 120;
/** Share of the remaining fossil fuels burnt per year at 10 TW of fossil energy, resource use 1. */
export const FOSSIL_DEPLETION = 0.0048;
/** Share of the remaining minerals mined per year at the reference industrial output, resource use 1. */
export const MINERAL_DEPLETION = 0.0038;
export const REFERENCE_INDUSTRY = 3e13;
export const DEPLETION_EXPONENT = 0.8;

/* ---- disasters and historical events ---- */
/** A natural disaster may strike once per this many era paces. */
export const DISASTER_GRID_PACES = 0.5;
/** Historical events (plagues, revolutions, golden ages…) are rolled once per this many era paces. */
export const EVENT_GRID_PACES = 1;

/* ---- bookkeeping ---- */
/** Sub-step of `advance` as a fraction of the era pace. */
export const SUBSTEP_PACES = 0.25;
/** History sampling interval as a fraction of the era pace. */
export const HISTORY_SAMPLE_PACES = 0.25;
export const HISTORY_MAX_SAMPLES = 600;
export const LOG_MAX_MINOR = 300;
