export const uid=()=>globalThis.crypto.randomUUID();
export function dateKey(d=new Date()){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
export function addDays(key,n){const d=new Date(key+'T12:00:00');d.setDate(d.getDate()+n);return dateKey(d);}
export function monday(key){const d=new Date(key+'T12:00:00');return addDays(key,-((d.getDay()+6)%7));}
export function minutes(time){const [h,m]=time.split(':').map(Number);return h*60+m;}
export function endTime(start,length){const n=minutes(start)+length;return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;}
export function overlap(a,b){return Math.max(0,Math.min(minutes(a.start)+a.duration,minutes(b.start)+b.duration)-Math.max(minutes(a.start),minutes(b.start)));}
export function unavailableOn(event,date){if(event.excludedDates?.includes(date))return false;if(date<event.from||(event.until&&date>event.until))return false;return event.repeat==='weekly'?event.weekday===((new Date(date+'T12:00:00').getDay()+6)%7):event.from===date;}
export function slotsOn(state,date){return state.slots.filter(x=>x.date===date);}
export function conflicts(state){const result=[];for(const slot of state.slots){for(const e of state.unavailable.filter(e=>unavailableOn(e,slot.date)))if(overlap(slot,e))result.push({slot:slot.id,text:`${slot.date}: вагончик пересекается с «${e.title}»`});for(const other of state.slots)if(slot.id<other.id&&slot.date===other.date&&overlap(slot,other))result.push({slot:slot.id,text:`${slot.date}: пересечение двух вагончиков`});}return result;}
export function load(state,category,date){const tasks=state.tasks.filter(t=>t.category===category&&t.date===date);const budget=slotsOn(state,date).filter(s=>s.category===category).reduce((n,s)=>n+s.duration,0);const actual=state.sessions.filter(s=>s.date===date&&s.category===category).reduce((n,s)=>n+s.minutes,0);const remaining=tasks.filter(t=>!t.done).reduce((n,t)=>n+Math.max(0,t.estimate-t.actual),0);return {budget,actual,remaining,planned:tasks.reduce((n,t)=>n+t.estimate,0),overflow:Math.max(0,actual+remaining-budget)};}
export function moveTask(state,id,date){const task=findTask(state,id);if(!task||!date||date===task.date)return;const from=task.date;if(!from){state.backlog=(state.backlog||[]).filter(t=>t.id!==id);state.tasks.push(task);}state.moves.push({id:uid(),task:id,title:task.title,from:from||null,to:date,source:from?'schedule':'backlog',minutes:Math.max(0,task.estimate-task.actual),at:Date.now()});task.date=date;task.originalDate ||= from||date;delete task.slotId;}

export function snapshotDay(state,date){if(state.baselines[date])return;state.baselines[date]={at:Date.now(),tasks:state.tasks.filter(t=>t.date===date).map(t=>({id:t.id,title:t.title,category:t.category,estimate:t.estimate})),calendar:structuredClone(categorizedMeetings(state,[date])),slots:structuredClone(slotsOn(state,date))};}
export function seed(){const today=dateKey(),week=monday(today);const categories=[{id:'gramota',name:'Грамота',color:'#8b81c9',tag:'грамота'},{id:'alliance',name:'Альянс',color:'#cf885f',tag:'альянс'},{id:'admin',name:'Life Admin',color:'#7c9a7d',tag:'быт'},{id:'lp',name:'LP',color:'#638fa4',tag:'lp'}];const template=[{weekday:0,category:'gramota',start:'09:00',duration:240},{weekday:0,category:'admin',start:'14:00',duration:120},{weekday:1,category:'lp',start:'09:00',duration:180},{weekday:1,category:'alliance',start:'13:00',duration:180}];return {version:1,categories,template,slots:template.map(x=>({...x,id:uid(),date:addDays(week,x.weekday)})),tasks:[],backlog:[],unavailable:[],moves:[],baselines:{},reviews:{},sessions:[],timer:null,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};}

// Unfinished work without a slot, or beyond its category's daily capacity.
// Allocation follows task insertion order; the same task is listed only once.
export function inboxTasks(state){
 const groups=new Map(),result=[];
 for(const task of state.tasks){
  if(task.done)continue;if(task.unscheduled){result.push({task,reason:'no-slot',missingMinutes:Math.max(0,task.estimate-task.actual)});continue;}
  const key=task.category+'|'+task.date;
  if(!groups.has(key)){
   const slots=state.slots.filter(s=>s.date===task.date&&s.category===task.category);
   const spent=state.sessions.filter(s=>s.date===task.date&&s.category===task.category).reduce((sum,s)=>sum+s.minutes,0);
   groups.set(key,{hasSlot:slots.length>0,free:Math.max(0,slots.reduce((sum,s)=>sum+s.duration,0)-spent)});
  }
  const group=groups.get(key),remaining=Math.max(0,task.estimate-task.actual);
  if(!group.hasSlot)result.push({task,reason:'no-slot',missingMinutes:remaining});
  else if(remaining>group.free)result.push({task,reason:'overflow',missingMinutes:remaining-group.free});
  group.free=Math.max(0,group.free-remaining);
 }
 return result.sort((a,b)=>a.task.date.localeCompare(b.task.date));
}

export function findTask(state,id){return state.tasks.find(t=>t.id===id)||(state.backlog||[]).find(t=>t.id===id);}
export function tasksInSlot(state,slot){const matching=state.slots.filter(s=>s.date===slot.date&&s.category===slot.category).sort((a,b)=>a.start.localeCompare(b.start));return state.tasks.filter(t=>!t.unscheduled&&t.date===slot.date&&t.category===slot.category&&(matching.find(s=>s.id===t.slotId)||matching[0])?.id===slot.id);}
export function placeTask(state,id,slotId){const slot=state.slots.find(s=>s.id===slotId),task=findTask(state,id);if(!slot||!task)throw Error('Задача или интервал больше не существуют.');if(!state.categories.some(c=>c.id===slot.category&&!c.archived))throw Error('Вагончик больше не существует.');const from=task.date,fromCategory=task.category;if((state.backlog||[]).some(t=>t.id===id)){state.backlog=state.backlog.filter(t=>t.id!==id);state.tasks.push(task);}if(from!==slot.date||fromCategory!==slot.category)state.moves.push({id:uid(),task:id,title:task.title,from:from||null,to:slot.date,source:from?'schedule':'backlog',fromCategory,toCategory:slot.category,minutes:Math.max(0,task.estimate-task.actual),at:Date.now()});task.date=slot.date;task.originalDate ||= slot.date;task.category=slot.category;task.slotId=slot.id;delete task.unscheduled;delete task.transferOn;return task;}
export function stashTask(state,id){const task=state.tasks.find(t=>t.id===id);if(!task)return;state.moves.push({id:uid(),task:id,title:task.title,from:task.date,to:null,target:'backlog',fromCategory:task.category,toCategory:task.category,minutes:Math.max(0,task.estimate-task.actual),at:Date.now()});state.tasks=state.tasks.filter(t=>t.id!==id);task.date=null;delete task.slotId;(state.backlog ||= []).push(task);return task;}
export function deleteTask(state,id){for(const source of ['tasks','backlog']){const list=state[source]||[],index=list.findIndex(t=>t.id===id);if(index>=0)return {source,index,task:list.splice(index,1)[0]};}return null;}
export function restoreTask(state,record){if(!record||findTask(state,record.task.id))return false;const list=state[record.source] ||= [];list.splice(Math.min(record.index,list.length),0,record.task);return true;}
export function suggestStart(state,date,duration){const occupied=[...state.slots.filter(s=>s.date===date),...state.unavailable.filter(e=>unavailableOn(e,date))];for(let n=540;n+duration<=1440;n+=15){const start=endTime('00:00',n);if(!occupied.some(s=>overlap(s,{start,duration})))return start;}return '09:00';}

export function pastMinutes(date,now=new Date()){const today=dateKey(now);return date<today?1440:date>today?0:now.getHours()*60+now.getMinutes()+now.getSeconds()/60;}
export function canSchedule(date,start,now=new Date()){return date>=dateKey(now)&&minutes(start)>=pastMinutes(date,now);}
export function canPlaceInSlot(slot,now=new Date()){return !slot.closedAt&&slot.date>=dateKey(now)&&minutes(slot.start)+slot.duration>pastMinutes(slot.date,now);}

// Planned occupancy belongs to an individual interval, including completed tasks.
// A partial final quarter-hour retains its exact capacity and fill ratio.
export function slotOccupancy(state,slot){const tasks=tasksInSlot(state,slot),planned=tasks.reduce((sum,t)=>sum+t.estimate,0),capacity=slot.duration;let offset=0;const ranges=tasks.map(t=>{const range={start:offset,end:offset+t.estimate,done:t.done};offset=range.end;return range;});return {planned,capacity,completed:tasks.filter(t=>t.done).reduce((n,t)=>n+t.estimate,0),overflow:Math.max(0,planned-capacity),segments:Array.from({length:Math.ceil(capacity/15)},(_,i)=>{const start=i*15,size=Math.min(15,capacity-start),completed=ranges.filter(t=>t.done).reduce((n,t)=>n+Math.max(0,Math.min(start+size,t.end)-Math.max(start,t.start)),0);return {minutes:size,filled:Math.max(0,Math.min(1,(planned-start)/size)),completed};})};}

export function timelineLanes(entries){const ends=[];return [...entries].sort((a,b)=>minutes(a.start)-minutes(b.start)).map(e=>{const start=minutes(e.start);let lane=ends.findIndex(end=>end<=start);if(lane<0)lane=ends.length;ends[lane]=start+e.duration;return {...e,lane};});}

export function changeSlotTiming(state,id,date,start,duration,now=new Date()){
 const slot=state.slots.find(s=>s.id===id);if(!slot)throw Error('Вагончик больше не существует.');
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||!Number.isFinite(duration)||duration<1||!Number.isInteger(duration)||minutes(start)<480||minutes(start)+duration>1380)throw Error('Вагончик должен помещаться между 08:00 и 23:00; шаг — 15 минут.');
 const ongoingResize=slot.date===date&&slot.start===start&&canPlaceInSlot(slot,now)&&minutes(start)+duration>pastMinutes(date,now);
 if(!canSchedule(date,start,now)&&!ongoingResize&&!slotCompleted(state,slot))throw Error('В прошедшее время нельзя переместить или растянуть вагончик.');
 const candidate={...slot,date,start,duration};if(state.slots.some(s=>s.id!==id&&s.date===date&&overlap(s,candidate))||state.unavailable.some(e=>unavailableOn(e,date)&&overlap(e,candidate)))throw Error('Это время занято другим вагончиком или событием календаря.');
 const tasks=tasksInSlot(state,slot);for(const t of tasks){if(t.date!==date)moveTask(state,t.id,date);t.slotId=id;}
 Object.assign(slot,{date,start,duration});return slot;
}
export function scheduleNewTask(state,task,now=new Date()){if(!task.date)return task;const matching=slotsOn(state,task.date).filter(s=>s.category===task.category).sort((a,b)=>a.start.localeCompare(b.start)),future=matching.find(s=>s.id===task.slotId&&canPlaceInSlot(s,now))||matching.find(s=>canPlaceInSlot(s,now));if(future){task.slotId=future.id;delete task.unscheduled;}else if(matching.length){delete task.slotId;task.unscheduled=true;}return task;}
export function emptyPlan(){return {version:1,categories:['#8b81c9','#cf885f','#7c9a7d'].map((color,i)=>({id:'block-'+(i+1),name:'Вагончик '+(i+1),tag:'вагончик'+(i+1),color})),template:[],slots:[],tasks:[],backlog:[],unavailable:[],moves:[],baselines:{},reviews:{},sessions:[],timer:null,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};}

