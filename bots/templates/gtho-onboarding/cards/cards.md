# Guided-setup card templates

Design owns this file. The card bundler reads it into the app; the assistant never sees it.
Grammar, fallback and renderer rules: SETUP_REVIEW_CARD_WORDING_2026-12-14.md §6. Date, number, Yes/No and "—" styles come from the format block in GENERAL_RULES.md.

Renderer rules these templates rely on (brief §6):
- Settings lines: {label} is the label.<column> text; {value}, {before}, {after} are already formatted for that column (unit, yes_no, label map; money as "$0.50 per lb"). A missing settings value shows as "—" and the line stays. {lines} is every line of the section, in section order.
- Derived pairs: recovery_range = default_recovery_min_days " to " default_recovery_max_days " days"; forage_quality_range = forage_quality_scale_min " to " forage_quality_scale_max; and the same with _before.
- Farm year: start_date / end_date are "Month D" (end derived when missing, brief §6.5).
- Record rows: a piece between " · " separators is left out when its value is empty. {name} is the row's name (animals: name, else "Tag " + tag_num; memberships and placements: see their row). {changes} is the changed columns only, each "Label: before → after", joined by " · ".
- Columns ending in _id render as the linked record's name, or "—".

## Settings cards

```card settings.grazing
title: Grazing: please review
title_unchanged: Grazing: please review (no changes)
summary: {lines}
unchanged: {lines}
line: {label}: {value}
line_changed: {label}: {before} → {after}
label.default_au_weight_kg: AU reference weight
label.default_residual_height_cm: Residual height
label.default_utilization_pct: Utilization
label.recovery_required: Recovery required
label.recovery_range: Recovery
```

```card settings.feeding
title: Feeding and forage: please review
title_unchanged: Feeding and forage: please review (no changes)
summary: {lines}
unchanged: {lines}
line: {label}: {value}
line_changed: {label}: {before} → {after}
label.feed_day_goal: Feed day goal
label.forage_quality_range: Forage quality scale
label.bale_ring_residue_diameter_cm: Bale-ring residue diameter
```

```card settings.nutrient_prices
title: Nutrient prices: please review
title_unchanged: Nutrient prices: please review (no changes)
summary: {lines}
unchanged: {lines}
line: {label}: {value}
line_changed: {label}: {before} → {after}
label.n_price_per_kg: Nitrogen price
label.p_price_per_kg: Phosphorus price
label.k_price_per_kg: Potassium price
```

```card settings.season
title: Farm year: please review
title_unchanged: Farm year: please review (no changes)
summary: {start_date_before} to {end_date_before} → {start_date} to {end_date}
unchanged: {start_date} to {end_date}
```

```card settings.reporting
title: Reports: please review
title_unchanged: Reports: please review (no changes)
summary: {lines}
unchanged: {lines}
line: {label}: {value}
line_changed: {label}: {before} → {after}
label.include_archived_locations_in_metrics: Archived locations counted in reports
```

```card settings.breeding
title: Breeding: please review
title_unchanged: Breeding: please review (no changes)
summary: {lines}
unchanged: {lines}
line: {label}: {value}
line_changed: {label}: {before} → {after}
label.preg_check_min_days_since_exposure_cattle: Cattle: pregnancy check from, after exposure
label.preg_check_min_days_since_exposure_sheep: Sheep: pregnancy check from, after exposure
label.preg_check_min_days_since_exposure_goat: Goats: pregnancy check from, after exposure
label.preg_check_min_days_post_calving_cattle: Cattle: pregnancy check from, after calving
label.preg_check_min_days_post_calving_sheep: Sheep: pregnancy check from, after lambing
label.preg_check_min_days_post_calving_goat: Goats: pregnancy check from, after kidding
label.return_to_cycle_days_cattle: Cattle: return to cycle
label.return_to_cycle_days_sheep: Sheep: return to cycle
label.return_to_cycle_days_goat: Goats: return to cycle
```

```card settings.dairy
title: Dairy: please review
title_unchanged: Dairy: please review (no changes)
summary: {lines}
unchanged: {lines}
line: {label}: {value}
line_changed: {label}: {before} → {after}
label.dairy_mode: Dairy features
label.milk_kg_per_l: Milk weight
label.milk_totals_mode: Milk totals
map.dairy_mode.auto: Auto (when you have dairy cattle)
map.dairy_mode.on: On
map.dairy_mode.off: Off
map.milk_totals_mode.per_pickup: By pickup
map.milk_totals_mode.spread_daily: Spread over days since last pickup
```

## Label maps for record columns

```card defaults
map.species.beef_cattle: Beef Cattle
map.species.dairy_cattle: Dairy Cattle
map.species.cattle: Cattle
map.species.sheep: Sheep
map.species.goat: Goat
map.species.other: Other
map.location_type.confinement: Confinement
map.location_type.land: Land
map.location_type.storage: Storage
map.land_use.pasture: Pasture
map.land_use.mixed_use: Mixed-use
map.land_use.crop: Crop
map.sex.female: Female
map.sex.male: Male
map.feed_category.hay: Hay
map.feed_category.silage: Silage
map.feed_category.grain: Grain
map.feed_category.supplement: Supplement
map.feed_category.other: Other
map.role.cow: Cow
map.role.heifer: Heifer
map.role.bull: Bull
map.role.steer: Steer
map.role.calf: Calf
map.role.ewe: Ewe
map.role.ram: Ram
map.role.wether: Wether
map.role.lamb: Lamb
map.role.doe: Doe
map.role.buck: Buck
map.role.kid: Kid
map.role.female: Female
map.role.male: Male
map.role.castrate: Castrate
map.role.young: Young
```

