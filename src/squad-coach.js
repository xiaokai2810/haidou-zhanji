import { getHeroPanel, isPurchasableSquadItem, viewSquad, TACTICS, ACHIEVEMENTS, UPGRADE_ITEMS, upgradeActive } from './squad-engine.js';

const find = (rows, id) => rows?.find(row => row.id === id);
const has = (hero, id) => hero.augmentIds?.includes(id) || hero.itemIds?.includes(id);
const labels = {hp:'生命',mp:'法力',ad:'攻击',ap:'法强',armor:'护甲',mr:'魔抗',as:'攻速',crit:'暴击率',haste:'技能急速',lifesteal:'吸血',lethality:'穿甲',magicPen:'法穿',armorPenPct:'护甲穿透%',magicPenPct:'法术穿透%',move:'移速'};

// Preview uses the same direct-recipe accounting as the server; it never buys or
// changes a hero. Conditional procs are explained separately from panel changes.
export function getItemPreview(hero, game, db, itemId) {
  const item = find(db.items, itemId);
  const consumed = [], inventory = [...(hero?.itemIds || [])];
  let cost = item ? (item.shopCost ?? item.gold) : 0;
  for (const id of item?.from || []) {
    const index = inventory.indexOf(id);
    if (index < 0) continue;
    inventory.splice(index, 1);
    const component = find(db.items, id);
    if (component) { consumed.push(component); cost -= component.shopCost ?? component.gold ?? 0; }
  }
  cost = Math.max(0, cost);
  let reason = '';
  if (!isPurchasableSquadItem(item)) reason = '此物品不在七波对战商店中';
  else if (['legendary','boots'].includes(item.category) && hero.itemIds.includes(item.id)) reason = '已拥有同一件成装';
  else if (inventory.length >= 6) reason = '合成后装备栏仍已满，请先出售一件';
  else if (item.category === 'boots' && inventory.some(id => find(db.items,id)?.category === 'boots')) reason = '只能装备一双鞋子';
  else if (hero.gold < cost) reason = `还差 ${Math.ceil(cost - hero.gold)} 金币`;
  else if (game.phase !== 'shop') reason = '装备备战阶段才能购买';
  const before = hero?.championId ? getHeroPanel(hero,game,db) : null;
  const after = item && before ? getHeroPanel({...hero,itemIds:[...inventory,item.id]},game,db) : null;
  const deltas = before && after ? Object.entries(labels).map(([key,label]) => ({key,label,value:Math.round((after.stats[key]-before.stats[key])*100)/100})).filter(row => Math.abs(row.value)>=.01) : [];
  const notes = ['属性变化已扣除被消耗组件；条件被动、触发次数和团战效果不等同于静态面板增量。'];
  if (!reason) {
    const blocked = game.encounter?.choices?.filter(c=>c.costPerHero>hero.gold-cost && c.costPerHero<=hero.gold);
    if (blocked?.length) notes.push(`购买后该英雄将付不起「${blocked.map(c=>c.name).join('、')}」的事件费用，全队会失去相应选项。`);
  }
  if (consumed.length) notes.push(`消耗组件：${consumed.map(c=>c.name).join('、')}`);
  if(item)for(const id of hero.augmentIds||[]){
    if(!UPGRADE_ITEMS[id])continue;
    const beforeActive=upgradeActive(hero,id),afterActive=upgradeActive({itemIds:[...inventory,item.id]},id);
    if(beforeActive!==afterActive)notes.push(`${find(db.augments,id)?.name} · ${afterActive?'买入后激活联动':'合成后将失去联动'}`);
  }
  if (item?.id === '3084') notes.push('心之钢需近身命中才能成长；贴身叠钢策略提高成长，也增加承伤风险。');
  if (item?.id === '6657') notes.push('时光之杖从当前层数开始，每波成长；购买时不会直接获得满层属性。');
  return {item,cost,consumed,canBuy:!reason,reason,deltas,notes};
}

