# -*- coding: utf-8 -*-
"""F-02 三表结构化与科目映射。

策略：模板优先（表头/科目关键词），不做任何“猜数”。
同一工作表可能存在左右双栏（元/万元）、期末/期初两列等异构布局，
因此以“块”为单位解析并评分择优，所有值保留 file/sheet/cell 溯源。
"""
import datetime
import re

import config
from valx import xlsxio

DATE_RE = re.compile(r"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日")
RANGE_RE = re.compile(r"(\d{4})\s*年\s*(\d{1,2})\s*[-—~至]\s*(\d{1,2})\s*月")
ISO_RE = re.compile(r"(\d{4})[-./](\d{1,2})[-./](\d{1,2})")
YEAR_RE = re.compile(r"(\d{4})\s*年")
NUM_RE = re.compile(r"^-?[\d,]+(\.\d+)?$")
# Excel 日期序列号可识别区间（1954~2119），用于表头被写成数字的报表
SERIAL_LOW, SERIAL_HIGH = 20000, 80000


def norm_label(s):
    if s is None:
        return ""
    s = str(s)
    s = s.replace("\u3000", "").replace(" ", "").replace("\n", "")
    s = s.replace("*", "").replace("：", "").replace(":", "")
    # 去掉括号注释（如“净利润(净亏损以"-"号填报)”“所有者权益(或股东权益)合计”）
    s = re.sub(r"[（(][^（()）]*[)）]", "", s)
    s = re.sub(r"^[一二三四五六七八九十]+、", "", s)
    s = re.sub(r"^\d+、", "", s)
    s = re.sub(r"^(其中|减|加)", "", s)
    s = s.strip("()（）")
    return s


def alias_map():
    out = {}
    for acct, names in config.ACCOUNT_ALIASES.items():
        for n in names:
            out[norm_label(n)] = acct
    return out


ALIASES = alias_map()


def match_account(text):
    key = norm_label(text)
    if key in ALIASES:
        return ALIASES[key]
    # 允许“营业收入(万元)”这类后缀
    for alias, acct in ALIASES.items():
        if alias and key.startswith(alias) and len(key) - len(alias) <= 6:
            return acct
    return None


def _excel_date(serial):
    """Excel 日期序列号 -> YYYY-MM-DD；非日期区间返回 None。"""
    try:
        serial = float(serial)
    except (TypeError, ValueError):
        return None
    if not (SERIAL_LOW <= serial <= SERIAL_HIGH):
        return None
    try:
        d = datetime.date(1899, 12, 30) + datetime.timedelta(days=int(serial))
    except (OverflowError, ValueError):
        return None
    # 报表期次只可能是月初或月末，用日号过滤掉恰好落在该区间的金额
    if d.day not in (1,) and d.day < 28:
        return None
    return d.strftime("%Y-%m-%d")


def canon_period(text):
    if text is None:
        return None
    s = str(text)
    m = DATE_RE.search(s) or ISO_RE.search(s)
    if m:
        return "%s-%02d-%02d" % (m.group(1), int(m.group(2)), int(m.group(3)))
    m = RANGE_RE.search(s)
    if m:
        return "%s-%02d~%02d" % (m.group(1), int(m.group(2)), int(m.group(3)))
    m = YEAR_RE.search(s)
    if m:
        return "%s年度" % m.group(1)
    for key in ("期末数", "期末余额", "期末"):
        if key in s:
            return "期末"
    for key in ("期初数", "期初余额", "期初"):
        if key in s:
            return "期初"
    for key in ("本期金额", "本期"):
        if key in s:
            return "本期"
    for key in ("上期金额", "上期"):
        if key in s:
            return "上期"
    return None


