# -*- coding: utf-8 -*-
"""OFFICE-FIX-05 台账跨视图一致性审计（只读，不改任何台账文件）。

核对四个活视图：交付总表 CSV、实施台账 JSON/Markdown、交付清单 Markdown。
任何一项不符即非零退出；用于批53同步后的可复跑验证与后续每批收口前复查。

用法：python3 scripts/acceptance/office-ledger-audit.py
"""

import collections
import csv
import json
import re
import sys

CHECKLIST_MD = 'docs/plans/2026-10-13-document-office-delivery-checklist.md'
CHECKLIST_CSV = 'docs/plans/2026-10-13-document-office-delivery-checklist.csv'
LEDGER_MD = 'docs/plans/2026-10-14-document-office-implementation-ledger.md'
LEDGER_JSON = 'docs/plans/2026-10-14-document-office-implementation-ledger.json'

IMPLEMENTATION_ENUM = ['待逐项复核', '未实现', '部分实现', '实现待验']
DELIVERY_ENUM = ['未验收', '验收通过']
EXPECTED_STAGES = {'R0': 52, 'R1': 54, 'R2': 5}
R2_IDS = {'W-10', 'X-14', 'P-11', 'D-07', 'C-06'}

errors = []


def check(condition, message):
    if not condition:
        errors.append(message)