// One backlog includes undated ideas and legacy scheduled work that needs a place.
export function backlogTasks(state){const seen=new Set(),result=[];for(const t of [...(state.backlog||[]),...inboxTasks(state).map(x=>x.task)])if(!t.done&&!t.transferOn&&!seen.has(t.id)){seen.add(t.id);result.push(t);}return result;}
export function backlogCounts(state){const tasks=backlogTasks(state);return {total:tasks.length,unassigned:tasks.filter(t=>!t.category||!state.categories.some(c=>c.id===t.category)).length,byCategory:Object.fromEntries(state.categories.map(c=>[c.id,tasks.filter(t=>t.category===c.id).length]))};}

export function categorizedMeetings(state,dates,category){return state.unavailable.filter(e=>e.source==='google'&&state.categories.some(c=>c.id===e.category)&&(!category||e.category===category)&&dates.some(d=>unavailableOn(e,d)));}
export function planningTotals(state,dates,category){
 const meetings=categorizedMeetings(state,dates,category),tasks=state.tasks.filter(t=>dates.includes(t.date)&&(!category||t.category===category));
 let budget=0;for(const date of dates){const intervals=[...slotsOn(state,date).filter(s=>!category||s.category===category),...meetings.filter(e=>unavailableOn(e,date))].map(e=>[minutes(e.start),minutes(e.start)+e.duration]).sort((a,b)=>a[0]-b[0]);let end=-1;for(const [a,b] of intervals){budget+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}}
 const calendarMinutes=dates.reduce((n,d)=>n+meetings.filter(e=>unavailableOn(e,d)).reduce((a,e)=>a+e.duration,0),0);
 return {budget,planned:tasks.reduce((n,t)=>n+t.estimate,0)+calendarMinutes,calendarMinutes,meetingCount:meetings.length,taskCount:tasks.length};
}

