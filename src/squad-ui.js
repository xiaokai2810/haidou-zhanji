import './squad.css';
import './command.css';
import { counterModifier } from './battle-engine.js';
import { FORMATIONS, formationOrders, applyFormation } from './squad-formations.js';
import { getMatchRecap } from './squad-recap.js';
import { getItemPreview, getTeamAdvice, getHeroGoal, getPreparation } from './squad-coach.js';
import { UPGRADE_ITEMS, upgradeActive, createSquad, actSquad, autoTeam, viewSquad, getHeroPanel, previewObjective, LEVELS, TACTICS, OBJECTIVES, ACHIEVEMENTS, simpleCombatBonus, isModeledAugment, isPurchasableSquadItem } from './squad-engine.js';

const root = document.querySelector('#squad-root');
const base = new URL(import.meta.env.BASE_URL, location.origin);
const api = new URL('api/squads', base).href;
const serverUrl = 'http://101.132.103.55/haidou-zhanji/squad.html';
const onPages = location.hostname.endsWith('github.io');
const SAVE = 'haidou-squad-v2';
const LAST_ROOM = 'haidou-last-room';
const NAME = 'haidou-squad-name';
const HISTORY = 'haidou-squad-history-v1';
const COLLECTION = 'haidou-squad-collection-v1';
const tokenKey = code => `haidou-squad-session-${code}`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const num = value => Math.round(Number(value) || 0).toLocaleString('zh-CN');
const role = value => ({Tank:'坦克',Fighter:'战士',Mage:'法师',Marksman:'射手',Assassin:'刺客',Support:'辅助'})[value] || value;
const rarity = value => ({silver:'白银',gold:'黄金',prismatic:'棱彩'})[value] || '强化';
const phases = {draft:'随机英雄',augment:'海克斯抉择',shop:'装备备战',plan:'团战指挥',aftermath:'战后决策',report:'团战战报',finished:'终局结算'};
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key,value) { try { localStorage.setItem(key,value); } catch {} },
  remove(key) { try { localStorage.removeItem(key); } catch {} },
};
let sessionNumber = 0, pendingPoll = null, composing = false;
let localRunId = '', finishedRecorded = '';
let db, game = null, localGame = null, packet = null, secret = '', timer = null, pollBusy = false;
let ui = {hero:0, busy:false, error:'', notice:'', search:'', filter:'recommended', name:storage.get(NAME)||'', code:new URLSearchParams(location.search).get('room')||'', joinTeam:'1', disconnected:false, confirmLeave:false, showRules:false, previewItem:null, replay:null, showArchive:false, focusAfterRender:null};
const lookup = (type,id) => db?.[type]?.find(entry => String(entry.id) === String(id));
const champ = unit => lookup('champions', unit?.championId);
const team = () => Number(packet?.team ?? 0);
const mine = () => game?.teams?.[team()];
const enemy = () => game?.teams?.[1-team()];
const unit = () => mine()?.heroes?.[ui.hero];
const owned = index => !packet || (packet.ownedHeroes || []).includes(index);
const editable = () => !packet?.away && owned(ui.hero) && !mine()?.ready && !packet?.members?.find(m => m.id === packet.seat)?.ready && !ui.busy;
const icon = (url,name,cls='') => `<span class="portrait ${cls}">${url ? `<img src="${esc(url)}" alt="${esc(name)}" loading="lazy">` : '<span>✦</span>'}</span>`;
const button = (action,label,extra='',cls='button secondary') => `<button class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
const effect = card => { const text = String(card?.effect || card?.description || ''); return /@[^@]+@/.test(text) ? '效果含动态参数，以本站面板与战报中已实现的联动为准。' : text; };

function persist() { if(localGame) storage.set(SAVE,JSON.stringify({patch:db.meta.patch,id:localRunId,game:localGame})); }
function currentLink(code) { const link = new URL('squad.html',base); if(code) link.searchParams.set('room',code); return link.href; }
async function request(url,options={}) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  const interrupted=()=>controller.abort();
  options.signal?.addEventListener('abort',interrupted,{once:true});
  let response,data;
  try {
    response=await fetch(url,{cache:'no-store',...options,signal:controller.signal});
    if(response.status===204)return null;
    data=await response.json();
  }
  catch { throw new Error('连接超时或网络中断，请检查房间状态后重试。'); }
  finally {clearTimeout(timeout);options.signal?.removeEventListener('abort',interrupted);}
  if(!response.ok) throw Object.assign(new Error(data.error || `请求失败（${response.status}）`),{status:response.status});
  return data;
}
function accept(next) {
  if(!next?.state) throw new Error('没有收到完整的对局状态');
  if(packet && next.code===packet.code && Number(next.revision)<Number(packet.revision)) return;
  const oldPhase=game?.phase,oldRound=game?.round,isNewRoom=packet?.code!==next.code;
  packet=next; game=next.state; localGame=null; ui.disconnected=false;
  if(next.token) {secret=next.token;storage.set(tokenKey(next.code),secret);}
  if(next.code) {ui.code=next.code;if(next.status==='finished'){if(storage.get(LAST_ROOM)===next.code)storage.remove(LAST_ROOM);}else storage.set(LAST_ROOM,next.code);history.replaceState({},'',currentLink(next.code));}
  if(isNewRoom||!game.teams?.[team()]?.heroes?.[ui.hero]||(!owned(ui.hero)&&oldPhase!==game.phase)) ui.hero=next.ownedHeroes?.[0]??0;
  if(oldPhase!==game.phase || oldRound!==game.round){ui.search='';ui.filter='recommended';ui.error='';ui.scrollAfterRender=true;ui.previewItem=null;}
  render();
}
function stopPolling() {
  sessionNumber++;
  clearInterval(timer);
  pendingPoll?.abort();
  pendingPoll=null;
  pollBusy=false;
}
function poll() {
  stopPolling();
  const connection=sessionNumber;
  timer=setInterval(async()=>{
    if(!packet||packet.status==='finished'||!secret||pollBusy||ui.busy||document.hidden||composing)return;
    const {code,seat}=packet;
    const current=()=>connection===sessionNumber && packet?.code===code && packet.seat===seat;
    const controller=new AbortController();
    pendingPoll=controller;
    pollBusy=true;
    try{
      const next=await request(`${api}/${code}?since=${packet.revision}`,{signal:controller.signal,headers:{Authorization:`Bearer ${secret}`}});
      if(!current()||ui.busy||composing)return;
      if(!next){if(ui.disconnected){ui.disconnected=false;render();}return;}
      if(next.revision>packet.revision||ui.disconnected)accept(next);
    }catch(error){
      if(!current()||ui.busy)return;
      if(error.status===404||error.status===401){
        forgetRoom(code);
        backToHall();
        ui.error='房间已过期或当前身份失效，请重新加入。';
        render();
      }else if(!ui.disconnected){
        ui.disconnected=true;render();
      }
    }finally{
      if(current()){pollBusy=false;pendingPoll=null;}
    }
  },1700);
}
function forgetRoom(code){
  storage.remove(tokenKey(code));
  if(storage.get(LAST_ROOM)===code)storage.remove(LAST_ROOM);
}
function backToHall(){
  stopPolling();
  Object.assign(ui,{previewItem:null,replay:null,showArchive:false,confirmLeave:false,confirmRestart:false,disconnected:false,scrollAfterRender:true,search:'',filter:'recommended',code:''});
  game=null;localGame=null;packet=null;secret='';
  history.replaceState({},'',new URL('./',base));
}
async function online(kind) {
  if(onPages){location.href=serverUrl;return;}
  const name=ui.name.trim().slice(0,20)||'深渊指挥官'; storage.set(NAME,name);
  if(kind==='join') {
    const code=ui.code.trim().toUpperCase();
    if(!/^[A-Z2-9]{7}$/.test(code))throw new Error('请输入 7 位房间码');
    const saved=storage.get(tokenKey(code));
    if(saved){
      try { const next=await request(`${api}/${code}`,{headers:{Authorization:`Bearer ${saved}`}});secret=saved;accept(next); }
      catch(error){ if([401,404].includes(error.status)){forgetRoom(code);throw new Error('原房间已过期或身份失效，请重新加入。');}throw error; }
    }
    else accept(await request(`${api}/${code}/join`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,team:Number(ui.joinTeam)})}));
  } else accept(await request(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})}));
  poll();
}
function solo(resume=false) {
  packet=null;secret='';stopPolling();history.replaceState({},'',currentLink());
  if(resume){const saved=JSON.parse(storage.get(SAVE)||'null');if(!validSave(saved))throw new Error('数据版本已更新，旧存档不兼容，请开始新对局');localGame=saved.game;localGame.history=localGame.history.map(safeReport);if(localGame.roundReport)localGame.roundReport=safeReport(localGame.roundReport);localRunId=saved.id||newRunId();}
  else {localGame=createSquad({db,seed:crypto.getRandomValues(new Uint32Array(1))[0]});localRunId=newRunId();}
  game=viewSquad(localGame,0);ui.hero=0;ui.search='';ui.filter='recommended';ui.confirmRestart=false;ui.error='';ui.replay=null;ui.previewItem=null;finishedRecorded='';ui.scrollAfterRender=true;persist();render();
}
async function action(type,fields={}) {
  if(packet) {
    const connection=sessionNumber;
    const next=await request(`${api}/${packet.code}/actions`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`},body:JSON.stringify({type,heroIndex:ui.hero,expectedPhase:game.phase,expectedRound:game.round,...fields})});
    if(connection===sessionNumber)accept(next);
  } else {
    const previousPhase=localGame.phase,previousRound=localGame.round;
    localGame=type==='formation'?applyFormation(localGame,0,[0,1,2,3,4],fields.formationId,db)
      :actSquad(localGame,{type,team:0,heroIndex:ui.hero,...fields},db);
    if(localGame.teams[0].ready && !localGame.teams[1].ready && localGame.phase!=='finished')localGame=autoTeam(localGame,1,db);
    game=viewSquad(localGame,0);persist();
    if(previousPhase!==game.phase||previousRound!==game.round){ui.search='';ui.filter='recommended';ui.error='';ui.scrollAfterRender=true;ui.previewItem=null;}
  }
}

