/** @file Plain-language release notes shown in "What's new". Newest first.
 * English content, like the changelog. Highlights are farmer-facing sentences.
 */

export const RELEASE_NOTES = [
  {
    id: '2027-01-01',
    date: '2027-01-01',
    title: 'Recent intake on the Home event card',
    highlights: [
      'When the last feed check is less than 12 hours before the next reading or the close, the Home event card uses the event average intake instead of a rate from those few minutes.',
      "Paddock readings added when you move, open or close a stay are now dated to that stay's start or end time, not when you tapped Save.",
      "Forecast DMI by group: past dates now show the animals that were on the farm on the selected date, in the group first recorded for them, and no longer count animals that arrived later. The All groups total weight shows its unit.",
    ],
  },
  {
    id: '2026-12-30',
    date: '2026-12-30',
    title: 'Trampled forage on grazing close-outs',
    highlights: [
      "When you close a grazing paddock, you can record Trampled (%) — the share of standing forage the animals trampled, as a whole number from 0 to 100. Net Nutrient Flow and the Map Data report then show the trampled-forage nutrients.",
      "Saving changes to a grazing record no longer slightly changes a height you didn't edit.",
      "Hay harvested now tells you when a harvest is dated between farm seasons or has no date.",
      "On farms with gaps between seasons, Next season now moves to the next season in Reports.",
      "A cow now shows as lactating from the day she calved in every time zone.",
    ],
  },
  {
    id: '2026-12-29',
    date: '2026-12-29',
    title: 'Sync status and update notifications',
    highlights: [
      `The sync status now updates after each refresh, and you'll see "App updated" again when more changes are added later the same day.`,
      'When your assistant can\'t do something you asked, your full request goes to the GTHO team and also appears in Feedback, labeled "Assistant couldn\'t do".',
      'Your Farm Assistant now gets its how-to guide from GTHO, including moving and feeding stored feed, feed checks, and moving groups, so it follows the latest guidance without being updated by hand.',
      "Restoring a backup now also restores your farm's certification standards.",
    ],
  },
  {
    id: '2026-12-28',
    date: '2026-12-28',
    title: 'Feed history, multi-page printing and map date range',
    highlights: [
      'On an event, Feed Entries and Feed Checks now both show the newest first, and show only the latest 3 until you tap Show all.',
      'Printed preg-check worksheets and certifier audit packets now include every page, not just the first.',
      "The map's date range now ends on today's date each time you open GTHO or log in.",
      "The preg-check worksheet on Animals now prints exactly the animals you're viewing, and an Include rechecks checkbox adds animals already confirmed bred that have not given birth.",
    ],
  },
  {
    id: '2026-12-27',
    date: '2026-12-27',
    title: 'Certification notes on the Season report. Batch weights follows your filters',
    highlights: [
      'The Season report now shows certification threshold callouts for the standards you turned on. These notes are advisory only and are not a certification decision.',
      'DMI by group and DMI by animal show a pasture-share note when the dates match a declared grazing season. Settings shows how many days each declared grazing season covers.',
      'On Animals, Batch weights now opens a weight sheet for the active animals that match your current filters, whether that is one group, several groups, or a search. The Weights button on each group card is gone.',
      'On a phone, the Animals filters now scroll away with the list instead of covering it.',
      'Estimate unweaned weights, now called Calf Weight Adjust, accepts decimal daily gains such as 1.5 when you type them.',
      'On Animals, filters are together at the top and every action, including Add animal, Record a birth, Assign newborn to dam, Batch weights, Calf Weight Adjust, Print preg-check worksheet, Classes, Treatments and AI Sires, is together in one row below the filters.',
      'Reports has a Certifier audit packet page. It gathers herd traceability, pasture share and grazing days, off-pasture reasons, feed batches and attestations, the supplement log, treatments, and a list of attached documents for any date range, with declared grazing seasons as quick picks, and you can print it or save it as a PDF.',
      'Update weights has Cancel at the top, so you can leave a long list without scrolling to the bottom.',
      'On Animals, an owner or admin can use Refresh past weights to update the saved average weight of past closed stays for the selected group and filters, see a preview first, and undo the newest refresh later from any device. The old Refresh past event weights row in Settings, Tools is gone because Animals is now the place to do this.',
    ],
  },
  {
    id: '2026-12-26',
    date: '2026-12-26',
    title: 'Backdated feed checks ask for a time',
    highlights: [
      'When you backdate a feed check or hay delivery, the time hint now asks you to enter a time, including AM/PM. Confirm time shows only when there is a time to confirm.',
      'The Feed & DMI report no longer lists feed that moved in, moved out, or was left as residual between the totals and DMI by group. Those lines still show on each event\'s detail.',
      'DMI by animal and DMI by group now show the percent of dry matter from pasture, plus days on pasture and days on stored feed only. Pasture dry matter is implied intake: demand minus stored feed eaten. Stored feed inventory and trace now show each batch number.',
      'Reports has a Forecast DMI by group page. It lists each group, then each animal, with weight, the dry matter percent of body weight, pregnancy, and whether she is nursing a calf. Calves sit under their mothers, with birth date and age in months. You can pick an earlier day to see that day\'s forecast.',
      'Certification standards can now be recorded in Settings, on batches, animals, treatments, and paddock windows. You can also record declared grazing seasons, a supplement log, and private certification attachments. Deleting a batch, animal, or treatment archives it, and attached files are archived, not deleted, so 5-year certification records are never silently lost.',
      'When you log feeding, you can now pick the same feed batch from more than one storage location in one save, and each place keeps its own quantity.',
      'The Animals list now shows how many animals match your filters, and shows head and records when you keep animals in composite lots.',
      'You can now adjust the saved average weight on a past group stay, one at a time from the past event, or in a date range from Settings > Tools. Each change shows the saved and proposed weight before you save.',
      'You can estimate unweaned offspring weights in bulk from daily gain. Weight history tags those weights ≈ ADG estimate.',
    ],
  },
  {
    id: '2026-12-25',
    date: '2026-12-25',
    title: 'Feed checks list hay that is left',
    highlights: [
      'A new feed pool check lists only the feed pools that still have hay at the date and time you choose. Pools already at 0 are left off. If you change the date or time, the list updates.',
      'If no pool has hay left at that time, the check says so and Save is turned off. You can still edit or delete a saved check that recorded 0.',
      'Confirm time stays hidden once the time is confirmed, and Save stays hidden while a feed warning shows Fix and Save anyway.',
      'Recovery Window days fit on a phone. Field Mode names an animal by its tag, name, or EID, and says Unnamed when none of those are set.',
      'On a small phone, Residual Height stays on the card with its unit.',
    ],
  },
  {
    id: '2026-12-24',
    date: '2026-12-24',
    title: 'Farm time zone, feed counts and reports',
    highlights: [
      'Settings → Farm settings has a Farm time zone picker. Changing it recalculates past day counts and what counts as today.',
      'Feed counts now use plural unit names when there is more than one (for example bales, lbs.).',
      'Reports has a Response view comparing earlier nitrogen, phosphorus and potassium with pasture dry matter eaten.',
      'Reports has a Hay harvested report: cuttings for each field in each season, with as-harvested weight beside dry matter.',
      'Reports is now a menu of report cards, each opening its own page. On a phone, tap More in the bottom bar to reach Reports and Settings.',
      'Reports adds Map data, DMI by group, and Stored feed inventory. Hay harvested can be saved as a spreadsheet.',
      'Reports adds a Location report for each field, and a Stored feed trace that shows where each batch was fed and which groups were there.',
      'Reports adds DMI by animal, splitting pasture and stored feed dry matter to each animal and bulk lot in the period.',
    ],
  },
  {
    id: '2026-12-23',
    date: '2026-12-23',
    title: 'Invite links open Create your account',
    highlights: [
      'An invite link now opens Create your account, so someone new can set a password and join. Someone who already has an account can switch to Log In.',
      'Assign newborn to dam is now a Field Mode tile. It stays on until you turn it off in Settings → Field Mode Modules.',
      'Record a birth lets you record a newborn from Field Mode or the Animals screen, with its dam or with no dam for now.',
      'The Animals screen has Assign newborn to dam and Record a birth beside Add animal.',
      'When a group leaves an event, the note names the paddock. Event lists use the paddock name, and animal lists and health notes use the animal name, instead of a short code. Feed that moved says moved in or moved out.',
      'On a phone, Member Management lists each person above their buttons. Roles read Owner, Admin and Team Member.',
      'An animal with records can no longer be deleted by mistake. Use Cull instead to keep its history.',
    ],
  },
  {
    id: '2026-12-20',
    date: '2026-12-20',
    title: 'Feed checks, Net Nutrient Flow and farm nutrient balance',
    highlights: [
      'On a feed check, you can tick "Mark as residual" to keep the hay you counted on that paddock. It is not counted as eaten.',
      'If a feed check and a feed delivery are recorded at the same time, the check is counted first and the delivery is added after it.',
      'While editing an event, "+ Add feed" opens Deliver Feed, so you can add feed without leaving the event.',
      'The map view is now called "Net Nutrient Flow". Its legend caption wraps, so it is no longer cut off on a computer or a phone.',
      'Net Nutrient Flow now counts fertilizer you applied and hay taken off by harvest, shows bought feed and your own hay separately, and colors paddocks from red (net loss) to green (net gain).',
      'Reports has a new "Farm nutrient balance" tab. It shows your farm\'s nutrient totals, each paddock, manure captured in confinements and not yet spread, and harvest batches not linked to a field.',
      'Manure captured in a confinement is tracked as a stockpile. When you record spreading that manure, you can use all or part of the stockpile.',
      'Settings → Connected assistants now shows your assistant link with a Copy assistant link button.',
      'Guided setup now stays open for 60 days, so you can leave and come back.',
    ],
  },
  {
    id: '2026-12-14',
    date: '2026-12-14',
    title: 'Harvest source, Record amendment and Nutrient Flow',
    highlights: [
      'A hay batch can now record its Source: Harvest, Purchase or Other.',
      'Add harvest lists all your land, with All, Pasture, Mixed-use and Crop filters.',
      '"Record amendment" lets you add more than one product at a time and splits the amount across the chosen fields by area.',
      'When a hay has no forage test, GTHO uses default nitrogen, phosphorus and potassium values for that kind of hay.',
      'Animal-unit days (AUDs) count pasture forage only. The part of a day covered by stored feed is left out.',
      'The map view popup shows the animal-unit days (AUDs) for the period next to the acreage.',
      'The Log In, Sign Up and Forgot password screens show "Need help? Email help@getthehayout.com".',
    ],
  },
  {
    id: '2026-12-13',
    date: '2026-12-13',
    title: 'Feed locations and moving groups',
    highlights: [
      'You can see and change the paddock a feed delivery was "Delivered to", including on past deliveries.',
      'The Feed screen can list feed "By batch" or "By location", with Move and Adjust at each place.',
      'Log feeding groups feed by the place it is stored.',
      'When you move a group that is still in another paddock, GTHO offers to end that earlier stay, ticked by default.',
    ],
  },
  {
    id: '2026-12-12',
    date: '2026-12-12',
    title: 'Theme choice and event nutrients',
    highlights: [
      'You can choose Light, Dark or Match device from the top bar. Your choice is remembered on this device.',
      'The event detail\'s nutrient breakdown shows nitrogen, phosphorus and potassium as totals, with the per-acre amount in parentheses.',
    ],
  },
];

/** The current release key: the id of the newest entry, or null when the list is empty. */
export function latestReleaseId() {
  const first = RELEASE_NOTES[0];
  return first && first.id ? first.id : null;
}
