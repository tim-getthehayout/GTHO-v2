/** Host-owned, offline-first pool writes. All compound effects share one journal. */
import { untimedClock } from '../../calcs/primitives/time.js';
import { getAll, getById, add, update, remove, runDurableWrite } from '../../data/store.js';
import { RELEASED_SCHEMA_VERSION } from '../../data/schema-release.js';
import { releasedColumns } from '../../data/schema-columns.js';
import { poolKey, feedSnapshot, replayFeedPools, poolReading, poolConversion, poolHistory } from '../../calcs/feed-pools.js';
import { isResidualRow } from '../../calcs/feed-residual.js';
import { feedCheckPlausibility } from '../../calcs/feed-check-plausibility.js';
import { rowInstant, compareWindowInstants } from '../../utils/date-utils.js';
import { foldFeedUnit, canonicalOrOriginal } from '../../utils/feed-units.js';
import { localFormTimestamp } from '../../utils/form-values.js';
import * as Check from '../../entities/event-feed-check.js';
import * as Item from '../../entities/event-feed-check-item.js';
import * as Entry from '../../entities/event-feed-entry.js';
import * as Batch from '../../entities/batch.js';
import { placeInitialBalance } from './batch-balances.js';
export const poolWritesEnabled = () => RELEASED_SCHEMA_VERSION >= 43;
export const poolInput = eventId => ({ eventId, entries:getAll('eventFeedEntries'), checks:getAll('eventFeedChecks'), items:getAll('eventFeedCheckItems'), batches:getAll('batches'), feedTypes:getAll('feedTypes') });
export const liveFeedPools = (eventId, date, time, excludeCheckId) => replayFeedPools(poolInput(eventId), { through:date?rowInstant(date,time):undefined, excludeCheckId });
export function inventoryPoolSnapshot(batch) {
  if (!poolWritesEnabled()) return {};
  return {kind:'inventory_feeding',feedTypeId:batch.feedTypeId,unitSnapshot:canonicalOrOriginal(batch.unit),weightPerUnitKgSnapshot:batch.weightPerUnitKg??null,dmPctSnapshot:batch.dmPct??null};
}
function requireScope(type,id,operationId) {
  const row=getById(type,id);
  if(!row || row.operationId!==operationId)throw new Error('The selected pool reference is unavailable.');
  return row;
}
/** OI-0288 / #582: the close guard compares instants (date only when a time is missing), so a same-day
 * observation after time-out is refused. `allowAfterClose` is for an existing observation whose date and time
 * are unchanged (a leftover check the farmer confirmed in Edit move time). */
function requirePoolScope(eventId,locationId,feedTypeId,operationId,date,time,{allowAfterClose=false}={}) {
  releasedColumns(43,{feed_type_id:feedTypeId});localFormTimestamp(date,time);
  const event=requireScope('events',eventId,operationId);requireScope('locations',locationId,operationId);requireScope('feedTypes',feedTypeId,operationId);
  const openings=[...getAll('eventPaddockWindows').filter(row=>row.eventId===eventId).map(row=>row.dateOpened),...getAll('eventGroupWindows').filter(row=>row.eventId===eventId).map(row=>row.dateJoined)].filter(Boolean).sort();
  if(openings[0] && date<openings[0] || event.dateOut && !allowAfterClose && compareWindowInstants(date,time,event.dateOut,event.timeOut)>0)throw new Error('Observation must be within the event dates.');
  return event;
}
function validate(entity,row) { const result=entity.validate(row); if(!result.valid)throw new Error(result.errors.join('; ')); entity.toSupabaseShape(row); return row; }
const persist=(type,entity,row,table)=>add(type,row,entity.validate,entity.toSupabaseShape,table);
export const poolExecutionKey=(operationId,target)=>JSON.stringify([operationId,target,crypto.randomUUID(),1]);

/** No-op observation edits preserve legacy child IDs and payloads exactly.
 * Explicit edits replace ONLY the selected pool's grouped children, never later observations. */
function residualsOf(checkId, entries, checks) {
  return (entries || []).filter(row => isResidualRow(row, { checks, entries }) && row.transferId === checkId);
}
/** Entries still available before an edited check: drop that check's residual rows.
 * `entries` is the full list so residual detection sees sibling rows. */