function newRunId(){return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;}
const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
function safeReport(report){
  if(!isRecord(report)||!Number.isInteger(report.round)||report.round<1||report.round>7)return null;
  const clean={...report};clean.deaths=[0,1].map(side=>Math.max(0,Math.min(5,Number(report.deaths?.[side])||0)));clean.winner=[0,1].includes(report.winner)?report.winner:null;
  for(const key of ['objectives','growthEvents','achievements','highlights','encounterResults','snapshots'])clean[key]=Array.isArray(report[key])?report[key].filter(isRecord):[];
  clean.events=Array.isArray(report.events)?report.events.filter(entry=>typeof entry==='string'||isRecord(entry)):[];
  clean.income=Array.isArray(report.income)?report.income.map(side=>Array.isArray(side)?side.filter(isRecord):[]):[];
  clean.heroStats=Array.isArray(report.heroStats)?report.heroStats.map(side=>Array.isArray(side)?side.map(hero=>isRecord(hero)?hero:{}):[]):[];
  clean.survivors=Array.isArray(report.survivors)?report.survivors.map(side=>Array.isArray(side)?side.filter(Number.isInteger):[]):[];
  clean.gold=Array.isArray(report.gold)?report.gold.map(side=>Array.isArray(side)?side.filter(Number.isFinite):Number.isFinite(side)?side:0):[];
  return clean;
}
function readArchive(){
  try{
    const value=JSON.parse(storage.get(HISTORY)||'[]');if(!Array.isArray(value))return [];
    return value.filter(record=>isRecord(record)&&typeof record.id==='string'&&[0,1].includes(record.team)&&isRecord(record.result)&&Array.isArray(record.reports)&&record.reports.length>0&&Array.isArray(record.rosters)&&record.rosters.length===2&&record.rosters.every(side=>isRecord(side)&&Array.isArray(side.heroes)&&side.heroes.length===5&&side.heroes.every(hero=>isRecord(hero)&&typeof hero.championId==='string'))).map(record=>({...record,reports:record.reports.map(safeReport).filter(Boolean)})).filter(record=>record.reports.length>0).slice(0,10);
  }catch{return [];}
}
function readCollection(){try{const value=JSON.parse(storage.get(COLLECTION)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}}
function recordFinished(){
  if(game?.phase!=='finished'||!game.result)return;
  const id=packet?`room:${packet.code}`:`local:${localRunId||'legacy'}`;
  if(finishedRecorded===id)return;finishedRecorded=id;
  try{
    const prior=readArchive();if(prior.some(record=>record.id===id))return;
    const reports=game.history||[],rosters=game.teams.map(side=>({heroes:side.heroes.map(hero=>({championId:hero.championId,name:champ(hero)?.name||hero.championId,icon:champ(hero)?.icon}))}));
    const earned=reports.flatMap(r=>r.achievements||[]).filter(a=>a.team===team());
    const record={id,at:new Date().toISOString(),patch:db.meta.patch,team:team(),mode:packet?'好友对战':'单人指挥',result:game.result,rosters,reports,achievements:earned};
    storage.set(HISTORY,JSON.stringify([record,...prior].slice(0,10)));
    const collection=readCollection();for(const a of earned)if(a.id&&!collection[a.id])collection[a.id]={id:a.id,name:a.name,detail:a.detail,date:record.at};
    storage.set(COLLECTION,JSON.stringify(collection));
  }catch{/* A full or disabled browser store must never interrupt a match. */}
}
function localDate(value){
  if(typeof value!=='string'||!value.trim())return '日期未知';
  const parsed=new Date(value);if(!Number.isFinite(parsed.getTime()))return '日期未知';
  return `${parsed.getFullYear()}-${String(parsed.getMonth()+1).padStart(2,'0')}-${String(parsed.getDate()).padStart(2,'0')}`;
}
function resultName(record){return record.result?.winner==null?'平局':record.result.winner===record.team?'胜利':'失利';}
function personalHistory(compact=false){const records=readArchive(),collection=readCollection(),earned=ACHIEVEMENTS.filter(a=>collection[a.id]);return `<section class="personal-history ${compact?'panel':''}"><div class="section-caption"><div><span class="eyebrow">YOUR CHRONICLES</span><h2>本浏览器的征程</h2><p>保留最近 10 局，成就仅供收藏，不提供属性或数值加成。</p></div><span class="collection-count">${earned.length} / ${ACHIEVEMENTS.length} 成就</span></div><div class="archive-list">${records.slice(0,compact?3:10).map((record,index)=>`<button data-action="open-record" data-index="${index}" class="archive-row"><span class="archive-result ${resultName(record)==='胜利'?'won':resultName(record)==='失利'?'lost':''}">${resultName(record)}</span><span><b>${esc(record.mode)} · ${record.reports.length} 波</b><small>${esc(localDate(record.at))} · ${esc(record.patch)} · ${record.rosters?.[record.team]?.heroes?.map(h=>esc(h.name||h.championId)).join(' / ')||'战队记录'}</small></span><em>回看 ↗</em></button>`).join('')||'<p class="empty">完成第一局后，战历会保存在这里。无需登录。</p>'}</div>${compact&&records.length>3?button('archive','查看全部战历'):''}<details class="collection"><summary>我的成就收藏 <b>${earned.length}</b></summary><div>${ACHIEVEMENTS.map(a=>`<article class="${collection[a.id]?'collected':''}"><span>${collection[a.id]?'✦':'◇'}</span><div><b>${esc(a.name)}</b><small>${collection[a.id]?`${esc(localDate(collection[a.id].date))} 首次达成`:'尚未解锁'} · ${esc(a.detail)}</small></div></article>`).join('')}</div></details></section>`;}
function preparationRows(){if(!game||!['draft','augment','shop','plan'].includes(game.phase))return [];return getPreparation(game,team(),packet?.ownedHeroes||[0,1,2,3,4],db);}
function preparation(){const rows=preparationRows();if(!rows.length)return '';const complete=rows.filter(r=>r.ready).length;return `<section class="preparation-rail"><div><b>我的备战 ${complete}/${rows.length}</b><span>${complete===rows.length?'已完成本阶段配置，可继续调整':'点击缺项，直接定位英雄'}</span></div><div class="prep-heroes">${getPreparation(game,team(),[0,1,2,3,4],db).map(row=>`<button data-action="focus-missing" data-index="${row.index}" class="${!owned(row.index)?'ally':row.ready?'done':'pending'} ${row.index===ui.hero?'active':''}"><i>${!owned(row.index)?'友':row.ready?'✓':'!'}</i><span><b>${esc(champ(mine().heroes[row.index])?.name||`席位 ${row.index+1}`)}</b><small>${owned(row.index)?esc(row.label):'队友 · 查看'}</small></span></button>`).join('')}</div></section>`;}
function teamAdvice(){if(!game||!['draft','augment','shop','plan'].includes(game.phase))return '';const advice=getTeamAdvice(game,team(),db);return advice.length?`<details class="team-advice"><summary><span>战术参谋</span> ${esc(advice[0].title)} <small>${advice.length} 条建议</small></summary><div>${advice.slice(0,4).map(a=>`<article><b>${esc(a.title)}</b><p>${esc(a.text)}</p></article>`).join('')}</div></details>`:'';}
function heroGoal(){const goal=getHeroGoal(unit(),game,db);if(!goal)return '';return `<div class="hero-goal"><span>本英雄目标</span><b>${esc(goal.title)}</b><p>${esc(goal.text)}</p>${Number.isFinite(goal.target)&&goal.target>0?`<div><progress max="${Number(goal.target)}" value="${Math.min(goal.target,Math.max(0,goal.progress||0))}"></progress><small>${num(goal.progress)} / ${num(goal.target)}</small></div>`:''}</div>`;}
function effectSummary(effects={}){
  if(!isRecord(effects))effects={};
  const labels={attackPct:'全程伤害',defensePct:'防护',healPct:'回复',siegePct:'战后推塔伤害'};const list=[];
  for(const [key,label] of Object.entries(labels)){const value=effects[key];if(value)list.push(`${label} ${value>0?'+':''}${Math.round(value*1000)/10}%`);}
  if(effects.openingPct)list.push(`前 ${effects.openingSeconds||0} 秒伤害 ${effects.openingPct>0?'+':''}${Math.round(effects.openingPct*1000)/10}%`);
  if(effects.goldPerHero)list.push(`每英雄 ${effects.goldPerHero>0?'+':''}${effects.goldPerHero} 金币`);
  for(const [id,value] of Object.entries(effects.tacticBonuses||{}))if(value)list.push(`${TACTICS.find(t=>t.id===id)?.name||id} ${value>0?'+':''}${Math.round(value*1000)/10}%`);
  return list.join(' · ')||'无额外属性变化';
}
function shortfall(choice) {
  return mine().heroes.filter(h=>h.gold<choice.costPerHero)
    .map(h=>`${champ(h)?.name||`席位${h.index+1}`}差 ${num(choice.costPerHero-h.gold)} 金币`).join('、');
}
function eventBudget(){
  const event=game.encounter;
  if(!event?.choices?.length)return '';
  const price=Math.max(...event.choices.map(c=>c.costPerHero));
  return `<details class="event-budget"><summary>本波事件 · ${esc(event.title)} <span>每人留 ${num(price)} 金币可任选</span></summary>
    <p>在团战指挥阶段决定。五人各自付费，余额不能互借。</p>
    ${event.choices.map(c=>{
      const missing=shortfall(c);
      return `<div><b>${esc(c.name)} · ${num(c.costPerHero)} 金币</b>
        <span>${Math.round(c.successChance*100)}% 成功 · ${esc(effectSummary(c.effects))}</span>
        ${c.successChance<1?`<span>失手 · ${esc(effectSummary(c.failureEffects))}</span>`:''}
        ${missing?`<em>${esc(missing)}</em>`:''}</div>`;
    }).join('')}</details>`;
}
function formationPanel(){
  const indices=packet?.ownedHeroes||[0,1,2,3,4];
  const locked=mine().ready||packet?.members.find(m=>m.id===packet.seat)?.ready||ui.busy;
  return `<section class="formations"><div><h3>快速布阵</h3><small>只调整你指挥的 ${indices.length} 名英雄，随后可逐个微调</small></div>
    <div>${FORMATIONS.map(f=>{
      const orders=formationOrders(game,team(),indices,f.id,db);
      const current=orders.every(o=>{
        const hero=mine().heroes[o.heroIndex];
        return hero.tacticId===o.tacticId&&hero.targetId===o.targetId;
      });
      return button('formation',`<b>${f.name}</b><span>${esc(f.hint)}</span>`,`data-id="${f.id}" title="${esc(f.hint)}" aria-pressed="${current}" ${locked?'disabled':''}`,'formation');
    }).join('')}</div></section>`;
}
function orderSummary(stat,report,side,index,rosters){
  const tactic=TACTICS.find(t=>t.id===(stat.tacticId||report.tactics?.[side]?.[index]))?.name;
  const target=Number.isInteger(stat.targetId)?reportHero(report,1-side,stat.targetId,rosters).name:
    ({weakest:'残血',frontline:'前排',backline:'后排'})[stat.targetId];
  const names=(type,ids)=>Array.isArray(ids)?ids.map(id=>lookup(type,id)?.name).filter(Boolean).join('、'):'';
  const items=names('items',stat.itemIds),cards=names('augments',stat.augmentIds);
  const triggers=[['steelHits','叠钢'],['skyHits','焚天'],['controlHits','定身成长'],['oneHitCasts','单曲爆发'],['recasts','终极技重置'],['slimeHits','黏液'],['blobs','回收液团']]
    .filter(([key])=>stat[key]>0).map(([key,name])=>`${name} ${num(stat[key])} 次`).join(' · ');
  return [tactic&&`${tactic}${target?' · 优先'+target:''}`,items&&`装备 · ${items}`,cards&&`强化 · ${cards}`,triggers].filter(Boolean);
}
function battleLine(report,side,index,rosters) {
  const c=reportHero(report,side,index,rosters);
  const stat=report.heroStats?.[side]?.[index]||{};
  const dead=report.survivors?.[side]?!report.survivors[side].includes(index):Number(stat.remainingHp)<=0;
  const hp=Math.max(0,Math.min(100,(stat.remainingHp||0)/(stat.maxHp||1)*100));
  const summary=orderSummary(stat,report,side,index,rosters);
  return `<details class="battle-line"><summary class="combatant ${dead?'dead':''}">${icon(c.icon,c.name)}
    <span><b>${esc(c.name)} · ${num(stat.kills)} / ${num(stat.deaths??Number(dead))} / ${num(stat.assists)}</b>
    <small>${dead?'阵亡':'生还'} · 伤害 ${num(stat.damage)}${Number.isFinite(stat.taken)?` · 承伤 ${num(stat.taken)}`:''}</small></span>
    <div class="health-bar"><i style="width:${hp}%"></i></div></summary>
    ${summary.map(s=>`<p>${esc(s)}</p>`).join('')||'<p>旧战报未记录当时的构筑。</p>'}</details>`;
}
function encounterCard(){const encounter=game.encounter;if(!encounter?.choices?.length)return '';const ready=mine().ready||packet?.members?.find(m=>m.id===packet.seat)?.ready,canChoose=(!packet||packet.captain)&&!ready&&!ui.busy;return `<section class="encounter-card"><span class="eyebrow">本波事件 · 全队共同抉择</span><h3>${esc(encounter.title)}</h3><p>${esc(encounter.description)}</p><div class="encounter-options">${encounter.choices.map(choice=>{const affordable=mine().heroes.every(h=>h.gold>=choice.costPerHero),selected=mine().eventChoiceId===choice.id;return `<button data-action="event-choice" data-id="${esc(choice.id)}" class="event-option ${selected?'selected':''}" ${!canChoose||!affordable?'disabled':''} aria-pressed="${selected}"><span class="event-option-heading"><b>${esc(choice.name)}</b><i>${selected?'已选择':'选择'}</i></span><p>${esc(choice.description)}</p><span class="event-cost">每英雄 ${num(choice.costPerHero)} 金币 · ${Math.round(choice.successChance*100)}% 成功率</span><span class="event-effects"><strong>成功</strong>${esc(effectSummary(choice.effects))}</span>${choice.successChance<1?`<span class="event-effects risk"><strong>失手</strong>${esc(effectSummary(choice.failureEffects))}</span>`:''}${!affordable?`<em>${esc(shortfall(choice))}</em>`:''}</button>`;}).join('')}</div><small>${packet&&!packet.captain?'队长选择，全队共享结果。':ready?'本队已锁定本波计划。':'可反复调整选择；锁定团战时才扣款并判定。'} 默认选项保留资源。</small></section>`;}
function itemPreview(){if(!ui.previewItem||game?.phase!=='shop')return '';const preview=getItemPreview(unit(),game,db,ui.previewItem);if(!preview?.item)return '';const item=preview.item;return `<div class="modal-layer"><button class="modal-shade" data-action="close-modal" aria-label="关闭装备预览"></button><section class="detail-modal item-preview" role="dialog" aria-modal="true" aria-labelledby="item-preview-title" tabindex="-1"><div class="modal-heading"><div>${icon(item.icon,item.name,'large')}<span><small>装备预览 · ${esc(champ(unit())?.name)}</small><h2 id="item-preview-title">${esc(item.name)}</h2></span></div>${button('close-modal','×','aria-label="关闭预览"','quiet')}</div><p class="item-full-description">${esc(effect(item))}</p><div class="preview-cost"><span>实际合成价<b>${num(preview.cost)} <small>金币</small></b></span><span>当前持有<b>${num(unit().gold)} <small>金币</small></b></span><span>购买后余额<b class="${preview.cost>unit().gold?'negative':''}">${num(unit().gold-preview.cost)}</b></span></div><div class="preview-components"><b>将消耗已有组件</b><p>${preview.consumed?.length?preview.consumed.map(entry=>{const consumed=typeof entry==='object'?entry:lookup('items',entry);return `<span>${icon(consumed?.icon,consumed?.name)}${esc(consumed?.name||entry)}</span>`;}).join(''):'无需消耗已购组件'}</p></div><div class="preview-deltas"><b>当前英雄面板变化</b><div>${preview.deltas?.length?preview.deltas.map(delta=>`<span>${esc(delta.label)}<strong class="${delta.value<0?'negative':'positive'}">${delta.value>0?'+':''}${Math.round(delta.value*10)/10}</strong></span>`).join(''):'<p>基础面板没有变化，请参考装备效果与联动说明。</p>'}</div></div>${preview.notes?.length?`<div class="preview-notes">${preview.notes.map(note=>`<p>${esc(note)}</p>`).join('')}</div>`:''}${ui.error?`<p class="preview-warning" role="alert">${esc(ui.error)}</p>`:''}${!preview.canBuy?`<p class="preview-warning" role="status">${esc(preview.reason||'当前无法购买该装备')}</p>`:''}<div class="modal-actions">${button('close-modal','继续逛商店')}${button('confirm-buy',`确认购买 · ${num(preview.cost)} 金币`,!preview.canBuy||!editable()?'disabled':'','button primary')}</div></section></div>`;}
function replayModal(){if(!ui.replay)return '';const entry=ui.replay,report=entry.reports.find(r=>r.round===entry.round)||entry.reports[0];return `<div class="modal-layer"><button class="modal-shade" data-action="close-modal" aria-label="关闭战报回放"></button><section class="detail-modal replay-modal" role="dialog" aria-modal="true" aria-labelledby="replay-title" tabindex="-1"><div class="modal-heading"><div><span><small>只读回放 · 不改变当前对局</small><h2 id="replay-title">${esc(entry.title||'本局七波征程')}</h2></span></div>${button('close-modal','×','aria-label="关闭回放"','quiet')}</div><div class="replay-tabs">${entry.reports.length===7?button('replay-tab','总览',`data-round="0" aria-pressed="${!entry.round}"`,`filter-chip ${!entry.round?'active':''}`):''}${entry.reports.map(r=>button('replay-tab',`第 ${r.round} 波`, `data-round="${r.round}" aria-pressed="${r.round===entry.round}"`,`filter-chip ${r.round===entry.round?'active':''}`)).join('')}</div>${!entry.round?recapView(entry.reports,entry.team,entry.rosters,true):battleReport(false,report,entry.team,entry.rosters)}</section></div>`;}
function archiveModal(){return ui.showArchive?`<div class="modal-layer"><button class="modal-shade" data-action="close-modal" aria-label="关闭个人战历"></button><section class="detail-modal archive-modal" role="dialog" aria-modal="true" aria-labelledby="archive-title" tabindex="-1"><div class="modal-heading"><h2 id="archive-title">个人战历与收藏</h2>${button('close-modal','×','aria-label="关闭战历"','quiet')}</div>${personalHistory()}</section></div>`:'';}
function setReplay(reports,perspective,rosters,round,title){ui.previewItem=null;ui.showArchive=false;ui.replay={reports,team:perspective,rosters,round,title};ui.focusAfterRender='modal';}
function reportText(){const result=game.result||{},lines=[`海斗战记 · ${db.meta.patch}`,result.winner==null?'最终结果：平局':result.winner===team()?'最终结果：胜利':'最终结果：失利',`我方阵容：${mine().heroes.map(h=>champ(h)?.name||h.championId).join('、')}`,`团战积分 ${mine().score}:${enemy().score} · 基地耐久 ${mine().baseHp}:${enemy().baseHp}`,result.reason||''];const recap=getMatchRecap(game.history,team(),game.teams,db);
  lines.push(recap.summary,'',...recap.turningPoints.map(p=>`第 ${p.round} 波 · ${p.title}。${p.text}`),'','我方表现（击杀 / 阵亡 / 助攻）',...recap.leaders.map(h=>`${h.name} ${h.kills}/${h.deaths}/${h.assists} · 伤害 ${num(h.damage)}（${h.damageShare}%）`));
  for(const report of game.history||[]){lines.push('',`第 ${report.round} 波 / Lv.${report.level}：${report.labels?.[team()]||'战报'}（我方阵亡 ${report.deaths?.[team()]}，敌方阵亡 ${report.deaths?.[1-team()]}）`);if(report.narrative?.turningPoint)lines.push(narrativeText(report.narrative.turningPoint));for(const choice of report.encounterResults||[])lines.push(`${choice.team===team()?'我方':'敌方'} · ${choice.choiceName} · ${choice.success?'成功':'失手'} · ${effectSummary(choice.effects)}`);for(const o of report.objectives||[])lines.push(`${o.team===team()?'我方':'敌方'} · ${o.name} · ${objectiveDetail(o)}`);for(const a of report.achievements||[])if(a.team===team())lines.push(`成就：${a.name} · ${a.detail||''}`);for(const [i,stat] of (report.heroStats?.[team()]||[]).entries())lines.push(`${reportHero(report,team(),i).name} · ${orderSummary(stat,report,team(),i,game.teams).join(' / ')}`);}lines.push('','本站策略模拟战报，非官方对局数据。');return lines.join('\n');}
async function copyPlainText(text){if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return;}const area=document.createElement('textarea');area.value=text;area.style.position='fixed';area.style.opacity='0';document.body.append(area);area.select();let copied;try{copied=document.execCommand('copy');}finally{area.remove();}if(!copied)throw new Error('此浏览器无法自动复制，请使用下载战报。');}
function downloadReport(){const url=URL.createObjectURL(new Blob([reportText()],{type:'text/plain;charset=utf-8'}));const anchor=document.createElement('a');anchor.href=url;anchor.download='海斗战记-七波战报.txt';document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}

