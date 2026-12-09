"""按 1 起算的 ID 查原文和各轮证据；--抽查 重现报告使用的 逐场景命中抽样。"""
import argparse
import json
import random
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    pick = parser.add_mutually_exclusive_group(required=True)
    pick.add_argument('--编号', type=int)
    pick.add_argument('--抽查', action='store_true')
    args = parser.parse_args()
    records = json.loads((HERE.parent/'data/RoleCS.json').read_bytes())
    db = sqlite3.connect((HERE/'逐轮证据.sqlite').as_uri()+'?mode=ro', uri=True)
    codes = {axis:list(db.execute('SELECT bit,label FROM code WHERE axis=? ORDER BY bit',(axis,))) for axis in ['scene','action','change']}
    if args.抽查:
        rng = random.Random(403107)
        for bit,name in codes['scene']:
            choices = list(db.execute('SELECT dialogue_id,turn_no FROM turn WHERE scene_mask & ? ORDER BY dialogue_id,turn_no',(bit,)))
            idx,j = rng.choice(choices)
            print(f'{name} | {idx}/T{j} | '+records[idx-1]['dialogue'][j-1]['text'])
    else:
        idx = args.编号
        if not 1 <= idx <= len(records):
            parser.error('编号超出数据范围')
        row = records[idx-1]
        print(f"#{idx} {row['source']}")
        masks = {n:(s,a,c) for n,s,a,c in db.execute('SELECT turn_no,scene_mask,action_mask,change_mask FROM turn WHERE dialogue_id=?',(idx,))}
        for j,t in enumerate(row['dialogue'],1):
            labels = [name for axis,mask in zip(codes,masks.get(j,())) for bit,name in codes[axis] if mask & bit]
            print(f"T{j} {t['speaker']} {t['text']}", ('〔'+'、'.join(labels)+'〕') if labels else '')
    db.close()

if __name__=='__main__':
    main()