export function getPreparation(game, team, ownedIndices = [0,1,2,3,4], db) {
  return ownedIndices.map(index => {
    const hero = game.teams[team].heroes[index];
    let ready = true, label = '可以继续';
    if (game.phase === 'draft') { ready=Boolean(hero.championId); label=ready?'英雄已选':'待选英雄'; }
    else if (game.phase === 'augment') { ready=Boolean(hero.augmentPicked); label=ready?'强化已选':'待选强化'; }
    else if (game.phase === 'shop') label=hero.itemIds.length?`${hero.itemIds.length}/6 件装备`:'暂留金币 · 可空装继续';
    else if (game.phase === 'plan') {
      const tactic=TACTICS.find(t=>t.id===hero.tacticId);
      ready=Boolean(tactic); label=tactic?.name||'待选战术';
    }
    return {index,ready,label};
  });
}

// All scouting advice is derived from the player's own build and information
// already published to both teams, never the opponent's pending choices.
export function getTeamAdvice(game, team, db) {
  const visible = viewSquad(game, team), mine = visible.teams[team], opponent = visible.teams[1-team];
  const own = mine.heroes.map(h=>find(db.champions,h.championId)).filter(Boolean);
  const enemies = opponent.heroes.map(h=>find(db.champions,h.championId)).filter(Boolean);
  if (game.phase==='draft') {
    const missing=[];
    if(!own.some(c=>c.tags.includes('Tank')||c.tags.includes('Fighter')))missing.push('能接第一轮伤害的前排');
    if(!own.some(c=>c.tags.includes('Mage')||c.tags.includes('Marksman')))missing.push('稳定输出');
    return [{title:'先补齐战队分工',text:missing.length?`目前阵容还缺${missing.join('、')}，可在剩余随机候选中留意。`:'已有前排和输出，剩余席位可补保护或控制。',tone:'info'}];
  }
  const tips=[];
  const tanks=enemies.filter(c=>c.tags.includes('Tank')||c.tags.includes('Fighter')).length;
  const mages=enemies.filter(c=>c.tags.includes('Mage')).length;
  const assassins=enemies.filter(c=>c.tags.includes('Assassin')).length;
  if(tanks>=3)tips.push({title:'对面前排较多',text:'可考虑百分比伤害、穿透或持续输出；全队都切后排时，正面可能失去保护。',tone:'warning'});
  else if(mages>=3)tips.push({title:'留意魔法伤害',text:'对面有多名法师，可适当补魔抗；这是按公开英雄定位判断，不是伤害比例预测。',tone:'info'});
  if(assassins>=1 && !mine.heroes.some(h=>['peel','control'].includes(h.tacticId)))tips.push({title:'后排需要有人照看',text:'对面存在刺客。让坦克或辅助留控制反打、保护后排，可以限制突进；其个人输出会降低。',tone:'warning'});
  const empty = mine.heroes.filter(h=>!h.itemIds.length);
  if(game.phase==='shop'&&empty.length)tips.push({title:`${empty.length} 名英雄仍为空装`,text:'金币相互独立。逐个检查装备，或使用快速配置；也可以留钱，但本波会缺少即时属性。',tone:'warning'});
  const report=visible.history.at(-1);
  if(report?.heroStats?.[1-team]){
    const threats=report.heroStats[1-team].map((s,index)=>({index,damage:s.damage||0})).sort((a,b)=>b.damage-a.damage);
    const biggest=threats[0],champion=find(db.champions,opponent.heroes[biggest?.index]?.championId);
    if(biggest?.damage>0&&champion)tips.push({title:`上一波威胁：${champion.name}`,text:`已造成 ${Math.round(biggest.damage).toLocaleString('zh-CN')} 伤害。可优先集火或保留控制；新一波构筑和战术仍可能改变。`,tone:'info'});
  }
  if(mine.baseHp<opponent.baseHp)tips.push({title:'基地耐久落后',text:'终局先比较基地耐久。团战取胜后，结合存活人数考虑推塔；只刷经济可能无法追回推进差距。',tone:'warning'});
  if(!tips.length)tips.push({title:'让五个选择相互配合',text:'前排开团、辅助保护、核心输出各司其职。指定目标可集中火力，但前排仍可能挡住后排。',tone:'info'});
  return tips.slice(0,3);
}