function validSave(saved){
  try{
    const state=saved?.game;
    if((saved?.patch!==db?.meta?.patch&&!db.meta.compatibleSavePatches?.includes(saved?.patch))||!isRecord(state)||state.version!==2||state.mode!=='squad'||!Object.hasOwn(phases,state.phase)||!Number.isInteger(state.round)||state.round<1||state.round>7||!Number.isFinite(state.level)||!Number.isInteger(state.rng)||!Array.isArray(state.history)||state.teams?.length!==2)return false;
    if(state.phase==='finished'&&!isRecord(state.result))return false;
    if(['aftermath','report'].includes(state.phase)&&!state.roundReport)return false;
    return state.teams.every(side=>isRecord(side)&&Number.isFinite(side.momentum)&&Number.isFinite(side.score)&&Number.isFinite(side.baseHp)&&Array.isArray(side.heroes)&&side.heroes.length===5&&side.heroes.every(h=>isRecord(h)&&(h.championId?lookup('champions',h.championId):state.phase==='draft')&&Number.isFinite(h.gold)&&h.gold>=0&&isRecord(h.growth)&&Array.isArray(h.achievements)&&Array.isArray(h.heroOffers)&&h.heroOffers.every(id=>lookup('champions',id))&&Array.isArray(h.augmentOffers)&&h.augmentOffers.every(id=>lookup('augments',id))&&Array.isArray(h.itemIds)&&h.itemIds.every(id=>lookup('items',id))&&Array.isArray(h.augmentIds)&&h.augmentIds.every(id=>lookup('augments',id))))&&state.history.every(report=>safeReport(report))&&(!state.roundReport||safeReport(state.roundReport));
  }catch{return false;}
}
function dataAndAchievements(){return `<details class="rules"><summary>版本资料与隐藏成就 <span>＋</span></summary><div class="data-note"><p>当前目录 <b>${esc(db.meta.patch)}</b> · ${esc(db.meta.checkedAt||'')} 核验 · ${db.champions.length} 名英雄 / ${db.items.length} 件物品（${db.items.filter(isPurchasableSquadItem).length} 件可购买） / ${db.augments.filter(card=>card.offerStages?.length!==0).length} 种可抽取强化，其中 ${db.augments.filter(card=>card.offerStages?.length!==0 && isModeledAugment(card.id)).length} 种单独建模，其余显示简化效果。</p><p>${esc(db.meta.dataCoverage?.growth||'成长由本局团战累计。')} ${esc(db.meta.dataCoverage?.limits||'部分技能和触发链采用简化模型。')}</p>${db.meta.sources?.patchNotes?`<a href="${esc(db.meta.sources.patchNotes)}" target="_blank" rel="noopener">官方版本说明 ↗</a>`:''}</div><div class="achievement-catalog">${ACHIEVEMENTS.map(a=>`<article><span>✧</span><div><h4>${esc(a.name)}</h4><p>${a.heroes.filter(id=>lookup('champions',id)).map(id=>esc(lookup('champions',id).name)).join(' / ')}<br>${a.augments.map(id=>esc(lookup('augments',id)?.name||id)).join(' ＋ ')}${a.items?.length?' ＋ '+a.items.map(id=>esc(lookup('items',id)?.name||id)).join(' / '):''}</p><small>${esc(a.detail)}<br>组合达成后，每波 ${Math.round(a.probability*100)}% 概率触发 · 每英雄每局一次 · 本站模拟概率</small><a href="${esc(a.source)}" target="_blank" rel="noopener">机制参考 ↗</a></div></article>`).join('')}</div></details>`;}
function reportDetails(report,perspective=team(),rosters=game?.teams){return `<div class="report-details">${report.income?.[perspective]?`<details><summary>本波经济明细 <span>五名英雄独立结算</span></summary><div class="income-table"><table><thead><tr><th>英雄</th><th>基础</th><th>胜利</th><th>击杀 / 助攻</th><th>赏金 / 追赶</th><th>合计</th></tr></thead><tbody>${report.income[perspective].map((row,i)=>`<tr><td>${esc(reportHero(report,perspective,i,rosters).name)}</td><td>${num(row.base)}</td><td>${num(row.victory)}</td><td>${num(row.kills+row.assists)}</td><td>${num(row.shutdown+row.comeback)}</td><td>${num(row.total)}</td></tr>`).join('')}</tbody></table></div></details>`:''}${report.objectives?.length?`<details><summary>战后行动与下一波变化</summary><div class="effect-log">${report.objectives.map(o=>`<p><b>${o.team===perspective?'我方':'敌方'} · ${esc(o.name)}</b><span>${esc(objectiveDetail(o))}</span></p>`).join('')}</div></details>`:''}${report.growthEvents?.length?`<details><summary>永久成长与装备进化 <span>${report.growthEvents.length} 次变化</span></summary><div class="effect-log">${report.growthEvents.map(e=>`<p><b>${e.team===perspective?'我方':'敌方'} · ${esc(reportHero(report,e.team,e.heroIndex,rosters).name)}</b><span>${esc(e.text)}</span></p>`).join('')}</div></details>`:''}</div>`;}