export function slotCompleted(state,slot){const tasks=tasksInSlot(state,slot);return tasks.length>0&&tasks.every(t=>t.done);}
const validBoardDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date+'T12:00:00'));
function boardError(code,message){const error=new Error(message);error.code=code;return error;}
// Build an atomic proposal. Fixed events are obstacles; only future unfinished
// task wagons can be pushed. Existing session records and baselines are untouched.
export function planBoardChange(state,change,now=new Date()){
 const {date,start,duration}=change;
 if(!validBoardDate(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||!Number.isInteger(duration)||duration<1||minutes(start)<480||minutes(start)+duration>1380)throw boardError('range','Интервал должен помещаться между 08:00 и 23:00. Длительность — целое число минут.');
 const next=structuredClone(state),assignments=new Map(state.slots.map(s=>[s.id,tasksInSlot(state,s).map(t=>t.id)]));for(const [slotId,ids] of assignments)for(const id of ids){const task=next.tasks.find(t=>t.id===id);if(task)task.slotId=slotId;}let primary;
 const setSlot=(slot,values)=>{const ids=assignments.get(slot.id)||[];for(const id of ids){const task=next.tasks.find(t=>t.id===id);if(values.date!==task.date)moveTask(next,id,values.date);task.slotId=slot.id;task.category=values.category||slot.category;}Object.assign(slot,values);};
 if(change.kind==='event'){
  const ev=next.unavailable.find(e=>e.id===change.id);if(!ev||!unavailableOn(ev,change.originalDate))throw boardError('missing','Событие больше не существует в этом дне.');
  if(!canSchedule(date,start,now))throw boardError('past','Занятое время нельзя переносить в прошлое.');
  if(ev.source==='google'){
   (next.calendarOverrides ||= {})[ev.id]={...(next.calendarOverrides?.[ev.id]||{}),date,start,duration};
   Object.assign(ev,{from:date,until:date,repeat:'once',weekday:(new Date(date+'T12:00:00').getDay()+6)%7,start,duration});primary=ev;
  }else if(ev.repeat==='weekly'){
   ev.excludedDates=[...new Set([...(ev.excludedDates||[]),change.originalDate])];
   primary={...ev,id:uid(),repeat:'once',from:date,until:date,weekday:(new Date(date+'T12:00:00').getDay()+6)%7,start,duration};delete primary.excludedDates;next.unavailable.push(primary);
  }else{Object.assign(ev,{from:date,until:date,start,duration,weekday:(new Date(date+'T12:00:00').getDay()+6)%7});primary=ev;}
 }else{
  let slot=next.slots.find(s=>s.id===change.id),old=state.slots.find(s=>s.id===change.id);
  if(!slot&&!change.create)throw boardError('missing','Вагончик больше не существует.');
  const category=change.category||slot?.category;if(!next.categories.some(c=>c.id===category&&!c.archived))throw boardError('category','Выберите вагончик.');
  if(next.blockTimer?.running&&next.blockTimer.slotId===change.id||next.timer&&(assignments.get(change.id)||[]).includes(next.timer.task))throw boardError('timer','Сначала завершите фокус-сессию в этом вагончике.');
  const unchanged=old&&old.date===date&&old.start===start&&old.duration===duration&&old.category===category;
  const ongoing=old&&old.date===date&&old.start===start&&old.category===category&&canPlaceInSlot(old,now)&&minutes(start)+duration>pastMinutes(date,now);
  if(!canSchedule(date,start,now)&&!ongoing&&!unchanged&&!(old&&slotCompleted(state,old)))throw boardError('past','В прошлое можно перенести только вагончик, в котором все дела выполнены.');
  if(!slot){slot={id:change.id||uid(),category,date,start,duration};next.slots.push(slot);}else setSlot(slot,{category,date,start,duration});primary=slot;
 }
 const fixed=next.unavailable.filter(e=>e.id!==primary.id&&unavailableOn(e,date));
 const hit=fixed.find(e=>overlap(e,primary));if(hit)throw boardError('fixed',`Это время занято: «${hit.title}». Выберите свободное время или другой день.`);
 const occupied=[primary],shifted=[];let rippleEnd=-1;
 for(const slot of next.slots.filter(s=>s.id!==primary.id&&s.date===date).sort((a,b)=>minutes(a.start)-minutes(b.start)||a.id.localeCompare(b.id))){
  if(!occupied.some(s=>overlap(slot,s))&&minutes(slot.start)>=rippleEnd){occupied.push(slot);continue;}
  const original=state.slots.find(s=>s.id===slot.id);
  if(!canSchedule(original.date,original.start,now)||slotCompleted(state,original)||next.blockTimer?.running&&next.blockTimer.slotId===slot.id||next.timer&&(assignments.get(slot.id)||[]).includes(next.timer.task))throw boardError('locked','Сдвиг затрагивает начавшийся или выполненный вагончик. Выберите свободное время.');
  let at=Math.max(minutes(slot.start),rippleEnd),guard=0;while(guard++<next.slots.length+fixed.length+3){const test={start:endTime('00:00',at),duration:slot.duration},hits=[...occupied,...fixed].filter(s=>overlap(s,test));if(!hits.length)break;at=Math.max(...hits.map(s=>minutes(s.start)+s.duration));}
  if(at+slot.duration>1380)throw boardError('day-full','Соседние вагончики не помещаются до 23:00. Сократите длительность или выберите другой день.');
  const from=slot.start;setSlot(slot,{date,start:endTime('00:00',at),duration:slot.duration,category:slot.category});shifted.push({id:slot.id,from,to:slot.start,category:slot.category});rippleEnd=at+slot.duration;occupied.push(slot);
 }
 return {state:next,shifted,id:primary.id};
}

// Daily views are projections: leaving a wagon never erases the original plan.
export function wagonEnded(slot,now=new Date()){return !!slot.closedAt||minutes(slot.start)+slot.duration<=pastMinutes(slot.date,now);}
export function dayProjection(state,date,now=new Date()){
 const slots=slotsOn(state,date).sort((a,b)=>a.start.localeCompare(b.start)),assigned=new Set(),plan=slots.map(slot=>{const tasks=tasksInSlot(state,slot);tasks.forEach(t=>assigned.add(t.id));return {slot,tasks:wagonEnded(slot,now)?[]:tasks.filter(t=>!t.done)};});
 const transfer=[...state.tasks,...(state.backlog||[])].filter(t=>!t.done&&(t.transferOn===date||t.date&&t.date<=date&&(!assigned.has(t.id)||plan.some(p=>wagonEnded(p.slot,now)&&tasksInSlot(state,p.slot).some(x=>x.id===t.id)))));
 const arrived=[...state.tasks,...(state.backlog||[])].filter(t=>t.done&&(t.completedOn||t.date)===date);
 return {plan,transfer,arrived};
}
export function setTaskDone(state,id,done,now=new Date()){
 const task=findTask(state,id);if(!task)return;if(done&&state.blockTimer?.taskId===id&&!state.blockTimer.taskWaiting){checkpointBlockTimer(state,now.getTime());state.blockTimer.taskWaiting=true;}task.done=done;if(done){task.completedOn=dateKey(now);task.completedAt=now.getTime();}else{delete task.completedOn;delete task.completedAt;}return task;
}
export function removeWagon(state,id){const slot=state.slots.find(s=>s.id===id);if(!slot)return [];
 const tasks=tasksInSlot(state,slot);for(const t of tasks){if(!t.done)stashTask(state,t.id);else t.unscheduled=true;}
 state.slots=state.slots.filter(s=>s.id!==id);return tasks.filter(t=>!t.done);
}
// Keep category identity for completed work and reports, while removing it from planning.
export function validDayPriorities(state){
 const value=state?.dayPriorities;if(value===undefined)return true;if(!value||typeof value!=='object'||Array.isArray(value))return false;
 return Object.entries(value).every(([date,ids])=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Array.isArray(ids)&&ids.length<=3&&new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&/^[a-z0-9_-]+$/i.test(id)));
}
export function setDayPriorities(state,date,ids){
 if(!Array.isArray(ids)||ids.length>3||new Set(ids).size!==ids.length||ids.some(id=>!findTask(state,id))||!validDayPriorities({dayPriorities:{[date]:ids}}))throw Error('Можно выбрать не больше трёх существующих дел.');
 state.dayPriorities ||= {};state.dayPriorities[date]=[...ids];return state.dayPriorities[date];
}
export function removeCategory(state,id,now=new Date()){
 const category=state.categories.find(c=>c.id===id&&!c.archived);if(!category)return [];
 if(state.blockTimer&&state.slots.some(s=>s.id===state.blockTimer.slotId&&s.category===id)){checkpointBlockTimer(state,now.getTime());state.blockTimer=null;}
 const returned=[];for(const t of [...state.tasks])if(t.category===id&&!t.done){snapshotDay(state,t.date);stashTask(state,t.id);returned.push(t.id);}
 for(const t of state.backlog||[])if(t.category===id&&!t.done){t.previousCategory=id;t.category=null;delete t.slotId;delete t.unscheduled;delete t.transferOn;delete t.transferredAt;}
 state.slots=state.slots.filter(s=>s.category!==id);state.template=state.template.filter(s=>s.category!==id);
 for(const e of state.unavailable)if(e.category===id){e.category=null;if(e.source==='google'){state.calendarOverrides ||= {};state.calendarOverrides[e.id]={...state.calendarOverrides[e.id],category:null};}}
 for(const o of Object.values(state.calendarOverrides||{}))if(o.category===id)o.category=null;
 category.archived=true;return returned;
}
export function taskWagonProposal(state,id,date,start,category,now=new Date()){
 const task=findTask(state,id);if(!task||task.done)throw Error('Выберите незавершённое дело.');category ||= task.category;
 if(!state.categories.some(c=>c.id===category&&!c.archived))throw Error('Выберите категорию вагончика для дела.');
 const duration=Math.max(120,Math.ceil(task.estimate/15)*15);if(duration>900)throw Error('Дело не помещается между 08:00 и 23:00. Сократите оценку или разделите дело.');
 if(!start)start=findBoardStart(state,date,duration,category,now);
 if(!start)throw Error('В этот день нет места для нового вагончика. Выберите другой день.');
 const proposal=planBoardChange(state,{kind:'slot',id:uid(),create:true,category,date,start,duration},now);placeTask(proposal.state,id,proposal.id);return proposal;
}
export function blockTimerSeconds(state,now=Date.now()){const t=state.blockTimer;if(!t)return 0;const slot=state.slots.find(s=>s.id===t.slotId),deadline=slot?new Date(slot.date+'T'+endTime(slot.start,slot.duration)+':00').getTime():now;const elapsed=t.running?Math.max(0,Math.min(now,deadline)-t.checkpoint)/1000:0;return t.taskId&&now>=deadline?0:Math.max(0,t.remaining-elapsed);}
export function wagonOverrun(state,now=Date.now()){
 const t=state.blockTimer,slot=state.slots.find(s=>s.id===t?.slotId),borrowed={...(t?.borrowedSeconds||{})};let seconds=t?.overrunSeconds||0;
 const task=t?.taskId?findTask(state,t.taskId):null;
 if(t?.running&&!t.taskWaiting&&task&&!task.done&&slot){
  const deadline=new Date(slot.date+'T'+endTime(slot.start,slot.duration)+':00').getTime();
  const begin=Math.max(t.checkpoint,Math.min(deadline,t.checkpoint+Math.max(0,t.remaining)*1000));
  seconds+=Math.max(0,now-begin)/1000;
  for(const other of state.slots){if(other.id===slot.id)continue;
   const start=new Date(other.date+'T'+other.start+':00').getTime(),end=start+other.duration*60000;
   const overlap=Math.max(0,Math.min(now,end)-Math.max(begin,start))/1000;
   if(overlap)borrowed[other.category]=(borrowed[other.category]||0)+overlap;
  }
 }
 return {seconds,borrowed};
}
export function focusTimerSnapshot(state,now=Date.now()){
 const timer=state.blockTimer,slot=state.slots.find(s=>s.id===timer?.slotId),tasks=slot?tasksInSlot(state,slot).filter(t=>!t.done):[],task=timer?.taskWaiting?null:(timer?.taskId?findTask(state,timer.taskId):tasks[0])||null,seconds=blockTimerSeconds(state,now),elapsed=timer?(timer.taskId&&timer.running?Math.max(0,now-timer.checkpoint)/1000:Math.max(0,timer.remaining-seconds)):0;
 if(task&&!task.done&&!tasks.some(t=>t.id===task.id))tasks.push(task);const overrun=wagonOverrun(state,now);return {slot,tasks,task,seconds,countdown:overrun.seconds>0?-overrun.seconds:seconds,overrun,taskSeconds:(timer?.taskElapsed||0)+(task?elapsed:0),waiting:!!timer?.taskWaiting,running:!!timer?.running};
}
export function checkpointBlockTimer(state,now=Date.now()){
 const timer=state.blockTimer;if(!timer)return;const remaining=blockTimerSeconds(state,now),elapsed=timer.taskId&&timer.running?Math.max(0,now-timer.checkpoint)/1000:Math.max(0,timer.remaining-remaining),slot=state.slots.find(s=>s.id===timer.slotId),tasks=timer.taskId?[findTask(state,timer.taskId)].filter(t=>t&&!t.done):slot?tasksInSlot(state,slot).filter(t=>!t.done):[];
 if(!timer.taskWaiting&&elapsed>0&&tasks.length){const current=tasks.find(t=>t.id===timer.taskId)||tasks[0],targets=timer.taskId?[current]:tasks,share=elapsed/60/targets.length;for(const t of targets){t.actual+=share;state.sessions.push({id:uid(),task:t.id,category:t.category,date:timer.date,minutes:share,at:now,source:'wagon',slotId:timer.slotId});}timer.taskElapsed=(timer.taskElapsed||0)+elapsed;}
 const overrun=wagonOverrun(state,now);timer.overrunSeconds=overrun.seconds;timer.borrowedSeconds=overrun.borrowed;timer.remaining=remaining;timer.checkpoint=now;return timer;
}
export function completeCurrentFocusTask(state,now=new Date()){
 const snapshot=focusTimerSnapshot(state,now.getTime());if(!snapshot.task||snapshot.waiting)return false;
 setTaskDone(state,snapshot.task.id,true,now);return true;
}
export function startNextFocusTask(state,now=new Date()){
 const snapshot=focusTimerSnapshot(state,now.getTime());if(!snapshot.waiting||!snapshot.tasks.length||!snapshot.slot||wagonEnded(snapshot.slot,now)||snapshot.seconds<=0)return false;
 checkpointBlockTimer(state,now.getTime());state.blockTimer.taskId=snapshot.tasks[0].id;state.blockTimer.taskElapsed=0;state.blockTimer.taskWaiting=false;return true;
}

