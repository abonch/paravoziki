// Local edits never write back to the provider feed.
export function sanitizeCalendarOverrides(value,categories){
 const result={};if(!value||typeof value!=='object'||Array.isArray(value))return result;
 for(const [id,o] of Object.entries(value).slice(0,2000)){
  if(!/^gcal-[a-z0-9-]+$/.test(id)||!o||typeof o!=='object')continue;
  const edit={};if(typeof o.title==='string'&&o.title.trim())edit.title=o.title.trim().slice(0,240);
  if(o.category===null||categories.some(c=>c.id===o.category))edit.category=o.category;
  if(Number.isInteger(o.duration)&&o.duration>=1&&o.duration<=1440)edit.duration=o.duration;
  if(typeof o.start==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(o.start))edit.start=o.start;
  if(typeof o.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(o.date)&&!Number.isNaN(Date.parse(o.date+'T12:00:00')))edit.date=o.date;
  result[id]=edit;
 }return result;
}
export function applyCalendarOverrides(events,overrides){return events.map(e=>{const edit=overrides[e.id]||{},result={...e,...edit,calendarOriginalDate:e.calendarOriginalDate||e.from};if(edit.date){result.from=edit.date;result.until=edit.date;result.repeat='once';result.weekday=(new Date(edit.date+'T12:00:00').getDay()+6)%7;}return result;});}