export function getHeroGoal(hero, game, db) {
  if(!hero?.championId)return null;
  if(hero.augmentIds.includes('quest_steel_your_heart')&&!hero.growth.steelComplete&&hero.itemIds.includes('3084'))return {title:'钢化你心',text:'贴身叠钢，累计 300 点后当前与后续叠层变为三倍。',progress:hero.growth['3084']||0,target:300};
  const upgrade=hero.augmentIds.find(id=>UPGRADE_ITEMS[id]&&!upgradeActive(hero,id));
  if (upgrade) {
    const item=find(db.items,UPGRADE_ITEMS[upgrade]);
    if (item) {
      const preview=getItemPreview(hero,game,db,item.id);
      const gap=Math.max(0,preview.cost-hero.gold);
      return {title:find(db.augments,upgrade)?.name||'强化联动',text:`搭配${item.name}。${gap?`还差 ${gap} 金币，已有组件已抵扣。`:'金币已够，可在备战阶段检查装备栏。'}`,progress:Math.min(hero.gold,preview.cost),target:preview.cost};
    }
  }
  if(hero.itemIds.includes('3084'))return {title:'心之钢成长',text:'近身命中不同敌人积累生命；本局成长上限 2,200，存活和接敌窗口会影响收益。',progress:hero.growth['3084']||0,target:2200};
  if(hero.augmentIds.includes('heavy_is_the_crown'))return {title:'王冠之重',text:'击杀与助攻增加背负层数，提高攻速和额外攻击力、法强，同时降低移速。阵亡后失去一半。',progress:hero.growth.heavy_is_the_crown||0,target:20};
  if(hero.augmentIds.includes('soul_eater'))return {title:'吞噬灵魂',text:'有效定身永久增加生命，死亡不会扣除这部分成长；第二强化额外生命不计入此进度。',progress:hero.growth.soul_eater||0,target:1200};
  if(hero.augmentIds.includes('slap_around'))return {title:'扇巴掌层数',text:'定身积累适应之力，阵亡失去一半。与尤里卡搭配可让成长法强进一步增加急速。',progress:hero.growth.slap_around||0,target:30};
  const combo=ACHIEVEMENTS.filter(a=>a.heroes.includes(hero.championId)&&!hero.achievements.includes(a.id)).map(a=>({...a,ingredients:[...a.augments,...(a.items||[])]})).filter(a=>a.ingredients.some(id=>has(hero,id))).sort((a,b)=>b.ingredients.filter(id=>has(hero,id)).length-a.ingredients.filter(id=>has(hero,id)).length)[0];
  if(combo){const missing=combo.ingredients.filter(id=>!has(hero,id));return {title:combo.name,text:missing.length?`还差：${missing.map(id=>find(db.items,id)?.name||find(db.augments,id)?.name||id).join('、')}。达成组合后仍需等待概率触发。`:`组合已达成；每波 ${Math.round(combo.probability*100)}% 模拟概率解锁，每局最多一次。`,progress:combo.ingredients.length-missing.length,target:combo.ingredients.length};}
  if(['Nasus','Veigar','Smolder','Senna','Sion','Chogath','AurelionSol','Thresh','Kindred'].includes(hero.championId))return {title:'英雄永久成长',text:'随参战时间和击杀积累；叠角龙可加速英雄自身层数。本局模拟上限 350。',progress:hero.growth.champion||0,target:350};
  if(hero.augmentIds.includes('phenomenal_evil'))return {title:'超凡邪恶',text:'有效施法窗口带来永久法强；此处展示本局累计成长。',progress:hero.growth.phenomenal_evil||0,target:240};
  return {title:'本局角色任务',text:(find(db.champions,hero.championId)?.tags||[]).includes('Support')?'配合核心输出，用保护或控制创造生存时间。':'根据公开敌方阵容调整装备与集火；战后复盘伤害和存活情况。',progress:game.history.length,target:7};
}