export function moveTaskToZone(state,id,zone,now=new Date()){
 const task=findTask(state,id);if(!task)throw Error('Дело больше не существует.');
 if(zone==='done'){setTaskDone(state,id,true,now);return task;}
 if(zone==='station'){setTaskDone(state,id,false,now);if(task.date)stashTask(state,id);delete task.transferOn;delete task.unscheduled;delete task.transferOn;return task;}
 if(zone==='transfer'){setTaskDone(state,id,false,now);task.transferOn=dateKey(now);task.unscheduled=true;return task;}
 throw Error('Неизвестное место для дела.');
}

// A new wagon fills the first available gap without moving its neighbours.
export function fitNewWagon(state,date,start=null,limit=120,now=new Date()){
 if(date<dateKey(now)||!Number.isFinite(limit)||limit<1)return null;
 const from=Math.max(480,Math.ceil(pastMinutes(date,now))),occupied=[...slotsOn(state,date),...state.unavailable.filter(e=>unavailableOn(e,date))].map(e=>({begin:minutes(e.start),end:minutes(e.start)+e.duration}));
 if(start!==null&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(start))return null;
 const candidates=start!==null?[minutes(start)]:[from,...occupied.map(e=>e.end)].sort((a,b)=>a-b);
 for(const at of candidates){
  if(at<from||at>=1380||occupied.some(e=>e.begin<=at&&e.end>at))continue;
  const end=Math.min(1380,...occupied.filter(e=>e.begin>at).map(e=>e.begin)),duration=Math.min(120,Math.floor(limit),end-at);
  if(duration>=1)return {start:endTime('00:00',at),duration};
 }
 return null;
}

