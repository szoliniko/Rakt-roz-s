import { LOCATIONS, WAREHOUSES, createState, stockAt, convertQuantity, measuredVolumeLiters, transferTiming } from './model.mjs';
import { createRuntime } from './runtime.mjs';

// All writes pass through the runtime; the server supplies identity, revision and clock.
const app = document.querySelector('#app');
const feedback = document.querySelector('#feedback');
const runtime = createRuntime();
let session = { authenticated:false, users:[], mode:'local', storage:{persistent:false,label:'Betöltés…'} };
let revision = 0;
let connection = {};
let savedDrafts = {};
let busy = false;
let review = null;
let loginSuggestion = '';
let resumeAfterLogin = null;
let connectionError = '';
let draftMessage = '';
let draftError = false;
const draftTimers = new Map();
let stockSearch = '';
let stockCategory = '';
let historyFilters = { search:'', location:'', status:'', date:'' };
let state = createState();
let actor = { id:'', name:'Nincs bejelentkezve', role: 'manager', location: 'Csárda pult' };
let view = 'home';
let selectedId = null;
let stockLocation = 'Italraktár';
let drafts = {};
let transferFilter = 'all';
let demoClockOffset = 0;
const lineCounts = { receipt: 1, issue: 1, return: 1 };
const formTitles = { receipt: 'Áru átvétele a beszállítótól', issue: 'Áru kiadása', return: 'Visszahozott áru átvétele' };

function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const quantityFormat = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 6 });
function fmt(n) { return quantityFormat.format(n); }
function product(id) { return state.products.find(p => p.id === id); }
function unitLabel(unit) { return ({db:'darab',kg:'kg',l:'liter',dl:'dl'})[unit] || unit; }
function amount(id, n) { return `${fmt(n)} ${unitLabel(product(id)?.baseUnit || '')}`; }
function appNow() { return new Date(new Date(runtime.now()).getTime()+demoClockOffset); }
function timeLabel(value,short=false) { return new Intl.DateTimeFormat('hu-HU',{timeZone:'Europe/Budapest',year:short?undefined:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:short?undefined:'2-digit'}).format(new Date(value)); }
function timeTag(value,short=false) { return `<time datetime="${esc(value)}">${esc(timeLabel(value,short))}</time>`; }
function moveReference(m) { return `${m.kind==='return'?'V':'Á'}-${String(m.id.split('-').at(-1)).padStart(4,'0')}`; }
function elapsed(minutes) { return minutes<1?'kevesebb mint 1 perc':minutes<60?`${minutes} perc`:`${Math.floor(minutes/60)} óra${minutes%60?` ${minutes%60} perc`:''}`; }
function option(value, text, current) { return `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(text)}</option>`; }
function button(text, attrs='', style='primary') { return `<button type="button" class="button ${style}" ${attrs}>${esc(text)}</button>`; }
function submit(text) { return `<button type="submit" class="button primary">${esc(text)}</button>`; }
function val(form, name, fallback='') { return drafts[form]?.[name] ?? fallback; }
function field(label,name,value='',attrs='') { return `<div class="field"><label for="f-${esc(name)}">${esc(label)}</label><input id="f-${esc(name)}" name="${esc(name)}" value="${esc(value)}" ${attrs}></div>`; }
function select(label,name,items,current,attrs='') { return `<div class="field"><label for="f-${esc(name)}">${esc(label)}</label><select id="f-${esc(name)}" name="${esc(name)}" ${attrs}>${items.map(i => Array.isArray(i) ? option(i[0],i[1],current) : option(i,i,current)).join('')}</select></div>`; }
function check(name,text,required=true,isChecked=false) { return `<label class="check"><input type="checkbox" name="${esc(name)}"${required?' required':''}${isChecked?' checked':''}>${esc(text)}</label>`; }
function reason(form,label='Mit ellenőriztél, és mi indokolja a javítást?') { return `<div class="field"><label for="reason">${esc(label)}</label><textarea id="reason" name="reason" required maxlength="240">${esc(val(form,'reason'))}</textarea></div>`; }
function heading(title,lead='') { return `${session.authenticated && view !== 'home' ? '<button type="button" class="back" data-view="home">Vissza a teendőkhöz</button>':''}<header class="page-head"><h1 id="screen-title" tabindex="-1">${esc(title)}</h1>${lead?`<p class="lead">${esc(lead)}</p>`:''}</header>`; }
function empty(title,detail) { return `<div class="empty"><strong>${esc(title)}</strong><p>${esc(detail)}</p></div>`; }
function stateLabel(status) { return ({pending:'Visszaigazolásra vár',discrepancy:'Eltérés tisztázásra vár',done:'Lezárva',cancelled:'Visszavonva',counting:'Számolás folyamatban'})[status] || status; }
function changeList(changes) { return changes.length ? `<ul class="history-changes">${changes.map(c=>`<li>${esc(c.location)} · ${esc(product(c.productId)?.name || c.productId)}: <strong>${amount(c.productId,c.before)} → ${amount(c.productId,c.after)}</strong></li>`).join('')}</ul>` : ''; }
function notify(message,error=false,changes=[]) {
  const details=changes.length?`<details><summary>Készletváltozás részletei</summary>${changeList(changes)}</details>`:'';
  feedback.innerHTML=`<p>${esc(message)}</p>${details}`;
  feedback.classList.toggle('error',error);
  feedback.setAttribute('role',error?'alert':'status');
}
function guard(role) { return actor.role===role ? '' : `<div class="notice"><p>Ezt a feladatot a ${role==='manager'?'raktárfelelős':'kijelölt helyi átvevő'} végzi.</p>${role==='manager'?button('Raktárfelelős belépése','data-open-manager','secondary'):button('Helyi átvevő belépése',`data-open-tablet="${esc(actor.location)}"`,'secondary')}</div>`; }
function confirmationLocation(m) { return m.kind==='return' || (m.from==='Konyha' && WAREHOUSES.includes(m.to)) ? m.from : m.to; }
function visibleMove(m) { return actor.role==='manager' || m.from===actor.location || m.to===actor.location; }
function openMoves() { return state.moves.filter(m=>!['done','cancelled'].includes(m.status)&&visibleMove(m)); }
function otherTasks() {
  return [...state.waste.filter(w=>w.status!=='done'&&(actor.role==='manager'||w.location===actor.location)),
    ...state.counts.filter(c=>!['done','cancelled'].includes(c.status)&&(actor.role==='manager'||c.location===actor.location))];
}
function transferTimeContent(m,detail=false) {
  const timing=transferTiming(m,appNow());
  const status=m.status==='pending'?(timing.overdue?'Késik a visszaigazolás':'Visszaigazolásra vár'):stateLabel(m.status);
  const wait=m.status==='pending'?`Várakozás: ${elapsed(timing.waitingMinutes)}`:m.receivedAt?`Visszaigazolva: ${timeLabel(m.receivedAt,true)}`:'';
  let out=`${detail?'':`<span class="badge ${timing.overdue?'overdue':m.status==='done'?'':'pending'}">${esc(status)}</span>`}<span>${esc(wait)}</span>`;
  if(m.status==='pending'&&timing.overdue)out+=`<strong class="late-text">${timing.lateMinutes<1?'Most járt le a 30 perc':`${elapsed(timing.lateMinutes)} késés`}</strong>`;
  out+=`<span>Rögzítve: ${timeTag(m.createdAt,!detail)}</span>`;
  if(m.status==='pending')out+=`<span>Igazolás határideje: ${timeTag(m.dueAt,!detail)}</span>`;
  if(detail&&m.receivedAt)out+=`<span>Igazolás időpontja: ${timeTag(m.receivedAt)}</span>`;
  if(detail&&m.resolvedAt)out+=`<span>Eltérés rendezve: ${timeTag(m.resolvedAt)}</span>`;
  if(detail&&m.closedAt)out+=`<span>Lezárva: ${timeTag(m.closedAt)}</span>`;
  if(m.receivedAt&&new Date(m.receivedAt)>=new Date(m.dueAt))out+=`<span>Az igazolás a 30 perces határidő után érkezett.</span>`;
  return out;
}
function moveWork(m) {
  const access=moveReceiptAccess(m);
  const manager=actor.role==='manager';
  if(access.counting)return {mine:false, note:`${access.counting.location} területén számolás folyik. Az átadást a számolás leadása után lehet folytatni.`};
  if(m.status==='discrepancy')return {mine:manager, note:manager?'Te következel raktárfelelősként. Egyeztesd a különbözetet az átvevővel.':'A különbözetet a raktárfelelős tisztázza az átvevővel.'};
  if(access.needsShift)return {mine:false, note:`${access.place} átvevője műszaknyitás után igazolhat.`};
  if(access.canConfirm)return {mine:true, note:m.kind==='return'?'Te következel. Ellenőrizd a visszaadott mennyiséget.':'Te következel. Ellenőrizd az átadott mennyiséget.'};
  const who=access.shift?.assigneeName||`${access.place} kijelölt átvevője`;
  return {mine:false, note:`${who} igazolására vár.`};
}
function nextStep(m) { return moveWork(m).note; }

function transferRow(m) {
  const work=moveWork(m);
  const action=work.mine?(m.status==='discrepancy'?'Eltérés tisztázása':'Ellenőrzöm és igazolom'):'Megnézem';
  const itemText=m.lines.map(l=>{
    const p=l.productSnapshot||product(l.productId);
    return `${esc(p?.name||l.productId)}: ${fmt(l.quantity)} ${esc(unitLabel(l.unit))}${m.status==='discrepancy'&&l.pending?` (eltérés: ${lineAmount(l,l.pending)})`:''}`;
  }).join(' · ');
  return `<li class="transfer-row${transferTiming(m,appNow()).overdue?' is-overdue':''}" data-transfer-id="${esc(m.id)}">
    <div class="transfer-content"><h3>${esc(moveReference(m))} · ${m.kind==='return'?'Visszavét':'Kiadás'}</h3>
      <p class="transfer-route">${esc(m.from)} → ${esc(m.to)}</p><p class="transfer-items">${itemText}</p>
      <div class="transfer-time" data-transfer-timing="${esc(m.id)}">${transferTimeContent(m)}</div>
      <p class="next-step">${esc(work.note)}</p></div>
    ${button(action,`data-move-id="${esc(m.id)}"`,work.mine?'primary':'secondary')}</li>`;
}
function transferGroups() {
  const all=openMoves();
  const moves=all.filter(m=>transferFilter==='all'||(transferFilter==='mine'&&moveWork(m).mine)||(transferFilter==='overdue'&&transferTiming(m,appNow()).overdue)||(transferFilter==='discrepancy'&&m.status==='discrepancy'));
  if(!moves.length)return `<p class="dash-empty">${all.length?'Nincs a szűrésnek megfelelő átadás.':'Nincs nyitott átadás.'}</p>`;
  const groups=new Map();
  for(const m of moves){const place=confirmationLocation(m);if(!groups.has(place))groups.set(place,[]);groups.get(place).push(m);}
  const sorted=[...groups].map(([place,rows])=>[place,rows.sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt))]);
  sorted.sort((a,b)=>Number(b[1].some(m=>transferTiming(m,appNow()).overdue))-Number(a[1].some(m=>transferTiming(m,appNow()).overdue))||new Date(a[1][0].createdAt)-new Date(b[1][0].createdAt));
  return sorted.map(([place,rows])=>`<section class="transfer-group" data-place="${esc(place)}"><header><h3>${esc(place)}</h3><span>${rows.length} átadás</span></header><ul>${rows.map(transferRow).join('')}</ul></section>`).join('');
}