function header(){return `<header class="site-header"><a class="brand" href="${base.href}" ${game?'data-action="leave"':''}><span class="ice-crest">${symbol('crest')}</span><span><b>海斗战记</b><small>MAYHEM CHRONICLES</small></span></a><nav>${!game?button('rules','玩法说明','','quiet'):''}<span class="version">${esc(db?.meta?.patch||'…')} <i></i></span>${button('archive','个人战历','','quiet')}<a href="${new URL('classic.html',base).href}">经典模式</a>${game?button('leave','大厅','','quiet'):''}</nav></header>`;}
function rules(){return `<details class="rules" id="guide" ${ui.showRules?'open':''}><summary>开局前，了解这场七波对决 <span>＋</span></summary><div class="rules-body"><p><b>五名英雄，五份构筑。</b>随机候选选英雄；每次强化三选一，可刷新一次。逐个英雄买装备、选集火目标和战术，也可用快速配置完成当前英雄的备战。</p><p><b>等级 3 / 5 / 7 / 11 / 15 / 18 / 18。</b>每波都有不同的战场事件。锁定后按阵亡人数决定团战胜负，战后全队共享一个行动。终局先比较基地耐久，再比较积分，最后比较累计阵亡。</p><p><b>一人指挥，或各司其职。</b>每队最多 5 名真人。独自掌控全队，好友加入后分担英雄；双方隐藏的选择在战报中揭晓。</p><p><b>本站是策略模拟。</b>装备和海克斯目录来自版本数据，伤害、克制、概率彩蛋为本站建模；不能等同真实客户端的胜率或官方数值。</p></div></details>`;}
function localSave(){
  try {const value=JSON.parse(storage.get(SAVE)||'null');return validSave(value)?value:null;}catch{return null;}
}
function symbol(name){
  const paths={
    arrow:'M4 12h16m-6-6 6 6-6 6',
    team:'M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m6.5-9a4 4 0 1 0 0-8 4 4 0 1 0 0 8M16 4a4 4 0 0 1 0 7m2 3a4 4 0 0 1 3 4v2',
    gem:'m12 2 8.5 5v10L12 22l-8.5-5V7zM12 6l4 6-4 6-4-6z',
    crown:'m3 6 5 5 4-8 4 8 5-5-2 11H5zM6 21h12',
    sword:'M5 19 9 15m-4-3 7 7M8 14 18 4l3-1-1 5-10 9M3 21l1-1',
    crest:'m12 1 9 5-1 10-8 7-8-7L3 6zM12 6l4 6-4 6-4-6zM3 6l5 6m13-6-5 6'
  };
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
}
function journey(){
  const notes=[
    ['初次交锋','从随机候选中选出五名英雄，再为每人挑选第一枚强化。每次三选一可以刷新一次。'],
    ['强化进阶','第二次强化。根据首战的击倒顺序，选择保护核心、绕后切入或集中火力。'],
    ['装备成型','本波没有新强化。用胜利和助攻获得的金币合成核心装备，或为下一波留钱。'],
    ['中场变阵','第三次强化。检查心之钢和永久成长进度，决定继续叠层还是补足即时伤害。'],
    ['争夺推进','留意双方基地耐久。推塔能换取推进和塔钱，回防可以减轻对手的推进。'],
    ['偷塔时机','第四次强化，首次开放绕后偷塔。让选择牵制的英雄存活，能提高偷塔成功率。'],
    ['最终决战','决战后只剩推进、回防或偷塔。先比基地耐久，再比团战积分，最后看谁累计阵亡更少。']
  ];
  const chapter=ui.chapter||1;
  return `<section class="journey panel"><div class="journey-head"><h2>七波战局</h2><small>选择波次查看规则</small></div>
    <div class="route-grid">${LEVELS.map((level,i)=>`<button class="route-node ${chapter===i+1?'active':''}" data-action="chapter" data-index="${i+1}" aria-pressed="${chapter===i+1}" aria-label="第 ${i+1} 波 ${notes[i][0]}"><span>${symbol([0,1,3,5].includes(i)?'gem':i===6?'crown':'sword')}</span><b>Lv.${level}</b><small>${notes[i][0]}</small></button>`).join('')}</div>
    <div class="chapter-info" aria-live="polite"><strong>第 ${chapter} 波</strong><span>${notes[chapter-1][1]}</span></div></section>`;
}
function home(){
  const saved=localSave(),resume=saved&&saved.game.phase!=='finished',recent=storage.get(LAST_ROOM);
  return `<main class="home"><section class="hero-banner"><div class="banner-copy">
    <span class="eyebrow"><i></i> 战队指挥 &nbsp; / &nbsp; 5 V 5</span>
    <h1>七波团战，<br><em>一座冰桥。</em></h1>
    <p>指挥五名英雄，选择海克斯与装备。<br>守住基地，在最后一波扭转战局。</p>
    <div class="banner-actions">${resume?button('resume',`继续第 ${saved.game.round} 波 ${symbol('arrow')}`,'','button primary'):button('solo',`开始单人指挥 ${symbol('arrow')}`,'','button primary')}<a class="button secondary" href="${onPages?serverUrl+'#party':'#party'}">好友联机 ${symbol('team')}</a></div>
    ${resume?`<div class="resume-detail"><span>存档 · ${esc(phases[saved.game.phase])}</span>${button('new-run','重新开局','','quiet')}</div>`:''}
    </div></section>
    ${!onPages?`<section class="panel play-card" id="party"><div class="room-title"><h2>组队或对战</h2>${recent&&storage.get(tokenKey(recent))?button('recent-room',`重连房间 ${esc(recent)} ↗`):''}</div><p>2 至 10 人联机，每队最多 5 人。人数不足时，每人可以指挥多位英雄。</p>
      <div class="party-layout"><div><label>你的名字<input data-field="name" maxlength="20" value="${esc(ui.name)}" placeholder="深渊指挥官" autocomplete="nickname"></label><div class="room-form">${button('create','创建房间','','button primary')}<span>创建后可复制邀请链接</span></div></div>
      <div class="join-form"><label>房间码<input data-field="code" value="${esc(ui.code)}" maxlength="7" placeholder="7 位房间码" autocapitalize="characters"></label><label>加入阵营<select data-field="joinTeam"><option value="1" ${ui.joinTeam==='1'?'selected':''}>红方 · 与房主对战</option><option value="0" ${ui.joinTeam==='0'?'selected':''}>蓝方 · 与房主组队</option></select></label>${button('join','加入房间')}</div></div></section>`:''}
    ${journey()}${personalHistory(true)}${rules()}${dataAndAchievements()}</main>`;
}
function lobby(){return `<main class="lobby"><div class="section-heading"><div><span class="eyebrow">CUSTOM ROOM / ${esc(packet.code)}</span><h1>集结你的队伍</h1><p>一位玩家可以指挥多个英雄，最多 5 对 5 真人。开战前可接管队友的空余英雄席位。</p></div>${button('copy','复制邀请链接','','button primary')}</div><div class="share-link"><span>房间码 <b>${esc(packet.code)}</b></span><input readonly value="${esc(currentLink(packet.code))}" aria-label="邀请链接"></div><div class="lobby-teams">${game.teams.map((squad,t)=>`<section class="panel lobby-team team-${t}"><div class="lobby-team-title"><h2>${t===0?'蓝方':'红方'}阵营</h2><span>${packet.members.filter(m=>m.team===t).length} / 5 人</span></div>${squad.heroes.map((hero,index)=>{const owner=packet.members.find(m=>m.team===t&&m.heroIndices?.includes(index));return `<div class="lobby-slot"><span class="slot-no">0${index+1}</span><div><b>${owner?esc(owner.name):'等待指挥官'}</b><small>${owner?.away?'托管中':owner?.id===packet.seat?'由你指挥':owner?(t===team()?'队友指挥':'对手指挥'):'开战后由 AI 接管'}</small></div>${t===team()&&!owned(index)&&owner?.heroIndices?.length>1?button('claim','接管',`data-index="${index}"`,'button small secondary'):t===team()&&owned(index)?'<span class="tag">你的席位</span>':''}</div>`;}).join('')}</section>`).join('')}</div><div class="command-bar"><div><strong>${packet.host?'由你发起对局':'等待房主发起对局'}</strong><span>开始后锁定队伍及分工，刷新页面可以返回。</span></div>${packet.host?`${button('start-room','双方入场，开始对决',packet.members.some(m=>m.team===1)?'':'disabled','button primary')}${button('start-ai','立即开始 · 空队 AI 补位')}`:'<span class="tag">等待开战</span>'}</div></main>`;}
function timeline(){return `<div class="wave-track" aria-label="七波团战进度">${LEVELS.map((level,index)=>{const available=(game.history||[]).some(r=>r.round===index+1),tag=available?'button':'div';return `<${tag} ${available?`data-action="replay-wave" data-round="${index+1}" title="回看第 ${index+1} 波战报"`:''} class="${index+1===game.round?'active':index+1<game.round?'complete':''}"><span>${index+1<game.round?'✓':String(index+1).padStart(2,'0')}</span><b>Lv.${level}</b><small>${available?'回看战报':index===6?'最终决战':index===0?'首次交锋':index===5?'满级对决':`第 ${index+1} 波`}</small></${tag}>`;}).join('')}</div>`;}
function scoreboard(){return `<section class="scoreboard"><div class="score-side blue"><span>我方战队</span><strong>${num(mine().score)}<small>积分</small></strong><div><small>基地 ${num(mine().baseHp)}%</small><meter min="0" max="100" value="${mine().baseHp}"></meter></div></div><div class="score-center"><span>第 ${num(game.round)} / 7 波</span><b>${game.phase==='finished'?'对局结束':phases[game.phase]||game.phase}</b><small>${packet?`房间 ${esc(packet.code)} · ${packet.team===0?'蓝':'红'}方${packet.captain?'队长':'队员'}`:'单人指挥 · 蓝方对阵 AI'}</small></div><div class="score-side red"><div><small>基地 ${num(enemy().baseHp)}%</small><meter min="0" max="100" value="${enemy().baseHp}"></meter></div><strong>${num(enemy().score)}<small>积分</small></strong><span>敌方战队</span></div></section>${timeline()}`;}
function readiness(hero){if(game.phase==='draft')return hero.championId?'已选英雄':'等待选人';if(game.phase==='augment')return hero.augmentPicked?'已选强化':'待选强化';if(game.phase==='shop')return `${hero.itemIds?.length||0}/6 件装备`;if(game.phase==='plan')return TACTICS.find(t=>t.id===hero.tacticId)?.name||'待定战术';return '准备就绪';}
function roster(){return `<aside class="roster panel"><div class="panel-label"><h2>我的战队</h2><span>5 个独立构筑</span></div><div class="roster-list">${mine().heroes.map((hero,index)=>{const c=champ(hero),owner=packet?.members.find(m=>m.team===team()&&m.heroIndices?.includes(index));return `<button class="roster-card ${index===ui.hero?'selected':''}" data-action="focus" data-index="${index}" aria-pressed="${index===ui.hero}"><span class="roster-number">0${index+1}</span>${icon(c?.icon,c?.name||'随机英雄')}<span class="roster-info"><strong>${esc(c?.name||'随机英雄席位')}</strong><small>${esc(readiness(hero))}</small><em>${num(hero.gold)} 金币 ${owner&&owner.id!==packet.seat?`· ${esc(owner.name)}`:''}</em></span>${owned(index)?'<i class="owned-dot"></i>':''}</button>`;}).join('')}</div><div class="roster-footer"><span>战队士气 <b>${Number(mine().momentum.toFixed(2))}</b></span><small>每位英雄拥有独立金币与装备栏</small></div></aside>`;}
function heroSummary(){const h=unit(),c=champ(h);let panel;try{panel=getHeroPanel(h,game,db);}catch{}const stats=panel?.stats||{};return `<section class="hero-summary" id="hero-config" tabindex="-1"><div class="hero-identity">${icon(c?.icon,c?.name,'large')}<div><span class="eyebrow">${owned(ui.hero)?'由你指挥':'队友席位'} · LV.${num(game.level)}</span><h2>${esc(c?.name||`英雄席位 ${ui.hero+1}`)}</h2><p>${esc(c?.title||'从随机候选中选择你的英雄')} ${c?`· ${c.tags.map(role).join(' / ')}`:''}</p></div><span class="gold-balance"><small>可用金币</small><b>${num(h.gold)}</b></span></div>${c?`<div class="stat-strip">${[['hp','生命'],['ad','攻击'],['ap','法强'],['armor','护甲'],['mr','魔抗'],['haste','急速']].map(([k,v])=>`<span>${v}<b>${num(stats[k])}</b></span>`).join('')}</div><div class="model-coverage">精细机制 ${panel?.modeledAugments||0}/${h.augmentIds.length} · 其余为简化效果 · 成长按本局累计${panel?.notes?.length?`<details><summary>构筑说明</summary>${panel.notes.map(note=>`<p>${esc(note)}</p>`).join('')}</details>`:''}</div>`:''}${panel?.synergies?.length?`<div class="active-links">${panel.synergies.map(s=>`<span>✦ ${esc(s.title)}</span>`).join('')}</div>`:''}${heroGoal()}</section>`;}
function buildInventory(){const h=unit();return `<div class="build-inventory"><div class="inventory-heading"><b>装备 ${h.itemIds.length}/6</b><small>${game.phase==='shop'?'点击 × 出售 · 合成会消耗已有组件':'随等级与金币继续成长'}</small></div><div class="equipment-slots">${Array.from({length:6},(_,index)=>{const item=lookup('items',h.itemIds[index]);return `<div class="equipment-slot ${item?'filled':''}" ${item?`title="${esc(item.name)}：${esc(effect(item))}"`:''}>${item?`${icon(item.icon,item.name)}<span>${esc(item.name)}</span>${game.phase==='shop'&&editable()?`<button data-action="sell" data-id="${esc(item.id)}" aria-label="出售${esc(item.name)}">×</button>`:''}`:'<span>＋</span>'}</div>`;}).join('')}</div><div class="augment-tags">${h.augmentIds.map(id=>{const a=lookup('augments',id);return `<span class="augment-tag ${esc(a?.rarity)}" title="${esc(effect(a))}">✦ ${esc(a?.name||id)}</span>`;}).join('')||'<small>强化会在对应波次开启随机三选一</small>'}</div></div>`;}
function draft(){const h=unit();return `<div class="section-caption"><div><h3>两张随机卡，选择一位英雄</h3><p>为这个席位选择英雄。先考虑全队的前排、伤害与保护能力。</p></div>${button('reroll-hero',`↻ 刷新 ${h.heroRerollsRemaining||0}/1`,!editable()||!h.heroRerollsRemaining||h.championId?'disabled':'')}</div><div class="hero-offers">${(h.heroOffers||[]).map(id=>{const c=lookup('champions',id);return `<button class="hero-offer ${h.championId===id?'chosen':''}" data-action="pick-hero" data-id="${esc(id)}" ${!editable()?'disabled':''} style="--champion:url('${esc(c?.splash)}')"><span class="role-tag">${c?.tags.map(role).join(' / ')||''}</span><span class="hero-offer-title"><small>${esc(c?.title)}</small><strong>${esc(c?.name)}</strong><em>${h.championId===id?'已选择 ✓':'选择英雄 ↗'}</em></span></button>`;}).join('')||'<p class="empty">本席位已锁定英雄，切换其他席位继续配置。</p>'}</div>`;}
function augmentInsight(h,id){
  const item=lookup('items',UPGRADE_ITEMS[id]);
  if(item)return upgradeActive(h,id)?'已持有可联动的装备':`搭配${item.name} · ${num(item.shopCost??item.gold)} 金币`;
  const achievement=ACHIEVEMENTS.find(a=>a.heroes.includes(h.championId)&&a.augments.includes(id));
  if(achievement)return `英雄彩蛋 · ${achievement.name}`;
  if(id==='phenomenal_evil'&&game.round===2)return '本次选择可额外获得 40 法强';
  if(id==='soul_eater'&&game.round===2)return '本次选择可额外获得 300 生命';
  if(id==='one_hit_wonder'&&h.augmentIds.some(a=>a.startsWith('bread_and_')))return '能利用已有的专属技能急速';
  if(id==='eureka'&&h.augmentIds.includes('slap_around'))return '成长法强还能继续转化为急速';
  if(id==='rise'&&h.augmentIds.includes('back_to_basics'))return '已禁用终极技能，无法触发重置';
  return '';
}
function combatHint(hero, card) {
  const bonus = simpleCombatBonus(hero, card);
  if (bonus) {
    const label = {attack:'伤害系数',defense:'防御系数',sustain:'伤害回复比例'}[bonus.stat];
    return '本局' + (bonus.active ? ' · ' : '联动装备生效后 · ') + label + ' +' + bonus.percent + '%';
  }
  return card?.id?.startsWith('bread_and_') ? '本局 · 急速转为单曲红人的技能增伤' : '';
}
function augmentDraft(){const h=unit();return `<div class="section-caption"><div><h3>${rarity(game.offerRarity)}海克斯 · 三选一</h3><p>每名英雄独立抽取，优先寻找与技能、装备吻合的强化。部分强化采用简化战斗效果。</p></div>${button('reroll-augment',`↻ 刷新 ${h.augmentRerollsRemaining||0}/1`,!editable()||!h.augmentRerollsRemaining||h.augmentPicked?'disabled':'')}</div><div class="augment-offers">${(h.augmentPicked?[]:h.augmentOffers||[]).map(id=>{const a=lookup('augments',id),tip=[combatHint(h,a),augmentInsight(h,id)].filter(Boolean).join(' · ');return `<button class="augment-offer ${esc(a?.rarity)}" data-action="pick-augment" data-id="${esc(id)}" ${!editable()?'disabled':''}><small>${rarity(a?.rarity)}强化 · ${isModeledAugment(id)?'已建模机制':'简化效果'}</small>${icon(a?.icon,a?.name,'augment-icon')}<h4>${esc(a?.name)}</h4><p>${isModeledAugment(id)?'':'原效果参考 · '}${esc(effect(a))}</p>${tip?`<strong class="insight">${esc(tip)}</strong>`:''}<em>选择强化 ↗</em></button>`;}).join('')||'<div class="selection-complete"><span>✦</span><h3>本英雄强化已选定</h3><p>切换到其他待选席位，全部选好后锁定强化。</p></div>'}</div>`;}
function linkedItem(item){return unit().augmentIds.some(id=>upgradeActive({itemIds:[item.id]},id));}
function recommended(item){if(linkedItem(item))return true;const tags=champ(unit())?.tags||[];if(tags.includes('Mage'))return item.tags?.some(t=>['SpellDamage','Mana','MagicPenetration'].includes(t));if(tags.includes('Marksman'))return item.tags?.some(t=>['CriticalStrike','AttackSpeed','Damage'].includes(t));if(tags.includes('Support'))return item.tags?.some(t=>['HealAndShieldPower','ManaRegen','Health'].includes(t));if(tags.includes('Tank'))return item.tags?.some(t=>['Health','Armor','SpellBlock'].includes(t));return item.tags?.some(t=>['Damage','Health','AttackSpeed'].includes(t));}
function shop(){const rows=db.items.filter(isPurchasableSquadItem).sort((a,b)=>Number(linkedItem(b))-Number(linkedItem(a))).filter(item=>(ui.filter==='recommended'&&ui.search.trim())||ui.filter==='all'||ui.filter==='recommended'&&recommended(item)||item.category===ui.filter).filter(item=>!ui.search||`${item.name} ${item.description}`.toLowerCase().includes(ui.search.toLowerCase()));return `<div class="section-caption"><div><h3>为这一波添置装备</h3><p>自动出装优先合成，保留手选成装和成长装备。药水、合剂等消耗品不参与模拟。</p></div>${button('auto-hero','✦ 快速配置',!editable()?'disabled':'')}</div>${eventBudget()}<div class="shop-toolbar"><input type="search" data-field="search" value="${esc(ui.search)}" placeholder="搜索装备或效果…" aria-label="搜索装备"><div class="filter-tabs">${[['recommended','适合英雄'],['all','全部'],['legendary','成装'],['component','组件'],['boots','鞋子'],['starter','出门装']].map(([id,name])=>button('filter',name,`data-id="${id}" aria-pressed="${ui.filter===id}"`,`filter-chip ${ui.filter===id?'active':''}`)).join('')}</div></div><div class="shop-results"><span>${rows.length} 件装备</span><small>点击预览属性与合成价，再确认购买</small></div><div class="shop-grid">${rows.map(item=>`<button class="shop-item" data-action="preview-item" data-id="${esc(item.id)}" ${!editable()?'disabled':''} title="${esc(effect(item))}">${icon(item.icon,item.name)}<span><b>${esc(item.name)}${linkedItem(item)?'<i class="insight"> ✦ 强化联动</i>':''}</b><small>${esc(effect(item).slice(0,88))}</small><em>${num(item.shopCost??item.gold)} 金币 <i>查看</i></em></span></button>`).join('')||'<p class="empty">没有找到相关装备，试试其他关键词。</p>'}</div>`;}
function tactics(){const h=unit();return `<div class="section-caption"><div><h3>团战如何打开局面</h3><p>每名英雄独立执行战术。前排开团、核心输出与辅助保护可以相互配合。</p></div></div><div class="tactic-grid">${TACTICS.map(t=>`<button class="choice-card ${h.tacticId===t.id?'selected':''}" data-action="tactic" data-id="${esc(t.id)}" ${!editable()?'disabled':''}><span class="choice-dot"></span><b>${esc(t.name)}</b><p>${esc(t.description)}</p></button>`).join('')}</div><h3 class="target-heading">这名英雄优先攻击谁？</h3><div class="target-presets">${[['frontline','先处理前排'],['backline','优先后排'],['weakest','收割残血']].map(([id,name])=>button('target',name,`data-id="${id}" ${!editable()?'disabled':''}`,`filter-chip ${h.targetId===id?'active':''}`)).join('')}</div><div class="target-list">${enemy().heroes.map((hero,index)=>{const c=champ(hero),mod=c?counterModifier(champ(h),c):null;return `<button class="target-card ${h.targetId===index?'selected':''}" data-action="target" data-id="${index}" ${!editable()?'disabled':''}>${icon(c?.icon,c?.name)}<span><b>${esc(c?.name||`敌方英雄 ${index+1}`)}</b><small>${c?.tags.map(role).join(' / ')||'对手尚未公开'}</small>${mod?.reasons.length?`<small class="insight">${esc(mod.reasons.join(' · '))}</small>`:''}</span></button>`;}).join('')}</div>`;}
function outcomeHint(id,order){
  if(!order.available)return order.reason;
  const percent=x=>Math.round(x*100)+'%';
  const gain=order.gold?`每人 +${num(order.gold)} 金币`:'';
  const morale=order.momentumDelta>0?`士气 +${Number(order.momentumDelta.toFixed(2))}`:'';
  if(id==='push_tower'){
    const underDefense=order.defendedGold?`，每人 +${num(order.defendedGold)} 金币`:'';
    return `推进 ${order.damage} 点${gain?'，'+gain:''}。敌方回防时推进 ${order.defendedDamage} 点${underDefense}。`;
  }
  if(id==='backdoor'){
    const cost=order.failMomentumDelta?`，士气 ${Number(order.failMomentumDelta.toFixed(2))}`:'';
    return `成功率 ${percent(order.chance)}，敌方回防时为 ${percent(order.defendedChance)}。成功推进 ${order.damage} 点${gain?'，'+gain:''}。失败无收益${cost}。`;
  }
  if(id==='defend_tower'){
    const push=previewObjective(game,1-team(),'push_tower'),steal=previewObjective(game,1-team(),'backdoor');
    const lines=[push.available?`若对手推塔，承受 ${push.defendedDamage} 点伤害（原 ${push.damage} 点）`:'对手当前无法推塔',steal.available?`对手偷塔成功率降至 ${percent(steal.defendedChance)}`:'',gain,morale];
    return lines.filter(Boolean).join('。')+'。';
  }
  return [gain,morale,id==='take_camps'?'士气提高下波攻防':'阵亡英雄也可获得'].filter(Boolean).join('，')+'。';
}
function aftermath(){
  const r=game.roundReport, gap=mine().baseHp-enemy().baseHp, final=game.round===7;
  const locked=ui.busy||mine().ready||packet?.members?.find(m=>m.id===packet.seat)?.ready||(packet&&!packet.captain);
  const headline=`${r.labels[team()]} · 我方 ${r.survivors[team()].length} 人生还，敌方 ${r.survivors[1-team()].length} 人生还`;
  const margin=gap===0?'双方基地耐久持平':`我方基地耐久${gap>0?'领先':'落后'} ${Math.abs(gap)} 点`;
  const choices=OBJECTIVES.filter(o=>!(o.id==='backdoor'&&game.round<6)&&!(final&&['farm_wave','take_camps'].includes(o.id)));
  return `<section class="decisions"><div class="situation"><span class="eyebrow">${esc(headline)}</span>
    <h2>${final?'最后一次战后决策':'战后行动'}</h2>
    <p>${margin}。${final?'先比基地耐久，再比团战积分，最后比累计阵亡。':'双方同时决策，前六波基地最低保留 5 点耐久。'}${packet&&!packet.captain?'本队由队长选择。':''}</p></div>
    <div class="objective-grid">${choices.map(o=>{
      const order=previewObjective(game,team(),o.id), selected=mine().objectiveId===o.id;
      return `<button class="choice-card ${selected?'selected':''}" data-action="objective" data-id="${o.id}" aria-pressed="${selected}" ${locked||!order.available?'disabled':''}><span class="choice-dot"></span><b>${o.name}</b><p>${esc(outcomeHint(o.id,order))}</p></button>`;
    }).join('')}</div></section>${battleReport(true)}`;
}
function objectiveDetail(o){
  const parts=[o.reason||(o.success?'执行成功':'行动失败')];
  if(o.id==='backdoor'&&Number.isFinite(o.chance))parts.push(`成功率 ${Math.round(o.chance*100)}%`);
  if(o.damage)parts.push(`推进 ${num(o.damage)} 点`);
  if(o.preventedDamage)parts.push(`回防减免 ${num(o.preventedDamage)} 点`);
  if(o.gold)parts.push(`每人 +${num(o.gold)} 金币`);
  if(Number.isFinite(o.momentumDelta)&&o.momentumDelta)parts.push(`士气 ${o.momentumDelta>0?'+':''}${Number(o.momentumDelta.toFixed(2))}`);
  return parts.join(' · ');
}
function reportHero(report,side,index,rosters=game?.teams){
  const stat=report.heroStats?.[side]?.[index]||{},fallback=rosters?.[side]?.heroes?.[index]||{};
  const c=lookup('champions',stat.championId||fallback.championId);
  return {name:stat.name||stat.championName||fallback.name||c?.name||`英雄 ${index+1}`,icon:c?.icon};
}
function narrativeText(value){return typeof value==='string'?value:typeof value?.text==='string'?value.text:'';}
function reportStory(report){const story=report.narrative||{};const paragraphs=Array.isArray(story)?story:Object.values({opening:story.opening,turningPoint:story.turningPoint,closing:story.closing});const text=paragraphs.map(narrativeText).filter(Boolean);return `${text.length?`<div class="report-story"><span class="eyebrow">这一波，发生了什么</span>${text.map(t=>`<p>${esc(t)}</p>`).join('')}</div>`:''}${report.highlights?.length?`<div class="turning-points"><h3>关键转折</h3>${report.highlights.filter(h=>h.type!=='encounter').slice(0,5).map(h=>`<p><time>${h.time!=null?Number(h.time).toFixed(1)+'″':'◆'}</time><span>${esc(narrativeText(h).replace(/\d+\.\d+ 秒，/,''))}</span></p>`).join('')}</div>`:''}`;}
function battleReport(compact=false,report=game?.roundReport,perspective=team(),rosters=game?.teams){
  if(!report)return '<p class="empty">首场团战尚未开始。</p>';
  const myDeaths=report.deaths?.[perspective]||0,theirDeaths=report.deaths?.[1-perspective]||0;
  return `<section class="battle-report ${compact?'compact':''}"><div class="report-heading ${report.winner===perspective?'victory':report.winner==null?'draw':'defeat'}"><span class="eyebrow">WAVE ${num(report.round)} / BATTLE REPORT</span><h2>${esc(report.labels?.[perspective]||(report.winner===perspective?'团战获胜':report.winner==null?'势均力敌':'团战失利'))}</h2><p>我方 ${5-myDeaths} 人生还 <span>·</span> 敌方 ${5-theirDeaths} 人生还</p></div>${reportStory(report)}<div class="report-summary"><span>我方阵亡<b>${myDeaths} / 5</b></span><span>敌方阵亡<b>${theirDeaths} / 5</b></span><span>团战奖励<b>${Array.isArray(report.gold?.[perspective])?num(report.gold[perspective].reduce((a,b)=>a+b,0)):num(report.gold?.[perspective])}<small> 全队合计金币</small></b></span></div>${report.encounterResults?.length?`<details class="report-fold"><summary>战场事件如何影响这一波</summary><div class="effect-log">${report.encounterResults.map(e=>`<p><b>${e.team===perspective?'我方':'敌方'} · ${esc(e.choiceName)} · ${e.success?'成功':'失手'}</b><span>${esc(e.text)} · 每英雄花费 ${num(e.costPerHero)} 金币</span><span>${esc(effectSummary(e.effects))}</span></p>`).join('')}</div></details>`:''}${!compact?`<details class="report-fold"><summary>十名英雄的战斗表现 <small>点英雄查看当波指令与构筑</small></summary><div class="combatants">${[perspective,1-perspective].map(t=>`<div><h3>${t===perspective?'我方':'敌方'}战斗表现</h3>${Array.from({length:5},(_,index)=>battleLine(report,t,index,rosters)).join('')}
</div>`).join('')}</div></details>`:''}<details class="report-fold"><summary>查看完整战斗日志 <small>${report.events?.length||0} 条</small></summary><div class="battle-log">${(report.events||[]).map(event=>`<p><i>◆</i> ${esc(typeof event==='string'?event:event.text||event.description||event.name||'联动触发')}</p>`).join('')}</div></details>${report.snapshots?.length?`<details class="report-fold"><summary>展开团战人数走势</summary><div class="survivor-timeline">${report.snapshots.map(frame=>`<span><small>${Number(frame.time).toFixed(1)} 秒</small><b>${num(frame.alive?.[perspective])}<i>:</i>${num(frame.alive?.[1-perspective])}</b></span>`).join('')}</div></details>`:''}${reportDetails(report,perspective,rosters)}${achievements(report.achievements||[])}</section>`;
}
function achievements(list){return list.length?`<div class="achievement-list"><span class="eyebrow">ACHIEVEMENT UNLOCKED</span>${list.map(a=>`<article><span>✧</span><div><h4>${esc(typeof a==='string'?a:a.name||a.title||'隐藏联动')}</h4><p>${esc(a.detail||a.description||a.text||'本场触发英雄与强化的专属组合。')}</p>${a.probability?`<small>本站触发率 ${Math.round(a.probability*100)}% · 每位英雄每局最多一次</small>`:''}${ACHIEVEMENTS.some(entry=>entry.id===a.id&&entry.source&&entry.source===a.source)?`<a href="${esc(a.source)}" target="_blank" rel="noopener">机制参考 ↗</a>`:''}</div></article>`).join('')}</div>`:'';}
function enemyPanel(){return `<aside class="enemy-panel panel"><div class="panel-label"><h2>敌方阵容</h2><span>战场情报</span></div>${enemy().heroes.map((hero,index)=>{const c=champ(hero);return `<div class="enemy-unit">${icon(c?.icon,c?.name)}<div><b>${esc(c?.name||'等待揭晓')}</b><small>${c?.tags.map(role).join(' / ')||`席位 ${index+1}`}</small><div class="enemy-items">${(hero.itemIds||[]).map(id=>{const i=lookup('items',id);return icon(i?.icon,i?.name);}).join('')}</div></div></div>`;}).join('')}<div class="intelligence"><b>战局提示</b><p>切后排需要突破保护；持续作战适合叠层，爆发和控制能压缩对手的成长时间。</p><small>双方以相同规则进行团战结算</small></div></aside>`;}
function commandBar(){
  const me=packet?.members?.find(m=>m.id===packet.seat),ready=mine().ready||me?.ready;
  const missing=preparationRows().filter(row=>!row.ready);
  const mustChoose=game.phase==='aftermath'&&!mine().objectiveId;
  const labels={draft:'锁定英雄',augment:'锁定强化',shop:'装备就绪，制定战术',plan:'锁定指令，进入团战',aftermath:mustChoose?(packet&&!packet.captain?'等待队长选择战后行动':'请选择战后行动'):`执行${OBJECTIVES.find(o=>o.id===mine().objectiveId)?.name||'战后行动'}`,report:game.round>=7?'查看最终结果':'进入下一波'};
  const header=ready?'已锁定，等待其他指挥官':labels[game.phase];
  const hint=packet?packet.members.map(m=>`${esc(m.name)} ${m.away?'托管':m.ready?'✓':'…'}`).join(' · '):
    missing.length?`还有 ${missing.length} 个席位待选，可一键补齐。`:({shop:'金币可以保留到下一波。',plan:'每位英雄独立执行战术，事件全队共享。',aftermath:'双方都锁定后揭晓行动。',report:'已完成的团战可在进度栏回看。'}[game.phase]||'所有席位均已备妥。');
  const primary=ready?'等待其他玩家…':game.phase==='plan'?'发起团战 →':game.phase==='report'?(game.round===7?'查看终局 →':'下一波 →'):'确认并继续 →';
  return `<div class="command-bar"><div><strong>${header}</strong><span>${hint}</span></div>
    ${['draft','augment','shop','plan'].includes(game.phase)?button('auto-all',missing.length?'补齐剩余选择':game.phase==='shop'?'自动出装':'快速配置我的所有英雄',ready||ui.busy||(!missing.length&&['draft','augment'].includes(game.phase))?'disabled':''):''}
    ${me?.ready&&!mine().ready?button('unready','取消准备',ui.busy?'disabled':''):''}
    ${missing.length&&!ready?button('next-missing','定位待办英雄'):''}
    ${button('ready',primary,ready||ui.busy||mustChoose||missing.length?'disabled':'','button primary')}</div>`;
}
function confirmModal(){
  if(!ui.confirmLeave&&!ui.confirmRestart)return '';
  const leave=ui.confirmLeave;
  const title=leave?'离开并托管席位？':'重新抽取阵容？';
  const detail=leave?`房间 ${packet?.code} 会保留你的席位。队友可以继续对战，未配置的英雄由 AI 接管。全员托管时暂停，用同一浏览器可重连。`:'当前未打完的单人对局将被新对局替换。已经完成的战历会保留。';
  return `<div class="modal-layer"><button class="modal-shade" data-action="close-modal" aria-label="取消"></button><section class="detail-modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" tabindex="-1"><h2 id="confirm-title">${title}</h2><p>${esc(detail)}</p>${ui.error?`<p role="alert">${esc(ui.error)}</p>`:''}<div>${button('close-modal',leave?'继续指挥':'保留存档')}${button(leave?'away':'solo',leave?'托管并离开':'开始新对局',ui.busy?'disabled':'','button primary')}</div></section></div>`;
}
function recapView(reports,perspective,rosters,modal=false){
  const recap=getMatchRecap(reports,perspective,rosters,db);
  const action=modal?'replay-tab':'replay-wave';
  const safe=value=>Number.isFinite(value)?num(value):'—';
  return `<section class="recap ${modal?'':'panel'}">
    <div class="journey-head"><h2>七波复盘</h2><small>选择波次回看战报</small></div>
    <p class="recap-summary">${esc(recap.summary)}</p>
    <div class="wave-results">${recap.waves.map(w=>{
      const r=reports.find(row=>row.round===w.round);
      return `<button data-action="${action}" data-round="${w.round}" class="${r.winner==null?'draw':r.winner===perspective?'won':'lost'}" aria-label="回看第 ${w.round} 波，${esc(r.labels?.[perspective])}"><small>第 ${w.round} 波</small><strong>${esc(r.labels?.[perspective]||'回看')}</strong><span>${safe(w.ourBase)}<i> : </i>${safe(w.theirBase)}</span></button>`;
    }).join('')}</div>
    <small class="recap-legend">每波结束时的基地耐久 · 我方 / 敌方</small>
    <div class="recap-body">
      <div class="story-points"><h3>战局转折</h3>${recap.turningPoints.map(p=>`<button data-action="${action}" data-round="${p.round}"><span>第 ${p.round} 波</span><b>${esc(p.title)} ↗</b><p>${esc(p.text)}</p></button>`).join('')||'<p>本局未记录到明显转折。</p>'}</div>
      <div class="leader-list"><h3>我方表现 <small>击杀 / 阵亡 / 助攻</small></h3>${recap.leaders.map(h=>`<div class="leader">${icon(champ(rosters?.[perspective]?.heroes?.[h.index])?.icon,h.name)}<div><b>${esc(h.name)}</b><small>${h.kills} / ${h.deaths} / ${h.assists}</small><div class="share-bar"><i style="width:${h.damageShare}%"></i></div></div><span>${num(h.damage)}<small>伤害占比 ${h.damageShare}%</small></span></div>`).join('')}</div>
    </div></section>`;
}
function finished(){
  const result=game.result,won=result.winner===team(),draw=result.winner==null;
  const stats=[['基地耐久',mine().baseHp,enemy().baseHp],['团战积分',mine().score,enemy().score],['累计阵亡',mine().deaths,enemy().deaths]];
  const decisive=stats.findIndex(([,a,b])=>a!==b);
  return `<section class="final-banner ${won?'victory':draw?'draw':'defeat'}">
    <span class="eyebrow">第七波 · 终局</span><h1>${draw?'双方战平':won?'我方胜利':'我方失利'}</h1>
    <p>${esc(result.reason)} · 我方在左，敌方在右</p>
    <div class="verdict">${stats.map(([label,a,b],i)=>`<div class="${i===decisive?'decisive':''}"><small>${label}</small><b>${num(a)} <i>:</i> ${num(b)}</b></div>`).join('')}</div>
    <div>${button('leave','返回大厅','','button primary')}${!packet?button('solo','再来一局随机阵容'):''}${button('copy-report','复制本局战报')}${button('download-report','下载战报')}</div>
    </section>${recapView(game.history,team(),game.teams)}`;
}
function match(){
  if(packet?.away&&packet.status!=='finished')return `<main class="lobby"><section class="panel takeover"><span class="eyebrow">房间 ${esc(packet.code)}</span><h1>你的席位正在托管</h1><p>${packet.status==='waiting'?'正在等待开局':`第 ${game.round} 波 · ${phases[game.phase]}`}。全员托管时对局暂停。已锁定的选择会保留至下一阶段。</p>${button('return','接回指挥','','button primary')}${button('leave','返回大厅')}</section></main>`;
  if(packet?.status==='waiting')return lobby();
  if(game.phase==='finished')return `<main class="match-main">${finished()}</main>`;
  const reviewing=['aftermath','report'].includes(game.phase);
  return `<main class="match-main ${reviewing?'reviewing':''}">${scoreboard()}${preparation()}${teamAdvice()}
    ${reviewing?`<section class="panel review-panel">${game.phase==='aftermath'?aftermath():battleReport()}</section>`:
      `${game.phase==='plan'?encounterCard()+formationPanel():''}<div class="battle-layout">${roster()}<section class="command-panel panel">${heroSummary()}${game.phase==='draft'?'':buildInventory()}<div class="phase-content">${game.phase==='draft'?draft():game.phase==='augment'?augmentDraft():game.phase==='shop'?shop():tactics()}</div></section>${enemyPanel()}</div>`}
    ${commandBar()}</main>`;
}
function render(){if(!db)return;
  const gridScroll=root.querySelector('.shop-grid')?.scrollTop||0;
  const searchWasFocused=document.activeElement?.dataset?.field==='search';
  const selection=searchWasFocused?document.activeElement.selectionStart:0;
  const expanded=['.team-advice','.event-budget','.model-coverage details','.report-fold','.report-details details','.battle-line']
    .flatMap(selector=>[...(root.querySelectorAll?.(selector)||[])].map((d,i)=>d.open?[selector,i]:null).filter(Boolean));
  const previousModal=root.querySelector('.detail-modal'),modalScroll=previousModal?.scrollTop||0,openModalDetails=previousModal?[...previousModal.querySelectorAll('details')].map((d,i)=>d.open?i:-1).filter(i=>i>=0):[];recordFinished();root.innerHTML=`${header()}${ui.error?`<div class="notice error" role="alert">${esc(ui.error)}${button('dismiss','×','','quiet')}</div>`:''}${ui.notice?`<div class="notice" role="status">${esc(ui.notice)}${button('dismiss','×','','quiet')}</div>`:''}${ui.disconnected?'<div class="notice error" role="status">连接暂时中断，正在重连。请保留页面与房间码。</div>':''}${game?match():home()}<footer class="site-footer"><span>海斗战记 · 深渊指挥部</span><span>${esc(db.meta.patch)} · ${esc(db.meta.checkedAt||'')} 核验 · 社区策略模拟，非官方游戏</span><a href="https://aramkit.cn/zh-CN?dataset=high" target="_blank" rel="noopener">参考资料 ↗</a></footer>${ui.busy?'<div class="busy-indicator" role="status">正在同步…</div>':''}${itemPreview()}${replayModal()}${archiveModal()}${confirmModal()}`;document.body.style.overflow=ui.previewItem||ui.replay||ui.showArchive||ui.confirmLeave||ui.confirmRestart?'hidden':'';const nextModal=root.querySelector('.detail-modal');
  const grid=root.querySelector('.shop-grid');
  if(grid&&!ui.scrollAfterRender)grid.scrollTop=gridScroll;
  if(!ui.scrollAfterRender)for(const [selector,index] of expanded){
    const current=root.querySelectorAll(selector)[index];
    if(current)current.open=true;
  }
  if(searchWasFocused&&!nextModal&&grid){const field=root.querySelector('[data-field="search"]');field.focus({preventScroll:true});field.setSelectionRange(selection,selection);}
  if(nextModal&&previousModal&&!ui.focusAfterRender){nextModal.scrollTop=modalScroll;const details=nextModal.querySelectorAll('details');openModalDetails.forEach(index=>{if(details[index])details[index].open=true;});nextModal.focus({preventScroll:true});}if(ui.focusAfterRender){const selector=ui.focusAfterRender==='modal'?'.detail-modal':'#hero-config';ui.focusAfterRender=null;const element=root.querySelector(selector);element?.focus({preventScroll:true});if(selector==='#hero-config')element?.scrollIntoView({block:'start'});}if(ui.restoreFocus){ui.restoreFocus=false;const origin=ui.returnFocus;if(origin){const control=[...root.querySelectorAll('[data-action]')].find(e=>e.dataset.action===origin.action&&(!origin.id||e.dataset.id===origin.id)&&(!origin.round||e.dataset.round===origin.round));control?.focus({preventScroll:true});}}if(ui.scrollAfterRender){ui.scrollAfterRender=false;window.scrollTo(0,0);}}
