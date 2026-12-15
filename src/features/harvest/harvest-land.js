/**
 * @file OI-0344a H1 (brief design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md §13.3): which locations a
 * harvest can come from. Any non-archived land location, whatever its land use (most hay comes off
 * pastures). One rule for the Harvest sheet and the batch sheet's Source field.
 */

/** @param {object} l a location row */
export const isHarvestLand = (l) => !l.archived && l.type === 'land';

/** The Pasture chip includes land with no land use set (landUseLabel shows it as Pasture). */
export const isPastureUse = (landUse) => landUse == null || landUse === '' || landUse === 'pasture';