def period_sort_key(p):
    """跨“时点/区间/年度”三种写法统一排序（升序 = 由新到旧）。"""
    s = p or ""
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return (0, -(int(m.group(1)) * 100 + int(m.group(2))), -int(m.group(3)), 0)
    m = re.match(r"(\d{4})-(\d{2})~(\d{2})", s)
    if m:
        # 区间按“止月月末”折算，与同月时点并列时让时点排在前面
        return (0, -(int(m.group(1)) * 100 + int(m.group(3))), -31, 1)
    m = re.match(r"(\d{4})年度", s)
    if m:
        return (0, -(int(m.group(1)) * 100 + 12), -31, 1)
    order = {"期末": 3, "本期": 4, "期初": 5, "上期": 6}
    return (1, order.get(s, 9), 0, 0)


def detect_unit(text):
    if not text:
        return None
    for marker, unit in config.UNIT_PATTERNS:
        if marker in str(text):
            return unit
    return None


class Block(object):
    """同一科目列族（左栏/右栏、期末/期初）的一组取值。"""

    def __init__(self, label_col, value_cols, unit, sheet):
        self.label_col = label_col
        self.value_cols = list(value_cols)
        self.unit = unit
        self.sheet = sheet
        self.rows = []          # [(row, account, {col_letter: (value, ref)})]
        self.accounts = {}      # account -> {period: value}
        self.sources = {}       # (account, period) -> dict

    def score(self):
        s = 0.0
        for acct in ("revenue", "net_profit", "total_assets", "total_liabilities", "equity", "cash"):
            if acct in self.accounts:
                s += 2
        if self.balance_ok():
            s += 6
        s += 0.2 * len(self.accounts)
        return s

    def balance_ok(self):
        a = self.accounts.get("total_assets", {})
        l = self.accounts.get("total_liabilities", {})
        e = self.accounts.get("equity", {})
        if not (a and l and e):
            return False
        ok = 0
        for p, v in a.items():
            if p in l and p in e:
                base = max(abs(v), 1.0)
                if abs(v - (l[p] + e[p])) / base <= config.MONEY_TOLERANCE * 3:
                    ok += 1
        return ok > 0


def _infer_unit(block):
    """未声明单位时按金额量级反推：单个报表科目超过 1000 万元量级即视为“元”。"""
    if block.unit:
        return block.unit
    probe = []
    for acct in ("total_assets", "total_liabilities", "revenue", "net_profit"):
        probe.extend(abs(v) for v in (block.accounts.get(acct) or {}).values() if v)
    if probe and max(probe) >= config.UNIT_GUESS_THRESHOLD:
        return "元"
    return config.BASE_UNIT


