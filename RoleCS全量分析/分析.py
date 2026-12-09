"""用 Python 标准库重建全量证据库、汇总和可浏览清单。"""
import collections
import hashlib
import html
import json
import re
import sqlite3
from pathlib import Path

from 场景规则 import ACTIONS, CHANGES, load_scenarios

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SC = load_scenarios()
NAMES = [s[1] for s in SC]
RULES = [re.compile(s[2], re.I) for s in SC]
ACTION = [re.compile(p) for p in ACTIONS.values()]
CHANGE = [re.compile(p) for p in CHANGES.values()]
def hits(patterns, text):
    return [i for i, pattern in enumerate(patterns) if pattern.search(text)]

def bitmask(indices):
    return sum(1 << i for i in indices)

def dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'))

def main():
    raw = (ROOT / 'data/RoleCS.json').read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    spec = json.loads((ROOT / 'manifest.json').read_text(encoding='utf8'))
    assert digest == spec['files']['data/RoleCS.json']['sha256']
    data = json.loads(raw)
    topics = list(dict.fromkeys(row['source'] for row in data))
    count = collections.Counter()
    topics_n = collections.Counter()
    sc_n = collections.Counter()
    first_n = collections.Counter()
    per_source = collections.Counter()
    pairs = collections.Counter()
    action_n = collections.Counter()
    change_n = collections.Counter()
    examples = {}
    evidence_rows = []
    group_n = collections.Counter()
    group_first = collections.Counter()
    source_all = collections.Counter()
    scope_suspects = []
    other_domain = re.compile('洗衣机|饲料搅拌机|发电机故障|发动机.{0,4}(响|启动)|宽带.{0,5}断网|电脑.{0,5}蓝屏|蓝屏.{0,3}(三次|死机)|湿毛巾敷额头|维修空调|上门修理')
    lengths = []
    tmp = HERE / '逐轮证据.tmp'
    db = sqlite3.connect(tmp)
    db.executescript('''
    DROP TABLE IF EXISTS dialogue; DROP TABLE IF EXISTS turn; DROP TABLE IF EXISTS code;
    CREATE TABLE dialogue(id INTEGER PRIMARY KEY, source TEXT, utterances INTEGER);
    CREATE TABLE turn(dialogue_id INTEGER, turn_no INTEGER, scene_mask INTEGER, action_mask INTEGER,
                      change_mask INTEGER, PRIMARY KEY(dialogue_id,turn_no)) WITHOUT ROWID;
    CREATE TABLE code(axis TEXT, bit INTEGER, label TEXT, pattern TEXT, PRIMARY KEY(axis,bit)) WITHOUT ROWID;
    ''')
    for axis, mapping in [('scene', dict(zip(NAMES,[s[2] for s in SC]))), ('action', ACTIONS), ('change', CHANGES)]:
        db.executemany('INSERT INTO code VALUES(?,?,?,?)', [(axis, 1 << i, k, v) for i,(k,v) in enumerate(mapping.items())])
    for idx, row in enumerate(data,1):
        source = row['source']
        dialogue = row['dialogue']
        db.execute('INSERT INTO dialogue VALUES(?,?,?)',(idx,source,len(dialogue)))
        topics_n[source] += 1
        count['话语'] += len(dialogue)
        seen, acts, changes, initial = set(), set(), set(), set()
        user_count = 0
        turns = []
        groups_in_opening = set()
        first_seen = {}
        later_new_group = False
        other_hit = False
        for j,turn in enumerate(dialogue,1):
            if turn['speaker'] != '客户':
                continue
            user_count += 1
            msg = turn['text']
            other_hit |= bool(other_domain.search(msg))
            ss, aa = hits(RULES,msg), hits(ACTION,msg)
            cc = hits(CHANGE,msg) if user_count > 1 else []
            turns.append((idx,j,bitmask(ss),bitmask(aa),bitmask(cc)))
            count['有场景客户话语'] += bool(ss)
            if user_count == 1:
                initial.update(ss)
                groups_in_opening = {SC[i][0] for i in ss}
            elif groups_in_opening and any(SC[i][0] not in groups_in_opening for i in ss):
                later_new_group = True
            for i in ss:
                first_seen.setdefault(i,j)
                examples.setdefault(i,(idx,j))
            seen.update(ss)
            acts.update(aa)
            changes.update(cc)
        db.executemany('INSERT INTO turn VALUES(?,?,?,?,?)', turns)
        count['客户话语'] += user_count
        count['命中对话'] += bool(seen)
        count['首句命中对话'] += bool(initial)
        count['多场景对话'] += len(seen) >= 2
        count['首句多场景'] += len(initial) >= 2
        count['首句有命中且后续新增场景'] += bool(initial and (seen-initial))
        count['首句有命中且后续新增业务域'] += later_new_group
        count['有变化措辞'] += bool(changes)
        count['首句无命中且后续有命中'] += bool(seen and not initial)
        lengths.append(user_count)
        sc_n.update(seen)
        first_n.update(initial)
        action_n.update(acts)
        change_n.update(changes)
        group_n.update({SC[i][0] for i in seen})
        group_first.update(groups_in_opening)
        source_all[source] += bool(seen)
        if other_hit:
            scope_suspects.append(idx)
        per_source.update((i,source) for i in seen)
        sorted_seen = sorted(seen)
        pairs.update((a,b) for j,a in enumerate(sorted_seen) for b in sorted_seen[j+1:])
        evidence_rows.append([topics.index(source),[[i,first_seen[i]] for i in sorted_seen],bitmask(acts),bitmask(changes)])
    db.commit()
    assert db.execute('SELECT COUNT(*) FROM turn').fetchone()[0] == count['客户话语']
    course = json.loads((ROOT / 'statistics.json').read_text(encoding='utf8'))['RoleCS']
    assert len(data) == course['dialogues'] and count['话语'] == course['utterances'] and topics_n == course['topics']
    assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
    db.close()
    tmp.replace(HERE / '逐轮证据.sqlite')
    count['对话'] = len(data)
    count['客服话语'] = count['话语'] - count['客户话语']
    lengths.sort()
    info = dict(sha256=digest,counts=count,topics=topics_n,source_matched=source_all,
                group_dialogues=dict(sorted(group_n.items())),group_opening=dict(sorted(group_first.items())),
                cross_industry_screen={'pattern':other_domain.pattern,'dialogue_ids':scope_suspects},
                user_turns={'min':lengths[0], 'median':(lengths[(len(lengths)-1)//2]+lengths[len(lengths)//2])/2,
                            'p90_nearest_rank':lengths[(len(lengths)*9+9)//10-1],'max':lengths[-1]},
                actions={n:action_n[i] for i,n in enumerate(ACTIONS)},changes={n:change_n[i] for i,n in enumerate(CHANGES)},
                cooccurrences=[(NAMES[a],NAMES[b],v) for (a,b),v in pairs.most_common(12)],
                scenarios=[dict(group=g,name=n,dialogues=sc_n[i],opening=first_n[i],later_only=sc_n[i]-first_n[i],
                                source={s:per_source[i,s] for s in topics},example=examples.get(i),feature=f,check=c)
                           for i,(g,n,_,f,c) in enumerate(SC)])
    (HERE/'统计汇总.json').write_text(json.dumps(info, ensure_ascii=False,indent=2),encoding='utf8')
    catalog = []
    for i,(group,name,_,feature,check) in enumerate(SC):
        catalog.append('<tr><td>'+ '</td><td>'.join(map(html.escape,map(str,[group,name,sc_n[i],first_n[i],sc_n[i]-first_n[i],feature,check]))) +'</td></tr>')
    template=(HERE/'浏览模板.html').read_text(encoding='utf8')
    for token,value in {'{{CATALOG}}':''.join(catalog),'{{NAMES}}':dump(NAMES),'{{TOPICS}}':dump(topics),'{{ROWS}}':dump(evidence_rows),'{{ACTIONS}}':dump(list(ACTIONS)),'{{CHANGES}}':dump(list(CHANGES))}.items():
        template=template.replace(token,value)
    (HERE/'场景与功能浏览器.html').write_text(template,encoding='utf8')
    print(json.dumps({k:v for k,v in info.items() if k not in ('scenarios','cooccurrences')},ensure_ascii=False,indent=2))

if __name__ == '__main__':
    main()
