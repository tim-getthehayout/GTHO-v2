# Forecast DMI by group: historical snapshot loses groups before membership history starts, counts later arrivals, and the "All groups" weight has no unit

**Status:** READY for Build (updated Jan 2, 2027, about 5:42 AM ET). Tim answered the report question at 5:03 AM ET (card t2891s11479): the report must show the animals on the farm on the selected date, not animals added later (section 6). The two steers' Bull Group start was corrected at 5:07 AM ET (section 6a). Tim then approved option 2 on card t2893s11494: "Move group start dates back to each herd's first grazing (66 records, backup first; manure N +56.9 kg, P −7.8, K +30.6)". Those 66 membership starts were applied at 5:39 AM ET (section 6c). The report still needs the on-farm-on-date rule and the "All groups" weight label. Handed to GTHO Build at about 5:43 AM ET Jan 2.
**Live build checked:** `1c0c27c497cd2c2342cc70ce9ffa88f1cff351e9` (box copy `/workspace/gtho-test/sha-1c0c27c497cd`).
**Report:** Forecast DMI by group (`#/reports/dmiForecast`, PR #816). Original brief: `session_briefs/REPORTS_DMI_GROUP_ANIMAL_FORECAST_2026-12-26.md` (box copy `/workspace/gtho-briefs/`), section 3.7.
**Surface:** client only. No migration, no schema change, no edge-function redeploy. The approved membership backfill is already applied in prod data (section 6c); Build does not write membership dates.

## 1. What Tim saw

Tim, Jan 2, 2027, 4:47 AM ET (`t2886u`):
> "I ran the forecast DMI by group report and set the date to March 31. For some reason all the cows and calves are listed as not belonging to a group?"

His screenshots at 4:50 AM ET show that the date was **Mar 31, 2026**, a past date, and the report was in **Historical snapshot** mode:
- Today (Jan 2, 2027) is normal: "All groups: 161 head · 55,012 · forecast 1,557 lb DM/day", with Bull Group showing Omar.
- Mar 31, 2026: "All groups: 12 head · 10,380 · forecast 260 lb DM/day", "Bull Group · 0 head – No animals in this group", "Cow-Calf Herd · 1 head" (only Chestnut, born Mar 27, 2026), and "Not in a group · 200 head". Cows 1, 2 and 3 appear there at 1,250 lb, logged Mar 14, 2026.
- The "All groups" total weight (55,012) has no unit and no label.

## 2. Reproduction (read-only, real farm data)

I ran the live report code (`buildDmiForecast`) in Node through Vite SSR, using prod rows exported with SELECT only at 4:50 AM ET Jan 2 and mapped through `SYNC_REGISTRY` converters. Farm operation `ef11ee62-…`. Files are in `/workspace/gtho-forecast-groups/` (`run.mjs`, `out-current.txt`, `rows-2026-03-31.txt`, `classify-0331.txt`).

| As-of | Grouped head | Not in a group | Matches |
|---|---|---|---|
| Jan 2, 2027 (today) | 161 (Bull 1, Cow-Calf 35, Goats 57, Repl. Heifers 5, Sheep 54, Shenk Cows 5, Shenk Yrlg Heifers 4) | none | Tim's 161-head baseline |
| **Mar 31, 2026** | **12**: Cow-Calf 1 (Chestnut), Mixed Calves 1 (Penny), Shenk Culls 10 | **200 head, 76 records** | Tim's screenshots (12 head, 10,380 lb, 260 lb DM/day, 200 ungrouped) |
| Mar 31, 2027 (future) | 161 | none | The picker has `max={today}` (`dmi-forecast-report.js:1119`), and `resolveForecastAsOf` turns a future date into today (`:160`). Future dates are not involved. |

## 3. Root cause: membership history starts on the day the records were entered

The snapshot decides group membership only from `animal_group_memberships` dates. A membership is live when `dateJoined <= asOf` and (`dateLeft` null or `> asOf`) (`isMembershipLive`, `src/calcs/primitives/animal-days.js:22-27`). Group sections use `groupDayMembers` on `asOf` (`dmi-forecast-report.js:649`). An animal with no live membership goes to **Not in a group** if `presentUngrouped` counts it as present (`:565-571`, called at `:680`).

On this farm, the first records were entered on **Apr 15, 2026**, when the farm and operation were created (Apr 15, 2026, about 1:53 AM UTC). 92 of the 130 membership rows were created that day, and 110 of 130 have `date_joined` equal to their created day. Most animals therefore have no membership before Apr 15, 2026, even though they were on the farm and in groups earlier:

| Animal(s) | Earliest membership | First weight | Group's first event window | Created |
|---|---|---|---|---|
| Cows 1, 2, 3 and the other Cow-Calf cows | Cow-Calf Herd, Apr 15, 2026 | Mar 15, 2026 00:00 UTC (Mar 14 ET) | Cow-Calf Herd, Mar 4, 2026 (31 head) | Apr 15, 2026 |
| Omar (bull) | Bull Group, Apr 15, 2026 | Mar 20, 2026 00:00 UTC (Mar 19 ET) | Bull Group, Mar 19, 2026 (3 head) | Apr 15, 2026 |
| STEER!, STEER2 (culled Apr 14) | Bull Group, Apr 15 → Apr 14 (reversed, never live) | Mar 20, 2026 | Bull Group | Apr 15, 2026 |
| Mixed Calves (27 ungrouped, e.g. 2501–2514, Aster) | Mixed Calves, Apr 15, 2026 | Mar 15, 2026 | Mixed Calves, Mar 19, 2026 (28 head) | Apr 15, 2026 |
| Culls 12, 42, 2102 | Culls, Apr 15, 2026 | Mar 15, 2026 | Culls, Mar 19, 2026 (3 head) | Apr 15, 2026 |
| Shenk Cows SH1, SH2, SH3, SH71 | Shenk Cows, Apr 15, 2026 | Mar 15, 2026 | Shenk Cows, Mar 19, 2026 (4 head) | Apr 15, 2026 |
| Ewes 52, Breeding Rams 2, Ram Lambs 16 | Sheep, Nov 6, 2026 | Nov 6, 2026 | Sheep, Mar 4, 2026 (70 head) | Nov 6, 2026 |

Only 12 animals have a membership covering Mar 31, 2026: Chestnut (joined on its birth date, Mar 27), Penny (Mar 26) and the 10 Shenk Culls (Mar 26).

Event group windows on Mar 31, 2026 confirm the groups were grazing then: Bull Group 1, Cow-Calf Herd 31, Culls 3, Mixed Calves 28, Sheep 70, Shenk Cows 4, Shenk Culls 10.

**Count:** 68 animal records (135 head) had no membership on Mar 31, 2026 even though other records show they were on the farm: 65 cattle records (65 head) whose membership starts Apr 15, plus 3 sheep lots (70 head) entered Nov 6. Another 11 records (65 head) are ungrouped on that date but were probably not on the farm yet (section 4).

## 4. Head count on Mar 31, 2026: 212 is too high

The snapshot shows 12 grouped + 200 ungrouped = **212 head**.

`presentUngrouped` (`dmi-forecast-report.js:565-571`) excludes an animal only when its birth date is after `asOf`, or it left by `asOf` (`cullDate <= asOf`; or inactive with no cull date). Brief 3.7 says: "There is no purchase/arrival date on `animals`; an animal with no birth date counts as present." `animals.acquired_date` does exist, but it is empty for all 100 animals on this farm.

As a result, animals added later with no birth date are counted on earlier dates:

| Counted on Mar 31, 2026 but not on the farm then | Head | Evidence |
|---|---|---|
| Shenk Yearling Heifers 5, 6, 11, 17, 252, H502 | 6 | Created May 5, 2026. First membership (reason "initial") and first weight both May 5, 2026. The group's first event window is May 5, 2026. |
| Goat Breeding Stock (57) and Goat Breeding Stock · culled (2) | 59 | Lots created Nov 6 and Nov 20, 2026. First Goats event window Nov 6, 2026. No goat records before then. |
| **Total over-counted** | **65** | |

No animal born after Mar 31 is counted (later calves are excluded by birth date), and no animal that left before Mar 31 is counted (cow 11, culled Aug 30, 2025, is excluded).

**Expected head on Mar 31, 2026: 147** (77 cattle + 70 sheep).
- Cattle 77 = Cow-Calf Herd 31 (30 cows and calves + Chestnut), Mixed Calves 28, Shenk Culls 10, Shenk Cows 4, Culls 3, Bull Group 3 (Omar, STEER!, STEER2). This matches the event group windows (31 + 28 + 10 + 4 + 3, with Bull Group at 3 on Mar 19–27) and the winter basis rows.
- Sheep 70 = the Sheep event window from Mar 4 to Nov 6. The winter basis row says 80 sheep from Oct 2025 to May 2026, so the sheep count is 70 to 80. Tim may know which is right.
- Check: 212 − 6 heifers − 59 goats = 147.

Side note, not a bug in this report: the Bull Group window from Mar 27, 2026 records 1 head, but STEER! and STEER2 were culled Apr 14. Their memberships are reversed (joined Apr 15, left Apr 14). Where the two steers were from Mar 27 to Apr 14 is unclear. This affects which group they belong to, not the farm head count.

## 5. Yesterday's data fixes did not contribute

- `animal_group_memberships`: the newest `updated_at` is Dec 2, 2026, 10:13 UTC (5:13 AM ET). All 130 rows are identical to the full-farm backups `2027-01-01-pre-outside-window` (3:18 PM ET Jan 1), `pre-g2-bales`, `pre-may19` (3:22 PM ET Jan 1) and `pre-other-overlaps/post-apply-farm.json`. `animals` and `groups` are identical too.
- The apply scripts for the Dec 31 retime, historical gaps, other overlaps (deleted Culls window 0c2af625), bulls/G-2 (deleted Shenk Cows window 36b0f1f2), G-2 bales, May 19 (deleted event 2e12db59 and its windows) and outside-window touch only events, event group and paddock windows, feed checks, feed entries and observations. The observation backfill draft touches only `paddock_observations`.
- The snapshot reads event windows only for the "not on an open event on this date" note (`openGroupIds`, `:581-592`). They do not decide group membership.

## 6. Tim's decision and the remaining question

Tim, Jan 2, 2027, 5:03 AM ET (card t2891s11479), exact words:
> Q1 (pre-Apr 15 reports): "The report should show status of animals on the farm on the date selected (not animals added later) How are there grazing events but animals not in groups on those events?"
> Q2 (steers STEER! / STEER2): "Start their Bull Group record Mar 19"

**Decided (Q1):** a historical snapshot counts only animals that were on the farm on the selected date. Animals added later are not listed.

**Required report behavior:**
1. *Presence on the selected date.* `animals.acquired_date` is empty for all 100 animals, so arrival cannot be read from it. Rule:
   - If `acquired_date` is set, it is the arrival date.
   - Otherwise, an animal with no birth date is on the farm on `asOf` if there is evidence dated on or before `asOf`: a weight record, a membership start, a calving record, or an event group window covering `asOf` for the group of its earliest membership. If there is no such evidence, it counts as on the farm from its earliest evidence date (first weight, first membership start, or, if none, its created day).
   - An animal with a birth date is on the farm from its birth date (unchanged). An animal that left on or before `asOf` (`cullDate <= asOf`, or inactive with no cull date) is not listed (unchanged).
   - On Mar 31, 2026 this removes the 6 Shenk Yearling Heifers (first evidence May 5, 2026) and both goat lots (first evidence Nov 6 and Nov 20, 2026): 65 head.
2. *Group on the selected date.* Use the membership dates as recorded. On Down East Beef and Lamb, the approved backfill (section 6c) moved the scoped starts back, so Mar 31, 2026 now groups 147 head from the stored dates alone.
3. *Fallback, still recommended.* Before an animal's earliest valid membership start, if it was on the farm on `asOf` (rule 1), place it in the group of its earliest valid membership. Ignore reversed rows (`dateLeft < dateJoined`) when picking that membership. Never carry a group across a recorded move, split or weaning, and never before the animal's birth date. Show a short note on carried-back rows, for example "group from first recorded membership". Text TBD.

**Recommendation:** keep rule 3. The backfill fixed Mar 31, 2026 on Down East Beef and Lamb, but it did not cover every earlier day or every farm. On Mar 20 and Mar 25, 2026, Penny and the 10 Shenk Culls are still "Not in a group" because their recorded memberships start Mar 26, and those rows were outside the approved 66. Down East Dairy was left unchanged and still has stays from Mar 4 that begin before that group's first membership. Rule 1 is required either way.

### 6a. Steers: fixed in data

At 5:07:13 AM ET Jan 2, the Bull Group membership start (`date_joined`) of STEER! (`f6f39f17`) and STEER2 (`249ccfcb`) moved from Apr 15, 2026 to Mar 19, 2026, the start of Bull Group's first stay (window `9bbf1324`, 3 head). `date_joined` is a date column. Their `date_left` stays Apr 14, 2026, so each record now runs Mar 19 to Apr 14 and is valid. Backup `2027-01-02-pre-steers-bull-group` (MANIFEST.json sha256 `f4c717e9fbc7144c616fcadba9513a9c401c2495da58baac9b2843aaf4bba37d`) is verified on prime. Only those two rows changed.

Effect on the Mar 31, 2026 snapshot: Bull Group now shows 2 head (STEER!, STEER2); grouped head 12 → 14; Not in a group 200 → 198 head. Today is unchanged (161 head). Omar still starts Apr 15.

Side effect: manure NPK changed by +2.703 kg N, 0 P, +1.081 kg K (farm manure 2,824.182 / 603.778 / 1,960.887 → 2,826.885 / 603.778 / 1,961.968 kg), on the Corral event Mar 19–27 and paddock D Mar 27–May 5. Closed windows keep their stored head count and average weight, but the excretion rates come from the group's members on each day, and the two steers now count as Bull Group members from Mar 19 to Apr 13. Residual, hay eaten, DMI and AUD did not change.

### 6b. Why pre-Apr 15 grazing events show animals with no group

Grazing events link to **groups**, not to individual animals. Each event has group windows (`event_group_windows`) that name the group and store the head count and average weight for that stay. The animals in a group come from `animal_group_memberships`, which records when each animal joined and left.

The farm's records were first entered on Apr 15, 2026. Most memberships were given Apr 15 as the join date, even for animals that had been grazing since March. So the events from Mar 4 to Apr 15 name the groups and their head counts, but on those dates the groups had no members recorded. The snapshot reads only membership dates, so it lists those animals under Not in a group.

The stored calculations mostly do not depend on this. For a closed group window, head count and average weight come from the values stored on the window, so event head counts, DMI demand and AUD for March and April are not zero. Membership dates do decide the member mix used for excretion rates (NPK) and for DMI percentage by class, so missing early memberships do change those results (see option 2).

### 6c. Membership start dates: option 2 applied

| Option | What changes | Effect |
|---|---|---|
| 1. Report-only (rule 2 above) | Nothing stored changes. | Stored NPK, DMI and AUD stay as they are now. |
| 2. Move membership starts back (prod data write; needs verified backup and Tim's card) | 66 membership rows (133 head), listed below. | Changes stored NPK and DMI for Mar–Nov 2026 (below). Does not remove the 65 later-arrival head, so rule 1 is still needed. |
| 3. Leave stored dates as they are | Nothing stored changes. | Same as option 1 if the report fix ships. |


**Tim's choice.** Card t2893s11494, relayed as verified in Orchestrator's transcript: "Move group start dates back to each herd's first grazing (66 records, backup first; manure N +56.9 kg, P −7.8, K +30.6)".

Applied at 5:39:25 AM ET on Jan 2, 2027, in one guarded transaction that updated exactly 66 `animal_group_memberships` rows. Only `date_joined` and `updated_at` changed. Backup `2027-01-02-pre-membership-backfill` (MANIFEST.json sha256 `9d531b904faab8de79d02390989fdc0e3a4ef212ae9de142d47f41e95ce451e0`) is verified on prime (8 files, 138,663 bytes, transfer manifest `032c41bda60badaf94fbf2f12058511b27c72c585a707f3ca19222645a780812`). Full-farm diff: exactly those 66 rows. Left unchanged: cow 11, May, the goats, STEER! and STEER2, and the Down East Dairy copies. Also left unchanged: Cow-Calf stored 31 vs 30 members, May's birth date, the Apr 15 D stays storing 0 and 5, the missing steer stay, and sheep 70 vs 80.

Mar 31, 2026 after the backfill: grouped **147**; Not in a group **65** (6 Shenk Yearling Heifers and 59 goats). Per group: Cow-Calf Herd 30, Mixed Calves 27, Shenk Culls 10, Sheep 70, Shenk Cows 4, Culls 3, Bull Group 3 (Omar, STEER!, STEER2). Today is unchanged at 161.

Measured effect versus the pre-apply baseline, matching the simulation: manure 2,826.885 / 603.778 / 1,961.968 → 2,883.812 / 595.941 / 1,992.576 kg (**+56.927 N, −7.837 P, +30.608 K**). Residual and hay eaten unchanged (65.368 / 11.828 / 61.633 kg and 82,223.580 kg). Bale NPK +0.066 N, +0.026 K. Paddock DMI 128,418.883 → 129,548.281 kg (+1,129.397). AUD 11,141.003 → 11,111.508 (−29.495).

Option 2 draft, simulated read-only on the data after the steer fix, not applied:

| Group | Proposed start | Records | Head |
|---|---|---|---|
| Cow-Calf Herd | Mar 4, 2026 (2602: Mar 21, 2026, its birth date) | 29 | 29 |
| Bull Group | Mar 19, 2026 (Omar) | 1 | 1 |
| Culls | Mar 19, 2026 | 3 | 3 |
| Mixed Calves | Mar 19, 2026 | 26 | 26 |
| Shenk Cows | Mar 19, 2026 | 4 | 4 |
| Sheep (Ewes 52, Breeding Rams 2, Ram Lambs 16) | Mar 4, 2026 | 3 | 70 |
| **Total** | | **66** | **133** |

Left out: cow 11 (reversed Cow-Calf row, culled Aug 30, 2025), May (Mixed Calves row starts Apr 15, 2026 but born May 6, 2026; moving it earlier would put it in a group before birth), and the goat lot (arrived November).

Simulated effect of option 2, compared with the fresh baseline after the steer fix:
- Farm manure NPK: 2,826.885 / 603.778 / 1,961.968 → 2,883.812 / 595.941 / 1,992.576 kg (**+56.927 N, −7.837 P, +30.608 K**). Paddock NPK totals move by the same amounts. The largest single change is the Sheep history stay Mar 4–Nov 6 (274.311 / 62.700 / 195.936 → 352.685 / 54.862 / 235.124). Cow-Calf stays in late March and April go down, for example K-paddocks Mar 19–Apr 3: 113.349 / 22.982 / 76.939 → 100.705 / 22.982 / 71.882.
- Residual 65.368 / 11.828 / 61.633 kg and hay eaten 82,223.580 kg: unchanged. Bale NPK +0.066 N, +0.027 K.
- DMI: paddock DMI total 128,418.883 → 129,548.281 kg (+1,129.398). AUD 11,141.003 → 11,111.508 (−29.495). Event DMI changes on 12 events. Daily DMI need rises early: G-3 Mar 4–9 target 326.57 → 374.91 kg/day; G-2 Mar 9–19 319.90 → 364.10. It falls later in March and April: K-paddocks Mar 30–Apr 3 564.14 → 535.91; J3-1/J3-2 Apr 3–6 535.88 → 509.20; J1-2 Apr 6–7 and J1-1 Apr 7–8 626.46 → 601.37; J2 Apr 13–18 504.97 → 496.45. The E-paddock stays (Mixed Calves, Culls, Shenk Culls) do not change.
- Forecast DMI by group, Mar 31, 2026: grouped 147 head, Not in a group 65 head (the 6 yearlings and 59 goats, which rule 1 removes). Without option 2 and without rule 2, the same date shows grouped 14, Not in a group 198.

## 7. Also in the same PR: "All groups" weight label

The grand line `reports.dmiForecastGrand` = "All groups: {head} head · {weight} · forecast {amount} {unit} DM/day" (`src/i18n/locales/en.json:2911`, rendered at `dmi-forecast-report.js:1158-1164`). `metricText` formats with `unitInHeader: true` (`report-table.js:217-221`), so the weight has no unit. Group summaries label it "Total weight" (`en.json:2953`, `dmi-forecast-report.js:940`).
Change the line to: **"All groups: {head} head · {weight} {massUnit} total weight · forecast {amount} {unit} DM/day"**, for example "All groups: 161 head · 55,012 lb total weight · forecast 1,557 lb DM/day". Use kg on metric farms. Apply the same to the CSV "All groups" row only if its weight column has no unit or label in the header. Check the header first.

## 8. Acceptance tests

1. Down East Beef data, as-of Mar 31, 2026, after the applied backfill and after rule 1: Cow-Calf Herd **30**, Mixed Calves **27**, Shenk Culls **10**, Shenk Cows **4**, Culls **3**, Bull Group **3** (Omar, STEER!, STEER2), Sheep **70**. Grouped head **147**. Not in a group: none. The yearling heifers 5, 6, 11, 17, 252, H502 and both goat lots are not listed. Before rule 1, the same date currently shows grouped 147 and Not in a group 65 (those 6 heifers and 59 goats). Cow-Calf 30 and Mixed Calves 27 are the membership counts; the stored stay head counts of 31 and 28 are a separate mismatch and are not changed by this PR.
2. As-of Jan 2, 2027 (today): unchanged, 161 head, same groups, none ungrouped.
3. As-of Apr 15, 2026 and later dates: unchanged from the current build.
4. As-of a date before Chestnut's birth (Mar 26, 2026): Chestnut is not listed.
5. A date past a calf's weaning: a calf weaned and moved to another group shows in the group its memberships give on that date. If the fallback is built, carrying back applies only before the earliest valid membership, never across a recorded move or weaning.
6. An animal with `acquired_date` after `asOf` is not listed. An animal culled on or before `asOf` is not listed.
7. Reversed membership rows are not chosen as the earliest membership.
8. Grand line reads "… lb total weight …" (imperial) and "… kg total weight …" (metric), for example "All groups: 161 head · 55,012 lb total weight · forecast 1,557 lb DM/day".
9. Unit tests in `tests/unit/reports-dmi-forecast.test.js`, plus Playwright screenshots of the Mar 31, 2026 snapshot and today's report.

## 9. Docs and release note

- Docs: update `session_briefs/REPORTS_DMI_GROUP_ANIMAL_FORECAST_2026-12-26.md` section 3.7 (historical membership and presence rules), `V2_CALCULATION_SPEC.md` if it describes the snapshot, `PROJECT_CHANGELOG.md`, and this brief. Put them in the code PR.
- Release note line: "Forecast DMI by group: past dates now show the animals that were on the farm on the selected date, in the group first recorded for them, and no longer count animals that arrived later. The All groups total weight shows its unit."