function countWork(c) {
  const manager=actor.role==='manager';
  if(c.status==='counting'){
    if(c.kind!=='shift')return {mine:manager,note:manager?'Folytasd a raktári leltárt.':'A raktárfelelős számol.'};
    const shift=state.shifts?.find(s=>s.id===c.shiftId);
    const mine=!manager&&actor.location===c.location&&(!shift||[shift.assigneeId,shift.deputyId].includes(actor.id));
    return {mine,note:mine?'Add le a megszámolt mennyiségeket.':`${shift?.assigneeName||c.location+' átvevője'} végzi a számolást.`};
  }
  if(!manager)return {mine:false,note:'A raktárfelelős ellenőrzésére vár.'};
  const blockedByMove=openMoves().some(m=>[m.from,m.to].includes(c.location));
  const blockedByWaste=state.waste.some(w=>w.location===c.location&&w.status==='pending');
  const blockedByCount=state.counts.slice(0,state.counts.indexOf(c)).some(other=>other.location===c.location&&other.status==='pending');
  if(blockedByMove)return {mine:false,note:'Az ellenőrzés előtt rendezni kell a hely nyitott átadásait.'};
  if(blockedByWaste)return {mine:false,note:'Előbb ellenőrizd a hely függő selejtjelentését.'};
  if(blockedByCount)return {mine:false,note:'Előbb a hely korábbi elszámolását kell lezárni.'};
  if(state.counts.some(other=>other.location===c.location&&other.status==='counting'))return {mine:false,note:'A helyen folyó számolás leadására vár.'};
  return {mine:true,note:'Ellenőrizd a leadott mennyiségeket.'};
}
function otherWork() {
  return otherTasks().map(item=>{
    if(!item.kind){
      const paused=state.counts.some(c=>c.location===item.location&&c.status==='counting');
      const mine=actor.role==='manager'&&!paused;
      return {item,kind:'wasteDetail',attr:'waste',label:'Selejtjelentés',action:'Selejt ellenőrzése',mine,note:paused?'A helyen folyó számolás leadására vár.':mine?'Ellenőrizd a bejelentett selejtet.':'A raktárfelelős ellenőrzi a bejelentést.'};
    }
    const counting=item.status==='counting';
    return {item,kind:'countDetail',attr:'count',label:item.kind==='shift'?'Műszakelszámolás':'Leltár',action:counting?'Számolás folytatása':'Elszámolás ellenőrzése',...countWork(item)};
  });
}
function pendingTasks(tasks) {
  return `<ul class="dash-other-list">${tasks.map(({item,attr,label,action,mine,note})=>`<li><div><strong>${esc(label)} · ${esc(item.location)}</strong><p>${attr==='waste'?`${esc(product(item.productId)?.name||item.productId)} · ${amount(item.productId,item.baseQuantity)}. `:''}${esc(note)}</p></div>${button(mine?action:'Megnézem',`data-${attr}-id="${esc(item.id)}"`,'secondary')}</li>`).join('')}</ul>`;
}
function dashboardValues() {
  const moves=openMoves();
  return {pending:moves.filter(m=>m.status==='pending').length,overdue:moves.filter(m=>transferTiming(m,appNow()).overdue).length,discrepancy:moves.filter(m=>m.status==='discrepancy').length,other:otherTasks().length};
}
function draftSummary() {
  const saved=Object.entries(drafts).filter(([key,value])=>value._view&&Object.hasOwn(screens,value._view)&&!['login','review'].includes(value._view));
  if(!saved.length)return '';
  return `<details class="draft-list"><summary>Saját piszkozatok (${saved.length})</summary><p>A piszkozat még nem véglegesített készletművelet.</p><ul class="record-list">${saved.map(([key,d])=>`<li><strong>${esc(({receipt:'Bevételezés',issue:'Kiadás',return:'Visszavét',move:'Átadás igazolása vagy rendezése',count:'Leltár indítása',countDetail:'Számolás',waste:'Selejtjelentés',shifts:'Műszak indítása',shiftDetail:'Műszak átadása'})[d._view]||'Folyamatban lévő bevitel')}</strong>${savedDrafts[key]?.savedAt?`<p class="small muted">Mentve: ${timeTag(savedDrafts[key].savedAt,true)}</p>`:''}${button('Folytatom',`data-draft-key="${esc(key)}"`,'secondary')}</li>`).join('')}</ul></details>`;
}
function homeFocus(moves,tasks) {
  const manager=actor.role==='manager';
  const ownMoves=moves.filter(m=>moveWork(m).mine).sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt));
  const ownOther=tasks.filter(task=>task.mine);
  const total=ownMoves.length+ownOther.length;
  const more=total>1?` További saját ügy: ${total-1}.`:'';
  if(ownMoves.length){
    const m=ownMoves[0];
    return {title:m.status==='discrepancy'?'Tisztázd az átadási eltérést':m.kind==='return'?'Igazold a visszaadott árut':'Igazold az átadott árut',
      detail:`${moveReference(m)} · ${m.from} → ${m.to} · ${m.lines.length} tétel.${more}`,
      label:m.status==='discrepancy'?'Eltérés tisztázása':'Mennyiség ellenőrzése',kind:'move',id:m.id};
  }
  if(ownOther.length){
    const {item,label,action,kind,note}=ownOther[0];
    return {title:action,detail:`${item.location} · ${label}. ${note}${more}`,label:'Ügy megnyitása',kind,id:item.id};
  }
  const bar=!manager&&!WAREHOUSES.includes(actor.location);
  const shift=bar&&activeShift();
  if(bar&&!shift&&state.policy?.requireShift){
    const local=moves.filter(m=>m.status==='pending'&&confirmationLocation(m)===actor.location);
    return {title:'Nyisd meg a pult műszakját',detail:local.length?`${local.length} átadás vár igazolásra a műszak megnyitása után.`:'A műszak megnyitásával te leszel a kijelölt átvevő.',label:'Műszak indítása',view:'shifts'};
  }
  const waiting=moves.length+tasks.length;
  const detail=waiting?`${waiting} nyitott ügy van. A következő lépés ${waiting===1?'az ügynél':'az egyes ügyeknél'} látható.`:'Nincs nyitott átadás, selejtjelentés vagy számolás.';
  if(manager)return {title:'Nincs rád váró ellenőrzés',detail:waiting&&moves.every(m=>m.status==='pending')&&!tasks.length?`${moves.length} átadás vár a helyi átvevők igazolására.`:detail,label:'Áru kiadása',view:'issue'};
  if(shift){
    const own=[shift.assigneeId,shift.deputyId].includes(actor.id);
    return {title:own?'Nincs rád váró igazolás':'Másik dolgozó a kijelölt átvevő',detail:own?detail:`A műszak átvevője: ${shift.assigneeName||shift.assigneeId}.`,label:'Műszak megnyitása',kind:'shiftDetail',id:shift.id};
  }
  return {title:'Nincs rád váró igazolás',detail,label:'Készlet megnyitása',view:'stock'};
}
function dashboardIcon(name) {
  const strokes={
    issue:'M3 8h11M10 4l4 4-4 4M3 15v5h17v-9',
    receipt:'M3 13v7h18v-7M12 3v11m-5-5 5 5 5-5',
    return:'M4 9h11a5 5 0 0 1 0 10h-3M9 4 4 9l5 5',
    shifts:'M4 20v-2a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4v2M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M17 5a3 3 0 0 1 0 6m1 4a4 4 0 0 1 3 4',
    count:'M8 4H5v17h14V4h-3M8 3h8v4H8zM8 12h2m3 0h3m-8 4h2m3 0h3',
    waste:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 4v5m4-5v5',
    arrow:'M4 12h15m-6-6 6 6-6 6'
  };
  return `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${strokes[name]}"/></svg>`;
}
function homeView() {
  const manager=actor.role==='manager';
  const bar=!WAREHOUSES.includes(actor.location);
  const moves=openMoves(),tasks=otherWork();
  if(moves.length<2)transferFilter='all';
  const focus=homeFocus(moves,tasks);
  const shift=bar&&!manager?activeShift():null;
  const shiftMine=shift&&[shift.assigneeId,shift.deputyId].includes(actor.id);
  const actions=manager?[['issue','Áru kiadása'],['receipt','Bevételezés'],['return','Visszavét'],['count','Leltár indítása'],['shifts','Műszakok']]:[
    ...(bar&&focus.kind!=='shiftDetail'?[['shifts','Műszak kezelése']]:[]),
    ...(bar&&shiftMine&&shift.status==='open'?[['count','Műszakzárás']]:[]),
    ...(!state.counts.some(c=>c.location===actor.location&&c.status==='counting')&&(!bar||!state.policy?.requireShift||shiftMine)?[['waste','Selejt jelentése']]:[])
  ];
  const otherActions=actions.filter(([key])=>key!==focus.view);
  const values=dashboardValues();
  const shifts=(state.shifts||[]).filter(s=>s.status!=='closed'&&(manager||s.location===actor.location));
  const date=new Intl.DateTimeFormat('hu-HU',{timeZone:'Europe/Budapest',month:'long',day:'numeric',weekday:'long'}).format(appNow());
  const focusAttrs=focus.view?`data-view="${focus.view}"`:`data-priority-kind="${focus.kind}" data-priority-id="${esc(focus.id)}"`;
  const filters=[['all','Mind'],['mine','Rám vár'],['overdue','Késik'],['discrepancy','Eltérés']];
  const counts=[['pending','Igazolásra vár'],['overdue','30 percen túl'],['discrepancy','Eltérés'],['other','Selejt és számolás']];
  return `<div class="warehouse-dashboard">
    <header class="dash-heading"><h1 id="screen-title" tabindex="-1">${esc(manager?'Raktári teendők':actor.location+' teendői')}</h1><span>${esc(date)}</span></header>
    <div class="dash-start"><section class="dash-focus"><h2>${esc(focus.title)}</h2><p>${esc(focus.detail)}</p>
      <button type="button" class="button dash-focus-action" ${focusAttrs}>${esc(focus.label)}${dashboardIcon('arrow')}</button></section>
      ${otherActions.length?`<section class="dash-actions"><h2>Műveletek</h2><div class="dash-action-grid">${otherActions.map(([key,label])=>`<button type="button" data-view="${key}">${dashboardIcon(key)}<span>${esc(label)}</span></button>`).join('')}</div></section>`:''}
    </div>
    ${draftSummary()}
    <section class="dash-queue"${moves.length?'':' hidden'}><header class="dash-queue-head"><div class="dash-queue-title"><h2>Nyitott átadások <span>${moves.length}</span></h2><span class="dash-late" data-late-total${values.overdue?'':' hidden'}>${values.overdue} késik</span></div>
      ${moves.length>1?`<div class="transfer-filters" role="group" aria-label="Átadások szűrése">${filters.map(([key,label])=>button(label,`data-transfer-filter="${key}" aria-pressed="${transferFilter===key}"`,'filter')).join('')}</div>`:''}</header>
      <div id="transfer-groups">${transferGroups()}</div></section>
    <div class="dash-folds">
      ${tasks.length?`<details class="dash-fold"${!moves.length?' open':''}><summary>Selejt és számolás <span>${tasks.length}</span></summary>${pendingTasks(tasks)}</details>`:''}
      ${shifts.length?`<details class="dash-fold"><summary>Műszakok és átvevők <span>${shifts.length}</span></summary>${shiftSummary()}</details>`:''}
      <details class="dash-fold"${moves.length||tasks.length?'':' hidden'}><summary>Ügyek összesítése</summary>
        <div id="dashboard-metrics" class="dashboard-metrics">${counts.map(([key,label])=>`<div class="metric ${key==='overdue'&&values[key]?'has-overdue':''}" data-metric="${key}" data-value="${values[key]}"><span>${label}</span><strong>${values[key]}</strong></div>`).join('')}</div>
      </details></div></div>`;
}
function moveBacklog(from,to,kind) {
  const place=confirmationLocation({from,to,kind});
  const moves=state.moves.filter(m=>!['done','cancelled'].includes(m.status)&&confirmationLocation(m)===place);
  if(!moves.length)return '';
  const overdue=moves.filter(m=>transferTiming(m,appNow()).overdue).length;
  const pending=moves.filter(m=>m.status==='pending').length;
  return `<div class="notice ${overdue?'danger':'warning'}"><p><strong>${esc(place)}: már ${moves.length} nyitott átadás tartozik ide.</strong> ${pending} vár igazolásra${overdue?`, ebből ${overdue} késik`:''}${moves.length-pending?`; ${moves.length-pending} eltérést a raktárfelelősnek kell tisztáznia`:''}.</p><p class="small">Nyitott ügyek: ${moves.map(m=>esc(moveReference(m))).join(', ')}.</p><p>Ellenőrizd, hogy valóban újabb szállítmányt rögzítesz. Az új kiadás külön ügy lesz; a korábbiakat továbbra is igazolni vagy rendezni kell.</p></div>`;
}
function normalized(text) { return String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('hu'); }
function productLabel(p) { return p?`${p.name}${p.sourceCode?` · ${p.sourceCode}`:' · mintatermék'} · ${unitLabel(p.baseUnit)}${p.category?` · ${p.category}`:''}`:''; }
function lineName(line) { const p=line.productSnapshot||product(line.productId);return productLabel(p); }
function lineAmount(line,n) { return `${fmt(n)} ${unitLabel(line.productSnapshot?.baseUnit||product(line.productId)?.baseUnit||'')}`; }
function countAmount(count,id,n) { return `${fmt(n)} ${unitLabel(count.productSnapshots?.[id]?.baseUnit||product(id)?.baseUnit||'')}`; }
function matchingProducts(search='',category='',selected='') {
  const terms=normalized(search).split(/\s+/).filter(Boolean);
  const matches=state.products.filter(p=>(!category||p.category===category)&&terms.every(t=>normalized(productLabel(p)).includes(t)));
  const limited=matches.slice(0,60);
  const current=product(selected);
  if(current&&!limited.some(p=>p.id===current.id))limited.unshift(current);
  return limited;
}
function productSearchControls(key,index,selected,target=`product-${index}`) {
  const categories=[...new Set(state.products.map(p=>p.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'hu'));
  const category=val(key,`category-${index}`);
  return `<div class="product-search">${field('Termék keresése',`search-${index}`,val(key,`search-${index}`),`type="search" data-product-search="${esc(target)}" data-product-index="${esc(index)}" autocomplete="off" placeholder="Név vagy termékkód"`)}
    <details class="category-filter"${category?' open':''}><summary>Szűrés termékcsoportra</summary>
    ${select('Termékcsoport',`category-${index}`,[['','Minden csoport'],...categories],category,`data-product-category="${esc(target)}" data-product-index="${esc(index)}"`)}
    </details></div>`;
}
function refreshProductOptions(control) {
  const form=control.closest('form');
  const name=control.dataset.productSearch||control.dataset.productCategory;
  const index=control.dataset.productIndex||name.split('-').at(-1);
  const target=form.elements.namedItem(name);
  const current=target.value;
  const search=form.elements.namedItem(`search-${index}`)?.value||'';
  const category=form.elements.namedItem(`category-${index}`)?.value||'';
  target.innerHTML=option('','Válassz terméket',current)+matchingProducts(search,category,current).map(p=>option(p.id,productLabel(p),current)).join('');
}
function activeShift(location=actor.location) { return (state.shifts||[]).find(s=>s.location===location&&['open','counting'].includes(s.status)); }
function shiftSummary() {
  const shifts=(state.shifts||[]).filter(s=>s.status!=='closed'&&(actor.role==='manager'||s.location===actor.location));
  if(!shifts.length)return empty('Nincs megnyitott műszak.', 'A dolgozó a műszak kezdetén jelzi, melyik pult működik. Ezután követhető az elszámolás is.')+button('Műszak indítása','data-view="shifts"','secondary');
  return `<ul class="record-list">${shifts.map(s=>`<li><strong>${esc(s.location)}</strong><p>${esc(s.assigneeName||s.assigneeId||'Nincs kijelölt átvevő')}${s.deputyName?` · helyettes: ${esc(s.deputyName)}`:''}</p><p><span class="badge ${s.status==='open'?'pending':''}">${({open:'Működő pult · elszámolás még nincs',counting:'Számolás folyamatban · árumozgás szünetel',submitted:'Elszámolás leadva · ellenőrzésre vár'})[s.status]||esc(s.status)}</span></p><p class="small muted">Műszak kezdete: ${timeTag(s.openedAt,true)}</p>${button('Műszak megnyitása',`data-shift-id="${s.id}"`,'secondary')}</li>`).join('')}</ul>`;
}
function eligibleUsers(location) { return session.users.filter(u=>u.role==='receiver'&&u.location===location); }
function shiftsView() {
  const manager=actor.role==='manager';
  if(!manager&&WAREHOUSES.includes(actor.location))return heading('Ezen a helyen nincs pultműszak')+empty('Raktári leltárt a raktárfelelős indít.','A pultműszakok a működő vendégtéri helyek elszámolását követik.');
  const places=LOCATIONS.filter(l=>!WAREHOUSES.includes(l));
  const location=manager?val('shift-open-form','location',places[0]):actor.location;
  const current=activeShift(location);
  const users=eligibleUsers(location);
  let out=heading('Műszakok és átvevők','A műszak kezdetén jelöld a működő pultot és azt, aki az árut ellenőrzi. A nyitott ügyek műszakátadáskor is megmaradnak.');
  if(current)return out+`<section class="panel"><h2>${esc(location)} műszakja már nyitva van</h2><p>Átvevő: ${esc(current.assigneeName||current.assigneeId)}</p>${button('Megnyitom a műszakot',`data-shift-id="${current.id}"`)}</section>`+(manager?shiftOpenForm(location,places,users,true):'')+shiftSummary();
  return out+shiftOpenForm(location,places,users,manager)+shiftSummary();
}
function shiftOpenForm(location,places,users,manager) {
  return `<section class="panel"><h2>Műszak indítása</h2><form id="shift-open-form">${manager?select('Melyik pult működik?','location',places,location):`<p><strong>${esc(location)}</strong></p><input type="hidden" name="location" value="${esc(location)}">`}${manager?select('Kijelölt átvevő','assigneeId',users.map(u=>[u.id,u.name]),val('shift-open-form','assigneeId',users[0]?.id||''),'required'):`<input type="hidden" name="assigneeId" value="${esc(actor.id)}"><p>Kijelölt átvevő: <strong>${esc(actor.name)}</strong></p>`}${select('Helyettes, ha van','deputyId',[['','Nincs megadva'],...users.filter(u=>manager||u.id!==actor.id).map(u=>[u.id,u.name])],val('shift-open-form','deputyId'))}${submit('Műszak indítása')}</form></section>`;
}
function shiftDetailView() {
  const s=(state.shifts||[]).find(x=>x.id===selectedId);
  if(!s)return heading('A műszak nem található');
  const canManage=actor.role==='manager'||(actor.location===s.location&&[s.assigneeId,s.deputyId].includes(actor.id));
  const users=eligibleUsers(s.location);
  let out=heading(`${s.location} műszakja`,`Kezdete: ${timeLabel(s.openedAt)}`)+`<section class="panel"><h2>Kijelölt átvevő: ${esc(s.assigneeName||s.assigneeId)}</h2><p>Helyettes: ${esc(s.deputyName||'Nincs megadva')}</p><p>${({open:'Az elszámolást még nem kezdték el.',counting:'A számolás folyamatban van.',submitted:'Az elszámolást leadták, ellenőrzésre vár.',closed:'A műszak elszámolását ellenőrizték.'})[s.status]}</p>${s.countId?button('Elszámolás megnyitása',`data-count-id="${s.countId}"`,'secondary'):canManage&&actor.role==='receiver'?button('Megkezdem a műszakzáró számolást','data-view="count"'):''}</section>`;
  if(canManage&&['open','counting'].includes(s.status))out+=`<details open><summary>Műszak átadása másik dolgozónak</summary><p>Az átadások és a félbehagyott számolás megmaradnak. A következő dolgozó a saját nevével lép be.</p><form id="shift-handover-form">${select('Új kijelölt átvevő','assigneeId',users.map(u=>[u.id,u.name]),val(`handover-${s.id}`,'assigneeId',s.assigneeId),'required')}${select('Helyettes','deputyId',[['','Nincs megadva'],...users.map(u=>[u.id,u.name])],val(`handover-${s.id}`,'deputyId',s.deputyId||''))}${reason(`handover-${s.id}`,'Miért és kinek adod át a műszakot?')}${submit('Műszakátadás ellenőrzése')}</form></details>`;
  if(s.handoverHistory?.length)out+=`<details><summary>Korábbi műszakátadások</summary><ul class="record-list">${s.handoverHistory.map(h=>`<li>${esc(h.reason||'Műszakátadás')}${h.at?` · ${timeTag(h.at)}`:''}</li>`).join('')}</ul></details>`;
  return out;
}
function loginView() {
  const names=session.users.map(user=>[user.id,user.name]);
  const resuming=resumeAfterLogin?.view==='move';
  const intro=resuming?'Belépés után ugyanaz az átadás nyílik meg.':'A kiválasztott dolgozó saját feladatai nyílnak meg.';
  return `<div class="login-layout"><section class="panel login-panel">${heading('Ki használja a tabletet?',intro)}
    <form id="login-form">${select('Dolgozó neve','userId',[['','Válassz dolgozót'],...names],loginSuggestion,'required')}
    ${field('Személyes PIN-kód','pin','','type="password" inputmode="numeric" autocomplete="off" minlength="4" maxlength="12" required')}
    <p class="login-pin">A kipróbáláshoz használható PIN <strong>${esc(session.testPin||'1234')}</strong></p>
    ${submit(resuming?'Belépés az átadáshoz':'Belépés a teendőkhöz')}</form></section>
    <details class="login-guide"><summary>Egyedül próbálod ki mindkét szerepet?</summary>
    <ol><li><strong>Raktárfelelős</strong><p>Megnyitja a pult műszakját, kijelöli az átvevőt, majd kiadja az árut.</p></li>
    <li><strong>Kijelölt átvevő</strong><p>A saját nevével belép, és beírja, mennyi érkezett meg a pulthoz.</p></li></ol>
    <p class="login-tip">A kiadás után ugyanazon az eszközön, az átadásból válthatsz dolgozót.</p></details></div>`;
}
function countReviewTable(count,actual,onlyDifferences=false) {
  const rows=Object.entries(count.expected).filter(([id,n])=>!onlyDifferences||Math.abs(actual[id]-n)>=1e-6);
  if(!rows.length)return '<p>A megszámolt mennyiségek egyeznek a számolás kezdeti nyilvántartásával. Nincs átvezetendő mennyiségi eltérés.</p>';
  return `<div class="table-wrap"><table id="count-review-table"><caption>${onlyDifferences?'Ellenőrzött mennyiségi eltérések':'Leadandó megszámolt mennyiségek'}</caption><thead><tr><th>Termék</th><th>Nyilvántartás a számoláskor</th><th>Megszámolt</th><th>Eltérés</th></tr></thead><tbody>${rows.map(([id,n])=>{const delta=actual[id]-n;const p={...product(id),...(count.productSnapshots?.[id]||{})};return `<tr data-product-id="${esc(id)}"><th scope="row">${esc(productLabel(p))}</th><td>${countAmount(count,id,n)}</td><td>${countAmount(count,id,actual[id])}</td><td>${Math.abs(delta)<1e-6?'Egyezik':`${delta>0?'+':''}${countAmount(count,id,delta)}`}</td></tr>`;}).join('')}</tbody></table></div>`;
}
function actionSummary(action) {
  let text=`<p><strong>Rögzíti:</strong> ${esc(actor.name)}</p>`;
  if(action.from)text+=`<p><strong>Áru útja:</strong> ${esc(action.from)} → ${esc(action.to)}</p>`;
  if(action.supplier)text+=`<p><strong>Beszállító:</strong> ${esc(action.supplier)} · ${esc(action.document)}</p>`;
  if(action.lines)text+=`<ul class="review-lines">${action.lines.map(line=>{
    const item=product(line.productId);
    const base=line.unit===item.baseUnit?'':` (${amount(item.id,convertQuantity(item,line.quantity,line.unit))})`;
    return `<li><strong>${esc(item.name)}${item.sourceCode?` · ${esc(item.sourceCode)}`:''}</strong><span>${fmt(line.quantity)} ${esc(unitLabel(line.unit))}${base}${line.destination?` → ${esc(line.destination)}`:''}</span></li>`;
  }).join('')}</ul>`;
  if(action.received){
    const move=state.moves.find(item=>item.id===action.id);
    text+=`<p>${esc(moveReference(move))} · ${esc(move.from)} → ${esc(move.to)}</p><ul class="review-lines">${action.received.map((n,i)=>{
      const line=move.lines[i], item=line.productSnapshot||product(line.productId);
      const remaining=line.baseQuantity-n;
      return `<li><strong>${esc(item.name)}${item.sourceCode?` · ${esc(item.sourceCode)}`:''}</strong><span>Igazolt mennyiség: ${lineAmount(line,n)}${Math.round(remaining*1e6)>0?` · Tisztázandó: ${lineAmount(line,remaining)}`:''}</span></li>`;
    }).join('')}</ul>`;
  }
  if(action.productId)text+=`<p><strong>Termék:</strong> ${esc(productLabel(product(action.productId)))} · ${fmt(action.quantity)} ${esc(unitLabel(action.unit))}</p>`;
  if(action.type==='WASTE_APPROVE'){const w=state.waste.find(x=>x.id===action.id);text+=`<p>${esc(w.location)} · ${esc(productLabel(product(w.productId)))} · ${amount(w.productId,w.baseQuantity)}</p><p>${esc(w.reason)}</p>`;}
  if(action.type==='COUNT_APPROVE'||action.type==='COUNT_SUBMIT') {
    const count=state.counts.find(c=>c.id===action.id);
    const isApproval=action.type==='COUNT_APPROVE';
    text+=`<p><strong>A számolás helye:</strong> ${esc(count.location)}</p>`;
    text+=isApproval?`<p><strong>Döntés:</strong> ${action.adjustment==='apply'?'Az alábbi kimutatott eltéréseket átvezetem a jelenlegi készlethez képest.':'További készletváltoztatás nélkül zárom le; az alábbi eltéréseket nem könyvelem újra.'}</p>`:`<p>${Object.keys(action.actual).length} termék megszámolt mennyiségét adod le. A készletet ez még nem javítja.</p>`;
    text+=countReviewTable(count,isApproval?count.actual:action.actual,isApproval);
  }
  if(action.type==='ADD_PRODUCT')text+=`<p><strong>${esc(action.name)}</strong> · ${esc(action.sourceCode||'Új teszttermék')} · ${esc(unitLabel(action.baseUnit))}</p><p>1 ${esc(action.packUnit)} = ${fmt(action.packSize)} ${esc(unitLabel(action.baseUnit))}</p>`;
  if(action.type==='COUNT_INCLUDE_PRODUCTS')text+=`<p>A számolásba felveszed: ${action.productIds.map(id=>esc(productLabel(product(id)))).join(', ')}. A nyilvántartott mennyiség külön megmarad.</p>`;
  if(action.type==='MOVE_RESOLVE'){const m=state.moves.find(x=>x.id===action.id);text+=`<p>${esc(moveReference(m))}: a fennmaradó áru helye <strong>${esc(action.resolution==='source'?m.from:m.to)}</strong>.</p>`;}
  if(action.location)text+=`<p><strong>Hely:</strong> ${esc(action.location)}</p>`;
  if(action.assigneeId)text+=`<p><strong>Átvevő:</strong> ${esc(session.users.find(u=>u.id===action.assigneeId)?.name||action.assigneeId)}</p>`;
  if(action.deputyId)text+=`<p><strong>Helyettes:</strong> ${esc(session.users.find(u=>u.id===action.deputyId)?.name||action.deputyId)}</p>`;
  if(action.reason)text+=`<p><strong>Indok:</strong> ${esc(action.reason)}</p>`;
  if(action.type==='MOVE_CANCEL')text+='<p>Az áru még a kiadó helyen van. Visszavonáskor ott ismét elérhető lesz; a korábbi bejegyzés megmarad.</p>';
  if(action.type==='COUNT_CANCEL')text+='<p>A számolást megszakítod. A készlet nem változik, az árumozgás újra engedélyezett lesz.</p>';
  return text;
}
function reviewView() {
  if(!review)return heading('Nincs ellenőrzendő művelet')+button('Vissza a teendőkhöz','data-view="home"');
  const steps={
    MOVE_CREATE:review.action.kind==='return'?['Visszavét ellenőrzése','Visszavét rögzítése']:['Kiadás ellenőrzése','Kiadás rögzítése'],
    MOVE_RECEIVE:['Átvett mennyiségek ellenőrzése','Átvétel igazolása'],
    MOVE_RESOLVE:['Eltérés rendezése','Rendezés rögzítése']
  };
  const [title,confirm]=steps[review.action.type]||['Ellenőrzés rögzítés előtt','Ellenőriztem, rögzítem'];
  return heading(title)+`<section id="review-panel" class="panel">${actionSummary(review.action)}<div class="actions">${button(confirm,'data-action="confirm-review"')}${button('Vissza a javításhoz','data-action="edit-review"','secondary')}</div></section>`;
}
function lineEditor(kind,index) {
  const form=kind==='receipt'?'receipt-form':`move-${kind}`;
  const id=val(form,`product-${index}`);
  const p=product(id);
  const units=p?Object.keys(p.units):[];
  const currentUnit=val(form,`unit-${index}`,p?.baseUnit||'');
  const qty=val(form,`quantity-${index}`);
  return `<div class="line-item" data-line="${index}"><h3>${index+1}. termék</h3>${productSearchControls(form,index,id)}<div class="line-grid">${select('Termék',`product-${index}`,[['','Válassz terméket'],...matchingProducts(val(form,`search-${index}`),val(form,`category-${index}`),id).map(p=>[p.id,productLabel(p)])],id,'required')}${field('Mennyiség',`quantity-${index}`,qty,'type="number" min="0.000001" step="any" required')}${select('Mértékegység',`unit-${index}`,units.length?units.map(u=>[u,unitLabel(u)]):[['','Előbb válassz terméket']],currentUnit,'required')}</div><p class="line-summary" data-line-summary>Válaszd ki az árut és a mennyiséget.</p>${kind==='receipt'?`<div class="line-destination">${select('Ebbe a raktárba kerül',`destination-${index}`,LOCATIONS,val(form,`destination-${index}`,'Italraktár'))}</div>${check(`checked-${index}`,'A terméket és az átvett mennyiséget ellenőriztem.',true,Boolean(val(form,`checked-${index}`)))}`:''}</div>`;
}
function receiptView() {
  let out=heading('Áru átvétele a beszállítótól','A raktárfelelős ellenőrzi az árut és a szállítólevelet, majd megadja a tényleges célraktárt.');
  if(actor.role!=='manager')return out+guard('manager');
  out+=`<div class="notice"><p>Ebben a bemutatóban kézzel adod meg a szállítólevél tételeit. A tervezett fotózás és gépi kiolvasás még nem működik.</p></div><section class="panel"><form id="receipt-form"><div class="form-grid">${field('Beszállító','supplier',val('receipt-form','supplier'),'required maxlength="80" placeholder="Beszállító neve"')}${field('Szállítólevél száma','document',val('receipt-form','document'),'required maxlength="80" placeholder="A papíron szereplő szám"')}</div><p class="muted">A konyhai lerakodás helyett a soroknál azt válaszd ki, ahol az áru készleten lesz.</p>${Array.from({length:lineCounts.receipt},(_,i)=>lineEditor('receipt',i)).join('')}<div class="actions">${button('Másik termék hozzáadása','data-action="add-line"','secondary')}${lineCounts.receipt>1?button('Utolsó sor törlése','data-action="remove-line"','secondary'):''}</div><div class="actions">${submit('Bevételezés ellenőrzése')}</div></form></section><details><summary>Nem találom a terméket a listában</summary><p>Előbb ellenőrizd, nincs-e más néven. Itt új terméket vehetsz fel a bemutató közös listájába.</p><form id="product-form"><div class="form-grid">${field('Termék neve','name',val('product-form','name'),'required maxlength="80"')}${field('Termékkód, ha ismert','sourceCode',val('product-form','sourceCode'),'maxlength="60"')}${field('Termékcsoport','category',val('product-form','category'),'maxlength="80"')}${select('Alapegység','baseUnit',[['db','darab'],['kg','kg'],['l','liter'],['adag','adag'],['zacskó','zacskó']],val('product-form','baseUnit','db'))}${field('Kiszerelés neve','packUnit',val('product-form','packUnit'),'required maxlength="30" placeholder="Például karton"')}${field('Ennyi alapegység van egy kiszerelésben','packSize',val('product-form','packSize'),'type="number" min="0.000001" step="any" required')}</div>${check('countInShift','Pultelszámolásban szereplő ital vagy italalapanyag.',false,Boolean(val('product-form','countInShift')))}${submit('Új termék felvétele')}</form></details>`;
  return out;
}
function moveCreateView() {
  const kind=view==='return'?'return':'issue';
  const key=`move-${kind}`;
  const from=val(key,'from',kind==='return'?'Csárda pult':'Fő raktár');
  const to=val(key,'to',kind==='return'?'Italraktár':'Csárda pult');
  let out=heading(formTitles[kind]);
  if(actor.role!=='manager')return out+guard('manager');
  return out+`<section class="panel"><form id="move-form" data-kind="${kind}">${val(key,'correctsMoveId')?`<input type="hidden" name="correctsMoveId" value="${esc(val(key,'correctsMoveId'))}"><div class="notice warning"><p>Korábbi átadás helyesbítése. Az eredeti ügy megmarad; most a ténylegesen szükséges vissza- vagy továbbmozgatást rögzíted.</p></div>${reason(key,'Miért szükséges a helyesbítés?')}`:''}<div class="form-grid">${select(kind==='return'?'Honnan hozták vissza?':'Melyik helyről adod ki?','from',LOCATIONS,from)}${select(kind==='return'?'Hová veszed vissza?':'Melyik hely kapja?','to',LOCATIONS,to)}</div><div id="move-backlog">${moveBacklog(from,to,kind)}</div>${Array.from({length:lineCounts[kind]},(_,i)=>lineEditor(kind,i)).join('')}${kind==='return'?'<p class="muted">A bontatlan palackot és a bontott maradékot külön sorba írd: például üvegben, illetve literben vagy deciliterben.</p>':''}<div class="actions">${button('Másik termék hozzáadása','data-action="add-line"','secondary')}${lineCounts[kind]>1?button('Utolsó sor törlése','data-action="remove-line"','secondary'):''}</div><div class="actions">${submit('Tételek ellenőrzése rögzítés előtt')}</div></form></section>`;
}
function record(list) { return list.find(r=>String(r.id)===String(selectedId)); }
function moveReceiptAccess(m) {
  const place=confirmationLocation(m);
  const shift=activeShift(place);
  const requiresShift=state.policy?.requireShift&&!WAREHOUSES.includes(place);
  const needsShift=Boolean(requiresShift&&!shift);
  const here=actor.role==='receiver'&&actor.location===place;
  const assigned=here&&(!requiresShift||Boolean(actor.id&&shift&&[shift.assigneeId,shift.deputyId].includes(actor.id)));
  const counting=state.counts.find(c=>c.status==='counting'&&[m.from,m.to].includes(c.location));
  return {place,shift,needsShift,here,assigned,counting,canConfirm:m.status==='pending'&&assigned&&!counting};
}
function moveStep(label,title,body) {
  return `<section class="move-step"><p class="move-step-label">${esc(label)}</p><h2>${esc(title)}</h2>${body}</section>`;
}
function moveTestHandoff(access=null) {
  if(connection.mode!=='test'&&session.mode!=='local')return '';
  const candidates=access?eligibleUsers(access.place):session.users.filter(u=>u.role==='manager');
  const person=access?.shift?
    candidates.find(u=>u.id===access.shift.assigneeId)||candidates.find(u=>u.id===access.shift.deputyId):
    candidates.sort((a,b)=>a.name.localeCompare(b.name,'hu'))[0];
  if(!person)return '';
  const attrs=access?`data-open-tablet="${esc(access.place)}" data-suggest-user="${esc(person.id)}"`:'data-open-manager';
  return `<div class="move-handoff">${button(access?`Belépés átvevőként · ${access.place}`:'Belépés raktárfelelősként',attrs,'secondary')}<p>A kipróbáláshoz válts dolgozót. A kiválasztott szereppel ide térsz vissza.</p></div>`;
}
function moveLineTitle(l) {
  const p=l.productSnapshot||product(l.productId);
  return p?`${p.name}${p.sourceCode?` · ${p.sourceCode}`:''}`:l.productId;
}
function receiptForm(m,place) {
  const title=m.kind==='return'?'Mennyit adtál vissza?':place===m.from?'Mennyit adtál át?':'Mennyit vettél át?';
  const fields=m.lines.map((l,i)=>{
    const p=l.productSnapshot||product(l.productId);
    const base=p?.baseUnit||l.unit;
    const whole=p?.discrete??['db','adag','zacskó'].includes(base);
    const unit=unitLabel(base);
    const recorded=`${fmt(l.quantity)} ${unitLabel(l.unit)}`;
    const converted=l.unit===base?'':` (${lineAmount(l,l.baseQuantity)})`;
    const name=`received-${i}`;
    return `<div class="move-quantity"><label for="f-${name}"><strong>${i+1}. ${esc(moveLineTitle(l))}</strong><span>Rögzítve ${esc(recorded+converted)}</span><span class="move-unit-label">Igazolt mennyiség (${esc(unit)})</span></label><div class="move-quantity-input"><input id="f-${name}" name="${name}" type="number" inputmode="${whole?'numeric':'decimal'}" value="${esc(val(`receive-${m.id}`,name))}" min="0" max="${esc(l.baseQuantity)}" step="${whole?'1':'any'}" required><span aria-hidden="true">${esc(unit)}</span></div></div>`;
  }).join('');
  return moveStep('2. lépés · Te következel',title,`<p>Tételenként a megszámolt mennyiséget írd be. Ha egy tételből semmit sem találtál, írj nullát.</p><form id="move-receive-form">${fields}${submit('Mennyiségek ellenőrzése')}</form>`);
}
function pendingMoveStep(m,access) {
  const {place,shift,here,needsShift,counting,canConfirm}=access;
  if(counting)return moveStep('2. lépés · Igazolás szünetel','Számolás folyik',`<p>A számolás helye <strong>${esc(counting.location)}</strong>. A mennyiséget a számolás leadása után lehet igazolni.</p>`);
  if(canConfirm)return receiptForm(m,place);
  if(here&&needsShift) {
    return moveStep('2. lépés · Te következel','Indíts műszakot az igazoláshoz',`<p>A műszak megnyitása után visszatérsz ide, és beírhatod a megszámolt mennyiséget.</p><div class="move-open-shift" data-resume-move="${esc(m.id)}">${shiftOpenForm(place,[],eligibleUsers(place),false)}</div>`);
  }
  const responsible=shift?[shift.assigneeName,shift.deputyName].filter(Boolean).join(' vagy '):'';
  const direction=m.kind==='return'?'a visszaadott mennyiséget':place===m.from?'az átadott mennyiséget':'az átvett mennyiséget';
  const detail=needsShift?
    `Itt még nincs nyitott műszak. A pult dolgozója a saját nevével nyit műszakot, majd igazolja ${direction}.`:
    `${responsible?`<strong>${esc(responsible)}</strong>`:'A helyi átvevő'} igazolja ${direction}.`;
  return moveStep('2. lépés · A helyi átvevő következik',`${place} visszaigazolására vár`,`<p>${detail}</p>${moveTestHandoff(access)}`);
}
function discrepancyMoveStep(m,access) {
  const manager=actor.role==='manager';
  const title=manager?'Tisztázd, hol van a különbözet':'A raktárfelelős egyeztet az átvevővel';
  const differences=m.lines.filter(l=>l.pending>0).map(l=>`<li><span>${esc(moveLineTitle(l))}</span><strong>${esc(lineAmount(l,l.pending))}</strong></li>`).join('');
  const body=`<p>Tisztázandó mennyiség</p><ul class="move-differences">${differences}</ul><p>Az igazolt mennyiség már a fogadó hely készletében van.</p>`;
  const label=manager?'3. lépés · Te következel':'3. lépés · A raktárfelelős következik';
  if(!manager)return moveStep(label,title,body+moveTestHandoff());
  if(access.counting)return moveStep(label,title,body+`<p>A rendezés a számolás leadása után folytatható. A számolás helye <strong>${esc(access.counting.location)}</strong>.</p>`);
  return moveStep(label,title,body+`<form id="move-resolve-form">${select('Hol van a fennmaradó áru?','resolution',[['','Válassz helyet'],['source',`A kiadó helyen · ${m.from}`],['destination',`A fogadó helyen · ${m.to}`]],val(`resolve-${m.id}`,'resolution'),'required')}${reason(`resolve-${m.id}`,'Mit állapítottatok meg?')}${submit('Egyeztetés ellenőrzése')}</form>`);
}
function closedMoveStep(m) {
  const cancelled=m.status==='cancelled';
  const title=cancelled?'Az átadást visszavonták':m.kind==='return'?'A visszavét lezárult':'Az átadás lezárult';
  const message=cancelled?`Az áru a kiadó hely készletében maradt (${m.from}).`:
    m.resolution==='source'?`Az igazolt mennyiség a fogadó helyre került. A különbözet visszakerült a kiadó hely készletébe (${m.from}).`:
    `A teljes igazolt mennyiség a fogadó hely készletébe került (${m.to}).`;
  const reasonText=cancelled?m.cancellationReason:m.reason;
  return moveStep('Befejezve · Nincs további igazolás',title,`<p>${esc(message)}</p>${reasonText?`<p><strong>${cancelled?'A visszavonás indoka':'Az egyeztetés eredménye'}</strong><br>${esc(reasonText)}</p>`:''}<div class="actions">${button('Készlet megnyitása','data-view="stock"','secondary')}${button('Vissza a feladataimhoz','data-view="home"','secondary')}</div>`);
}
function moveLinesTable(m) {
  const pending=m.status==='pending';
  const discrepancy=m.status==='discrepancy';
  const atSource=m.status==='done'&&m.resolution==='source';
  return `<div class="table-wrap move-lines"><table><caption>Az átadás tételei</caption><thead><tr><th scope="col">Termék</th><th scope="col">Rögzítve</th>${pending||m.status==='cancelled'?'':'<th scope="col">Igazolva</th>'}${discrepancy?'<th scope="col">Tisztázandó</th>':atSource?'<th scope="col">Kiadónál maradt</th>':''}</tr></thead><tbody>${m.lines.map(l=>{
    const recorded=`${fmt(l.quantity)} ${unitLabel(l.unit)}`;
    const base=l.productSnapshot?.baseUnit||product(l.productId)?.baseUnit;
    return `<tr><th scope="row">${esc(moveLineTitle(l))}</th><td>${esc(recorded)}${base&&base!==l.unit?`<small>${esc(lineAmount(l,l.baseQuantity))}</small>`:''}</td>${pending||m.status==='cancelled'?'':`<td>${esc(lineAmount(l,l.received))}</td>`}${discrepancy?`<td class="${l.pending?'has-difference':''}">${esc(lineAmount(l,l.pending))}</td>`:atSource?`<td>${esc(lineAmount(l,l.baseQuantity-l.received))}</td>`:''}</tr>`;
  }).join('')}</tbody></table></div>`;
}
function moveDetailView() {
  const m=record(state.moves);
  if(!m||!visibleMove(m))return heading('Az átadás nem található')+button('Vissza a feladatokhoz','data-view="home"');
  const access=moveReceiptAccess(m);
  const closed=['done','cancelled'].includes(m.status);
  const original=m.correctsMoveId&&state.moves.find(x=>x.id===m.correctsMoveId);
  const overdue=transferTiming(m,appNow()).overdue;
  let out=heading(`${m.kind==='return'?'Visszavét':'Átadás'} ${moveReference(m)}`,`${m.from} → ${m.to}`);
  out+=`<div class="move-detail"><div class="move-status-line"><span id="move-status" data-move-id="${esc(m.id)}" data-status="${esc(m.status)}" class="badge ${overdue?'overdue':closed?'':'pending'}">${esc(overdue?'Késik a visszaigazolás':stateLabel(m.status))}</span></div>`;
  if(m.correctsMoveId)out+=`<p class="notice warning">Helyesbítő mozgás ehhez az átadáshoz <strong>${esc(original?moveReference(original):m.correctsMoveId)}</strong>.</p>`;
  if(m.status==='pending')out+=pendingMoveStep(m,access);
  else if(m.status==='discrepancy')out+=discrepancyMoveStep(m,access);
  else out+=closedMoveStep(m);
  if(m.status==='discrepancy')out+=`<details><summary>Az összes rögzített és igazolt mennyiség</summary>${moveLinesTable(m)}</details>`;
  else if(!access.canConfirm)out+=moveLinesTable(m);
  out+=`<details class="move-times"><summary>Rögzítés és igazolás időpontjai</summary><div id="move-timing" class="transfer-time detail-time" data-transfer-timing="${esc(m.id)}" data-detail="true">${transferTimeContent(m,true)}</div></details>`;
  if(m.status==='pending'&&actor.role==='manager')out+=`<details><summary>Téves kiadás, az áru még a kiadó helyen van</summary><p>Csak akkor vond vissza, ha az áru ténylegesen nem indult el. Az eredeti bejegyzés és az indok megmarad.</p><form id="move-cancel-form">${reason(`cancel-${m.id}`,'Miért vonod vissza?')}${check('physicalStillAtSource','Ellenőriztem: az összes áru még a kiadó helyen van.')}${submit('Visszavonás ellenőrzése')}</form></details>`;
  if(m.status==='done'&&actor.role==='manager')out+=`<details><summary>Lezárt átadás helyesbítése</summary><p>Ha az árut vissza kell vinni vagy másik helyre kell mozgatni, új, az eredetihez kapcsolt mozgást indíts. A tényleges mennyiséget az új átvevő igazolja.</p>${button('Helyesbítést indítok',`data-correct-move="${m.id}"`,'secondary')}</details>`;
  return out+'</div>';
}
function stockView() {
  const loc=stockLocation;
  const pending=state.moves.filter(m=>!['done','cancelled'].includes(m.status)&&(m.from===loc||m.to===loc));
  const categories=[...new Set(state.products.map(p=>p.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'hu'));
  let out=heading('Készlet','Kereshetsz név, termékkód vagy csoport alapján. A termékek között a beküldött PDF nyomtatott tételei is szerepelnek; a készletmennyiségek tesztadatok.')+`<div class="stock-toolbar"><div class="field"><label for="stock-location">Melyik hely készletét nézed?</label><select id="stock-location">${LOCATIONS.map(l=>option(l,l,loc)).join('')}</select></div><div class="field"><label for="stock-search">Keresés név vagy kód alapján</label><input type="search" id="stock-search" value="${esc(stockSearch)}" placeholder="Például Pepsi vagy 521"></div><div class="field"><label for="stock-category">Termékcsoport</label><select id="stock-category">${option('','Minden csoport',stockCategory)}${categories.map(c=>option(c,c,stockCategory)).join('')}</select></div></div><div class="table-wrap"><table id="stock-table"><caption>${esc(loc)} · elérhető tesztkészlet</caption><thead><tr><th>Termék / csoport</th><th>Kód</th><th>Mennyiség</th><th>Egység</th></tr></thead><tbody>${state.products.map(p=>`<tr data-product-id="${p.id}"${(!normalized(productLabel(p)).includes(normalized(stockSearch))||(stockCategory&&p.category!==stockCategory))?' hidden':''}><th scope="row">${esc(p.name)}<span class="table-detail">${esc(p.category||'Általános mintatermék')}${p.needsReview?' · forrásadat ellenőrzendő':''}</span></th><td>${esc(p.sourceCode||'Minta')}</td><td data-quantity="${stockAt(state,loc,p.id)}">${fmt(stockAt(state,loc,p.id))}</td><td>${esc(unitLabel(p.baseUnit))}</td></tr>`).join('')}</tbody></table></div>`;
  if(pending.length)out+=`<section><h2>Külön követett, még nyitott mennyiségek</h2><p>Az elindított áru a kiadó hely elérhető készletében már nem szerepel. A fogadóhoz a ténylegesen igazolt mennyiség kerül.</p><ul class="record-list">${pending.map(m=>`<li><strong>${esc(moveReference(m))} · ${esc(m.from)} → ${esc(m.to)}</strong><p>${m.lines.filter(l=>l.pending>0).map(l=>`${esc(lineName(l))}: ${lineAmount(l,l.pending)}`).join(', ')} · ${esc(stateLabel(m.status))}</p>${button('Átadás megnyitása',`data-move-id="${m.id}"`,'secondary')}</li>`).join('')}</ul></section>`;
  out+=`<details class="demo-controls"><summary>Hogyan jelenik meg a kasszás fogyás?</summary><p>Az eladás az r_keeperben történik. Az app a StoreHouse-ban már elszámolt fogyást követi; ugyanazt nem vonhatja le újra.</p><p>Az alábbi tesztlépés 2 kóla és 3 ásványvíz fogyását mutatja a Csárda pultnál, és 0,36 kg húsét a Konyhán. Kitalált kasszaadat, valódi kapcsolat nélkül.</p>${actor.role==='manager'?button(state.appliedSales.includes('demo-sales-1')?'Ugyanennek a tesztadatnak az ismétlése':'Kasszás fogyás tesztje','id="demo-sales" data-action="sales"','secondary'):''}</details>`;
  return out;
}
function wasteView() {
  let out=heading('Selejt jelzése',`${actor.location} · a jelentést a raktárfelelős ellenőrzi, és csak utána véglegesíti.`);
  if(actor.role!=='receiver')return out+guard('receiver');
  if(!WAREHOUSES.includes(actor.location)&&!activeShift())return out+`<div class="notice warning"><p>A selejtjelentés a pult működő műszakjához tartozik. Először indíts műszakot a saját neveddel.</p>${button('Műszak indítása','data-view="shifts"')}</div>`;
  const p=product(val('waste-form','productId'));
  return out+`<section class="panel"><form id="waste-form">${productSearchControls('waste-form','waste',p?.id||'','productId')}${select('Melyik termékkel történt?','productId',[['','Válassz terméket'],...matchingProducts(val('waste-form','search-waste'),val('waste-form','category-waste'),p?.id||'').map(p=>[p.id,productLabel(p)])],p?.id||'','required')}<div class="form-grid">${field('Selejtes mennyiség','quantity',val('waste-form','quantity'),'type="number" min="0.000001" step="any" required')}${select('Mértékegység','unit',p?Object.keys(p.units).map(u=>[u,unitLabel(u)]):[['','Előbb válassz terméket']],val('waste-form','unit',p?.baseUnit||''),'required')}</div>${reason('waste-form','Mi történt az áruval?')}${submit('Selejtjelentés elküldése')}</form></section>`;
}
function wasteDetailView() {
  const w=record(state.waste);
  if(!w)return heading('A jelentés nem található');
  let out=heading('Selejtjelentés',w.location)+`<div id="waste-status" data-waste-id="${w.id}" data-status="${w.status}" class="badge ${w.status==='done'?'':'pending'}">${w.status==='done'?'Ellenőrizve és véglegesítve':'Raktárfelelősi ellenőrzésre vár'}</div><section class="panel" style="margin-top:20px"><h2>${esc(productLabel(product(w.productId)))} · ${amount(w.productId,w.baseQuantity)}</h2><p><strong>Indok:</strong> ${esc(w.reason)}</p>`;
  if(w.status==='pending')out+=actor.role==='manager'?`<form id="waste-approve-form">${check('reviewed','Ellenőriztem a mennyiséget és a selejt okát.')}${submit('Ellenőrzött selejt véglegesítése')}</form>`:`<p>A jelentés még nem csökkentette a készletet.</p>${guard('manager')}`;
  else out+=`<p>A selejt mennyisége levonásra került a közös készletből.</p>${button('Készlet megnyitása','data-view="stock"','secondary')}`;
  return out+'</section>';
}
function countStartView() {
  const manager=actor.role==='manager';
  if(!manager&&WAREHOUSES.includes(actor.location))return heading('Raktári vagy konyhai leltár','Ezen a helyen a raktárfelelős indít leltárt szükség szerint.')+guard('manager');
  const loc=manager?val('count-start-form','location',WAREHOUSES.includes(actor.location)?actor.location:'Italraktár'):actor.location;
  const kind=manager?val('count-start-form','kind','full'):'shift';
  if(!manager&&!activeShift())return heading('Először indíts műszakot','A pult elszámolása a kijelölt átvevő műszakjához tartozik.')+button('Műszak indítása','data-view="shifts"');
  return heading(manager?'Raktári leltár indítása':'Műszakvégi elszámolás',manager?'Teljes készletet vagy néhány kiválasztott terméket is ellenőrizhetsz.':'Minden műszak végén számold meg a pultnál maradt italokat.')+`<section class="panel"><form id="count-start-form">${manager?`<div class="form-grid">${select('Hol számolsz?','location',WAREHOUSES,loc)}${select('Mit számolsz meg?','kind',[['full','Az összes terméket'],['partial','Csak kiválasztott termékeket']],kind)}</div>`:`<p><strong>Hely: ${esc(loc)}</strong></p><input type="hidden" name="location" value="${esc(loc)}"><input type="hidden" name="kind" value="shift">`}<fieldset id="count-products"${kind!=='partial'?' hidden':''}><legend>Melyik termékeket?</legend><div class="field"><label for="count-search">Keresés a termékek között</label><input id="count-search" type="search"></div>${state.products.map(p=>`<label class="check" data-product-id="${p.id}"><input type="checkbox" name="productIds" value="${p.id}"${(drafts['count-start-form']?.productIds||[]).includes(p.id)?' checked':''}>${esc(productLabel(p))}</label>`).join('')}</fieldset>${check('paused','Ezen a helyen a számolás idejére leállítottuk a kiadást és az árumozgást.')}<p class="muted">A nyitott ügyek mellett is leadhatod a számolást. Ilyenkor az összehasonlítás előzetes; a raktárfelelős a nyitott ügyeket is tisztázza.</p>${submit('Számolás indítása')}</form></section>`;
}
function bottleHelp(p,c) {
  if(!p.bottleReference)return '';
  const r=p.bottleReference;
  return `<details><summary>Palackszámból és mérlegelésből számolok</summary><p class="small">Kitalált palackadatok ehhez a bemutatóhoz: üres ${r.emptyGrams} g, teli ${r.fullGrams} g, ${r.volumeMl} ml. Valódi méréshez ezeket ne használd.</p>${field('Bontatlan palackok száma',`closed-${p.id}`,val(`count-${c.id}`,`closed-${p.id}`,0),'type="number" min="0" step="1"')}<div class="field"><label for="weights-${p.id}">Bontott palackok mért súlya, grammban</label><textarea id="weights-${p.id}" name="weights-${p.id}" placeholder="Palackonként egy sor. Ha nincs bontott palack, hagyd üresen.">${esc(val(`count-${c.id}`,`weights-${p.id}`))}</textarea></div>${button('Kiszámolom és beírom az összes litert',`data-bottle-product="${p.id}"`,'secondary')}<p class="small muted" style="margin-top:12px">A számítás az adott palack súlyából határozza meg a maradékot; a grammot nem tekinti milliliternek.</p></details>`;
}
function countCancelSection(c) {
  return `<details><summary>Félbehagyott számolás megszakítása</summary><p>A készlet nem változik. A számolás lezárul, és a helyen újra lehet árut mozgatni. ${c.kind==='shift'?'A kötelező műszakelszámolást később pótolni kell.':'Később új leltárt indíthatsz.'}</p><form id="count-cancel-form">${reason(`count-cancel-${c.id}`,'Miért szakítod meg a számolást?')}${submit('Megszakítás ellenőrzése')}</form></details>`;
}
function countIncludeSection(c) {
  const selected=val('count-include-form','product-include');
  return `<details><summary>Más terméket is találtam</summary><p>Ha a polcon olyan áru is van, ami nem szerepel a számolandó listán, vedd fel ide. A nulla várt készlet is látható marad; a tényleges mennyiséget ezután írd be.</p><form id="count-include-form">${productSearchControls('count-include-form','include',selected)}${select('Talált termék','product-include',[['','Válassz terméket'],...matchingProducts(val('count-include-form','search-include'),val('count-include-form','category-include'),selected).filter(p=>!Object.hasOwn(c.expected,p.id)).map(p=>[p.id,productLabel(p)])],selected,'required')}${submit('Termék hozzáadása a számoláshoz')}</form></details>`;
}
function countDetailView() {
  const c=record(state.counts);
  if(!c)return heading('A számolás nem található');
  if(c.status==='cancelled')return heading('A számolást megszakították',c.location)+`<section class="panel"><p>${esc(c.cancellationReason)}</p><p>A készlet nem változott, az árumozgás újra engedélyezett. ${c.kind==='shift'?'A műszak elszámolása továbbra is szükséges.':'Szükség esetén később új leltárt indíthatsz.'}</p>${button('Vissza az áttekintéshez','data-view="home"')}</section>`;
  const owner=c.kind==='shift'?'receiver':'manager';
  const mayCount=actor.role===owner&&(owner==='manager'||actor.location===c.location);
  let out=heading(c.kind==='shift'?'Műszakvégi elszámolás':'Leltár',c.location)+`<div id="count-status" data-count-id="${c.id}" data-status="${c.status}" class="badge ${c.status==='done'?'':'pending'}">${c.status==='counting'?'Számolás folyamatban':c.status==='pending'?'Raktárfelelősi ellenőrzésre vár':'Ellenőrzés lezárva'}</div>`;
  if(!['done','cancelled'].includes(c.status)&&c.unresolvedAtStart?.length)out+=`<div class="notice warning" style="margin-top:20px"><p>A számolás kezdetén nyitott ügyek is voltak. Az eltérés egyelőre előzetes; a raktárfelelős ezekkel együtt ellenőrzi.</p></div>`;
  if(c.status==='counting'&&actor.role==='manager')out+=countCancelSection(c);
  if(c.status==='counting') {
    if(!mayCount)return out+`<div class="notice" style="margin-top:20px"><p>A számolást ${owner==='manager'?'a raktárfelelős':`${esc(c.location)} átvevője`} végzi.</p>${button('A számoló dolgozó belépése',owner==='manager'?'data-open-manager':`data-open-tablet="${esc(c.location)}"`,'secondary')}</div>`;
    return out+`<section class="panel" style="margin-top:20px"><h2>Mennyi van ténylegesen?</h2><p>Számold meg az árut, és minden sorban add meg a maradékot. A számolás leadása önmagában még nem javítja a nyilvántartást.</p><div class="field"><label for="count-search">Keresés a számolandó termékek között</label><input id="count-search" type="search"></div><p id="count-progress" class="small muted"></p><form id="count-submit-form">${Object.entries(c.expected).map(([id,n])=>{const p={...product(id),...(c.productSnapshots?.[id]||{})};return `<div class="count-row" data-product-id="${id}" data-expected="${n}"><h3>${esc(productLabel(p))}</h3><p class="muted">A nyilvántartás szerint a számolás kezdetén: ${countAmount(c,id,n)}</p>${field(`Összesen megszámolt mennyiség (${unitLabel(p.baseUnit)})`,`actual-${id}`,val(`count-${c.id}`,`actual-${id}`),`type="number" min="0" step="${p.baseUnit==='db'?'1':'any'}" required`)}${bottleHelp(p,c)}</div>`;}).join('')}${submit('Számolás leadása ellenőrzésre')}</form></section>${countIncludeSection(c)}`;
  }
  out+=`<div class="table-wrap"><table><caption>A leadott számolás eredménye</caption><thead><tr><th>Termék</th><th>Nyilvántartás a számoláskor</th><th>Megszámolt</th><th>Eltérés</th></tr></thead><tbody>${Object.entries(c.expected).map(([id,n])=>`<tr><th scope="row">${esc(productLabel({...product(id),...(c.productSnapshots?.[id]||{})}))}</th><td>${countAmount(c,id,n)}</td><td>${countAmount(c,id,c.actual[id])}</td><td>${Math.abs(c.actual[id]-n)<1e-6?'Egyezik':`${c.actual[id]>n?'+':''}${countAmount(c,id,c.actual[id]-n)}`}</td></tr>`).join('')}</tbody></table></div>`;
  if(c.status==='pending') {
    out+=`<p>A számolást leadták, de a nyilvántartott készlet még nem változott. A dolgozónak nem kell megvárnia az ellenőrzést.</p>`;
    if(actor.role!=='manager')out+=guard('manager');
    else out+=`<section class="panel"><h2>Raktárfelelősi ellenőrzés</h2><p>Ellenőrizd a számolást, az átadásokat és a kasszás fogyást. Egy korábban hibás bejegyzés javítását ne számold el még egyszer leltárkülönbözetként.</p><form id="count-approve-form">${select('Szükséges külön leltárjavítás?', 'adjustment', [['','Válassz az ellenőrzés eredménye alapján'],['apply','Igen, a kimutatott eltérést átvezetem'],['none','Nem, az eltérést már rendeztük vagy nem indokolt javítás']], val(`count-approve-${c.id}`,'adjustment'),'required')}${reason(`count-approve-${c.id}`)}${check('reviewed','A számolást és az eltérés okát ellenőriztem.')}${submit('Ellenőrzés lezárása, indokolt eltérés rendezése')}</form></section>`;
  } else out+=`<section class="panel"><h2>Az ellenőrzés lezárult.</h2><p>${esc(c.reason)}</p><p>${c.adjustment==='none'?'Az ügyet további készletváltoztatás nélkül zártad le.':'A jóváhagyott különbözet átvezetve a közös készletbe.'}</p>${button('Készlet megnyitása','data-view="stock"','secondary')}</section>`;
  const later=state.history.slice(c.historyStart??state.history.length).filter(h=>(h.changes||[]).some(x=>x.location===c.location));
  if(later.length)out+=`<details><summary>A számolás kezdete óta rögzített készletváltozások</summary><ul class="record-list">${later.map(h=>`<li><strong>${esc(h.summary)}</strong>${changeList(h.changes.filter(x=>x.location===c.location))}</li>`).join('')}</ul></details>`;
  return out;
}
function historyMatches(h) {
  const move=h.moveId?state.moves.find(m=>m.id===h.moveId):null;
  const places=new Set([h.location,h.actor?.location,move?.from,move?.to,...(h.changes||[]).map(c=>c.location)]);
  const text=normalized(`${h.summary} ${h.actor?.name||''} ${move?moveReference(move):''}`);
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(h.at));
  return (!historyFilters.search||text.includes(normalized(historyFilters.search)))&&(!historyFilters.location||places.has(historyFilters.location))&&(!historyFilters.status||move?.status===historyFilters.status)&&(!historyFilters.date||date===historyFilters.date);
}
function filterHistoryRows() {
  app.querySelectorAll('#history-list [data-history-id]').forEach(row=>{const h=state.history.find(h=>h.id===row.dataset.historyId);row.hidden=!historyMatches(h);});
}
function historyView() {
  const records=[...state.history].reverse();
  const rows=records.map(h=>{const move=h.moveId?state.moves.find(m=>m.id===h.moveId):null;return `<li data-history-id="${h.id}"${historyMatches(h)?'':' hidden'}><strong>${move?`${esc(moveReference(move))} · `:''}${esc(h.summary)}</strong><p class="muted small">${timeTag(h.at)} · ${esc(h.actor.name||h.actor.id||'Korábbi mintaszerep')} · ${h.actor.role==='manager'?'Raktárfelelős':`${esc(h.actor.location)} átvevője`}</p>${changeList(h.changes||[])}${move?button(`${moveReference(move)} részletei`,`data-move-id="${move.id}"`,'secondary'):''}</li>`;});
  return heading('Eddigi műveletek','Az eredeti bejegyzés, a személy, az időpont és a helyesbítés együtt visszakereshető.')+`<div class="history-toolbar form-grid"><div class="field"><label for="history-search">Keresés ügyre, dolgozóra vagy műveletre</label><input id="history-search" type="search" value="${esc(historyFilters.search)}"></div>${select('Hely','history-location',[['','Minden hely'],...LOCATIONS],historyFilters.location,'data-history-filter="location"')}${select('Átadás jelenlegi állapota','history-status',[['','Minden állapot'],['pending','Igazolásra vár'],['discrepancy','Eltérés'],['done','Lezárva'],['cancelled','Visszavonva']],historyFilters.status,'data-history-filter="status"')}${field('Nap (budapesti idő szerint)','history-date',historyFilters.date,'type="date" data-history-filter="date"')}</div>`+(records.length?`<ul id="history-list" class="record-list">${rows.join('')}</ul>`:empty('Még nincs rögzített művelet.','A kezdeti tesztkészlet után végzett változások itt jelennek meg.'));
}
function helpView() {
  return heading('Hogyan használd ezt a felületet?')+`<dl class="help-list"><dt>Saját belépés</dt><dd>A saját neveddel és PIN-kódoddal lépj be. Dolgozóváltáskor a felső „Dolgozóváltás” gombbal zárd le a jelenlegi belépést. A nyitott ügyek megmaradnak.</dd><dt>Teendők</dt><dd>Itt látod a különálló átadásokat, a késéseket, a műszakokat és az ellenőrzésre váró ügyeket.</dd><dt>Rögzítés előtt</dt><dd>A felület összefoglalja a helyeket és a tételeket. Az ellenőrző képernyőn javíthatsz, vagy a műveletet megnevező gombbal véglegesíthetsz.</dd><dt>Piszkozat</dt><dd>A bevitelt a saját nevedhez mentjük. A mentés jelzi, hogy a közös rendszerben, ezen a készüléken vagy csak ebben az ablakban őrződik meg. Kapcsolat-visszatéréskor nincs automatikus készletkönyvelés.</dd><dt>Műszak</dt><dd>A ténylegesen működő pultnál indíts műszakot és jelöld az átvevőt. Műszakváltáskor add át a feladatot; a korábbi átadások továbbra is látszanak. A műszak végén számold meg a maradékot.</dd><dt>Téves kiadás</dt><dd>Ha az áru még nem indult el, a raktárfelelős indokkal visszavonhatja. Lezárt átadásnál új, az eredetihez kapcsolt helyesbítő mozgás szükséges; az előzmény nem törlődik.</dd></dl><details><summary>A termékek és a tesztkészlet eredete</summary><p>A termékek között szerepelnek a beküldött leltáríveken olvasható kódok, nevek és egységek. A régi papíros mennyiségeket nem vettük át. Minden induló készlet és a korábbi általános mintatermékek palackreferenciája kitalált tesztadat.</p><p>A nyomtatott termékkód még nem igazolt StoreHouse API-azonosító. Hiányzó karton- vagy palackátváltást nem találunk ki a névből; csak a termékhez megadott egységek választhatók.</p></details><details><summary>Mi működik most, és mi vár rendszerkapcsolatra?</summary><p>A rögzítés, ellenőrzés, névhez kötött előzmény és a műszakok a tesztüzemben kipróbálhatók. A közös kiszolgálós változat több készülék munkáját tárolja. Az önálló HTML helyi próba; a mentés lehetőségét a lap alján láthatod.</p><p>A valódi r_keeper / StoreHouse-kapcsolat, szállítólevél-fotókiolvasás és a helyszíni készlet még nincs bekötve. A kasszás fogyás később a meglévő rendszerből érkezik, ismételt levonás nélkül.</p></details><details><summary>Mit jelent a piros késési jelzés?</summary><p>A kiadástól számított 30 perc után a még nem igazolt ügy piros lesz. Ez nem jelent készlethiányt és nem igazolja automatikusan az árut. Részleges igazolás után a maradék raktárfelelősi eltérésrendezés.</p><p>A közös rendszerben a kiszolgáló órája adja az időpontokat. A kijelzés budapesti idő szerint történik.</p></details>${session.mode==='local'?`<details class="demo-controls"><summary>Késés kipróbálása várakozás nélkül</summary><p>A helyi tesztóra 31 perccel előrelép. Ez nem változtat készletet vagy igazolást.</p>${button('Helyi tesztóra: +31 perc','data-action="advance-demo-clock"','secondary')}</details><details class="demo-controls"><summary>A helyi teszt újrakezdése</summary><p>A helyi próba összes készletművelete és előzménye törlődik, és visszaáll a kezdeti tesztkészlet. A közös kiszolgálót ez nem érinti.</p><form id="reset-form">${check('confirmed','Törlöm a helyi teszt korábbi rögzítéseit.')}${submit('Helyi teszt újrakezdése')}</form></details>`:''}`;
}
const screens={login:loginView,review:reviewView,shifts:shiftsView,shiftDetail:shiftDetailView,home:homeView,receipt:receiptView,issue:moveCreateView,return:moveCreateView,move:moveDetailView,stock:stockView,waste:wasteView,wasteDetail:wasteDetailView,count:countStartView,countDetail:countDetailView,history:historyView,help:helpView};
function draftKey(form) {
  if(form.id==='move-form')return `move-${form.dataset.kind}`;
  if(form.id==='move-receive-form')return `receive-${selectedId}`;
  if(form.id==='move-resolve-form')return `resolve-${selectedId}`;
  if(form.id==='move-cancel-form')return `cancel-${selectedId}`;
  if(form.id==='count-submit-form')return `count-${selectedId}`;
  if(form.id==='count-approve-form')return `count-approve-${selectedId}`;
  if(form.id==='count-cancel-form')return `count-cancel-${selectedId}`;
  if(form.id==='shift-handover-form')return `handover-${selectedId}`;
  return form.id;
}
const draftWrites=new Map();
function remember(form,save=true) {
  if(!form||!session.authenticated||['login-form','reset-form'].includes(form.id))return;
  const data=new FormData(form);
  const key=draftKey(form);
  drafts[key]=Object.fromEntries(data);
  if(form.id==='count-start-form')drafts[key].productIds=data.getAll('productIds');
  if(form.id==='move-form')drafts[key]._lineCount=lineCounts[form.dataset.kind];
  if(form.id==='receipt-form')drafts[key]._lineCount=lineCounts.receipt;
  drafts[key]._view=view;
  drafts[key]._selectedId=selectedId;
  if(save){
    clearTimeout(draftTimers.get(key));
    draftMessage='Piszkozat mentése…';draftError=false;updateStatus();
    draftTimers.set(key,setTimeout(()=>{draftTimers.delete(key);persistDraft(key);},350));
  }
}
async function persistDraft(key) {
  if(!drafts[key]||!session.authenticated)return;
  const value=structuredClone(drafts[key]);
  const owner=actor.id;
  const work=(draftWrites.get(key)||Promise.resolve()).catch(()=>{}).then(async()=>{
    if(actor.id!==owner)return;
    try {
      const saved=await runtime.saveDraft(key,value);
      savedDrafts[key]=saved;
      draftMessage=saved.source==='server'?'Piszkozat mentve a közös rendszerben.':saved.source==='device'?'Piszkozat mentve ezen a készüléken.':'A piszkozat csak ebben az ablakban marad meg.';
      if(saved.unsynced)draftMessage+=' A kiszolgálóhoz még nem jutott el.';
      draftError=saved.source==='memory';
    }catch(error){draftMessage=`A piszkozat mentése nem sikerült. ${error.message}`;draftError=true;if(error.code==='DRAFT_CONFLICT'&&error.draft)savedDrafts[key]={...(savedDrafts[key]||{}),conflict:true,serverValue:error.draft.value,revision:error.draft.revision};}
    updateStatus();
  });
  draftWrites.set(key,work);
  await work;
}
async function flushDrafts() {
  const keys=[...draftTimers.keys()];
  for(const key of keys){clearTimeout(draftTimers.get(key));draftTimers.delete(key);persistDraft(key);}
  await Promise.allSettled([...draftWrites.values()]);
}
async function clearDraft(key) {
  if(!key)return;
  clearTimeout(draftTimers.get(key));draftTimers.delete(key);
  await (draftWrites.get(key)||Promise.resolve());
  delete drafts[key];delete savedDrafts[key];
  try{await runtime.deleteDraft(key);}catch{draftMessage='A művelet rögzítve. Egy másik eszköz piszkozatát megőriztük, vagy a törlését még ellenőrizni kell.';draftError=true;}
}
function restoreLineCounts() {
  for(const [kind,key] of [['receipt','receipt-form'],['issue','move-issue'],['return','move-return']]){
    const saved=drafts[key];
    const indexes=Object.keys(saved||{}).filter(k=>/^product-\d+$/.test(k)).map(k=>Number(k.split('-').at(-1)));
    lineCounts[kind]=Math.max(1,Number(saved?._lineCount)||0,...indexes.map(i=>i+1));
  }
}
function applySnapshot(snapshot) {
  if(!snapshot?.state)return;
  state=snapshot.state;revision=snapshot.revision;actor=snapshot.actor||actor;connection=snapshot.connection||{};
  session.authenticated=!!snapshot.actor;
  connectionError='';
}
function draftVersionSummary(value={}) {
  const rows=[];
  if(value.from||value.to)rows.push(['Áru útja',`${value.from||'—'} → ${value.to||'—'}`]);
  if(value.supplier||value.document)rows.push(['Bevételezés',[value.supplier,value.document].filter(Boolean).join(' · ')]);
  if(value.location)rows.push(['Hely',value.location]);
  for(const key of Object.keys(value).filter(k=>/^product-\d+$/.test(k))){
    const i=key.split('-').at(-1),p=product(value[key]);
    if(p)rows.push([productLabel(p),`${value[`quantity-${i}`]||'—'} ${unitLabel(value[`unit-${i}`]||p.baseUnit)}${value[`destination-${i}`]?` → ${value[`destination-${i}`]}`:''}`]);
  }
  for(const key of Object.keys(value).filter(k=>k.startsWith('actual-'))){const p=product(key.slice(7));if(p&&value[key]!=='')rows.push([productLabel(p),`${value[key]} ${unitLabel(p.baseUnit)}`]);}
  if(value.productId)rows.push([productLabel(product(value.productId)),`${value.quantity||'—'} ${unitLabel(value.unit||'')}`]);
  if(value.name)rows.push(['Termék',`${value.name} · ${unitLabel(value.baseUnit||'')}`]);
  if(value.assigneeId)rows.push(['Átvevő',session.users.find(u=>u.id===value.assigneeId)?.name||value.assigneeId]);
  if(value.reason)rows.push(['Indok',value.reason]);
  if(!rows.length)rows.push(['Bevitel','A piszkozatot ellenőrizni kell a kiválasztott változat betöltése után.']);
  return `<dl class="draft-compare-values">${rows.map(([label,text])=>`<dt>${esc(label)}</dt><dd>${esc(text)}</dd>`).join('')}</dl>`;
}
function updateDraftConflict() {
  const section=document.querySelector('#draft-conflict');
  const form=app.querySelector('form:not(#login-form)');
  const key=review?.key||(form?draftKey(form):null);
  const saved=key?savedDrafts[key]:null;
  section.hidden=!session.authenticated||!saved?.conflict;
  if(section.hidden){section.innerHTML='';section.renderSignature='';return;}
  const signature=JSON.stringify({key,local:drafts[key],server:saved.serverValue,revision:saved.revision});
  if(section.renderSignature===signature)return;
  section.renderSignature=signature;
  section.innerHTML=`<h2>Másik készüléken is módosították ezt a piszkozatot</h2><p>Hasonlítsd össze a két változatot. Egyiket sem írtuk felül automatikusan; válassz, melyikkel folytatod.</p><div class="draft-compare"><section><h3>Saját bevitelem ezen a készüléken</h3>${draftVersionSummary(drafts[key])}${button('A saját bevitelemet mentem',`data-draft-choice="device" data-draft-key="${esc(key)}" data-draft-revision="${saved.revision}"`,'secondary')}</section><section><h3>A közös rendszerben mentett változat</h3>${draftVersionSummary(saved.serverValue)}${button('A közös piszkozatot használom',`data-draft-choice="server" data-draft-key="${esc(key)}" data-draft-revision="${saved.revision}"`,'secondary')}</section></div>`;
}
async function lockExpiredSession() {
  await flushDrafts();
  loginSuggestion=actor.id;session.authenticated=false;review=null;view='login';render(true);
}
function updateStatus() {
  const status=document.querySelector('#connection-status');
  const draft=document.querySelector('#draft-status');
  const pending=document.querySelector('#pending-command');
  const next=runtime.getPending();
  const clock=document.querySelector('#demo-clock-notice');
  clock.hidden=!connection.demoClockOffsetMinutes;
  clock.textContent=connection.demoClockOffsetMinutes?`Előreléptetett helyi tesztóra: +${connection.demoClockOffsetMinutes} perc.`:'';
  updateDraftConflict();
  status.hidden=!session.authenticated;
  status.innerHTML=session.authenticated?`<strong>${session.mode==='server'?'Közös tesztüzem':'Helyi tesztüzem'}</strong>${session.mode==='local'?`<span>${esc(session.storage?.label||'')}</span>`:''}${connection.lastSuccessfulAt?`<span>Utolsó frissítés: ${timeTag(connection.lastSuccessfulAt,true)}</span>`:''}`:'';
  const warning=document.querySelector('#connection-warning');
  const temporary=session.authenticated&&session.mode==='local'&&!session.storage?.persistent;
  warning.hidden=!session.authenticated||(!connectionError&&!temporary);
  warning.textContent=connectionError||(temporary?'Ebben az ablakban a böngésző nem engedélyezi a tartós mentést. Bezáráskor elvesznek az itt rögzített tesztadatok.':'');
  draft.hidden=!session.authenticated||!draftMessage||(!draftError&&!app.querySelector('form')&&view!=='review');
  draft.textContent=draftMessage;
  draft.className=`draft-status${draftError?' draft-error':''}`;
  pending.hidden=!session.authenticated||!next;
  const pendingSignature=next?`${next.id}:${pending.dataset.missing}`:'';
  if(next&&pending.renderSignature!==pendingSignature)pending.innerHTML=`<strong>Egy beküldés eredményét még ellenőrizni kell.</strong><p>A válasz nem érkezett meg biztosan. Új műveletet addig ne indíts; az eredeti beküldés azonosítója megmaradt.</p><div class="actions">${button('Ellenőrzöm a beküldés eredményét','data-action="check-pending"','secondary')}${pending.dataset.missing==='true'?button('Az eredeti beküldést megismétlem','data-action="retry-pending"','secondary'):''}</div>`;
  if(!next)pending.dataset.missing='false';
  pending.renderSignature=pendingSignature;
  document.querySelector('#storage-note').textContent=session.mode==='server'?'Próbakészlet. A rögzített műveletek a közös tesztadatbázisba kerülnek. Az éles StoreHouse-kapcsolat még nincs bekötve.':session.storage?.persistent?'Próbakészlet. Az adatok ebben a böngészőben maradnak.':'Helyi próba. Az adatok csak az ablak bezárásáig maradnak meg.';
}
function refreshLines() {
  app.querySelectorAll('[data-line]').forEach(row=>{
    const index=row.dataset.line,form=row.closest('form');
    const p=product(form.elements.namedItem(`product-${index}`).value),output=row.querySelector('[data-line-summary]');
    if(!p){output.textContent='';return;}
    const raw=form.elements.namedItem(`quantity-${index}`).value;
    let text='';
    try{if(raw!=='')text=`Ez összesen ${amount(p.id,convertQuantity(p,Number(raw),form.elements.namedItem(`unit-${index}`).value))}. `;}catch(error){text=error.message+' ';}
    if(form.id==='move-form')text+=`A kiadó helyen elérhető: ${amount(p.id,stockAt(state,form.elements.namedItem('from').value,p.id))}. `;
    if(p.needsReview)text+='A forrásban javítás vagy bizonytalan adat szerepel: a nyomtatott terméket ellenőrizd. ';
    output.textContent=text||'Add meg a mennyiséget.';
  });
  const progress=app.querySelector('#count-progress');
  if(progress){const fields=[...app.querySelectorAll('#count-submit-form input[name^="actual-"]')];progress.textContent=`${fields.filter(f=>f.value!=='').length} / ${fields.length} termék mennyisége megadva.`;}
}
function refreshBacklog() {
  const form=app.querySelector('#move-form'),output=app.querySelector('#move-backlog');
  if(!form||!output)return;
  const html=moveBacklog(form.elements.namedItem('from').value,form.elements.namedItem('to').value,form.dataset.kind);
  if(output.innerHTML!==html)output.innerHTML=html;
}
function refreshDashboardQueue() {
  const queue=app.querySelector('#transfer-groups');if(!queue)return;
  const markup=transferGroups();
  if(queue.dashboardMarkup===markup)return;
  const focused=queue.contains(document.activeElement)?document.activeElement.dataset.moveId:null;
  queue.innerHTML=markup;
  queue.dashboardMarkup=markup;
  if(focused)queue.querySelector(`[data-move-id="${focused}"]`)?.focus({preventScroll:true});
}
function refreshTimedAreas() {
  if(!session.authenticated)return;
  if(view==='home'){
    const values=dashboardValues();
    const late=app.querySelector('[data-late-total]');
    if(late){late.hidden=!values.overdue;late.textContent=`${values.overdue} késik`;}
    app.querySelectorAll('[data-metric]').forEach(el=>{const key=el.dataset.metric;el.dataset.value=values[key];el.querySelector('strong').textContent=values[key];el.classList.toggle('has-overdue',key==='overdue'&&values[key]>0);});
    refreshDashboardQueue();
  }else{
    app.querySelectorAll('[data-transfer-timing]').forEach(el=>{const m=state.moves.find(m=>m.id===el.dataset.transferTiming);if(m)el.innerHTML=transferTimeContent(m,el.dataset.detail==='true');});
    const status=app.querySelector('#move-status');
    if(status){const m=state.moves.find(m=>m.id===status.dataset.moveId);const overdue=transferTiming(m,appNow()).overdue;status.className=`badge ${overdue?'overdue':['done','cancelled'].includes(m.status)?'':'pending'}`;status.textContent=overdue?'Késik a visszaigazolás':stateLabel(m.status);}
    refreshBacklog();
  }
}
function render(focus=false) {
  document.querySelector('#actor-name').textContent=session.authenticated?actor.name:'Nincs bejelentkezve';
  const receiverContext=actor.name.endsWith(' · '+actor.location)?'Átvevő':`Átvevő · ${actor.location}`;
  document.querySelector('#actor-place').textContent=actor.role==='manager'?'Minden készlethely':receiverContext;
  document.querySelector('.session').hidden=!session.authenticated;
  document.querySelector('#nav').hidden=!session.authenticated;
  if(!session.authenticated)view='login';
  app.innerHTML=screens[view]();
  app.querySelectorAll('form').forEach(form=>form.dataset.revision=String(revision));
  document.querySelectorAll('#nav [data-view]').forEach(b=>{const target=['stock','history','help'].includes(view)?view:'home';if(b.dataset.view===target)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  refreshLines();refreshTimedAreas();updateStatus();
  if(focus)app.querySelector('#screen-title')?.focus();
}
function navigate(next) {
  if(!Object.hasOwn(screens,next))return;
  remember(app.querySelector('form'));view=next;feedback.innerHTML='';render(true);
}
function openRecord(kind,id) {selectedId=id;navigate(kind);}
function numeric(data,name) {
  const raw=data.get(name);if(typeof raw!=='string'||!raw.trim())throw new Error('Add meg az összes szükséges mennyiséget.');
  const n=Number(raw.replace(',','.'));if(!Number.isFinite(n))throw new Error('Érvényes számot adj meg.');return n;
}
function linesFrom(form,data) {return [...form.querySelectorAll('[data-line]')].map(row=>{const i=row.dataset.line;return {productId:data.get(`product-${i}`),quantity:numeric(data,`quantity-${i}`),unit:data.get(`unit-${i}`),...(form.id==='receipt-form'?{destination:data.get(`destination-${i}`),checked:data.has(`checked-${i}`)}:{})};});}
function setBusy(value) {busy=value;document.querySelectorAll('button').forEach(b=>b.disabled=value);document.querySelector('#app').setAttribute('aria-busy',String(value));}
function startReview(form,action,after) {
  review={action,after,key:draftKey(form),returnView:view,selectedId,expectedRevision:Number(form.dataset.revision)};
  view='review';render(true);
}
async function commit(action,after,key=null,expectedRevision=revision) {
  setBusy(true);
  try{
    const snapshot=await runtime.command(action,{expectedRevision});applySnapshot(snapshot);
    await clearDraft(key);
    review=null;
    if(after)after();
    render(true);
    const event=state.history.at(-1);
    notify(snapshot.replayed?'A korábban rögzített művelet eredményét kaptad vissza; nem történt újabb könyvelés.':event?.summary||'A műveletet rögzítetted.',false,snapshot.replayed?[]:event?.changes||[]);
  }catch(error){
    if(error.snapshot)applySnapshot(error.snapshot);
    if(error.code==='REVISION_CONFLICT'&&review){view=review.returnView;selectedId=review.selectedId;review=null;render(true);}
    if(['UNAUTHORIZED','SESSION_CHANGED'].includes(error.code))await lockExpiredSession();
    notify(error.message,true);updateStatus();
  }finally{setBusy(false);}
}
async function signOut(suggested='',resume=null) {
  if(busy)return;
  remember(app.querySelector('form'));
  await flushDrafts();
  try{await runtime.logout();}catch(error){notify(error.message,true);return;}
  session.authenticated=false;drafts={};savedDrafts={};draftMessage='';draftWrites.clear();review=null;
  loginSuggestion=suggested;resumeAfterLogin=resume;view='login';feedback.replaceChildren();render(true);
}
async function processForm(form) {
  if(!form||busy)return;
  if(form.id==='count-submit-form'&&[...form.querySelectorAll('input[name^="actual-"]')].some(f=>!f.value)){const search=app.querySelector('#count-search');if(search)search.value='';filterCountRows('');}
  if(!form.reportValidity())return;
  const data=new FormData(form);
  if(form.id==='login-form'){
    setBusy(true);
    try{
      applySnapshot(await runtime.login(data.get('userId'),data.get('pin')));
      const loaded=await runtime.loadDrafts();drafts=loaded.drafts||{};savedDrafts=loaded.saved||{};restoreLineCounts();draftError=Object.values(savedDrafts).some(s=>s.conflict);draftMessage=draftError?'Egy piszkozatot másik készüléken is módosítottak. Ellenőrizd a beviteledet; nem írtuk felül automatikusan.':Object.keys(drafts).length?'A saját korábbi piszkozataid visszatöltve.':'';
      stockLocation=actor.role==='receiver'?actor.location:'Fő raktár';
      view=resumeAfterLogin?.view||'home';selectedId=resumeAfterLogin?.selectedId||null;resumeAfterLogin=null;review=null;
      feedback.replaceChildren();render(true);
    }catch(error){notify(error.message,true);}finally{setBusy(false);}return;
  }
  remember(form);await flushDrafts();
  if(savedDrafts[draftKey(form)]?.conflict){notify('Előbb válassz a két piszkozatváltozat közül. A bevitel megmaradt.',true);updateStatus();return;}
  try{
    let action,after;
    switch(form.id){
      case 'receipt-form': {const lines=linesFrom(form,data);action={type:'RECEIPT',supplier:data.get('supplier'),document:data.get('document'),lines};after=()=>{lineCounts.receipt=1;stockLocation=lines[0].destination;view='stock';};break;}
      case 'product-form':action={type:'ADD_PRODUCT',name:data.get('name'),sourceCode:data.get('sourceCode')||undefined,category:data.get('category')||undefined,baseUnit:data.get('baseUnit'),packUnit:data.get('packUnit'),packSize:numeric(data,'packSize'),countInShift:data.has('countInShift')};after=()=>{view='receipt';};break;
      case 'move-form':{const kind=form.dataset.kind;action={type:'MOVE_CREATE',kind,from:data.get('from'),to:data.get('to'),lines:linesFrom(form,data),...(data.get('correctsMoveId')?{correctsMoveId:data.get('correctsMoveId'),reason:data.get('reason')}: {})};after=()=>{lineCounts[kind]=1;selectedId=state.moves.at(-1).id;stockLocation=data.get('from');view='move';};break;}
      case 'move-receive-form':{const m=record(state.moves);action={type:'MOVE_RECEIVE',id:m.id,received:m.lines.map((_,i)=>numeric(data,`received-${i}`))};after=()=>{stockLocation=m.to;view='move';};break;}
      case 'move-resolve-form':action={type:'MOVE_RESOLVE',id:selectedId,resolution:data.get('resolution'),reason:data.get('reason')};after=()=>{view='move';};break;
      case 'move-cancel-form':action={type:'MOVE_CANCEL',id:selectedId,reason:data.get('reason'),physicalStillAtSource:data.has('physicalStillAtSource')};after=()=>{view='move';};break;
      case 'waste-form':action={type:'WASTE_REPORT',location:actor.location,productId:data.get('productId'),quantity:numeric(data,'quantity'),unit:data.get('unit'),reason:data.get('reason')};after=()=>{selectedId=state.waste.at(-1).id;view='wasteDetail';};break;
      case 'waste-approve-form':action={type:'WASTE_APPROVE',id:selectedId};after=()=>{view='wasteDetail';};break;
      case 'count-start-form':action={type:'COUNT_START',location:data.get('location'),kind:data.get('kind'),productIds:data.getAll('productIds'),paused:data.has('paused')};after=()=>{selectedId=state.counts.at(-1).id;view='countDetail';};break;
      case 'count-submit-form':{const c=record(state.counts);action={type:'COUNT_SUBMIT',id:c.id,actual:Object.fromEntries(Object.keys(c.expected).map(id=>[id,numeric(data,`actual-${id}`)]))};after=()=>{view='countDetail';};break;}
      case 'count-approve-form':action={type:'COUNT_APPROVE',id:selectedId,adjustment:data.get('adjustment'),reason:data.get('reason')};after=()=>{view='countDetail';};break;
      case 'count-cancel-form':action={type:'COUNT_CANCEL',id:selectedId,reason:data.get('reason')};after=()=>{view='countDetail';};break;
      case 'count-include-form':action={type:'COUNT_INCLUDE_PRODUCTS',id:selectedId,productIds:[data.get('product-include')]};after=()=>{view='countDetail';};break;
      case 'shift-open-form':{
        const resumeMove=form.closest('[data-resume-move]')?.dataset.resumeMove;
        action={type:'SHIFT_OPEN',location:data.get('location'),assigneeId:data.get('assigneeId'),deputyId:data.get('deputyId')||undefined};
        after=()=>{selectedId=resumeMove||state.shifts.at(-1).id;view=resumeMove?'move':'shiftDetail';};
        break;
      }
      case 'shift-handover-form':action={type:'SHIFT_HANDOVER',id:selectedId,assigneeId:data.get('assigneeId'),deputyId:data.get('deputyId')||undefined,reason:data.get('reason')};after=()=>{view='shiftDetail';};break;
      case 'reset-form':applySnapshot(await runtime.reset());drafts={};savedDrafts={};draftMessage='';demoClockOffset=0;transferFilter='all';Object.keys(lineCounts).forEach(k=>lineCounts[k]=1);selectedId=null;view='home';render(true);notify('A helyi tesztadatok alaphelyzetbe álltak.');return;
      default:return;
    }
    startReview(form,action,after);
  }catch(error){notify(error.message,true);}
}
function filterStockRows() {
  app.querySelectorAll('#stock-table [data-product-id]').forEach(row=>{const p=product(row.dataset.productId);row.hidden=(!normalized(productLabel(p)).includes(normalized(stockSearch)))||(stockCategory&&p.category!==stockCategory);});
}
function filterCountRows(search) {
  app.querySelectorAll('.count-row[data-product-id], #count-products [data-product-id]').forEach(row=>{row.hidden=!normalized(productLabel(product(row.dataset.productId))).includes(normalized(search));});
}
app.addEventListener('input',event=>{
  const form=event.target.closest('form'),row=event.target.closest('[data-line]');
  if(form?.id==='login-form')return;
  if(row&&form.id==='receipt-form'&&!event.target.name.startsWith('checked-'))row.querySelector('[type="checkbox"]').checked=false;
  if(event.target.dataset.productSearch)refreshProductOptions(event.target);
  if(event.target.id==='stock-search'){stockSearch=event.target.value;filterStockRows();return;}
  if(event.target.id==='count-search'){filterCountRows(event.target.value);return;}
  if(event.target.id==='history-search'){historyFilters.search=event.target.value;filterHistoryRows();return;}
  remember(form);refreshLines();
});
app.addEventListener('change',event=>{
  const form=event.target.closest('form'),row=event.target.closest('[data-line]');
  if(form?.id==='login-form')return;
  if(event.target.dataset.productCategory)refreshProductOptions(event.target);
  if(row&&event.target.name.startsWith('product-')){const p=product(event.target.value);const unit=form.elements.namedItem(`unit-${row.dataset.line}`);unit.innerHTML=p?Object.keys(p.units).map(u=>option(u,unitLabel(u),p.baseUnit)).join(''):option('','Előbb válassz terméket','');}
  if(form?.id==='waste-form'&&event.target.name==='productId'){const p=product(event.target.value);form.elements.namedItem('unit').innerHTML=p?Object.keys(p.units).map(u=>option(u,unitLabel(u),p.baseUnit)).join(''):option('','Előbb válassz terméket','');}
  if(form?.id==='count-start-form'&&event.target.name==='kind')app.querySelector('#count-products').hidden=event.target.value!=='partial';
  if(event.target.id==='stock-location'){stockLocation=event.target.value;render();return;}
  if(event.target.id==='stock-category'){stockCategory=event.target.value;filterStockRows();return;}
  if(event.target.dataset.historyFilter){historyFilters[event.target.dataset.historyFilter]=event.target.value;filterHistoryRows();return;}
  remember(form);refreshLines();
  if(form?.id==='shift-open-form'&&event.target.name==='location'){delete drafts['shift-open-form'].assigneeId;delete drafts['shift-open-form'].deputyId;render();return;}
  if(form?.id==='move-form'&&['from','to'].includes(event.target.name))refreshBacklog();
});
document.addEventListener('click',async event=>{
  const target=event.target.closest('button');if(!target||target.matches(':disabled')||busy)return;
  if(target.type==='submit'&&target.form){event.preventDefault();await processForm(target.form);return;}
  if(target.dataset.action==='lock'){await signOut();return;}
  if(target.dataset.openTablet||target.hasAttribute('data-open-manager')){
    const users=target.hasAttribute('data-open-manager')?session.users.filter(u=>u.role==='manager'):eligibleUsers(target.dataset.openTablet);
    const who=users.find(u=>u.id===target.dataset.suggestUser)||users[0];
    await signOut(who?.id||'',{view,selectedId});return;
  }
  if(target.dataset.action==='confirm-review'&&review){await commit(review.action,review.after,review.key,review.expectedRevision);return;}
  if(target.dataset.action==='edit-review'&&review){view=review.returnView;selectedId=review.selectedId;review=null;render(true);return;}
  if(target.dataset.priorityKind){openRecord(target.dataset.priorityKind,target.dataset.priorityId);return;}
  if(target.dataset.transferFilter){transferFilter=target.dataset.transferFilter;refreshDashboardQueue();app.querySelectorAll('[data-transfer-filter]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.transferFilter===transferFilter));return;}
  if(target.dataset.view){navigate(target.dataset.view);return;}
  if(target.dataset.moveId){openRecord('move',target.dataset.moveId);return;}
  if(target.dataset.wasteId){openRecord('wasteDetail',target.dataset.wasteId);return;}
  if(target.dataset.countId){openRecord('countDetail',target.dataset.countId);return;}
  if(target.dataset.shiftId){openRecord('shiftDetail',target.dataset.shiftId);return;}
  if(target.dataset.draftChoice){
    setBusy(true);
    try{await flushDrafts();const loaded=await runtime.resolveDraftConflict(target.dataset.draftKey,target.dataset.draftChoice,Number(target.dataset.draftRevision));drafts=loaded.drafts||{};savedDrafts=loaded.saved||{};restoreLineCounts();review=null;draftMessage='A kiválasztott piszkozatváltozat betöltve. Rögzítés előtt ellenőrizd a tételeket.';draftError=false;render(true);}
    catch(error){if(error.draft)savedDrafts[target.dataset.draftKey]={...(savedDrafts[target.dataset.draftKey]||{}),conflict:true,serverValue:error.draft.value,revision:error.draft.revision};notify(error.message,true);updateStatus();}
    finally{setBusy(false);}return;
  }
  if(target.dataset.draftKey){const draft=drafts[target.dataset.draftKey];if(draft){selectedId=draft._selectedId||null;view=Object.hasOwn(screens,draft._view)?draft._view:'home';render(true);}return;}
  if(target.dataset.correctMove){
    const m=state.moves.find(x=>x.id===target.dataset.correctMove);const lines=m.lines.filter(l=>l.received>0);
    const kind=WAREHOUSES.includes(m.from)&&!WAREHOUSES.includes(m.to)?'return':'issue';
    const key=`move-${kind}`;
    drafts[key]={from:m.to,to:m.from,correctsMoveId:m.id,_lineCount:Math.max(1,lines.length)};
    lines.forEach((l,i)=>Object.assign(drafts[key],{[`product-${i}`]:l.productId,[`quantity-${i}`]:l.received,[`unit-${i}`]:l.productSnapshot?.baseUnit||product(l.productId).baseUnit}));
    lineCounts[kind]=Math.max(1,lines.length);navigate(kind);return;
  }
  try{
    if(target.dataset.action==='check-pending'||target.dataset.action==='retry-pending'){
      setBusy(true);const pending=runtime.getPending();
      const result=target.dataset.action==='retry-pending'?{status:'confirmed',snapshot:await runtime.retryPending()}:await runtime.reconcilePending();
      if(result.status==='confirmed'){applySnapshot(result.snapshot);await clearDraft(pendingDraftKey(pending?.action));review=null;view='home';render(true);notify('A beküldés eredménye ellenőrizve. A művelet egyszer szerepel a nyilvántartásban.');}
      else{document.querySelector('#pending-command').dataset.missing='true';notify('A kiszolgálón még nem található ez a beküldés. Az eredeti azonosítóval megismételheted; új ügyet ne hozz létre helyette.');updateStatus();}
      return;
    }
    if(target.dataset.action==='advance-demo-clock'){applySnapshot(await runtime.advanceClock(31));demoClockOffset=0;view='home';render(true);notify('A helyi tesztóra 31 perccel előrébb jár. A készlet és az igazolások nem változtak.');return;}
    if(target.dataset.action==='add-line'||target.dataset.action==='remove-line'){
      remember(app.querySelector('form'));const kind=view==='receipt'?'receipt':view;
      if(target.dataset.action==='add-line')lineCounts[kind]++;
      else if(lineCounts[kind]>1){const i=--lineCounts[kind];const key=kind==='receipt'?'receipt-form':`move-${kind}`;for(const field of ['product','quantity','unit','destination','checked','search','category'])delete drafts[key]?.[`${field}-${i}`];}
      render();return;
    }
    if(target.dataset.action==='sales'){await commit({type:'DEMO_SALES',batchId:'demo-sales-1'},()=>{view='stock';});return;}
    if(target.dataset.bottleProduct){
      const p=product(target.dataset.bottleProduct),form=target.closest('form'),data=new FormData(form);const closed=numeric(data,`closed-${p.id}`);
      if(!Number.isInteger(closed)||closed<0)throw new Error('A bontatlan palackok száma nem negatív egész szám legyen.');
      const weights=String(data.get(`weights-${p.id}`)||'').trim();const opened=weights?weights.split(/[\n;]+/).map(v=>Number(v.trim().replace(',','.'))).reduce((sum,w)=>sum+measuredVolumeLiters(w,p.bottleReference),0):0;
      const total=Number((closed*p.bottleReference.volumeMl/1000+opened).toFixed(6));form.elements.namedItem(`actual-${p.id}`).value=total;remember(form);refreshLines();notify(`${p.name}: összesen ${fmt(total)} liter került a megszámolt mennyiséghez.`);return;
    }
  }catch(error){if(error.snapshot)applySnapshot(error.snapshot);notify(error.message,true);updateStatus();}finally{setBusy(false);}
});
function pendingDraftKey(action) {if(!action)return null;return ({RECEIPT:'receipt-form',MOVE_CREATE:`move-${action.kind}`,MOVE_RECEIVE:`receive-${action.id}`,MOVE_RESOLVE:`resolve-${action.id}`,MOVE_CANCEL:`cancel-${action.id}`,WASTE_REPORT:'waste-form',COUNT_START:'count-start-form',COUNT_SUBMIT:`count-${action.id}`,COUNT_APPROVE:`count-approve-${action.id}`,SHIFT_OPEN:'shift-open-form',SHIFT_HANDOVER:`handover-${action.id}`})[action.type]||null;}
app.addEventListener('submit',event=>{event.preventDefault();processForm(event.target);});
let polling=false;
async function refreshSharedState() {
  if(!session.authenticated||busy||polling||document.hidden)return;
  polling=true;
  try{
    const previous=revision;applySnapshot(await runtime.refresh());
    const editing=Array.from(app.querySelectorAll('form')).some(form=>view!=='move'||!form.closest('details:not([open])'));
    if(previous!==revision&&!editing&&view!=='review')render();
    else if(previous!==revision){connectionError='Új adat érkezett. Beküldés előtt ellenőrizd a friss állapotot; a beviteled megmaradt.';}
  }catch(error){connectionError=error.message;if(['UNAUTHORIZED','SESSION_CHANGED'].includes(error.code))await lockExpiredSession();}
  finally{polling=false;refreshTimedAreas();updateStatus();}
}
async function bootstrap() {
  try{
    session=await runtime.bootstrap();
    if(session.snapshot)applySnapshot(session.snapshot);
    if(session.authenticated){const loaded=await runtime.loadDrafts();drafts=loaded.drafts||{};savedDrafts=loaded.saved||{};restoreLineCounts();draftError=Object.values(savedDrafts).some(s=>s.conflict);draftMessage=draftError?'Egy piszkozatot másik készüléken is módosítottak. Ellenőrizd a beviteledet; nem írtuk felül automatikusan.':Object.keys(drafts).length?'A saját korábbi piszkozataid visszatöltve.':'';view='home';}
    render();
  }catch(error){app.innerHTML=heading('A rendszer most nem érhető el')+`<div class="notice danger"><p>${esc(error.message)}</p><p>A meglévő adatokat nem helyettesítettük másik tesztkészlettel. Próbáld újratölteni az oldalt, amikor a kapcsolat helyreállt.</p></div>`;}
}
setInterval(refreshTimedAreas,10000);
setInterval(refreshSharedState,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshSharedState();});
bootstrap();