export function entriesBeforeCheck(entries, checks, checkId) {
  if (!checkId) return entries || [];
  return (entries || []).filter(row => !(isResidualRow(row, { checks, entries }) && row.transferId === checkId));
}
/** The same before-cut writePoolCheck uses: this check, ordered before same-stamp deliveries. */
export function feedCheckBeforeCut(check) {
  return { stamp: rowInstant(check.date, check.time), order: 1, residual: false, createdAt: check.createdAt || '', id: check.id };
}
function residualOnPool(rows, reading, batches) {
  return rows.find(row => row.locationId === reading.locationId && feedSnapshot(row, batches).feedTypeId === reading.feedTypeId) || null;
}
function proposePoolCheck({operationId,eventId,date,time,notes=null,readings,checkId=null,isCloseReading=false,extraEntries=[]}) {
  if(!Array.isArray(readings)||!readings.length)throw new Error('Select at least one feed pool.');
  const base=poolInput(eventId),input=extraEntries.length?{...base,entries:[...base.entries,...extraEntries]}:base;
  const existing=checkId?requireScope('eventFeedChecks',checkId,operationId):null;
  if(existing && existing.eventId!==eventId)throw new Error('Observation belongs to another event.');
  const closeReading=!!(existing?.isCloseReading??isCloseReading);
  const normalized=readings.map(row=>({...row,residual:closeReading?false:!!row.residual}));
  const keys=new Set();
  const keepsTime=!!(existing && existing.date===date && (existing.time||'')===(time||''));
  for(const reading of normalized){requirePoolScope(eventId,reading.locationId,reading.feedTypeId,operationId,date,time,{allowAfterClose:keepsTime});const key=poolKey({eventId,...reading});if(keys.has(key))throw new Error('Duplicate pool reading.');keys.add(key);}
  const oldChildren=existing?input.items.filter(row=>row.feedCheckId===checkId):[];
  const oldPools=existing?replayFeedPools({...input,entries:[],checks:[existing],items:oldChildren}):new Map();
  const oldResiduals=existing?residualsOf(checkId,input.entries,input.checks):[];
  const sameReading=(row)=>{
    const residual=residualOnPool(oldResiduals,row,input.batches);
    if(row.residual)return !!residual && Number(row.remainingQuantity)===Number(residual.quantity) && (!row.unit || foldFeedUnit(row.unit)===foldFeedUnit(residual.unitSnapshot));
    if(residual)return false;
    const old=oldPools.get(poolKey({eventId,...row}));
    if(!old || row.remainingQuantity!==old.q)return false;
    if(!row.unit || foldFeedUnit(row.unit)===foldFeedUnit(old.unit))return true;
    const snaps=oldChildren.filter(child=>{const snap=feedSnapshot(child,input.batches);return poolKey({eventId,locationId:child.locationId,feedTypeId:snap.feedTypeId})===poolKey({eventId,...row});}).map(child=>child.unitSnapshot);
    if(snaps.some(unit=>unit && foldFeedUnit(unit)===foldFeedUnit(row.unit)))return true;
    // A legacy zero stored unit_snapshot null. Matching the derived display unit is not a change.
    return row.remainingQuantity===0 && snaps.length>0 && snaps.every(unit=>unit==null);
  };
  const unchanged=!!(existing && existing.date===date && (existing.time||'')===(time||'') && (existing.notes||'')===(notes||'') && normalized.every(sameReading));
  const check=validate(Check,Check.create({...existing,operationId,eventId,date,time,notes,isCloseReading:closeReading}));
  // An edit's own check and residual rows are not feed that is still available.
  const availableEntries=existing?entriesBeforeCheck(input.entries,input.checks,existing.id):input.entries;
  const before=replayFeedPools({...input,entries:availableEntries},{beforeRecord:feedCheckBeforeCut(check),excludeCheckId:check.id});
  const children=normalized.map(row=>{
    const pool=before.get(poolKey({eventId,...row}));
    if(!pool)throw new Error('No feed is available in this pool.');
    if(row.residual){
      if(!(Number.isFinite(row.remainingQuantity)&&row.remainingQuantity>0))throw new Error('Remaining must be more than 0 to mark it residual.');
      poolReading(pool,row.remainingQuantity,row.unit??pool.unit);
      return validate(Item,Item.create({operationId,feedCheckId:check.id,...poolReading(pool,0)}));
    }
    return validate(Item,Item.create({operationId,feedCheckId:check.id,...poolReading(pool,row.remainingQuantity,row.unit??pool.unit)}));
  });
  const removed=oldChildren.filter(row=>{const snap=feedSnapshot(row,input.batches);return keys.has(poolKey({eventId,locationId:row.locationId,feedTypeId:snap.feedTypeId}));});
  const nextResiduals=[];
  const removedResiduals=[];
  for(const row of normalized){
    const prior=residualOnPool(oldResiduals,row,input.batches);
    if(row.residual){
      const pool=before.get(poolKey({eventId,...row}));
      const conversion=poolConversion(pool);
      nextResiduals.push(validate(Entry,Entry.create({
        ...(prior||{}),operationId,eventId,locationId:row.locationId,batchId:null,...conversion,
        date,time,quantity:row.remainingQuantity,kind:'pool_removal',entryType:'removal',transferId:check.id,
        destinationType:'event',destinationEventId:eventId,returnBatchId:null,returnStorageLocationId:null,sourceEventId:null,sourceLocationId:null,
      })));
    }else if(prior)removedResiduals.push(prior);
  }
  for(const residual of oldResiduals){
    if(keys.has(poolKey({eventId,locationId:residual.locationId,feedTypeId:feedSnapshot(residual,input.batches).feedTypeId})))continue;
    if(residual.date===date && (residual.time||'')===(time||''))continue;
    nextResiduals.push(validate(Entry,Entry.create({...residual,date,time})));
  }
  const replaced=new Set([...removedResiduals.map(row=>row.id),...nextResiduals.filter(row=>oldResiduals.some(old=>old.id===row.id)).map(row=>row.id)]);
  const proposedEntries=[...input.entries.filter(row=>!replaced.has(row.id)),...nextResiduals];
  const proposed={...input,entries:proposedEntries,checks:[...input.checks.filter(row=>row.id!==check.id),check],items:[...input.items.filter(row=>!removed.some(old=>old.id===row.id)),...children]};
  return {existing,input,check,children,removed,keys,proposed,unchanged,date,time,nextResiduals,removedResiduals,oldResiduals};
}

