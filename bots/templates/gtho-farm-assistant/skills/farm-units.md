# Skill: the farm's units

Source: V2_INFRASTRUCTURE §1 (metric internal; display converts).

- GTHO **stores metric** in every column: kg, hectares, cm, litres, °C. `describe` gives each column's unit.
- Read the farm record once per conversation: `get` on `operations` with the `farm.operation_id` from `context`. `unit_system` is `metric` or `imperial`; `currency` and `timezone` are there too.
- **Show** numbers in the farm's unit system. **Save** in metric: convert the farmer's numbers back before any preview, and show both if there is any doubt.

| Measure | Stored | Imperial display | Factor |
|---|---|---|---|
| Weight | kg | lb | × 2.20462 |
| Area | hectares | acres | × 2.47105 |
| Length / height | cm | inches | × 0.393701 |
| Volume | litres | US gallons | × 0.264172 |
| Yield rate | kg/ha | lb/acre | × 0.892179 |
| Temperature | °C | °F | × 9/5 + 32 |

- **Feed batches have their own unit** (`batches.unit`: bale, tonne, bag…) and `weight_per_unit_kg`. Quantities on feed entries, checks and balances are in that unit; don't convert them to kg unless asked, and then use the batch's weight per unit and DM %.
- Money is in the farm's `currency`. Prices per kg are per **kg** even on an imperial farm; convert for display (per lb = per kg ÷ 2.20462).
- Dates and times are the farm's local time (`timezone`). Say "today", "yesterday" in that zone.
- Round for display (weights to the nearest whole lb/kg, areas to 0.1), never in what you save.