def _parse_sheet(xs, path, period_cols_hint=None):
    """解析单表为若干 Block。

    同一工作表可能同时含资产负债表与利润表（各自有表头），也可能左右双栏
    （元/万元）。因此表头行、单位声明均按整表扫描，取值时按“最近的上方表头行”
    确定期次，避免把利润表的“2025年1-10月”误读为资产负债表日。
    """
    max_row = min(xs.max_row(), 400)
    max_col = xs.max_col()
    header_rows = []      # [(row, {col: period})]
    units = []            # [(row, col, unit)]
    for r in range(1, max_row + 1):
        periods, serials = {}, []
        for c in range(1, max_col + 1):
            txt = xs.text(r, c)
            if txt:
                p = canon_period(txt)
                if p:
                    periods[c] = p
                u = detect_unit(txt)
                if u:
                    units.append((r, c, u))
            cell = xs.get(r, c)
            if cell is not None:
                d = _excel_date(cell.value)
                if d:
                    serials.append((c, d))
        # 日期序列号只在表头区域（前 12 行）或同行已有文本期次时采信；
        # 同行若已出现金额量级数值，说明这是数据行而非表头行，禁止按日期识别
        money_like = 0
        for c in range(1, max_col + 1):
            cell = xs.get(r, c)
            if (cell is not None and isinstance(cell.value, (int, float))
                    and abs(cell.value) >= 1000 and not _excel_date(cell.value)):
                money_like += 1
        if serials and (len(periods) >= 2
                        or (r <= 12 and len(serials) >= 2 and money_like == 0)):
            for c, d in serials:
                periods.setdefault(c, d)
        if len(periods) >= 2:
            header_rows.append((r, periods))
    header = {}
    for _r, hp in header_rows:
        for c, p in hp.items():
            header.setdefault(c, p)

    def header_of(row, col):
        """返回 (最近上方表头行, 期间)；没有表头归属时行号为 None。"""
        for hr, hp in reversed(header_rows):
            if hr >= row:
                continue
            if col in hp:
                return hr, hp[col]
        return None, header.get(col)

    def period_of(row, col):
        return header_of(row, col)[1] or ("列%d" % col)

    # 逐行识别科目标签及其右侧连续数值
    blocks = {}
    for r in range(1, max_row + 1):
        for c in range(1, max_col + 1):
            label = xs.text(r, c)
            if not label or isinstance(label, float):
                continue
            acct = match_account(label)
            if not acct:
                continue
            vals = {}
            gap = 0
            group = None      # 本行数值所属的“表头组”，跨组即停止（不同面板不可拼接）
            for cc in range(c + 1, min(c + 9, max_col + 1)):
                cell = xs.get(r, cc)
                if cell is None or cell.value is None:
                    gap += 1
                    if gap > 8:
                        break
                    continue
                gap = 0
                if not isinstance(cell.value, (int, float)):
                    break
                hr, _p = header_of(r, cc)
                if hr is not None:
                    if group is None:
                        group = hr
                    elif hr != group:
                        break
                vals[cc] = (float(cell.value), cell.ref)
            if not vals:
                continue
            key = (c, tuple(vals.keys()))
            if key not in blocks:
                unit = None
                if units:
                    lo, hi = min(vals.keys()), max(vals.keys())

                    def ukey(u):
                        # 单位声明落在数值列内优先，其次按列距、再按行距
                        col_gap = 0 if lo <= u[1] <= hi else min(abs(u[1] - lo), abs(u[1] - hi))
                        return (col_gap, abs(u[0] - r))

                    unit = min(units, key=ukey)[2]
                blocks[key] = Block(c, vals.keys(), unit, xs.name)
            blocks[key].rows.append((r, acct, vals))

    result = []
    for block in blocks.values():
        block.col_period = {col: period_of(block.rows[0][0], col)
                            for col in sorted(block.value_cols)}
        for r, acct, vals in block.rows:
            for col, (v, ref) in vals.items():
                p = period_of(r, col)
                # 优先级：先到先得；同名科目重复保留首个并记录
                if p not in block.accounts.setdefault(acct, {}):
                    block.accounts[acct][p] = v
                    block.sources[(acct, p)] = {
                        "file": path, "sheet": block.sheet, "cell": ref, "raw": v,
                    }
        block.unit = _infer_unit(block)
        result.append(block)
    return result, header


def _scale_to_base(block):
    factor = config.UNIT_SCALE.get(block.unit or config.BASE_UNIT, 1.0)
    if factor == 1.0:
        return
    for acct, periods in block.accounts.items():
        for p in list(periods):
            periods[p] = periods[p] * factor
        for (a, pp), src in list(block.sources.items()):
            if a == acct:
                src["scale"] = factor


class FinancialData(object):
    def __init__(self, path):
        self.path = path
        self.accounts = {}       # account -> {period: 万元}
        self.sources = {}        # (account, period) -> source
        self.periods = []
        self.unit_notes = []
        self.layout = ""
        self.issues = []
        self.manual_confirm = []  # 需要人工确认的映射项
        self.statement_sheets = {}

    def get(self, acct, period=None):
        periods = self.accounts.get(acct) or {}
        if not periods:
            return None
        if period and period in periods:
            return periods[period]
        for p in self.periods:
            if p in periods:
                return periods[p]
        return None

    def period(self, idx=0):
        return self.periods[idx] if len(self.periods) > idx else None

    def latest(self):
        return self.period(0)

    def has(self, acct, period=None):
        return self.get(acct, period) is not None


