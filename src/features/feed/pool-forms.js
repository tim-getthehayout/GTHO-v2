/** Staged pool forms, mounted only by the compiled compatible release. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { formatMeasure } from '../../utils/units.js';
import { getAll, getById, runDurableWrite } from '../../data/store.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { explicitObservationTime, validateObservationTime } from '../../ui/explicit-observation-time.js';
import { feedSnapshot, replayFeedPools, poolKey, poolDisplayMode } from '../../calcs/feed-pools.js';
import { isResidualRow } from '../../calcs/feed-residual.js';
import { poolInput, liveFeedPools, commitPoolCheck, deletePoolObservation, poolExecutionKey, writePoolTransfer, previewPoolCheck, entriesBeforeCheck, feedCheckBeforeCut } from './pool-ledger.js';
import { renderPlausibilityWarnings, clearPlausibilityWarnings } from './plausibility-warning.js';
import { eventDisplayName } from '../events/window-integrity.js';
import { feedQuantityLabel } from '../../utils/feed-units.js';
import { poolAmountText, poolCanonicalUnit, poolUnitLabel, readingSpan, unitLabelForMode, bindPoolMassInput, clearPoolMassInput, poolInputCanonicalValue } from './pool-display.js';
const checkGap={display:'flex',alignItems:'center',gap:'var(--space-2)'};
function field(label,input){return el('div',{className:'field'},[el('label',{},[label]),input]);}
function clocks(panel,check){
 const date=el('input',{type:'date',value:check?.date||getLocalTodayStr(),'data-testid':'pool-date'}),time=el('input',{type:'time',value:check?.time||new Date().toTimeString().slice(0,5),'data-testid':'pool-time'});
 panel.appendChild(el('div',{className:'two'},[field(t('pool.date'),date),field(t('pool.time'),time)]));
 const state={date:date.value,time:time.value,explicitTimeDate:check?null:date.value};panel.appendChild(explicitObservationTime(state,date,time));
 return {date,time,validate(){state.date=date.value;state.time=time.value;validateObservationTime(state);if(date.value>getLocalTodayStr())throw new Error(t('pool.future'));}};
}
function poolLabel(pool){return `${getById('feedTypes',pool.feedTypeId)?.name||'?'} → ${getById('locations',pool.locationId)?.name||'?'}`;}
// OI-0278 S3 row 37: a mass-based pool (canonical kg) reads in the farm unit; entered units stay (Pa).
// Emptied pools use the remembered display mode. The tag still follows arithmetic flags.
function describe(pool){const mode=poolDisplayMode(pool);const qty=pool.massBased&&pool.q!=null?formatMeasure(pool.q,'weight'):(mode.massBased&&pool.q!=null?formatMeasure(pool.q,'weight'):(mode.unit?feedQuantityLabel(pool.q??'?',mode.unit):String(pool.q??'?')));if(pool.massBased)return `${qty} · ${t('pool.mass')}`;if(pool.estimate)return `${qty} · ${t('pool.estimate')}`;return qty;}
function readingPool(live,seen,residual){
 if(!seen)return live;
 const next={...seen,q:residual?residual.quantity:seen.q};
 if(residual?.unitSnapshot)next.unit=residual.unitSnapshot;
 if(!next.massBased&&!next.unit){const mode=poolDisplayMode(live);next.displayMassBased=!!mode.massBased;next.displayUnit=mode.massBased?'kg':(mode.unit||null);if(!next.typeUnit)next.typeUnit=live.typeUnit||null;}
 return next;
}
function historyBefore(input,check,date,time){
 return replayFeedPools({...input,entries:entriesBeforeCheck(input.entries,input.checks,check.id)},{beforeRecord:feedCheckBeforeCut({...check,date,time}),excludeCheckId:check.id});
}
export function renderPoolCheckForm(panel,event,operationId,{check=null,item=null,close}={}){
 clear(panel);panel.appendChild(el('h3',{},[check?t('pool.edit'):t('pool.check')]));const clock=clocks(panel,check),input=poolInput(event.id),notes=el('input',{type:'text',value:check?.notes||'','data-testid':'pool-notes'});
 let pools,observed=null;
 if(check){
  observed=replayFeedPools({...input,entries:[],checks:[check]});
  const history=historyBefore(input,check,check.date,check.time);
  const type=item?feedSnapshot(item,input.batches).feedTypeId:null;
  pools=new Map();
  for(const [key,seen] of observed){if(item&&(seen.feedTypeId!==type||seen.locationId!==item.locationId))continue;pools.set(key,history.get(key)||seen);}
 }else pools=liveFeedPools(event.id,clock.date.value,clock.time.value);
 const stored=new Map();
 if(check){for(const row of input.items.filter(row=>row.feedCheckId===check.id&&row.unitSnapshot)){const feedTypeId=feedSnapshot(row,input.batches).feedTypeId;if(feedTypeId)stored.set(poolKey({eventId:event.id,locationId:row.locationId,feedTypeId}),row.unitSnapshot);}}
 const cards=[];
 const offerResidual=!check?.isCloseReading;
 const storedEntries=getAll('eventFeedEntries'),storedChecks=getAll('eventFeedChecks');
 const marked=check?storedEntries.filter(row=>isResidualRow(row,{checks:storedChecks,entries:storedEntries})&&row.transferId===check.id):[];
 // Same empty test as Move (`q === 0 && m === 0`). Unknown mass (`m == null`) stays listed.
 const emptied=pool=>!!pool&&pool.q===0&&pool.m===0;
 const buildCard=(poolKeyValue,pool)=>{
  const seen=observed?.get(poolKeyValue)||null;
  const residual=marked.find(row=>row.locationId===pool.locationId&&row.feedTypeId===pool.feedTypeId);
  const selected=el('input',{type:'checkbox',checked:true,'data-testid':`pool-select-${pool.feedTypeId}-${pool.locationId}`});
  const shown=residual?residual.quantity:(seen?seen.q??'':pool.q??'');
  const amount=el('input',{type:'number',min:'0',step:'any','data-testid':`pool-remaining-${pool.feedTypeId}-${pool.locationId}`});
  const massBased=!!poolDisplayMode(readingPool(pool,seen,residual)).massBased;
  bindPoolMassInput(amount,shown,massBased);
  // The span shows the standard label; the stored unit it stands for stays in data-unit, which refresh and the save payload read.
  const span=readingSpan(pool,{residualUnit:residual?.unitSnapshot||null,storedUnit:stored.get(poolKeyValue)||null});
  const unit=el('span',{'data-unit':span.dataUnit},[span.label]);
  const hint=el('p',{className:'form-hint'},[describe(readingPool(pool,seen,residual))]);
  const box=offerResidual?el('input',{type:'checkbox',checked:!!residual,'data-testid':`pool-residual-${pool.feedTypeId}-${pool.locationId}`}):null;
  const parts=[el('label',{style:checkGap},[selected,poolLabel(pool)]),hint,field(t('pool.remaining'),amount),unit];
  // The unit <span> is inline, so the checkbox label is on its own line below it (no overlap with the unit).
  if(box)parts.push(el('label',{style:{...checkGap,marginTop:'var(--space-3)'}},[box,t('pool.markResidual')]),el('p',{className:'form-hint'},[t('pool.markResidualHint')]));
  const node=el('div',{className:'card','data-testid':'pool-card'},parts);
  return {key:poolKeyValue,pool,selected,amount,unit,hint,residual:box,massBased,node};
 };
 // A new check omits pools already empty at this clock. Edit still lists every saved row.
 for(const [poolKeyValue,pool] of pools){
  if(!check && emptied(pool))continue;
  const card=buildCard(poolKeyValue,pool);
  panel.appendChild(card.node);
  cards.push(card);
 }
 panel.appendChild(field(t('pool.notes'),notes));
 const noneLeft=check?null:el('p',{className:'form-hint','data-testid':'pool-none-left'},[t('pool.noneLeft')]);
 const warning=el('div',{'data-testid':'pool-plausibility'});panel.appendChild(warning);
 const status=el('div',{className:'auth-error'});panel.appendChild(status);
 const applyLive=(card,pool)=>{
  const unit=poolCanonicalUnit(pool);
  if((card.unit.dataset.unit||'')!==unit){
   clearPoolMassInput(card.amount);
   card.massBased=!!poolDisplayMode(pool).massBased;
   card.unit.dataset.unit=unit;
   card.unit.textContent=poolUnitLabel(pool);
   status.textContent=t('pool.unitChanged');
  }
  card.hint.textContent=describe(pool);
 };
 const executionKey=poolExecutionKey(operationId,'pool-check'),deleteKey=poolExecutionKey(operationId,'pool-check-delete');let committed=false;
 const saveBtn=el('button',{className:'btn btn-green',onClick:()=>{if(saveBtn.disabled)return;trySave(false);}},[t('action.save')]);
 const dismissWarning=()=>{clearPlausibilityWarnings(warning);saveBtn.hidden=false;};
 const watch=card=>{card.amount.addEventListener('input',dismissWarning);card.selected.addEventListener('change',dismissWarning);};
 for(const card of cards)watch(card);
 const notesField=()=>notes.closest('.field');
 const placeCard=(card,poolKeyValue,keys)=>{
  const index=keys.indexOf(poolKeyValue);
  let before=noneLeft&&noneLeft.isConnected?noneLeft:notesField();
  let at=cards.length;
  for(let i=0;i<cards.length;i++){
   if(keys.indexOf(cards[i].key)>index){before=cards[i].node;at=i;break;}
  }
  panel.insertBefore(card.node,before);
  cards.splice(at,0,card);
  watch(card);
 };
 const syncEmpty=()=>{
  if(check)return;
  const any=cards.some(card=>!card.node.hidden);
  saveBtn.disabled=!any;
  if(any){noneLeft.remove();return;}
  if(!noneLeft.isConnected)panel.insertBefore(noneLeft,notesField());
 };
 const refresh=()=>{
  const now=check?historyBefore(input,check,clock.date.value,clock.time.value):liveFeedPools(event.id,clock.date.value,clock.time.value);
  if(check){for(const card of cards){const pool=now.get(card.key);if(pool)applyLive(card,pool);}return;}
  const keys=[...now.keys()];
  for(const [poolKeyValue,pool] of now){
   const empty=emptied(pool);
   let card=cards.find(row=>row.key===poolKeyValue);
   if(!card){if(empty)continue;card=buildCard(poolKeyValue,pool);placeCard(card,poolKeyValue,keys);}
   else applyLive(card,pool);
   card.node.hidden=empty;
  }
  syncEmpty();
 };
 if(!check)syncEmpty();
 clock.date.addEventListener('change',()=>{refresh();dismissWarning();});clock.time.addEventListener('input',()=>{refresh();dismissWarning();});
 notes.addEventListener('input',dismissWarning);
 const payload=()=>({operationId,eventId:event.id,date:clock.date.value,time:clock.time.value,notes:notes.value.trim()||null,readings:cards.filter(card=>card.selected.checked&&!card.node.hidden).map(card=>({feedTypeId:card.pool.feedTypeId,locationId:card.pool.locationId,remainingQuantity:card.amount.value.trim()===''?NaN:poolInputCanonicalValue(card.amount,card.massBased),unit:card.unit.dataset.unit??card.unit.textContent,residual:!!(card.residual&&card.residual.checked)})),checkId:check?.id,isCloseReading:!!check?.isCloseReading});
 const trySave=(force=false)=>{clear(status);try{if(committed||saveBtn.disabled)return;clock.validate();const args=payload();if(!force){const warnings=previewPoolCheck(args);if(warnings.length){renderPlausibilityWarnings(warning,warnings,{onFix:()=>{const first=warnings[0];const card=cards.find(row=>row.key===first.poolKey)||cards.find(row=>poolKey({eventId:event.id,locationId:row.pool.locationId,feedTypeId:row.pool.feedTypeId})===first.poolKey);card?.amount.focus();},onSaveAnyway:()=>trySave(true)});saveBtn.hidden=true;return;}}commitPoolCheck(args,executionKey);committed=true;close?.();}catch(error){status.textContent=error.message;}};
 panel.appendChild(el('div',{className:'btn-row'},[saveBtn,el('button',{className:'btn btn-outline',onClick:close},[t('action.cancel')])]));
 if(check && cards.length===1)panel.appendChild(el('button',{className:'btn btn-outline',onClick:()=>{if(!window.confirm(t('pool.deleteConfirm')))return;try{deletePoolObservation({operationId,checkId:check.id,feedTypeId:cards[0].pool.feedTypeId,locationId:cards[0].pool.locationId},deleteKey);close?.();}catch(error){status.textContent=error.message;}}},[t('action.delete')]));
}
export function renderPoolTransferForm(panel,event,operationId,{close,preselectFeedTypeId,preselectLocationId}={}){
 clear(panel);panel.appendChild(el('h3',{},[t('pool.move')]));const clock=clocks(panel),cards=[];
 for(const [key,pool] of liveFeedPools(event.id)){if(pool.q===0 && pool.m===0)continue;const selected=el('input',{type:'checkbox',checked:pool.feedTypeId===preselectFeedTypeId && pool.locationId===preselectLocationId,'data-testid':`pool-select-${pool.feedTypeId}-${pool.locationId}`});const remaining=el('input',{type:'number',min:'0',step:'any','data-testid':`pool-remaining-${pool.feedTypeId}-${pool.locationId}`}),amount=el('input',{type:'number',min:'0',step:'any',value:'','data-testid':`pool-move-${pool.feedTypeId}-${pool.locationId}`});const massBased=!!poolDisplayMode(pool).massBased;bindPoolMassInput(remaining,pool.q??'',massBased);const word=unitLabelForMode(poolDisplayMode(pool));panel.appendChild(el('div',{className:'card','data-testid':'pool-card'},[el('label',{style:checkGap},[selected,poolLabel(pool)]),el('p',{className:'form-hint'},[describe(pool)]),field(t('pool.confirmRemaining'),remaining),field(word?`${t('pool.moveAmount')} (${word})`:t('pool.moveAmount'),amount)]));cards.push({key,pool,selected,remaining,amount,massBased});}
 const destination=el('select',{'data-testid':'pool-destination'},[el('option',{value:''},[t('pool.chooseDestination')])]);
 for(const storage of getAll('locations').filter(row=>row.operationId===operationId && row.type==='storage'))destination.appendChild(el('option',{value:`storage|${storage.id}`},[`${t('pool.return')} → ${storage.name}`]));
 const events=new Map(getAll('events').filter(row=>row.operationId===operationId && !row.dateOut).map(row=>[row.id,row]));
 for(const pw of getAll('eventPaddockWindows').filter(row=>events.has(row.eventId)&&!row.dateClosed))destination.appendChild(el('option',{value:`event|${pw.eventId}|${pw.locationId}`},[`${t('pool.carry')} → ${getById('locations',pw.locationId)?.name||'?'} (${events.get(pw.eventId).name||eventDisplayName(pw.eventId)})`]));
 panel.appendChild(field(t('pool.destination'),destination));panel.appendChild(el('p',{className:'form-hint'},[t('pool.returnHint')]));
 const warning=el('div',{'data-testid':'pool-plausibility'});panel.appendChild(warning);
 const status=el('div',{className:'auth-error'});panel.appendChild(status);
 const key=poolExecutionKey(operationId,'pool-move');let committed=false;
 const saveBtn=el('button',{className:'btn btn-green',onClick:()=>trySave(false)},[t('action.save')]);
 const dismissWarning=()=>{clearPlausibilityWarnings(warning);saveBtn.hidden=false;};
 clock.date.addEventListener('change',dismissWarning);clock.time.addEventListener('input',dismissWarning);
 destination.addEventListener('change',dismissWarning);
 for(const card of cards){card.remaining.addEventListener('input',dismissWarning);card.amount.addEventListener('input',dismissWarning);card.selected.addEventListener('change',dismissWarning);}
 const trySave=(force=false)=>{clear(status);try{if(committed)return;clock.validate();const selected=cards.filter(card=>card.selected.checked);if(!selected.length||!destination.value)throw new Error(t('pool.chooseDestination'));
  if(!force){const readings=selected.map(card=>({feedTypeId:card.pool.feedTypeId,locationId:card.pool.locationId,remainingQuantity:card.remaining.value.trim()===''?NaN:poolInputCanonicalValue(card.remaining,card.massBased),unit:card.pool.unit}));
   if(readings.every(row=>Number.isFinite(row.remainingQuantity)&&row.remainingQuantity>=0)){const warnings=previewPoolCheck({operationId,eventId:event.id,date:clock.date.value,time:clock.time.value,readings});
    if(warnings.length){renderPlausibilityWarnings(warning,warnings,{onFix:()=>{const first=warnings[0];const card=cards.find(row=>row.key===first.poolKey)||cards.find(row=>poolKey({eventId:event.id,locationId:row.pool.locationId,feedTypeId:row.pool.feedTypeId})===first.poolKey);card?.remaining.focus();},onSaveAnyway:()=>trySave(true)});saveBtn.hidden=true;return;}}}
  const [kind,id,location]=destination.value.split('|');const rows=selected.map(card=>({operationId,eventId:event.id,feedTypeId:card.pool.feedTypeId,locationId:card.pool.locationId,quantity:card.amount.value.trim()===''?NaN:poolInputCanonicalValue(card.amount,card.massBased),confirmedRemaining:card.remaining.value.trim()===''?NaN:poolInputCanonicalValue(card.remaining,card.massBased),unit:card.pool.unit,date:clock.date.value,time:clock.time.value,...(kind==='storage'?{storageLocationId:id}:{destinationEventId:id,destinationLocationId:location})}));
  const summary=selected.map(card=>`${poolAmountText(card.amount.value.trim()===''?NaN:poolInputCanonicalValue(card.amount,card.massBased),poolDisplayMode(card.pool))} ${getById('feedTypes',card.pool.feedTypeId)?.name}`).join(', ');
  if(!window.confirm(`${t('pool.confirmMove')} ${clock.date.value} ${clock.time.value}: ${summary} → ${destination.selectedOptions[0].textContent}`))return;
  runDurableWrite(key,()=>{let result;for(const row of rows)result=writePoolTransfer(row);return result;});committed=true;close?.();}catch(error){status.textContent=error.message;}};
 panel.appendChild(el('div',{className:'btn-row'},[saveBtn,el('button',{className:'btn btn-outline',onClick:close},[t('action.cancel')])]));
}
