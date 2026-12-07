import {emptyPlan,load,dateKey,addDays,inboxTasks,scheduleNewTask,backlogTasks} from '../dist/model.js';
const te=new TextEncoder();const stageCodes={title:'t',category:'c',duration:'m',date:'d',calendar:'k',confirm:'f'},actionCodes={category:'c',duration:'m',customtime:'u',date:'d',month:'k',save:'s',edit:'e',cancel:'x',back:'b',noop:'n',backlog:'l',refresh:'r'};
const hex=arr=>Array.from(arr,b=>b.toString(16).padStart(2,'0')).join('');
const unhex=str=>new Uint8Array(str.match(/../g).map(v=>parseInt(v,16)));
const random=(n=24)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const hash=async value=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',te.encode(value))));
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
async function key(env){if(!/^[a-f0-9]{64}$/i.test(env.BOT_ENCRYPTION_KEY||''))throw Error('key unavailable');return crypto.subtle.importKey('raw',unhex(env.BOT_ENCRYPTION_KEY),'AES-GCM',false,['encrypt','decrypt']);}
export async function encryptToken(token,env){const iv=crypto.getRandomValues(new Uint8Array(12));return hex(iv)+'.'+hex(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(env),te.encode(token))));}
export async function decryptToken(cipher,env){const [iv,data]=cipher.split('.');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(iv)},await key(env),unhex(data)));}
async function tg(token,method,payload={}){let result;try{const r=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});result=await r.json();}catch{throw Error('Telegram временно недоступен.');}if(!result.ok)throw Error('Telegram отклонил запрос. Проверьте токен и повторите подключение.');return result.result;}
const publicBot=b=>b?{username:b.username,linked:!!b.telegram_user_id,connected:true}:{connected:false};
export async function telegramAccount(request,env,user,data){const db=env.DB,path=new URL(request.url).pathname;
 const bot=await db.prepare('SELECT * FROM telegram_bots WHERE user_id=?').bind(user.id).first();
 if(request.method==='GET')return reply(publicBot(bot));
 try{
  if(path.endsWith('/connect')){
   const token=data.token;if(typeof token!=='string'||!/^\d{5,20}:[A-Za-z0-9_-]{25,100}$/.test(token))return reply({error:'Проверьте токен из BotFather.'},400);
   await key(env);const identity=await tg(token,'getMe');if(!identity.is_bot||!identity.username)return reply({error:'Не удалось подтвердить бота.'},400);
   const taken=await db.prepare('SELECT user_id FROM telegram_bots WHERE bot_id=?').bind(String(identity.id)).first();if(taken&&taken.user_id!==user.id)return reply({error:'Этот бот уже связан с другим аккаунтом.'},409);
   if(bot&&bot.bot_id!==String(identity.id))return reply({error:'Сначала отключите текущего бота.'},409);
   const secret=random(),link=random(16),cipher=await encryptToken(token,env);
   const url=new URL('/api/telegram/hook/'+identity.id,request.url).href;
   // Verify and store before enabling delivery; compensate by removing the row on webhook failure.
   await db.prepare('INSERT INTO telegram_bots (user_id,bot_id,username,token_cipher,webhook_hash,link_hash,link_expires,created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,token_cipher=excluded.token_cipher,webhook_hash=excluded.webhook_hash,link_hash=excluded.link_hash,link_expires=excluded.link_expires').bind(user.id,String(identity.id),identity.username,cipher,await hash(secret),await hash(link),Date.now()+600000,Date.now()).run();
   try{await tg(token,'setWebhook',{url,secret_token:secret,allowed_updates:['message','callback_query'],drop_pending_updates:false,max_connections:1});}catch(e){await db.prepare('DELETE FROM telegram_bots WHERE user_id=?').bind(user.id).run();throw e;}
   return reply({connected:true,username:identity.username,linked:!!bot?.telegram_user_id,linkUrl:`https://t.me/${identity.username}?start=${link}`,expiresIn:600});
  }
  if(!bot)return reply({error:'Сначала подключите бота.'},400);
  if(path.endsWith('/link')){const link=random(16);await db.prepare('UPDATE telegram_bots SET link_hash=?,link_expires=? WHERE user_id=?').bind(await hash(link),Date.now()+600000,user.id).run();return reply({...publicBot(bot),linkUrl:`https://t.me/${bot.username}?start=${link}`,expiresIn:600});}
  if(path.endsWith('/disconnect')){await tg(await decryptToken(bot.token_cipher,env),'deleteWebhook',{drop_pending_updates:false});await db.batch([db.prepare('DELETE FROM telegram_drafts WHERE user_id=?').bind(user.id),db.prepare('DELETE FROM telegram_bots WHERE user_id=?').bind(user.id)]);return reply({connected:false});}
 }catch(e){return reply({error:e.message==='key unavailable'?'Подключение Telegram ещё не настроено на сервере.':e.message},400);}
 return reply({error:'Не найдено.'},404);
}
function userToday(plan){try{return new Intl.DateTimeFormat('en-CA',{timeZone:plan.timezone||'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}catch{return dateKey();}}
function validDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(new Date(value+'T12:00:00').getTime())&&dateKey(new Date(value+'T12:00:00'))===value;}
const label=d=>new Date(d+'T12:00:00').toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
function buttons(draft,rows){return {inline_keyboard:rows.map(row=>row.map(([text,action,value=''])=>({text,callback_data:[draft.nonce,stageCodes[draft.stage],actionCodes[action],value].join('|')})))};}
function chunks(arr,n=2){return Array.from({length:Math.ceil(arr.length/n)},(_,i)=>arr.slice(i*n,i*n+n));}
function prompt(plan,draft){const back=[['← Назад','back'],['Отмена','cancel']];let text='',rows=[];
 if(draft.stage==='title'){text='Что нужно сделать?';rows=[[['Отмена','cancel']]];}
 if(draft.stage==='category'){text=`«${draft.title}»\nВ какой вагончик?`;rows=chunks(plan.categories.filter(c=>!c.archived).map(c=>[c.name,'category',c.id]));rows.push([['↻ Обновить вагончики','refresh']]);rows.push(back);}
 if(draft.stage==='duration'){text='Сколько времени?';rows=chunks([15,30,45,60,90,120].map(n=>[`${n} мин`,'duration',String(n)]));rows.push([['Своя длительность','customtime']]);rows.push(back);}
 if(draft.stage==='date'){text='На какой день? Можно выбрать дату или написать её в формате ДД.ММ.ГГГГ.';const today=userToday(plan);rows=[[['Сегодня','date',today],['Завтра','date',addDays(today,1)]],[['В вокзал — без даты','backlog']],...chunks(Array.from({length:7},(_,i)=>{const date=addDays(today,i);return [label(date),'date',date];})),[['📅 Календарь','month',today.slice(0,7)]],back];}
 if(draft.stage==='calendar'){
  text='Выберите дату. Или напишите её в формате ДД.ММ.ГГГГ.';const first=draft.month+'-01',d=new Date(first+'T12:00:00'),offset=(d.getUTCDay()+6)%7,total=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();rows=[[['Пн','noop'],['Вт','noop'],['Ср','noop'],['Чт','noop'],['Пт','noop'],['Сб','noop'],['Вс','noop']]];const cells=Array.from({length:offset},()=>['·','noop']);for(let i=1;i<=total;i++)cells.push([String(i),'date',draft.month+'-'+String(i).padStart(2,'0')]);while(cells.length%7)cells.push(['·','noop']);rows.push(...chunks(cells,7));const prev=new Date(d);prev.setUTCMonth(prev.getUTCMonth()-1);const next=new Date(d);next.setUTCMonth(next.getUTCMonth()+1);rows.push([['←','month',dateKey(prev).slice(0,7)],[d.toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'}),'noop'],['→','month',dateKey(next).slice(0,7)]]);rows.push(back);
 }
 if(draft.stage==='confirm'){const c=plan.categories.find(c=>c.id===draft.category);text=`${draft.title}\n${c?.name||'Удалённый вагончик'} · ${draft.estimate} мин\n${draft.date?label(draft.date):'Без даты · вокзал'}`;rows=[[['Добавить','save']],[['Изменить','edit'],['Отмена','cancel']]];}
 return {text,reply_markup:buttons(draft,rows)};
}
async function dispatch(update,bot,plan,draft,db){const message=update.message,callback=update.callback_query,text=message?.text?.trim()||'',source=callback?.from||message?.from,chat=callback?.message?.chat||message?.chat;if(!source||chat?.type!=='private')return {text:'Используйте личный чат с ботом.',ops:[]};const ops=[];
 if(text.startsWith('/start ')){const code=text.slice(7).trim();if(!bot.link_hash||bot.link_expires<Date.now()||await hash(code)!==bot.link_hash)return {text:'Ссылка недействительна или истекла. Получите новую в настройках приложения.',ops};if(bot.telegram_user_id&&bot.telegram_user_id!==String(source.id))return {text:'Бот уже привязан к другому Telegram-пользователю. Сначала отключите его в приложении.',ops};ops.push(db.prepare('UPDATE telegram_bots SET telegram_user_id=?,chat_id=?,link_hash=NULL,link_expires=NULL WHERE user_id=?').bind(String(source.id),String(chat.id),bot.user_id));return {text:'Подключено. Напишите дело — добавим на вокзал.\n/new — новая задача\n/today — дела на сегодня\n/backlog — вокзал\n/cancel — отмена',ops};}
 if(bot.telegram_user_id!==String(source.id)||bot.chat_id!==String(chat.id))return {text:'Этот чат не привязан к аккаунту. Откройте одноразовую ссылку из настроек «Паровозиков».',ops};
 if(text==='/help'||text==='/start')return {text:'Напишите дело — добавим на вокзал.\n/new — новая задача\n/today — дела на сегодня\n/backlog — вокзал\n/cancel — отменить черновик',ops};
 if(text==='/backlog'){const tasks=backlogTasks(plan);return {text:tasks.length?'Вокзал:\n'+tasks.slice(0,20).map(t=>`• ${t.title.slice(0,120)} · ${plan.categories.find(c=>c.id===t.category)?.name||'Вагончик'} · ${t.estimate} мин`).join('\n'):'Вокзал пока пуст.',ops};}
 if(text==='/today'){const tasks=plan.tasks.filter(t=>t.date===userToday(plan));return {text:tasks.length?'Сегодня:\n'+tasks.slice(0,20).map(t=>`${t.done?'✓':'•'} ${t.title.slice(0,120)} · ${plan.categories.find(c=>c.id===t.category)?.name||'Вагончик'} · ${t.estimate} мин`).join('\n'):'На сегодня задач пока нет.',ops};}
 if(!plan.categories.some(c=>!c.archived))return {text:'Сначала откройте Паровозики и назовите свой первый вагончик. Затем напишите задачу сюда.',ops};
 if(text==='/cancel'){ops.push(db.prepare('DELETE FROM telegram_drafts WHERE user_id=?').bind(bot.user_id));return {text:'Черновик отменён. Напишите новую задачу.',ops};}
 if(callback){const [nonce,stageCode,actionCode,value]=String(callback.data||'').split('|');const stage=Object.keys(stageCodes).find(k=>stageCodes[k]===stageCode),action=Object.keys(actionCodes).find(k=>actionCodes[k]===actionCode);if(!draft||nonce!==draft.nonce||stage!==draft.stage)return {text:'Эта кнопка устарела. Напишите /new для новой задачи или /cancel для отмены черновика.',ops};if(action==='noop')return {silent:true,ops};if(action==='cancel'){ops.push(db.prepare('DELETE FROM telegram_drafts WHERE user_id=?').bind(bot.user_id));return {text:'Черновик отменён.',ops};}
  if(action==='refresh'){draft.stage='category';}
  else if(action==='back'){draft.stage=draft.stage==='category'?'title':draft.stage==='duration'?'category':draft.stage==='calendar'?'date':'duration';}
  else if(action==='edit')draft.stage='category';
  else if(action==='category'&&plan.categories.some(c=>c.id===value&&!c.archived)){draft.category=value;draft.stage='duration';}
  else if(action==='duration'&&Number(value)>0&&Number(value)<=1440){draft.estimate=Number(value);draft.date=null;draft.stage='confirm';}
  else if(action==='customtime')return {text:'Сколько минут? Например, 75.',ops};
  else if(action==='month'&&/^\d{4}-\d{2}$/.test(value)){draft.month=value;draft.stage='calendar';}
  else if(action==='backlog'){draft.date=null;draft.stage='confirm';}
  else if(action==='date'&&validDate(value)){draft.date=value;draft.stage='confirm';}
  else if(action==='save'&&draft.stage==='confirm'){
   const c=plan.categories.find(c=>c.id===draft.category);if(!c||c.archived){draft.stage='category';}else{const task={id:'tg-'+bot.bot_id+'-'+draft.nonce,title:draft.title,category:draft.category,estimate:draft.estimate,date:draft.date,originalDate:draft.date,actual:0,done:false,createdAt:Date.now()};const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:plan.timezone||'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date()).replace(' ','T');scheduleNewTask(plan,task,new Date(parts));const array=task.date===null?'backlog':'tasks';const base=`json_set(state_json,'$.${array}',json(COALESCE(json_extract(state_json,'$.${array}'),'[]')))`;ops.push(db.prepare(`UPDATE user_plans SET state_json=json_insert(${base},'$.${array}[#]',json(?)),revision=revision+1,updated_at=? WHERE user_id=? AND EXISTS (SELECT 1 FROM telegram_drafts WHERE user_id=? AND json_extract(state_json,'$.nonce')=?) AND NOT EXISTS (SELECT 1 FROM json_each(user_plans.state_json,'$.${array}') WHERE json_extract(value,'$.id')=?)`).bind(JSON.stringify(task),Date.now(),bot.user_id,bot.user_id,draft.nonce,task.id));ops.push(db.prepare("DELETE FROM telegram_drafts WHERE user_id=? AND json_extract(state_json,'$.nonce')=?").bind(bot.user_id,draft.nonce));const pending=task.date===null?null:inboxTasks({...plan,tasks:[...plan.tasks,task]}).find(item=>item.task.id===task.id);const location=task.date===null?'Вокзал (без даты)':pending?`Вокзал → ${pending.reason==='no-slot'?'Нет интервала':'Не помещается'}`:`Вагончики → ${c.name}`;return {text:`Добавлено: ${task.title}\n${c.name} · ${task.estimate} мин · ${task.date?label(task.date):'Вокзал'}`,ops};}
  }
 }else if(text){
  if(text==='/new'){if(draft)return {text:'Есть незавершённый черновик. Продолжите выбор ниже или отправьте /cancel, чтобы начать заново.',...prompt(plan,draft),ops};draft={stage:'title'};}
  else if(!draft||draft.stage==='title'){if(text.startsWith('/'))return {text:'Напишите /help для списка команд.',ops};if(text.length>240)return {text:'Сократите название задачи до 240 символов.',ops};draft={title:text,stage:'category'};}
  else if(draft.stage==='duration'){const n=Number(text);if(!Number.isInteger(n)||n<=0||n>1440)return {text:'Нужно целое число минут от 1 до 1440.',ops};draft.estimate=n;draft.date=null;draft.stage='confirm';}
  else if(draft.stage==='date'||draft.stage==='calendar'){const match=text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/),date=match?`${match[3]}-${match[2]}-${match[1]}`:text;if(!validDate(date))return {text:'Напишите дату как ДД.ММ.ГГГГ, например 25.11.2026, или выберите кнопкой.',ops};draft.date=date;draft.stage='confirm';}
  else return {...prompt(plan,draft),text:'У вас уже есть черновик. Используйте кнопки ниже или /cancel, чтобы начать заново.',ops};
 }else return {text:'Пока принимаю задачи текстом. Напишите название задачи.',ops};
 if(!draft)return {silent:true,ops};draft.nonce=random(6);ops.push(db.prepare('INSERT INTO telegram_drafts (user_id,state_json,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at').bind(bot.user_id,JSON.stringify(draft),Date.now()));return {...prompt(plan,draft),ops};
}
// Update the active bot prompt after category edits, without sending a new message.
export async function refreshTelegramCategoryNames(env,userId){
 const db=env.DB,bot=await db.prepare('SELECT * FROM telegram_bots WHERE user_id=?').bind(userId).first();if(!bot?.chat_id||!bot.telegram_user_id)return false;
 const row=await db.prepare('SELECT state_json,updated_at FROM telegram_drafts WHERE user_id=?').bind(userId).first();if(!row||Date.now()-Number(row.updated_at)>86400000)return false;
 const draft=JSON.parse(row.state_json);if(!['category','confirm'].includes(draft.stage)||!Number.isSafeInteger(draft.promptMessageId)||String(draft.promptChatId)!==String(bot.chat_id))return false;
 const planRow=await db.prepare('SELECT state_json FROM user_plans WHERE user_id=?').bind(userId).first();if(!planRow)return false;const plan=JSON.parse(planRow.state_json);
 // A removed category returns to selection; the obsolete save callback becomes invalid.
 if(draft.stage==='confirm'&&!plan.categories.some(c=>c.id===draft.category&&!c.archived)){draft.stage='category';draft.nonce=random(6);await db.prepare("UPDATE telegram_drafts SET state_json=? WHERE user_id=? AND json_extract(state_json,'$.nonce')=?").bind(JSON.stringify(draft),userId,JSON.parse(row.state_json).nonce).run();}
 const content=prompt(plan,draft);await tg(await decryptToken(bot.token_cipher,env),'editMessageText',{chat_id:bot.chat_id,message_id:draft.promptMessageId,...content});return true;
}
async function rememberPrompt(db,bot,outbox,message){
 const nonce=outbox.reply_markup?.inline_keyboard?.flat().find(b=>b.callback_data)?.callback_data.split('|')[0];if(!nonce||!Number.isSafeInteger(message?.message_id))return;
 await db.prepare("UPDATE telegram_drafts SET state_json=json_set(state_json,'$.promptMessageId',?,'$.promptChatId',?) WHERE user_id=? AND json_extract(state_json,'$.nonce')=?").bind(message.message_id,String(outbox.chat_id),bot.user_id,nonce).run();
}
export async function telegramWebhook(request,env){const db=env.DB,botId=new URL(request.url).pathname.split('/').pop();const bot=await db.prepare('SELECT * FROM telegram_bots WHERE bot_id=?').bind(botId).first();const supplied=request.headers.get('X-Telegram-Bot-Api-Secret-Token');if(!bot||!supplied||await hash(supplied)!==bot.webhook_hash)return reply({error:'Forbidden'},403);if(request.method!=='POST')return reply({error:'Method'},405);let update;try{const raw=await request.text();if(raw.length>65536)return reply({error:'Too large'},413);update=JSON.parse(raw);}catch{return reply({error:'Bad update'},400);}if(!Number.isSafeInteger(update.update_id))return reply({error:'Bad id'},400);
 const reserve=await db.prepare('INSERT INTO telegram_updates (bot_id,update_id,status,expires_at) VALUES (?,?,?,?) ON CONFLICT(bot_id,update_id) DO NOTHING RETURNING update_id').bind(botId,update.update_id,'processing',Date.now()+30000).first();let saved;
 if(!reserve){saved=await db.prepare('SELECT * FROM telegram_updates WHERE bot_id=? AND update_id=?').bind(botId,update.update_id).first();if(saved.status==='done')return reply({ok:true});if(saved.status==='processing'){const lease=await db.prepare("UPDATE telegram_updates SET expires_at=? WHERE bot_id=? AND update_id=? AND expires_at<? RETURNING update_id").bind(Date.now()+30000,botId,update.update_id,Date.now()).first();if(!lease)return reply({error:'Retry'},503);}}
 try{
  const token=await decryptToken(bot.token_cipher,env);if(update.callback_query?.id)try{await tg(token,'answerCallbackQuery',{callback_query_id:update.callback_query.id});}catch{}
  let outbox=saved?.response_json?JSON.parse(saved.response_json):null;
  if(!outbox){let row=await db.prepare('SELECT state_json FROM user_plans WHERE user_id=?').bind(bot.user_id).first();const plan=row?JSON.parse(row.state_json):emptyPlan();if(!row)await db.prepare('INSERT INTO user_plans (user_id,state_json,revision,updated_at) VALUES (?,?,1,?) ON CONFLICT(user_id) DO NOTHING').bind(bot.user_id,JSON.stringify(plan),Date.now()).run();const draftRow=await db.prepare('SELECT state_json,updated_at FROM telegram_drafts WHERE user_id=?').bind(bot.user_id).first();let draft=draftRow?JSON.parse(draftRow.state_json):null;if(draftRow&&Date.now()-Number(draftRow.updated_at)>86400000)draft=null;const result=await dispatch(update,bot,plan,draft,db);const chat=update.callback_query?.message?.chat||update.message?.chat;outbox=result.silent||!chat?null:{chat_id:chat.id,text:result.text,reply_markup:result.reply_markup};await db.batch([...result.ops,db.prepare("UPDATE telegram_updates SET status='ready',response_json=? WHERE bot_id=? AND update_id=?").bind(outbox?JSON.stringify(outbox):'null',botId,update.update_id)]);}
  if(outbox){const sent=await tg(token,'sendMessage',outbox);await rememberPrompt(db,bot,outbox,sent);const callback=update.callback_query;if(callback?.message?.message_id&&String(callback.from?.id)===bot.telegram_user_id&&String(callback.message.chat?.id)===bot.chat_id){try{await tg(token,'editMessageReplyMarkup',{chat_id:bot.chat_id,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[]}});}catch{}}}await db.prepare("UPDATE telegram_updates SET status='done',response_json=NULL WHERE bot_id=? AND update_id=?").bind(botId,update.update_id).run();return reply({ok:true});
 }catch{await db.prepare("UPDATE telegram_updates SET expires_at=0 WHERE bot_id=? AND update_id=? AND status='processing'").bind(botId,update.update_id).run();return reply({error:'Retry later'},503);}
}