## Record cards: paddocks (locations)

Each `.add` block names its thing: `thing_one` when the count is 1, `thing_other` otherwise, in lowercase as a farmer says it. Change and archive cards of the same table use the same pair. Upload row cards use the pair of the table the file fills.

```card records.locations.add
title: {count} {thing} to add: please review
row: {name} · {area_hectares|unit} · {land_use|label:land_use} · {type|label:location_type}
label.area_hectares: Area
label.land_use: Land use
label.type: Type
thing_one: paddock
thing_other: paddocks
```

```card records.locations.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```

```card records.locations.archive
title: {count} {thing} to archive: please review
row: {name}
```

## Groups

```card records.groups.add
title: {count} {thing} to add: please review
row: {name} · Milking group: {is_milking|yes_no}
label.is_milking: Milking group
thing_one: group
thing_other: groups
```

```card records.groups.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```

```card records.groups.archive
title: {count} {thing} to archive: please review
row: {name}
```

## Animal classes

```card records.animal_classes.add
title: {count} {thing} to add: please review
row: {name} · {species|label:species} · {role|label:role} · {default_weight_kg|unit} typical weight
label.species: Species
label.role: Role
label.default_weight_kg: Typical weight
thing_one: animal class
thing_other: animal classes
```

```card records.animal_classes.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```

```card records.animal_classes.archive
title: {count} {thing} to archive: please review
row: {name}
```

## Animals

```card records.animals.add
title: {count} {thing} to add: please review
row: {name} · {sex|label:sex} · Born {birth_date|date} · {class_id}
label.tag_num: Tag
label.sex: Sex
label.birth_date: Born
label.class_id: Class
thing_one: animal
thing_other: animals
```

```card records.animals.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```


## Group links (animal_group_memberships)

These rows have no name of their own: {name} is the animal's name, or "Tag " and its tag.

```card records.animal_group_memberships.add
title: {count} {thing} to add: please review
row: {animal_id} → {group_id} · Joined {date_joined|date}
label.animal_id: Animal
label.group_id: Group
label.date_joined: Joined
thing_one: group link
thing_other: group links
```

```card records.animal_group_memberships.change
title: {count} {thing} to change: please review
row: {animal_id} → {group_id} · {changes}
```


## Feed types

```card records.feed_types.add
title: {count} {thing} to add: please review
row: {name} · {category|label:feed_category} · {dm_pct|unit} dry matter · {default_weight_kg|unit} per {unit}
label.category: Category
label.dm_pct: Dry matter
label.default_weight_kg: Weight per unit
thing_one: feed type
thing_other: feed types
```

```card records.feed_types.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```

```card records.feed_types.archive
title: {count} {thing} to archive: please review
row: {name}
```

## Forage types

```card records.forage_types.add
title: {count} {thing} to add: please review
row: {name} · {dm_pct|unit} dry matter
label.dm_pct: Dry matter
thing_one: forage type
thing_other: forage types
```

```card records.forage_types.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```

```card records.forage_types.archive
title: {count} {thing} to archive: please review
row: {name}
```

## Feed on hand (batches)

```card records.batches.add
title: {count} {thing} to add: please review
row: {name} · {feed_type_id} · {quantity|round:2} {unit} · {weight_per_unit_kg|unit} per unit · Bought {purchase_date|date}
label.feed_type_id: Feed type
label.quantity: Quantity
label.weight_per_unit_kg: Weight per unit
label.purchase_date: Bought
thing_one: feed batch
thing_other: feed batches
```

```card records.batches.change
title: {count} {thing} to change: please review
row: {name} · {changes}
```

```card records.batches.archive
title: {count} {thing} to archive: please review
row: {name}
```

## Stored-feed placements

These rows have no name of their own: {name} is the batch's name.

{quantity_with_unit} is the quantity with the batch's unit ("20 bales"); if the unit isn't known, the bare number.

```card records.batch_location_balances.add
title: {count} {thing} to add: please review
row: {batch_id} · Stored at {location_id} · {quantity_with_unit}
label.batch_id: Batch
label.location_id: Stored at
label.quantity: Quantity there
thing_one: stored-feed placement
thing_other: stored-feed placements
```

```card records.batch_location_balances.change
title: {count} {thing} to change: please review
row: {batch_id} · Stored at {location_id} · {changes}
```


```card records.batch_moves.add
title: {count} {thing} to add: please review
row: {batch_id} · Moved to {to_location_id} · {quantity_with_unit} · {moved_at|date}
label.batch_id: Batch
label.to_location_id: Moved to
label.quantity: Quantity
label.moved_at: Date
thing_one: feed move
thing_other: feed moves
```

```card records.batch_moves.change
title: {count} {thing} to change: please review
row: {batch_id} · Moved to {to_location_id} · {changes}
```


## Feedback

```card feedback
title: Your feedback to GTHO: please review
row: {area}: {note}
```

## Upload row cards

The row cards from an added file use the `row` template of the matching `records.<table>.add` block for each row, so file rows read like typed rows. This block only sets the card title and the source line.

```card upload.rows
title: Card {card} of {total_cards}: {thing} to add
summary: From your file {file}
```