/** Demand inputs from the live store, matching DMI-8's event-scoped group windows. */
function demandFromStore(eventId) {
  const event=getById('events',eventId);
  return {
    event,
    paddockWindows:getAll('eventPaddockWindows'),
    locations:Object.fromEntries(getAll('locations').map(row=>[row.id,row])),
    groupWindows:getAll('eventGroupWindows').filter(row=>row.eventId===eventId),
    memberships:getAll('animalGroupMemberships'),
    animals:getAll('animals'),
    animalClasses:Object.fromEntries(getAll('animalClasses').map(row=>[row.id,row])),
    animalWeightRecords:getAll('animalWeightRecords'),
    calvingRecords:getAll('animalCalvingRecords'), animalLactationPeriods:getAll('animalLactationPeriods'),
  };
}

/** Build the same proposed state writePoolCheck would persist, then run the pure plausibility helper. */
export function previewPoolCheck(args) {
  if(unchangedPoolCheck(args)) return [];
  const {proposed,check,unchanged}=proposePoolCheck(args);
  if(unchanged) return [];
  return feedCheckPlausibility({ poolInput:proposed, proposedCheck:check, ...demandFromStore(args.eventId) });
}

export function writePoolCheck({operationId,eventId,date,time,notes=null,readings,checkId=null,isCloseReading=false}) {
  const {existing,check,children,removed,keys,proposed,unchanged,nextResiduals,removedResiduals,oldResiduals}=proposePoolCheck({operationId,eventId,date,time,notes,readings,checkId,isCloseReading});
  if(unchanged)return existing.id;
  // Refuse a conflicting later observation; never offer to erase it.
  for(const anchor of poolHistory(proposed).records.filter(row=>row.order===1 && row.stamp>rowInstant(date,time) && keys.has(row.key))) {
    const stock=replayFeedPools(proposed,{through:anchor.stamp,excludeCheckId:anchor.id}).get(anchor.key);
    const measured=replayFeedPools({...proposed,entries:[],checks:[anchor.check]}).get(anchor.key);
    if(stock?.m!=null && measured?.m!=null && measured.m>stock.m+1e-8)throw new Error('This change conflicts with a later observation. That observation has been kept; review it first.');
  }
  if(existing) update('eventFeedChecks',check.id,{date,time,notes},Check.validate,Check.toSupabaseShape,'event_feed_checks');
  else persist('eventFeedChecks',Check,check,'event_feed_checks');
  for(const row of removed)remove('eventFeedCheckItems',row.id,'event_feed_check_items');
  for(const row of children)persist('eventFeedCheckItems',Item,row,'event_feed_check_items');
  const priorIds=new Set((oldResiduals||[]).map(row=>row.id));
  for(const row of removedResiduals)remove('eventFeedEntries',row.id,'event_feed_entries');
  for(const row of nextResiduals){
    if(priorIds.has(row.id))update('eventFeedEntries',row.id,{date:row.date,time:row.time,quantity:row.quantity,feedTypeId:row.feedTypeId,locationId:row.locationId,batchId:null,unitSnapshot:row.unitSnapshot,weightPerUnitKgSnapshot:row.weightPerUnitKgSnapshot,dmPctSnapshot:row.dmPctSnapshot,kind:row.kind,entryType:row.entryType,transferId:row.transferId,destinationType:row.destinationType,destinationEventId:row.destinationEventId,returnBatchId:null,returnStorageLocationId:null,sourceEventId:null,sourceLocationId:null},Entry.validate,Entry.toSupabaseShape,'event_feed_entries');
    else persist('eventFeedEntries',Entry,row,'event_feed_entries');
  }
  return check.id;
}
export function unchangedPoolCheck(args) {
  if(!args.checkId || !args.readings?.length)return false;
  return proposePoolCheck(args).unchanged===true;
}
export const commitPoolCheck = (args,key) => unchangedPoolCheck(args)?args.checkId:runDurableWrite(key,()=>writePoolCheck(args));
function dropResidualEntries(check, feedTypeId, locationId, {headerGone=false}={}) {
  const entries=getAll('eventFeedEntries');
  for(const row of entries){
    const snap=feedSnapshot(row,getAll('batches'));
    const mine=row.transferId===check.id && row.eventId===check.eventId && row.kind==='pool_removal' && row.destinationType==='event' && row.destinationEventId===row.eventId;
    if(!mine)continue;
    if(entries.some(other=>other.kind==='pool_carry' && other.transferId===check.id))continue;
    const thisPool=!feedTypeId || (row.locationId===locationId && snap.feedTypeId===feedTypeId);
    if(headerGone || thisPool)remove('eventFeedEntries',row.id,'event_feed_entries');
  }
}
export function deletePoolObservation({operationId,checkId,feedTypeId,locationId},key){return runDurableWrite(key,()=>{
  const check=requireScope('eventFeedChecks',checkId,operationId),input=poolInput(check.eventId);
  const children=input.items.filter(row=>row.feedCheckId===checkId && row.locationId===locationId && feedSnapshot(row,input.batches).feedTypeId===feedTypeId);
  if(!children.length)throw new Error('Observation is unavailable.');
  for(const row of children)remove('eventFeedCheckItems',row.id,'event_feed_check_items');
  const headerGone=!getAll('eventFeedCheckItems').some(row=>row.feedCheckId===checkId);
  if(!headerGone)dropResidualEntries(check,feedTypeId,locationId);
  else{remove('eventFeedChecks',checkId,'event_feed_checks');dropResidualEntries(check,null,null,{headerGone:true});}
  return checkId;
});}
export function afterObservation(date,time){const d=new Date(localFormTimestamp(date,time||untimedClock()));d.setMilliseconds(d.getMilliseconds()+1);return {date:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`,time:`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}.${String(d.getMilliseconds()).padStart(3,'0')}`};}

/** Transfer already-fed feed; never call original-lot restore/deduct helpers. */
export function writePoolTransfer({operationId,eventId,locationId,feedTypeId,date,time,quantity,unit,destinationEventId=null,destinationLocationId=null,storageLocationId=null,confirmedRemaining=null,arrival=null,allowClosed=false}) {
  const source=requirePoolScope(eventId,locationId,feedTypeId,operationId,date,time);
  if(source.dateOut && !allowClosed)throw new Error('Source event is closed.');
  if(!Number.isFinite(quantity)||quantity<=0)throw new Error('Move amount must be positive and finite.');
  if(confirmedRemaining!=null)writePoolCheck({operationId,eventId,date,time,readings:[{locationId,feedTypeId,remainingQuantity:confirmedRemaining,unit}]});
  const pool=liveFeedPools(eventId,date,time).get(poolKey({eventId,locationId,feedTypeId}));
  poolReading(pool,quantity,unit??pool?.unit);const conversion=poolConversion(pool),transferId=crypto.randomUUID();
  const moved=afterObservation(date,time),arrived=arrival||moved;
  if(rowInstant(arrived.date,arrived.time)<rowInstant(moved.date,moved.time))throw new Error('Feed cannot arrive before removal.');
  let returned=null;
  if(storageLocationId){const storage=requireScope('locations',storageLocationId,operationId);if(storage.type!=='storage')throw new Error('Choose an explicit storage location.');
    if(destinationEventId)throw new Error('Choose one feed destination.');
    const type=requireScope('feedTypes',feedTypeId,operationId);
    returned=validate(Batch,Batch.create({operationId,feedTypeId,name:`Returned feed — ${type.name} (${date} ${time||''})`,source:'returned-feed',quantity,remaining:quantity,unit:conversion.unitSnapshot,weightPerUnitKg:conversion.weightPerUnitKgSnapshot,dmPct:conversion.dmPctSnapshot,costPerUnit:null,notes:`Returned feed; transfer ${transferId}`}));
  } else {
    const target=requireScope('events',destinationEventId,operationId);requireScope('locations',destinationLocationId,operationId);
    if(target.dateOut || !getAll('eventPaddockWindows').some(row=>row.eventId===destinationEventId && row.locationId===destinationLocationId && !row.dateClosed))throw new Error('Choose an open destination paddock.');
    if(destinationEventId===eventId && destinationLocationId===locationId)throw new Error('Choose a different destination pool.');
  }
  const removal=validate(Entry,Entry.create({operationId,eventId,locationId,batchId:null,...conversion,...moved,quantity,kind:'pool_removal',entryType:'removal',transferId,destinationType:returned?'batch':'event',destinationEventId:returned?null:destinationEventId,returnBatchId:returned?.id??null,returnStorageLocationId:storageLocationId}));
  const carry=returned?null:validate(Entry,Entry.create({operationId,eventId:destinationEventId,locationId:destinationLocationId,batchId:null,...conversion,...arrived,quantity,kind:'pool_carry',transferId,sourceEventId:eventId}));
  assertPoolTransferPair(removal,carry,returned);
  const proposed={...poolInput(eventId),entries:[...getAll('eventFeedEntries'),removal]};
  for(const anchor of poolHistory(proposed).records.filter(row=>row.order===1 && row.key===poolKey({eventId,locationId,feedTypeId}) && row.stamp>rowInstant(moved.date,moved.time))){
    const stock=replayFeedPools(proposed,{through:anchor.stamp,excludeCheckId:anchor.id}).get(anchor.key);
    const observed=replayFeedPools({...proposed,entries:[],checks:[anchor.check]}).get(anchor.key);
    if(stock?.m!=null && observed?.m!=null && observed.m>stock.m+1e-8)throw new Error('The movement conflicts with a later observation, which has been kept.');
  }
  if(returned){persist('batches',Batch,returned,'batches');placeInitialBalance({operationId,batchId:returned.id,locationId:storageLocationId,quantity,movedAt:new Date(localFormTimestamp(moved.date,moved.time)).toISOString(),notes:`Returned feed; transfer ${transferId}`});}
  persist('eventFeedEntries',Entry,removal,'event_feed_entries');if(carry)persist('eventFeedEntries',Entry,carry,'event_feed_entries');
  return removal.id;
}
export const commitPoolTransfer=(args,key)=>runDurableWrite(key,()=>writePoolTransfer(args));

/** Pairing is host-enforced, with no transfer FK or model-selected lot. */
export function assertPoolTransferPair(removal,carry,returned=null){
 if(removal.kind!=='pool_removal'||!removal.transferId)throw new Error('Invalid pool removal.');
 if(returned){if(carry || removal.destinationType!=='batch' || removal.returnBatchId!==returned.id || !removal.returnStorageLocationId)throw new Error('Invalid pool return linkage.');
 for(const [source,target]of [['quantity','quantity'],['unitSnapshot','unit'],['weightPerUnitKgSnapshot','weightPerUnitKg'],['dmPctSnapshot','dmPct'],['feedTypeId','feedTypeId']])if(removal[source]!==returned[target])throw new Error('Returned batch does not conserve pool masses.');return;}
 if(!carry || carry.kind!=='pool_carry' || carry.transferId!==removal.transferId || removal.destinationType!=='event' || carry.eventId!==removal.destinationEventId || carry.sourceEventId!==removal.eventId)throw new Error('Incomplete pool transfer pair.');
 for(const key of ['feedTypeId','quantity','unitSnapshot','weightPerUnitKgSnapshot','dmPctSnapshot'])if(carry[key]!==removal[key])throw new Error('Pool transfer does not conserve quantity and conversion.');
}