async function copyLink(){const text=currentLink(packet.code);try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);else{const area=document.createElement('textarea');area.value=text;document.body.append(area);area.select();document.execCommand('copy');area.remove();}ui.notice='邀请链接已复制。好友选择蓝方组队，或红方对战。';}catch{ui.notice='请复制房间码或页面内的邀请链接，发送给朋友。';}}
document.addEventListener('keydown',event=>{
  const modal=root.querySelector('.detail-modal');if(!modal)return;
  if(event.key==='Escape'){event.preventDefault();ui.previewItem=null;ui.replay=null;ui.showArchive=false;ui.confirmRestart=false;ui.confirmLeave=false;ui.restoreFocus=true;render();}
  if(event.key==='Tab'){const controls=[...modal.querySelectorAll('button:not(:disabled),a[href],input,select,summary,[tabindex="0"]')];const first=controls[0],last=controls.at(-1);if(!first){event.preventDefault();modal.focus();}else if(event.shiftKey&&(document.activeElement===first||document.activeElement===modal)){event.preventDefault();last.focus();}else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===modal)){event.preventDefault();first.focus();}}
});
root.addEventListener('compositionstart',()=>{composing=true;});
root.addEventListener('compositionend',event=>{composing=false;if(event.target.dataset.field==='search')refreshShop(event.target.value);});
function refreshShop(value){
  ui.search=value;
  const holder=document.createElement('div');
  holder.innerHTML=shop();
  for(const selector of ['.shop-results','.shop-grid'])root.querySelector(selector)?.replaceWith(holder.querySelector(selector));
}
root.addEventListener('input',event=>{
  const field=event.target.dataset.field;if(!field)return;ui[field]=event.target.value;
  if(field==='search'&&!composing&&!event.isComposing)refreshShop(ui.search);
});
root.addEventListener('change',event=>{const field=event.target.dataset.field;if(field)ui[field]=event.target.value;});
root.addEventListener('click',async event=>{
  const target=event.target.closest('[data-action]');if(!target)return;
  if(target.disabled||ui.busy){event.preventDefault();return;}
  const type=target.dataset.action;event.preventDefault();ui.error='';ui.notice='';
  if(type==='chapter'){ui.chapter=Number(target.dataset.index);root.querySelector('.journey').outerHTML=journey();root.querySelector('.route-node.active')?.focus({preventScroll:true});return;}
  if(type==='rules'){const guide=root.querySelector('#guide');guide.open=true;guide.scrollIntoView({block:'center'});return;}
  if(type==='new-run'||(type==='leave'&&packet&&!packet.away&&packet.status!=='finished')){
    ui.returnFocus={action:type};ui.confirmLeave=type==='leave';ui.confirmRestart=type==='new-run';ui.focusAfterRender='modal';render();return;
  }
  if(type==='focus'||type==='focus-missing'){ui.hero=Number(target.dataset.index);ui.search='';ui.previewItem=null;if(type==='focus-missing'||game.phase==='plan')ui.focusAfterRender='hero';render();return;}
  if(type==='next-missing'){const missing=preparationRows().find(row=>!row.ready);if(missing){ui.hero=missing.index;ui.search='';ui.focusAfterRender='hero';}render();return;}
  if(type==='preview-item'){ui.returnFocus={action:type,id:target.dataset.id};ui.previewItem=target.dataset.id;ui.focusAfterRender='modal';render();return;}
  if(type==='close-modal'){ui.previewItem=null;ui.replay=null;ui.showArchive=false;ui.confirmRestart=false;ui.confirmLeave=false;ui.restoreFocus=true;render();return;}
  if(type==='archive'){ui.returnFocus={action:type};ui.previewItem=null;ui.replay=null;ui.showArchive=true;ui.focusAfterRender='modal';render();return;}
  if(type==='open-record'){const record=readArchive()[Number(target.dataset.index)];if(record)setReplay(record.reports,record.team,record.rosters,record.reports.length===7?0:record.reports[0].round,`${record.mode} · ${localDate(record.at)}`);render();return;}
  if(type==='replay-wave'){ui.returnFocus={action:type,round:target.dataset.round};const reports=[...(game.history||[])];if(game.roundReport&&!reports.some(r=>r.round===game.roundReport.round))reports.push(game.roundReport);setReplay(reports,team(),game.teams,Number(target.dataset.round),'本局七波征程');render();return;}
  if(type==='replay-tab'){ui.replay.round=Number(target.dataset.round);ui.focusAfterRender='modal';render();return;}
  if(type==='filter'){ui.filter=target.dataset.id;render();root.querySelector('.shop-grid').scrollTop=0;return;}
  if(type==='dismiss'){render();return;}
  ui.busy=true;if(packet||type==='create'||type==='join'||type==='recent-room')render();
  try {
    if(type==='auto-all'){
      if(packet)await action('auto');
      else for(let heroIndex=0;heroIndex<5;heroIndex++)await action('auto-hero',{heroIndex});
    }else if(type==='solo')solo();else if(type==='resume')solo(true);else if(type==='create'||type==='join')await online(type);
    else if(type==='leave')backToHall();
    else if(type==='away'){await action('away');backToHall();ui.notice='已托管，点击“重连房间”可以回来接手。';}
    else if(type==='return'){await action('return');ui.scrollAfterRender=true;}
    else if(type==='recent-room'){ui.code=storage.get(LAST_ROOM)||'';await online('join');}
    else if(type==='copy')await copyLink();
    else if(type==='claim')await action('claim',{heroIndex:Number(target.dataset.index)});
    else if(type==='start-room'||type==='start-ai')await action('start',{fillAi:type==='start-ai'});
    else if(type==='pick-hero')await action(type,{championId:target.dataset.id});
    else if(type==='pick-augment')await action(type,{augmentId:target.dataset.id});
    else if(type==='confirm-buy'){const id=ui.previewItem;if(!id||game.phase!=='shop')throw new Error('备战阶段已变化，请重新选择装备');await action('buy',{itemId:id});ui.previewItem=null;ui.notice=`${lookup('items',id)?.name||'装备'}已购入。`; }
    else if(type==='sell')await action(type,{itemId:target.dataset.id});
    else if(type==='formation'){await action(type,{formationId:target.dataset.id});ui.notice=`已布阵 · ${FORMATIONS.find(f=>f.id===target.dataset.id).name}，现在可以逐个微调。`;}
    else if(type==='tactic')await action('plan',{tacticId:target.dataset.id,targetId:unit().targetId});
    else if(type==='target')await action('plan',{tacticId:unit().tacticId,targetId:/^\d$/.test(target.dataset.id)?Number(target.dataset.id):target.dataset.id});
    else if(type==='objective')await action(type,{objectiveId:target.dataset.id});
    else if(type==='event-choice')await action(type,{choiceId:target.dataset.id});
    else if(type==='copy-report'){await copyPlainText(reportText());ui.notice='本局文字战报已复制，可以发给朋友。';}
    else if(type==='download-report'){downloadReport();ui.notice='文字战报已导出。';}
    else if(['reroll-hero','reroll-augment','auto-hero','ready','unready'].includes(type))await action(type);
      if(['pick-hero','pick-augment','auto-hero'].includes(type)&&['draft','augment'].includes(game?.phase)){
      const next=preparationRows().find(row=>!row.ready);
      if(next){ui.hero=next.index;ui.focusAfterRender='hero';}
    }
  }catch(error){ui.error=error.message||'操作失败，请重试';}
  finally{ui.busy=false;render();}
});
async function boot(){
  try {
    const names=['champions','items','augments','meta'];
    const values=await Promise.all(names.map(name=>fetch(new URL(`data/${name}.json`,base),{cache:'no-store'}).then(response=>{if(!response.ok)throw new Error('数据目录加载失败');return response.json();})));
    db=Object.fromEntries(names.map((name,index)=>[name,values[index]]));render();
    if(!onPages&&((ui.code&&!storage.get(tokenKey(ui.code.toUpperCase())))||(!ui.code&&location.hash==='#party')))root.querySelector('#party')?.scrollIntoView({block:'start'});
    if(ui.code&&!onPages&&storage.get(tokenKey(ui.code.toUpperCase()))){ui.busy=true;await online('join');ui.busy=false;render();}
  }catch(error){ui.busy=false;if(db){ui.error=error.message;render();}else root.innerHTML=`<div class="boot-message"><h1>深渊连接暂时中断</h1><p>${esc(error.message)}</p><button onclick="location.reload()">重新加载</button></div>`;}
}
boot();