// Creation and dragging share the same bounds, clock and neighbour-push rules.
export function findBoardStart(state,date,duration,category=state.categories.find(c=>!c.archived)?.id,now=new Date()){
 if(!Number.isInteger(duration)||duration<1||duration>900||date<dateKey(now)||!state.categories.some(c=>c.id===category&&!c.archived))return null;
 const from=Math.max(480,Math.ceil(pastMinutes(date,now))),occupied=[...slotsOn(state,date),...state.unavailable.filter(e=>unavailableOn(e,date))];
 const candidates=new Set([from,...occupied.map(e=>minutes(e.start)+e.duration)]);for(let at=Math.ceil(from/15)*15;at+duration<=1380;at+=15)candidates.add(at);const starts=[...candidates].filter(at=>at>=from&&at+duration<=1380).sort((a,b)=>a-b).map(at=>endTime('00:00',at));for(const start of starts)if(!occupied.some(e=>overlap(e,{start,duration})))return start;
 const id=uid();for(const start of starts){try{planBoardChange(state,{kind:'slot',id,create:true,date,start,duration,category},now);return start;}catch{}}
 return null;
}

export function dayZoomLayout(state,date){
 const entries=[...slotsOn(state,date).map(s=>({...s,kind:'slot'})),...state.unavailable.filter(e=>unavailableOn(e,date)).map(e=>({...e,kind:'event'}))].filter(e=>minutes(e.start)<1380&&minutes(e.start)+e.duration>480).sort((a,b)=>minutes(a.start)-minutes(b.start));
 const begin=entries.length?Math.max(480,Math.floor(Math.min(...entries.map(e=>minutes(e.start)))/60)*60):480,end=entries.length?Math.min(1380,Math.ceil(Math.max(...entries.map(e=>minutes(e.start)+e.duration))/60)*60):1380;
 const result=[];let cluster=[],edge=-1;
 function flush(){if(!cluster.length)return;const lanes=timelineLanes(cluster),columns=Math.max(...lanes.map(e=>e.lane))+1;result.push(...lanes.map(e=>({...e,column:e.lane,columns,top:Math.max(begin,minutes(e.start))-begin,length:Math.min(end,minutes(e.start)+e.duration)-Math.max(begin,minutes(e.start))})));cluster=[];}
 for(const e of entries){if(minutes(e.start)>=edge)flush();cluster.push(e);edge=Math.max(cluster.length===1?-1:edge,minutes(e.start)+e.duration);}flush();return {begin,end:Math.max(begin+60,end),entries:result};
}
export function verticalDropStart(clientY,top,height,begin,end){return endTime('00:00',begin+Math.floor((clientY-top)/height*(end-begin)/15)*15);}