def _merge_block(fd, block, sheet_role):
    for acct, periods in block.accounts.items():
        target = fd.accounts.setdefault(acct, {})
        for p, v in periods.items():
            if p not in target:
                target[p] = v
                src = block.sources.get((acct, p), {})
                fd.sources[(acct, p)] = dict(src)
    for (acct, p), src in block.sources.items():
        if (acct, p) not in fd.sources:
            fd.sources[(acct, p)] = dict(src)


# 可比公司/预测/估值计算类工作表不是标的自身报表，禁止当作三表解析
NON_STATEMENT_WORDS = ("可比", "乘数", "盈利预测", "价值比率", "权益价值", "占比", "溢余", "敏感性")
# 审计底稿的明细表命名（“19-国科恒泰”“3-北京信聿投资中心”），是投资标的而非被评估企业报表
DETAIL_SHEET_RE = re.compile(r"^\s*\d+\s*[-—－]")


def _resolve_sheet(xs, path, fd):
    """解析工作表并确定报表角色；表名不规范时按科目特征反向推断。"""
    if any(w in xs.name for w in NON_STATEMENT_WORDS):
        return None
    if DETAIL_SHEET_RE.match(xs.name):
        return None
    try:
        blocks, header = _parse_sheet(xs, path)
    except Exception as exc:  # noqa: BLE001
        fd.issues.append("解析失败 %s/%s: %s" % (path, xs.name, exc))
        return None
    if not blocks:
        return None
    role = _sheet_role(xs.name)
    if role == "other":
        role = _role_from_blocks(blocks)
    if role == "other":
        return None
    return role, blocks, header


def parse_capital(text):
    """把“42,857.1428万元”这类注册资本文本换算为万元数值。"""
    if not text:
        return None
    s = str(text).replace(",", "").replace("，", "")
    m = re.search(r"([\d.]+)", s)
    if not m:
        return None
    try:
        v = float(m.group(1))
    except ValueError:
        return None
    if "亿" in s:
        return v * 10000.0
    if "万" in s:
        return v
    return v / 10000.0     # 未标注单位按“元”处理


def _paid_in(blocks):
    """取一组解析块中的实收资本（万元），用于指认标的自身报表。"""
    vals = []
    for b in blocks:
        periods = b.accounts.get("paid_in_capital") or {}
        if not periods:
            continue
        latest = sorted(periods.items(), key=lambda kv: period_sort_key(kv[0]))[0][1]
        vals.append(latest * config.UNIT_SCALE.get(b.unit or config.BASE_UNIT, 1.0))
    return max(vals) if vals else None


def _merge_sheet_blocks(fd, blocks, role):
    """合并同一工作表的所有有效块：左右双栏（资产/负债权益）、元/万元双面板。"""
    primary = max(blocks, key=lambda b: b.score())
    _scale_to_base(primary)
    _merge_block(fd, primary, role)
    for b in blocks:
        if b is primary or b.score() < 1.0:
            continue
        _scale_to_base(b)
        _merge_block(fd, b, role)
    return primary


def _candidate_score(blocks):
    """候选工作表得分：主块得分 + 互补块加分，鼓励左右双栏合并。"""
    top = max(blocks, key=lambda b: b.score())
    bonus = sum(b.score() for b in blocks if b is not top and b.score() >= 1.0)
    return top.score() + min(3.0, 0.5 * bonus)


def _is_point_period(p):
    return bool(re.match(r"^\d{4}-\d{2}-\d{2}$", p or ""))


