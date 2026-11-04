"""纯标准库的判别模型：高斯朴素贝叶斯 + 有序阈值切分。

为什么不用 LightGBM/GBDT
------------------------
评测环境没有 pandas / numpy / LightGBM，而比赛要求离线可复现、零外部依赖。
这批判定任务的类别信息主要体现在**各频段幅值的相对形态**（BPFO/BPFI/BSF/啮合/1X），
在对数变换后近似条件高斯，高斯朴素贝叶斯（GNB）足以把几乎确定性的频谱签名分开，
并且天然给出**逐特征加性分解**——这对 F-09 的证据与可解释性是刚性需求：

    log P(c|x) = log P(c) + Σ_j [ -½log(2πσ²_cj) - (x_j-μ_cj)²/(2σ²_cj) ]

每个特征的贡献项就是该模型下精确的 Shapley 值（加性模型的 Shapley 分解唯一），
不需要近似采样，答辩现场可以逐项复核。
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

_TWO_PI = 2.0 * math.pi


@dataclass
class GaussianNB:
    """对角协方差高斯朴素贝叶斯。"""

    classes: list[str] = field(default_factory=list)
    log_prior: list[float] = field(default_factory=list)
    means: list[list[float]] = field(default_factory=list)
    variances: list[list[float]] = field(default_factory=list)
    active: list[int] = field(default_factory=list)
    temperature: float = 1.0

    # ---------------------------------------------------------------- 训练

    def fit(
        self,
        rows: list[list[float]],
        labels: list[str],
        var_floor_frac: float = 0.01,
        var_floor_abs: float = 1e-6,
    ) -> "GaussianNB":
        if len(rows) != len(labels):
            raise ValueError("特征与标签数量不一致")
        if not rows:
            raise ValueError("训练集为空")

        n_features = len(rows[0])
        self.classes = sorted(set(labels))
        self.active = [
            index
            for index in range(n_features)
            if _variance([row[index] for row in rows]) > var_floor_abs
        ]

        # 全局方差用于给类内方差设下限，避免“某类某列全同值”时似然爆炸
        global_var = [_variance([row[index] for row in rows]) for index in range(n_features)]

        counts = {name: 0 for name in self.classes}
        sums = {name: [0.0] * n_features for name in self.classes}
        for row, label in zip(rows, labels):
            counts[label] += 1
            bucket = sums[label]
            for index in self.active:
                bucket[index] += row[index]

        total = len(rows)
        self.log_prior = []
        self.means = []
        self.variances = []
        for name in self.classes:
            count = counts[name]
            mean = [0.0] * n_features
            for index in self.active:
                mean[index] = sums[name][index] / count
            variance = [0.0] * n_features
            for index in self.active:
                variance[index] = _variance(
                    [row[index] for row, label in zip(rows, labels) if label == name]
                )
            # 方差下限：至少保留全局方差的 var_floor_frac，防止单值列把似然推到无穷
            for index in self.active:
                floor = max(var_floor_abs, var_floor_frac * global_var[index])
                variance[index] = max(variance[index], floor)
            self.log_prior.append(math.log(count / total))
            self.means.append(mean)
            self.variances.append(variance)
        return self

    # ---------------------------------------------------------------- 推理

    def log_joint(self, row: list[float]) -> list[float]:
        """返回每类的对数联合概率。"""
        totals, _ = self._decompose(row)
        return totals

    def log_joint_with_contributions(self, row: list[float]) -> tuple[list[float], list[dict[int, float]]]:
        return self._decompose(row)

    def _decompose(self, row: list[float]) -> tuple[list[float], list[dict[int, float]]]:
        totals: list[float] = []
        contributions: list[dict[int, float]] = []
        for class_index in range(len(self.classes)):
            total = self.log_prior[class_index]
            terms: dict[int, float] = {}
            mean = self.means[class_index]
            variance = self.variances[class_index]
            for index in self.active:
                diff = row[index] - mean[index]
                term = -0.5 * math.log(_TWO_PI * variance[index]) - 0.5 * diff * diff / variance[index]
                terms[index] = term
                total += term
            totals.append(total)
            contributions.append(terms)
        return totals, contributions

    def posterior(self, row: list[float]) -> dict[str, float]:
        totals = self.log_joint(row)
        scaled = [value / max(self.temperature, 1e-6) for value in totals]
        peak = max(scaled)
        weights = [math.exp(value - peak) for value in scaled]
        normalizer = sum(weights)
        return {name: weight / normalizer for name, weight in zip(self.classes, weights)}

    def predict(self, row: list[float]) -> str:
        totals = self.log_joint(row)
        return self.classes[max(range(len(totals)), key=lambda i: totals[i])]

    def fit_temperature(
        self, rows: list[list[float]], labels: list[str], candidates: tuple[float, ...] = ()
    ) -> float:
        """在验证折上按负对数似然选温度，缓解强相关特征导致的过度自信。"""
        if not candidates:
            candidates = (1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 64.0, 128.0)
        best, best_loss = self.temperature, float("inf")
        index_of = {name: i for i, name in enumerate(self.classes)}
        for candidate in candidates:
            self.temperature = candidate
            loss = 0.0
            for row, label in zip(rows, labels):
                probs = self.posterior(row)
                loss -= math.log(max(probs.get(label, 0.0), 1e-12))
            if loss < best_loss:
                best, best_loss = candidate, loss
        self.temperature = best
        return best

    # ---------------------------------------------------------------- 序列化

    def to_dict(self, keep_features: int) -> dict:
        return {
            "classes": self.classes,
            "log_prior": [round(v, 8) for v in self.log_prior],
            "means": [[round(v, 8) for v in row] for row in self.means],
            "variances": [[round(v, 10) for v in row] for row in self.variances],
            "active": list(self.active),
            "temperature": self.temperature,
            "n_features": keep_features,
        }

    @classmethod
    def from_dict(cls, payload: dict) -> "GaussianNB":
        model = cls(
            classes=list(payload["classes"]),
            log_prior=list(payload["log_prior"]),
            means=[list(row) for row in payload["means"]],
            variances=[list(row) for row in payload["variances"]],
            active=list(payload["active"]),
            temperature=float(payload.get("temperature", 1.0)),
        )
        return model

    # ---------------------------------------------------------------- 掩码

    def masked_posterior(self, row: list[float], allowed: dict[str, float]) -> dict[str, float]:
        """在候选先验受限的类子集上重新归一化。

        用于“已判定故障类型后，只在与之相容的根因/部位候选里排序”，
        避免模型给出物理上不可能的根因。
        """
        totals, _ = self._decompose(row)
        index_of = {name: i for i, name in enumerate(self.classes)}
        scores: dict[str, float] = {}
        for name, prior in allowed.items():
            position = index_of.get(name)
            if position is None:
                continue
            # 去掉全局先验、换成条件先验（类型已知）
            scores[name] = totals[position] - self.log_prior[position] + math.log(max(prior, 1e-12))
        if not scores:
            return {}
        peak = max(scores.values())
        weights = {name: math.exp(value - peak) for name, value in scores.items()}
        normalizer = sum(weights.values())
        return {name: weight / normalizer for name, weight in weights.items()}


def _variance(values: list[float]) -> float:
    if not values:
        return 0.0
    mean = sum(values) / len(values)
    return sum((value - mean) ** 2 for value in values) / len(values)


# ---------------------------------------------------------------------- 有序阈值


def fit_ordinal_thresholds(
    scores: list[float], levels: list[int], n_bins: int = 256
) -> list[float]:
    """在连续分数上拟合有序切分点，使分级准确率最大。

    ``levels`` 为 0..K-1 的单调等级。返回 K-1 个切点：``score < cut[0]`` 判为 0 级，
    ``cut[i-1] <= score < cut[i]`` 判为 i 级，最后一个切点之上判为 K-1 级。

    线性扫描 + 前缀和 DP，复杂度 O(n_bins²·K)，在 4000 样本上毫秒级。
    """
    if not scores:
        raise ValueError("无分数可用于拟合阈值")
    order = sorted(range(len(scores)), key=lambda i: scores[i])
    s_sorted = [scores[i] for i in order]
    l_sorted = [levels[i] for i in order]
    n_levels = max(levels) + 1

    # 分箱：按样本数均分，避免极端值把区间挤成空箱
    n_bins = max(8, min(n_bins, len(s_sorted)))
    bin_of = 0
    counts = [[0] * n_levels for _ in range(n_bins)]
    bin_first_score = [0.0] * n_bins
    bin_last_score = [0.0] * n_bins
    step = len(s_sorted) / n_bins
    for position in range(len(s_sorted)):
        target_bin = min(n_bins - 1, int(position / step))
        counts[target_bin][l_sorted[position]] += 1
        if target_bin != bin_of and position > 0:
            bin_last_score[bin_of] = s_sorted[position - 1]
            bin_first_score[target_bin] = s_sorted[position]
            bin_of = target_bin
        elif position == 0:
            bin_first_score[0] = s_sorted[0]
        bin_last_score[bin_of] = s_sorted[position]

    prefix = [[0] * (n_bins + 1) for _ in range(n_levels)]
    for level in range(n_levels):
        running = 0
        for b in range(n_bins):
            running += counts[b][level]
            prefix[level][b + 1] = running

    def gain(start: int, end: int, level: int) -> int:
        return prefix[level][end] - prefix[level][start]

    n_cuts = n_levels - 1
    # dp[c][b] = 用 c 个切点把前 b 个箱分成 c+1 段的最大命中数
    negative = -1
    dp = [[negative] * (n_bins + 1) for _ in range(n_cuts + 1)]
    backtrack = [[0] * (n_bins + 1) for _ in range(n_cuts + 1)]
    for b in range(1, n_bins + 1):
        dp[0][b] = gain(0, b, 0)
    for c in range(1, n_cuts + 1):
        for b in range(c + 1, n_bins + 1):
            best, best_start = negative, c
            for start in range(c, b):
                if dp[c - 1][start] < 0:
                    continue
                value = dp[c - 1][start] + gain(start, b, c)
                if value > best:
                    best, best_start = value, start
            dp[c][b] = best
            backtrack[c][b] = best_start

    cuts: list[float] = []
    b = n_bins
    for c in range(n_cuts, 0, -1):
        start = backtrack[c][b]
        # 切点取在第 start 箱左边界之前，即上一箱末值与下一箱首值之间
        left = bin_last_score[start - 1] if start > 0 else bin_first_score[0]
        right = bin_first_score[start]
        cuts.append((left + right) / 2.0)
        b = start
    cuts.reverse()
    return cuts


def apply_thresholds(score: float, cuts: list[float]) -> int:
    level = 0
    for cut in cuts:
        if score >= cut:
            level += 1
        else:
            break
    return level


__all__ = ["GaussianNB", "fit_ordinal_thresholds", "apply_thresholds"]
