# Skill: the farm's units

Source: V2_INFRASTRUCTURE §1 (metric stored, display converts); ONBOARDING_PR_D §3.4 and T15.

How units and rounding are written to the farmer: GENERAL_RULES.

There are **two different rules**. Keep them apart.

## Settings (`set_farm_settings`): use the farm's units, as shown

The settings data gives each column's unit and current value **in the farm's units** (acres, inches, pounds, feet for the bale ring, dollars per pound for nutrient prices on an imperial farm, and so on). Send `values` **in those same units**. Do **not** convert. The app converts to the stored metric value the same way the Settings screen does and shows the card in the farm's units. Read the card back to the farmer before they approve.

## Records (`bulk_insert`, `insert`, `update`): stored units, per `describe`

GTHO **stores metric** in every column: kilograms, hectares, centimetres, litres. `describe` gives each column's unit. Rows you preview must be in that stored unit. So:

- **Read what the farmer said** in their farm's units. Find the farm's unit system with `get` on `operations` (the operation id comes from `context`) if the data doesn't make it clear; `unit_system` is `metric` or `imperial`.
- **Convert to the stored unit** before the preview, and **show the farmer the number in their own units** when you ask them to approve, so a unit mistake is easy to spot. If there's any doubt, show both.
- Conversions: pounds to kg ÷ 2.20462; acres to hectares ÷ 2.47105; inches to cm × 2.54; US gallons to litres × 3.78541.
- **Feed batches keep their own unit** (bale, tonne, bag…) with a weight per unit. Use the batch's unit; don't convert quantities unless asked.
- Money is in the farm's currency. Don't change currencies.
- Round only for what you say aloud, never in what you preview.

Ask which unit the farmer means whenever it isn't clear ("Is that pounds or kilograms?").