def _sanitize_periods(fd):
    """按科目性质清理期间标签，避免同一科目混入不同口径的期间。

    1) “列N”表示未识别到表头，仅在该科目还有其他有效期间时剔除；
    2) 流量科目（利润表/现金流量表）不应落在时点期间；
    3) 存量科目（资产负债表）不应落在年度/区间期间。
    """
    placeholder = re.compile(r"^列\d+$")
    for acct, periods in list(fd.accounts.items()):
        if len(periods) <= 1:
            continue
        named = [p for p in periods if not placeholder.match(p)]
        if named and len(named) < len(periods):
            for p in list(periods):
                if placeholder.match(p):
                    periods.pop(p, None)
                    fd.sources.pop((acct, p), None)
        if len(periods) <= 1:
            continue
        point = [p for p in periods if _is_point_period(p)]
        ranged = [p for p in periods if not _is_point_period(p)
                  and not placeholder.match(p)]
        if not point or not ranged:
            continue
        drop = point if acct in config.FLOW_ACCOUNTS else ranged
        for p in drop:
            periods.pop(p, None)
            fd.sources.pop((acct, p), None)


def _role_covered(fd, role):
    """主表是否已自带该报表（共享工作簿中其他公司的表不得混入）。"""
    if role == "income":
        return bool(fd.accounts.get("revenue") and fd.accounts.get("net_profit"))
    if role == "cashflow":
        return bool(fd.accounts.get("operating_cf") or fd.accounts.get("closing_cash"))
    return bool(fd.statement_sheets.get(role))


def _name_bonus(sheet_name):
    """表名符合三表模板时加分；审定数版本再优先（审计底稿同时留存未审/审定两版）。"""
    bonus = 0.0
    for _role, pats in config.SHEET_PATTERNS.items():
        if any(p in sheet_name for p in pats):
            bonus += 5.0
            break
    else:
        if "报表" in sheet_name:
            bonus += 2.0
    if "审定" in sheet_name:
        bonus += 1.5
    return bonus


def _select_candidate(candidates, capital):
    """选择标的自身报表：优先与注册资本吻合的工作表（共享工作簿含多家公司报表）。"""
    if capital:
        matched = [c for c in candidates
                   if c[4] and abs((_paid_in(c[4]) or 0) - capital) <= capital * 0.02]
        if matched:
            return max(matched, key=lambda c: (c[3] == "balance", c[0]))
    return max(candidates, key=lambda c: (c[3] == "balance", c[0] + _name_bonus(c[2])))


def load_financials(tf, data_root=None, registered_capital=None):
    """从 2-财务数据 目录解析三表。支持单表合并、独立三表、审定表。"""
    fd = FinancialData(tf.financial[0] if tf.financial else "")
    if not tf.financial:
        return fd

    capital = parse_capital(registered_capital) if registered_capital else None
    candidates = []
    for path in tf.financial:
        try:
            # 全表扫描：共享工作簿里标的自身报表可能叫“XX公司-报表”，
            # 按模板名过滤会把标的表排除在外，角色交由 _resolve_sheet 判定
            wb = xlsxio.read_workbook(path, max_rows=500)
        except Exception as exc:  # noqa: BLE001
            fd.issues.append("读取失败 %s: %s" % (path, exc))
            continue
        for xs in wb.sheets:
            resolved = _resolve_sheet(xs, path, fd)
            if not resolved:
                continue
            role, blocks, _header = resolved
            candidates.append((_candidate_score(blocks), path, xs.name, role, blocks))

    if not candidates:
        fd.issues.append("未识别到资产负债表/利润表模板（表头或科目不匹配）")
        return fd

    _, path, sheet_name, role, blocks = _select_candidate(candidates, capital)
    fd.path = path
    fd.layout = "%s · %s" % (role, sheet_name)
    fd.statement_sheets[role] = {"file": path, "sheet": sheet_name}
    primary = _merge_sheet_blocks(fd, blocks, role)
    fd.unit_notes.append({"sheet": sheet_name, "unit": primary.unit or config.BASE_UNIT})

    # 从同一文件补齐利润表/现金流量表（独立表或同表其他块）
    for path2 in tf.financial:
        if path2 == path:
            continue
        try:
            wb2 = xlsxio.read_workbook(path2, max_rows=500)
        except Exception:  # noqa: BLE001
            continue
        for xs2 in wb2.sheets:
            resolved2 = _resolve_sheet(xs2, path2, fd)
            if not resolved2:
                continue
            role2, blocks2, _ = resolved2
            if role2 == role or fd.statement_sheets.get(role2) or _role_covered(fd, role2):
                continue
            _merge_sheet_blocks(fd, blocks2, role2)
            fd.statement_sheets[role2] = {"file": path2, "sheet": xs2.name}

    # 同文件内其他角色表
    try:
        wb3 = xlsxio.read_workbook(path, max_rows=500)
        for xs3 in wb3.sheets:
            resolved3 = _resolve_sheet(xs3, path, fd)
            if not resolved3:
                continue
            role3, blocks3, _ = resolved3
            if role3 == role or fd.statement_sheets.get(role3) or _role_covered(fd, role3):
                continue
            if blocks3:
                _merge_sheet_blocks(fd, blocks3, role3)
                fd.statement_sheets[role3] = {"file": path, "sheet": xs3.name}
    except Exception:  # noqa: BLE001
        pass

    _sanitize_periods(fd)
    fd.periods = sorted({p for periods in fd.accounts.values() for p in periods},
                        key=period_sort_key)
    _reconcile_equity(fd)
    for acct in config.MANUAL_CONFIRM_ACCOUNTS:
        if acct in fd.accounts and len(fd.accounts[acct]) > 1:
            fd.manual_confirm.append({
                "account": acct,
                "periods": sorted(fd.accounts[acct].keys(), key=period_sort_key),
                "note": "同名科目存在多个期间/口径，已按期间并列，请评估师确认采用口径",
            })
    if primary.unit and primary.unit != config.BASE_UNIT:
        fd.issues.append("单位已由 %s 换算为 %s" % (primary.unit, config.BASE_UNIT))
    return fd