// Queue transitions are persisted, independently of whether a timer was started.
// A closed application catches up on the next account load.
export function reconcileTaskQueues(state,now=new Date()){
 const today=dateKey(now),result={changed:false,transferred:[],returned:[]};
 const endedSlots=state.slots.filter(s=>s.date===today&&wagonEnded(s,now));
 if(state.blockTimer&&!(!state.blockTimer.taskWaiting&&findTask(state,state.blockTimer.taskId)&&!findTask(state,state.blockTimer.taskId).done)&&(state.blockTimer.date<today||endedSlots.some(s=>s.id===state.blockTimer.slotId))){checkpointBlockTimer(state,now.getTime());state.blockTimer=null;result.changed=true;}
 if(state.timer?.date<today){const timer=state.timer,t=findTask(state,timer.task);if(t){const slot=state.slots.find(s=>s.date===timer.date&&s.category===t.category&&tasksInSlot(state,s).some(x=>x.id===t.id)),deadline=slot?new Date(slot.date+'T'+endTime(slot.start,slot.duration)+':00').getTime():now.getTime(),seconds=Math.min(1500,Math.max(0,(timer.elapsed||0)+(timer.running?Math.max(0,Math.min(now.getTime(),deadline)-(timer.started||now.getTime()))/1000:0)));if(seconds){t.actual+=seconds/60;state.sessions.push({id:uid(),task:t.id,category:t.category,date:timer.date,minutes:seconds/60,at:now.getTime()});}}state.timer=null;result.changed=true;}
 for(const slot of endedSlots){const unfinished=tasksInSlot(state,slot).filter(t=>!t.done);if(unfinished.length)snapshotDay(state,today);for(const t of unfinished){t.slotId=slot.id;t.unscheduled=true;t.transferOn=today;t.transferredAt=now.getTime();result.transferred.push(t.id);result.changed=true;}}
 for(const t of [...state.tasks])if(!t.done&&(t.date<today||t.transferOn&&t.transferOn<today)){if(t.date<today)snapshotDay(state,t.date);t.originalDate ||= t.date;stashTask(state,t.id);delete t.transferOn;delete t.transferredAt;delete t.unscheduled;result.returned.push(t.id);result.changed=true;}
 for(const t of state.backlog||[])if(t.transferOn&&t.transferOn<today){delete t.transferOn;delete t.transferredAt;delete t.unscheduled;if(!result.returned.includes(t.id))result.returned.push(t.id);result.changed=true;}
 return result;
}

// The engine and the task list use one stable category order.
export function stationGroups(state,tasks=backlogTasks(state)){
 const known=new Map(state.categories.filter(c=>!c.archived).map((c,i)=>[c.id,{...c,order:i,tasks:[]}])),other={id:'unassigned',name:'Без вагончика',color:'#ffffff',order:state.categories.length,tasks:[]};
 for(const task of tasks)if(!task.done)(known.get(task.category)||other).tasks.push(task);
 return [...known.values(),other].filter(g=>g.tasks.length).sort((a,b)=>b.tasks.length-a.tasks.length||a.order-b.order).map(g=>({...g,tasks:[...g.tasks].sort((a,b)=>a.estimate-b.estimate||(a.createdAt||0)-(b.createdAt||0)||a.title.localeCompare(b.title,'ru'))}));
}