def main():
    # ---- CSV 结构与词表 ----
    with open(CHECKLIST_CSV, encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        csv_rows = list(reader)
    csv_by_id = {r['编号']: r for r in csv_rows}
    check(len(csv_rows) == 111, 'CSV 行数 %d != 111' % len(csv_rows))
    check(len(csv_by_id) == len(csv_rows), 'CSV 编号存在重复')
    stage_counts = collections.Counter(r['交付阶段'] for r in csv_rows)
    check(
        dict(stage_counts) == EXPECTED_STAGES,
        'CSV 阶段分布 %s != %s' % (dict(stage_counts), EXPECTED_STAGES)
    )
    for r in csv_rows:
        check(
            r['交付状态'] in DELIVERY_ENUM,
            '%s 交付状态 %r 不在词表' % (r['编号'], r['交付状态'])
        )
        check(
            r['实现状态'] in IMPLEMENTATION_ENUM,
            '%s 实现状态 %r 不在词表' % (r['编号'], r['实现状态'])
        )
        has_pkg = bool(r['整改工作包'].strip())
        check(
            has_pkg == (r['编号'] not in R2_IDS),
            '%s 整改工作包应为%s' % (
                r['编号'], '空（R2）' if r['编号'] in R2_IDS else '非空（核心）'
            )
        )
    accepted_csv = sorted(
        r['编号'] for r in csv_rows
        if r['交付状态'] == '验收通过' and r['编号'] not in R2_IDS
    )

    # ---- JSON 结构、词表与汇总字段 ----
    with open(LEDGER_JSON) as f:
        ledger = json.load(f)
    entries = ledger['entries']
    json_by_id = {e['id']: e for e in entries}
    check(len(entries) == 111, 'JSON 条目 %d != 111' % len(entries))
    check(len(json_by_id) == len(entries), 'JSON 编号存在重复')
    check(
        set(json_by_id) == set(csv_by_id),
        'CSV/JSON 编号集合不一致：CSV独有 %s JSON独有 %s' % (
            sorted(set(csv_by_id) - set(json_by_id)),
            sorted(set(json_by_id) - set(csv_by_id))
        )
    )
    json_stage = collections.Counter(e['stage'] for e in entries)
    check(
        dict(json_stage) == EXPECTED_STAGES,
        'JSON 阶段分布 %s != %s' % (dict(json_stage), EXPECTED_STAGES)
    )
    for e in entries:
        check(
            e['status'] in DELIVERY_ENUM,
            '%s status %r 不在词表' % (e['id'], e['status'])
        )
        check(
            e['implementationStatus'] in IMPLEMENTATION_ENUM,
            '%s implementationStatus %r 不在词表（枚举外的自由文本应放 gap/notes）'
            % (e['id'], e['implementationStatus'])
        )
        check(bool(e.get('gap')), '%s 缺 gap 字段' % e['id'])
        check(bool(e.get('validation')), '%s 缺 validation（未通过用例映射）' % e['id'])
    actual_impl = collections.Counter(e['implementationStatus'] for e in entries)
    declared = ledger.get('implementationStateCounts', {})
    for key in IMPLEMENTATION_ENUM:
        check(
            declared.get(key) == actual_impl.get(key, 0),
            'implementationStateCounts.%s=%s 与实际 %d 不符'
            % (key, declared.get(key), actual_impl.get(key, 0))
        )
    accepted_json = sorted(
        e['id'] for e in entries
        if e['status'] == '验收通过' and e['id'] not in R2_IDS
    )
    rf = ledger.get('reviewFollowups', {})
    check(
        rf.get('coreAccepted') == len(accepted_json),
        'reviewFollowups.coreAccepted=%s 与实际验收通过核心数 %d 不符'
        % (rf.get('coreAccepted'), len(accepted_json))
    )
    check(
        rf.get('coreRemainingAcceptance') == 106 - len(accepted_json),
        'reviewFollowups.coreRemainingAcceptance 与 106-通过数不符'
    )

    # ---- CSV ↔ JSON 逐项一致 ----
    for i, r in csv_by_id.items():
        e = json_by_id[i]
        check(
            r['交付阶段'] == e['stage'],
            '%s 阶段 CSV=%s JSON=%s' % (i, r['交付阶段'], e['stage'])
        )
        check(
            r['交付状态'] == e['status'],
            '%s 交付状态 CSV=%s JSON=%s' % (i, r['交付状态'], e['status'])
        )
        check(
            r['实现状态'] == e['implementationStatus'],
            '%s 实现状态 CSV=%s JSON=%s' % (i, r['实现状态'], e['implementationStatus'])
        )

    # ---- Markdown 视图携带同一套当前统计 ----
    with open(LEDGER_MD, encoding='utf-8') as f:
        ledger_md = f.read()
    with open(CHECKLIST_MD, encoding='utf-8') as f:
        checklist_md = f.read()
    impl_counts = {k: actual_impl.get(k, 0) for k in IMPLEMENTATION_ENUM}
    for label, text in (('台账MD', ledger_md), ('总表MD', checklist_md)):
        check(
            ('待逐项复核%d' % impl_counts['待逐项复核']) in text.replace(' ', ''),
            '%s 未携带当前实现分类统计（待逐项复核%d）' % (label, impl_counts['待逐项复核'])
        )
        check(
            ('部分实现%d' % impl_counts['部分实现']) in text.replace(' ', ''),
            '%s 未携带当前实现分类统计（部分实现%d）' % (label, impl_counts['部分实现'])
        )
        check(
            re.search(r'0/106|0 / 106', text) is not None,
            '%s 未声明核心整项验收通过数 0/106' % label
        )

    # ---- 输出（三者不可相互替代） ----
    print('实现分类总数：', json.dumps(impl_counts, ensure_ascii=False))
    print('核心整项验收通过：%d/106' % len(accepted_json))
    if len(accepted_json) == 0:
        core_ids = sorted(
            i for i in csv_by_id if i not in R2_IDS
        )
        print('未验收核心ID（全部106）：', ' '.join(core_ids))
    else:
        print('未验收核心ID：', ' '.join(sorted(set(csv_by_id) - set(accepted_json) - R2_IDS)))
    if errors:
        print('\n不一致 %d 处：' % len(errors), file=sys.stderr)
        for message in errors:
            print(' -', message, file=sys.stderr)
        return 1
    print('四视图一致：CSV/JSON/台账MD/总表MD')
    return 0


if __name__ == '__main__':
    sys.exit(main())