def _reconcile_equity(fd):
    """统一权益口径：equity=归母权益优先，equity_total=含少数股东权益。"""
    parent = fd.accounts.get("equity_parent") or {}
    total = fd.accounts.get("equity_total") or {}
    if parent:
        fd.accounts["equity"] = dict(parent)
        for p in parent:
            if ("equity_parent", p) in fd.sources:
                fd.sources[("equity", p)] = dict(fd.sources[("equity_parent", p)])
    elif total:
        fd.accounts["equity"] = dict(total)
    for p, v in (fd.accounts.get("equity") or {}).items():
        total.setdefault(p, v)
        if ("equity", p) in fd.sources and ("equity_total", p) not in fd.sources:
            fd.sources[("equity_total", p)] = dict(fd.sources[("equity", p)])
    if total:
        fd.accounts["equity_total"] = total


def _role_from_blocks(blocks):
    """表名不规范时，按解析出的科目推断报表类型。"""
    keys = set()
    for b in blocks:
        keys |= set(b.accounts)
    if keys & {"total_assets", "total_liabilities"}:
        return "balance"
    if keys & {"revenue", "net_profit"}:
        return "income"
    if keys & {"operating_cf", "closing_cash"}:
        return "cashflow"
    return "other"


def _sheet_role(name):
    for role, pats in config.SHEET_PATTERNS.items():
        for p in pats:
            if p in name:
                if role == "combined":
                    return "balance"
                return role
    if "资产负债" in name:
        return "balance"
    if "利润" in name or "损益" in name:
        return "income"
    if "现金流" in name:
        return "cashflow"
    return "other"


def derived_accounts(fd):
    """派生科目：有息负债。"""
    short = fd.accounts.get("short_loan", {})
    long_ = fd.accounts.get("long_loan", {})
    bond = fd.accounts.get("bond_payable", {})
    out = {}
    for p in fd.periods:
        parts = [short.get(p), long_.get(p), bond.get(p)]
        if any(v is not None for v in parts):
            out[p] = sum(v or 0.0 for v in parts)
    if out:
        fd.accounts["interest_bearing_debt"] = out
    return fd
