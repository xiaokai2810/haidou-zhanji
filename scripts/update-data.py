#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Refresh the pinned live snapshot. Run with Python 3; only public sources.

Uses the previous snapshot to preserve stable IDs and unmodified descriptions.
On a new patch audit the stage table, changed descriptions and compatibility.
"""
import gzip
import subprocess
import datetime
import hashlib
import html
import json
import re
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'data'
PATCH, DD = '26.24', '16.24.1'
CHECKED = '2026-12-22'
PATCH_URL = 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-24-notes/'
CACHE = Path(tempfile.gettempdir()) / 'haidou-data-26-24'
CACHE.mkdir(exist_ok=True)
KIT = 'https://aramkit.cn/zh-CN/augments'
MAYHEM = 'https://arammayhem.com/augments/'
NEW = {'one_hit_wonder', 'rise', 'fortified', 'mystic_guard', 'slime_time', 'steadfaster_presence'}
COMPAT = {'snowblast', 'shark_tempest'}

def fetch(url):
    cached = CACHE / hashlib.sha256(url.encode()).hexdigest()
    if cached.exists():
        return cached.read_text()
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 HaidouCatalog/1.0'})
    with urllib.request.urlopen(req, timeout=25) as response:
        blob = response.read()
        encoding = response.headers.get('Content-Encoding', '').lower()
    if encoding == 'gzip' or blob.startswith(bytes.fromhex('1f8b')):
        blob = gzip.decompress(blob)
    elif encoding in ('br', 'zstd') or blob.startswith(bytes.fromhex('28b52ffd')):
        # Some cached responses use zstd despite Accept-Encoding: identity.
        method = 'brotliDecompressSync' if encoding == 'br' else 'zstdDecompressSync'
        blob = subprocess.check_output([
            'node', '-e',
            'process.stdout.write(require("node:zlib")[process.argv[1]](require("node:fs").readFileSync(0)))',
            method], input=blob)
    result = blob.decode('utf-8')
    cached.write_text(result)
    return result

def plain(value):
    value = re.sub(r'<img\b[^>]*\balt="([^"]*)"[^>]*>', lambda m: html.unescape(m[1]), value)
    value = re.sub(r'<br\s*/?>|</div>', ' · ', value)
    value = html.unescape(re.sub(r'<[^>]+>', '', value))
    value = re.sub(r'(法术强度|攻击速度|额外生命值|最大法力值|额外护甲|额外攻击力|穿甲|暴击几率)\1', r'\1', value)
    value = re.sub(r'获得(?:法术强度|攻击速度|暴击几率)(?=\d|\()', '获得', value)
    value = re.sub(r'(?: · )+', ' · ', value)
    return re.sub(r'\s+', ' ', value).strip(' ·')

def attr(value, key):
    match = re.search(r'\b' + re.escape(key) + r'="([^"]*)"', value)
    return html.unescape(match[1]) if match else ''

def norm(value):
    return re.sub('[^a-z0-9]', '', value.lower()).removeprefix('quest')

def read(name):
    return json.loads((OUT / (name + '.json')).read_text())

def write(name, value):
    (OUT / (name + '.json')).write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')

versions = json.loads(fetch('https://ddragon.leagueoflegends.com/api/versions.json'))
if versions[0] != DD:
    raise SystemExit('Live patch changed. Audit current pool and update pinned versions before refreshing.')
champions_source = f'https://ddragon.leagueoflegends.com/cdn/{DD}/data/zh_CN/champion.json'
items_source = f'https://ddragon.leagueoflegends.com/cdn/{DD}/data/zh_CN/item.json'
champs = json.loads(fetch(champions_source))
items_zh = json.loads(fetch(items_source))
items_en = json.loads(fetch(f'https://ddragon.leagueoflegends.com/cdn/{DD}/data/en_US/item.json'))
assert champs['version'] == items_zh['version'] == items_en['version'] == DD
champions = [{**{k:c[k] for k in ['id','key','name','title','tags','stats']}, 'icon':f'https://ddragon.leagueoflegends.com/cdn/{DD}/img/champion/{c["id"]}.png','splash':f'https://ddragon.leagueoflegends.com/cdn/img/champion/splash/{c["id"]}_0.jpg'} for c in champs['data'].values()]

items = []
existing = {r['id']:r for r in read('items')}
for ident, source in items_zh['data'].items():
    old = existing.get(ident)
    eligible = source.get('maps', {}).get('12') and source.get('gold', {}).get('purchasable') and source.get('inStore', True) and not source.get('hideFromAll') and not source.get('requiredChampion') and not source.get('requiredAlly') and 'Trinket' not in source.get('tags', []) and source['gold']['total'] > 0 and (int(ident) < 10000 or ident in {'126697','123430','124011'})
    if not old and not eligible:
        continue
    if old and old['purchasable'] and not eligible:
        continue
    tags = source.get('tags', [])
    category = old['category'] if old else ('boots' if 'Boots' in tags else 'starter' if 'Lane' in tags and source['gold']['total'] < 1000 else 'consumable' if 'Consumable' in tags else 'component' if source.get('into') else 'legendary')
    stats_html = re.search(r'<stats>(.*?)</stats>', source.get('description', ''), re.S)
    stat_text = plain(stats_html[1]) if stats_html else ''
    def listed(pattern):
        match = re.search(pattern, stat_text)
        return float(match[1]) if match else 0
    extras = {'haste':listed(r'(\d+(?:\.\d+)?)\s*技能急速'),'lethality':listed(r'(\d+(?:\.\d+)?)\s*穿甲'),'magicPen':listed(r'(\d+(?:\.\d+)?)\s*法术穿透'),'armorPenPct':listed(r'(\d+(?:\.\d+)?)%\s*护甲穿透'),'magicPenPct':listed(r'(\d+(?:\.\d+)?)%\s*法术穿透'),'critPct':listed(r'(\d+(?:\.\d+)?)%\s*暴击几率'),'moveFlat':listed(r'(\d+(?:\.\d+)?)\s*移动速度')}
    items.append({**(old or {}),'id':ident,'name':source['name'],'english':items_en['data'].get(ident, {}).get('name',source['name']),'category':category,'purchasable':old['purchasable'] if old else True,'tags':tags,'gold':source['gold']['total'],'from':source.get('from',[]),'into':source.get('into',[]),'stats':source.get('stats',{}),'extras':extras,'description':plain(source.get('description','')),'icon':f'https://ddragon.leagueoflegends.com/cdn/{DD}/img/item/{ident}.png','sourcePatch':PATCH})

# Short descriptions reviewed against the 16.24 detail pages and 26.22–24
# patch notes. These summarize the reference mechanics, not engine guarantees.
SUMMARY = {
    'icathia_s_fall': '同时持有日炎圣盾和璀璨回响，完成任务后获得虚空献祭。',
    'slime_time': '每6秒释放黏液，对附近敌人造成随等级、最大生命和双攻提升的魔法伤害。命中英雄后掉落液团，捡起回复6%–15%生命。敌人能踩碎液团。',
    'clown_college': '背刺附带物理伤害。传送后隐身3秒，首次攻击附带额外伤害，背刺时暴击。阵亡时对周围造成自身最大生命25%的真实伤害并恐惧1秒。',
    'earthwake': '位移技能会留下轨迹，1秒后爆炸，造成90–250加60%法强和125%额外攻击力的物理伤害。',
    'veil_of_warding': '每30秒获得一层法术护盾，抵挡下一次敌方技能。',
    'upgrade_sword_of_blossoming_dawn': '获得100%攻速。攻击英雄时，花晓之剑提供的治疗效果提高250%。',
    'fortified': '先获得20护甲，再将额外护甲提高25%。',
    'transmute_gold': '随机获得一个黄金阶强化。',
    'flashy': '闪现现在可储存3次。用掉的次数会在120秒后一起恢复。',
    'mystic_guard': '先获得20魔抗，再将额外魔抗提高25%。',
    'upgrade_ravenous_hydra': '获得500金币。贪欲九头蛇的生命偷取提高至20%，技能命中也能触发顺劈。',
    'bolstered': '指定技能提供的护盾随目标血量下降而变强。目标剩余30%生命或更少时，护盾提高60%。',
    'steadfaster_presence': '额外护甲和魔抗提高16%，获得20%韧性。生命值低于40%时，增幅分别提高到32%和40%。',
    'one_hit_wonder': '选定技能不再受急速缩短冷却。每100点急速改为提高该技能75%伤害，计入该技能专属急速。',
    'pursuit_of_power': '指定技能命中敌方英雄10次后，该技能的伤害永久提高30%。',
    'upgrade_sundered_sky': '获得500金币。焚天对每个目标的冷却降至5秒，触发时回复15%已损失生命。',
    'rise': '用终极技击杀英雄后，5秒内可再次施放，最多连续重置3次。后续施放逐次提高25%伤害。',
    'armored_impact': '施法后的下一次普攻对附近敌人造成额外物理伤害，数值为25–125加220%额外护甲。',
    'bees': '技能命中英雄可引爆蜂巢，造成75–140加150%额外攻击力和70%法强的魔法伤害，附带40%攻击特效和2秒20%减速。冷却15–10秒。',
    'big_shot': '获得35%暴击伤害、40攻击力和10%额外攻击力。将75%攻速转为暴击伤害，每转化1%攻速获得0.7%暴击伤害。',
    'bouncing_bees': '施法后的下一次普攻弹向附近敌人，造成原伤害的60%。完成各阶段的英雄弹射任务，每次获得30攻击力并增加一次弹射。',
    'brass_blast': '蓄力0.25–1.5秒后吹响喇叭，击退并造成魔法伤害。基础伤害从90–160提高至200–700，受额外攻击力和法强加成。冷却50秒。',
    'crimson_cobalt': '指定技能标记敌人4秒。攻击带标记的目标会造成100–250加70%额外攻击力和35%法强的魔法伤害，并缩减该技能65%冷却。',
    'hands_off_the_talent': '普攻距离超过自身最大射程的75%时，附加22%额外攻击力和20%法强的物理伤害。',
    'ravenous_bind': '指定技能定身或缚地英雄时，额外造成魔法伤害并治疗自己。基础治疗为75–300加5%法强和12%额外生命，按技能冷却最多提高50%。',
    'salvation': '受伤后生命降至50%以下，释放冲击波击退并伤害敌方英雄，同时为命中的友军治疗。冷却70秒。',
    'soul_eater': '每次定身敌方英雄永久增加30最大生命值。作为第二个强化时额外获得300生命值。',
    'squishy_slappy_grab': '周期性连接附近敌方英雄4秒，下一次普攻将其拉回、伤害并眩晕0.25秒。每拉到一人获得100–300加70%额外护甲和70%额外魔抗的护盾，持续2.5秒。',
    'stay_resolute': '指定技能命中英雄后，按伤害类型获得2护甲或魔抗，11级起每次获得3点。若非首个强化，立即获得20护甲和魔抗。',
    'surge_field': '召唤师技能生成持续10秒的力场。处于其中时获得40%移速和150基础技能急速，并发射相当于已造成伤害30%的飞弹。冷却60秒。',
    'take_em_down_down_down': '普攻与技能命中会叠层并造成额外魔法伤害。满层触发75–275加目标已损失生命10%的魔法伤害，并按伤害回复生命。',
    'the_boom_and_the_bass': '施法后6秒内的下一次普攻加速并附加50–175加40%额外攻击力和25%法强的魔法伤害。远程伤害减半，命中后移速提升并在2秒内衰减。',
    'titans_resolve': '对英雄造成或承受英雄伤害时叠加战神附体。每8层获得25–75适应之力、5–10护甲和魔抗、10%体型与8%韧性。层数越高，衰减越快。',
    'ultra_hydra': '做出九头蛇类装备时获得提亚马特。集齐巨型、贪欲和亵渎九头蛇后获得终极九头蛇。主动对主目标和其他敌人分别附加自身最大生命4%和7%的物理伤害。',
    'weapon_of_destiny': '首件传说装备成为不可出售的命运之武器。受到你伤害的英雄在3秒内阵亡时，武器属性成长。',
}

aramkit = fetch(KIT)
mayhem = fetch(MAYHEM)
assert 'v16.24' in aramkit and f'Patch {PATCH}' in mayhem, 'Source patch mismatch'
stats_date = re.search(r'"dateModified":"([0-9-]+)"', aramkit)[1]
rows = dict(re.findall(r'<a href="/zh-CN/augments/([^"]+)" class="table-row augment-table-row">(.*?)</a>', aramkit, re.S))
english = {norm(slug): attr(row, 'alt') for slug, row in re.findall(
    r'<a href="/augments/([^"]+)/" class="augment-rank-row [^>]+data-availability="live"[^>]*>(.+?)</a>', mayhem, re.S)}
english.update({'icathiasfall': "Icathia's Fall", 'bolstered': 'Bolstered'})
previous = {a['id']: a for a in read('augments')}
by_slug = {a['sourceUrl'].split('/')[-1]: a['id'] for a in previous.values()}
by_name = {a['name']: a['id'] for a in previous.values()}

# Keep formulas even when a client-only tracker appears inside the sentence.
DISPLAY_EFFECT = {
    'adapt': '额外攻击力每点转化为1.67法术强度，并使法术强度提高15%。',
    'escapade': '法术强度每点转化为0.6额外攻击力，并使攻击力提高15%。',
    'blunt_force': '攻击力提高20%。',
    'gift_of_the_drowned': '每100额外生命值转化为5穿甲。另获得10–25穿甲（随等级）。',
    'no_mana_no_problem': '装备提供的每10点最大法力值转化为0.8法术强度。总法术强度提高15%。',
    'infinite_recursion': '获得60技能急速，每次参与击杀再获得3技能急速。',
    'phenomenal_evil': '用技能对敌人造成伤害时永久获得1法术强度。作为第二个强化时额外获得40法术强度。',
    'purist___caster': '获得10%冷却缩减。全部攻速转化为技能急速，每1%攻速转化为0.65技能急速。',
    'rejuvenation': '施放指定技能时回复生命，回复量为30–100（随等级）加5%额外生命值、15%法术强度和25%额外攻击力。冷却越长，回复量加成越高，最高50%。',
    'shrink_engine': '每次参与击杀获得一层增益。每层缩小4%体型，获得8技能急速和1%移动速度。阵亡时损失65%层数。',
    'third_times_the_harm': '4秒内连续攻击同一英雄，每第三次攻击叠一层并造成真实伤害。近战伤害为6%最大生命值加每层10点，远程伤害为3%最大生命值加每层5点。',
    'thread_the_needle': '获得18%护甲穿透和18%法术穿透。',
    'tooth_fairy': '在2.5秒内对英雄造成超过其25%生命值的伤害，使其掉落一颗牙齿。每颗牙齿提供3穿甲和3法术穿透。每个目标冷却4秒。',
    'blue_barrier': '获得持续1.5秒的护盾，护盾值为所消耗法力值的200%–450%，上限300–800，均随等级提高。',
    'still_here': '每损失1%生命值，获得2%攻击速度和0.35%生命偷取。',
    'multishot': '指定技能命中敌方英雄达到50、250、700、2000、4000、8000次时，依次升级任务，发射更多额外飞弹。',
    'mosh_monster': '施放指定技能获得300–750额外生命值（随等级），期间使附近敌人减速50%。每次参与击杀永久提高此加成15–30点并扩大减速范围，技能期间的参与击杀按三倍计算。',
    'siphon': '指定技能对敌方英雄造成伤害时，回复相当于该伤害30%的生命值。',
    'mystic_punch': '触发攻击特效时，各技能的冷却时间缩短1.25秒。',
    'pressure_cooker': '每秒对附近敌方英雄叠加一层持续2秒的灼烧，每层每秒造成0.5%最大生命值的魔法伤害，无层数上限。对英雄造成的灼烧伤害达到1500和30000时扩大范围，达到15000时施加速率翻倍。',
    'pursuit_of_haste': '指定技能累计命中敌方英雄10次和30次时，各永久获得80技能急速。',
    'get_jinxed': '将一个召唤师技能替换为可驾驶的飞弹。飞弹碰到英雄、建筑或地形时爆炸，飞行越远，范围越大、物理伤害越高。最低为20–80加12%额外攻击力、8%法术强度和3%已损失生命值，最高为160–640加96%额外攻击力、64%法术强度和24%已损失生命值。驾驶期间免疫伤害且无法被选取。',
}

def clean_effect(ident, value):
    if ident in DISPLAY_EFFECT:
        return DISPLAY_EFFECT[ident]
    # Remove standalone counters, including those between two real rules.
    tracker = re.compile(r'(?:[^。·]+：)?(?:N%?|当前任务进度\s*/\s*\d+)')
    value = ' · '.join(part for part in value.split(' · ') if not tracker.fullmatch(part))
    value = re.sub(r'goldCoins(\d+)(?:金币)?', r'\1金币', value)
    value = re.sub(r'(技能急速|攻击特效|最大生命值|额外魔法抗性|韧性|攻击力|法术强度|治疗与护盾强度|冷却时间)(\d+%?)?\1', r'\2\1', value)
    for label, wording in {
        '【所选技能】技能': '指定技能', '【所选技能】': '指定技能', '指定技能 为': '指定技能为',
        '之后之后': '之后', '的的免疫': '的免疫', '属性锻造器【属性锻造器】': '属性锻造器',
        '评价（随等级）': '评价等级', '从每评价等级中': '从每个评价等级中', '适应之力40–100（随等级）适应之力': '40–100（随等级）适应之力',
        '获得治疗与护盾强度': '获得', '自动施放投掷': '自动投掷', '至多至10层': '最多10层',
        '生命值攻击特效': '生命值（攻击特效）', '魔法伤害攻击特效': '魔法伤害（攻击特效）',
        '你获25–200': '你获得25–200', '所选技能': '指定技能', '， · ': '。 · ',
    }.items():
        value = value.replace(label, wording)
    if not value or re.search(r'N|goldCoins|KiwiAugment|当前任务进度', value):
        raise ValueError(f'Review dynamic tooltip for {ident}')
    return value

pool = {}
excluded = []
for slug, row in rows.items():
    name = attr(row, 'alt')
    ident = by_slug.get(slug) or by_name.get(name) or slug.replace('-', '_')
    stages = [int(n) for n in re.findall(r'阶段 ([1-4])', row)]
    if '不分阶段' in row:
        stages = [1, 2, 3, 4]
    if not stages:
        excluded.append(ident)
        continue
    old = previous.get(ident, {})
    rarity = attr(row, 'data-rarity')
    assert name and rarity in ('silver', 'gold', 'prismatic') and ident not in pool
    if ident not in SUMMARY and not old.get('effect'):
        raise SystemExit(f'New card needs detail review: {slug}')
    pool[ident] = {
        **old, 'id': ident, 'name': name, 'slug': old.get('slug', slug),
        'english': old.get('english') or english[norm(slug)], 'rarity': rarity,
        'effect': SUMMARY.get(ident) or clean_effect(ident, old['effect']),
        'offerStages': stages, 'isNew': ident in NEW, 'pickRate': None,
        'icon': attr(row, 'src'), 'sourceUrl': KIT + '/' + slug,
        'source': 'ARAMKit 16.24 / Riot 26.22–26.24 摘要' if ident in SUMMARY else old['source'],
        'sourcePatch': PATCH if ident in SUMMARY else old['sourcePatch'],
        'modelNote': '文字团战采用简化效果，技能专属触发、实时距离与连锁频率不等同客户端。'
    }

assert len(pool) == 235 and set(SUMMARY) <= pool.keys()
assert previous.keys() - pool.keys() == COMPAT, 'Review any newly missing old IDs before migrating saves'
assert {a['id'] for a in champions} >= {a['id'] for a in read('champions')}
assert {a['id'] for a in items} >= existing.keys()
legacy = {key: {**previous[key], 'effect': clean_effect(key, previous[key]['effect']),
                'offerStages': [], 'isNew': False} for key in COMPAT}
augments = sorted([*pool.values(), *legacy.values()], key=lambda a: a['id'])
meta = {
    'patch': PATCH, 'compatibleSavePatches': ['26.21', PATCH], 'ddragonVersion': DD,
    'statsDate': stats_date, 'checkedAt': CHECKED,
    'generatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'releaseId': 'verified-26.24-20261222',
    'sources': {
        'champions': champions_source, 'items': items_source, 'augments': KIT, 'augmentCatalog': MAYHEM,
        'patchNotes': PATCH_URL, 'patchNotes22': PATCH_URL.replace('26-24', '26-22'),
        'patchNotes23': PATCH_URL.replace('26-24', '26-23'),
        'versionIndex': 'https://ddragon.leagueoflegends.com/api/versions.json'
    },
    'counts': {'champions': len(champions), 'items': len(items), 'augments': len(augments), 'offerableAugments': len(pool)},
    'dataCoverage': {
        'catalogPatch': PATCH, 'newAugmentsSince26_21': sorted(NEW), 'removedFromOffers': sorted(COMPAT),
        'unconfirmedExcluded': sorted(set(excluded) - COMPAT),
        'retainedOldDescriptions': [a['id'] for a in augments if a['sourcePatch'] != PATCH],
        'statistics': '已核对目录中的名称、稀有度与阶段。未导入新选取率，抽取与战斗概率由本站定义。',
        'simulation': '七波团战、伤亡判定、经济、成长速度和彩蛋概率由本站模拟。',
        'growth': '成长值由本局团战累计，尚无可核验的全服终局平均叠层。',
        'limits': 'Data Dragon 基础属性不含全部模式专属调整。35 项新增或改动效果已复核，其余沿用 26.21 说明。'
    }
}
for label, data in [('champions', champions), ('items', items), ('augments', augments), ('meta', meta)]:
    write(label, data)
print(json.dumps({'patch': PATCH, 'counts': meta['counts']}, ensure_ascii=False))
