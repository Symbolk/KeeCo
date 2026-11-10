# 从私有 test 修订导出公开源码

在私有仓库维护并评审导出清单。每行固定一个公开路径、一个 Git 文件模式和一份确切内容。私有仓库后续修改该文件时，旧清单会拒绝导出。未列入清单的新文件自动留在私有仓库。

## 清单格式

在专用目录中提交 `manifest.tsv`，UTF-8、LF 换行、无表头、无空行。下表的列使用实际的 Tab 分隔。

| 列        | 值                                                                |
| --------- | ----------------------------------------------------------------- |
| 1         | Git 模式，普通文件 `100644` 或可执行文件 `100755`                 |
| 2         | 经评审内容的完整小写 Git blob OID                                 |
| 3         | 公开树相对路径，通常同时是私有源路径                              |
| 4（可选） | 精确等于 `<清单所在目录>/overrides/<公开路径>` 的私有替代文件路径 |

可从 `git ls-tree -r <已审私有提交> -- <精确源路径>` 读取模式和 blob OID。修改、增加或移除清单行时，评审对应源码差异；新增归档须一并核验内容、来源和公开仓库中的校验表。清单、其父目录下的工具及替代文件原路径都不能作为公开目标。适合使用替代文件的例子包括开发说明、忽略规则及按公开树生成的发布清单。

导出器接受当前公开树使用的便携 ASCII 路径（字母、数字及 `._@+()-`）。会拒绝绝对路径、穿越、链接、子模块、大小写或文件/目录冲突、Git 元数据、本机私有目录名及 Windows 设备名。

## 私有 CI 或人工复核

运行环境需要 Python 3.9+、Git 和已取得对象的 POSIX 文件系统。将 `PRIVATE_REPO`、`PRIVATE_COMMIT`、`MANIFEST` 和 `EXPORTER` 分别设为私有仓库、完整 test 提交 OID、已提交清单的相对路径及已评审导出器的仓内相对路径。使用审核过的修订或受保护 CI 配置固定脚本和清单来源。工作目录应仅供本次作业使用。

```sh
set -eu
PRIVATE_REPO=$(git rev-parse --show-toplevel)
PRIVATE_COMMIT=$(git -C "$PRIVATE_REPO" rev-parse --verify "refs/heads/test^{commit}")
MANIFEST=scripts/public-projection/manifest.tsv
EXPORTER=scripts/public-projection/export_public_tree.py
scratch=$(mktemp -d)
scratch=$(cd "$scratch" && pwd -P)
git --no-replace-objects -C "$PRIVATE_REPO" cat-file blob "$PRIVATE_COMMIT:$EXPORTER" > "$scratch/export.py"
python3 "$scratch/export.py" --repo "$PRIVATE_REPO" --commit "$PRIVATE_COMMIT" \
  --manifest "$MANIFEST" --output "$scratch/public"
```

导出目录须尚不存在，父目录须为实际路径。输出仅含清单文件，保留可执行位。导出会逐文件复算 blob OID，不读取未提交的源文件、清单或替代物。在独立公开仓库中建立提交后，设置 `PUBLIC_REPO` 与 `PUBLIC_COMMIT`，用另一个新目录验证所有公开路径、模式和内容。

```sh
python3 "$scratch/export.py" --repo "$PRIVATE_REPO" --commit "$PRIVATE_COMMIT" \
  --manifest "$MANIFEST" --output "$scratch/verified" \
  --compare-repo "$PUBLIC_REPO" --compare-commit "$PUBLIC_COMMIT"
```

新公开提交仍须另行核验父提交来自已审核的公开历史。不要给公开仓库添加私有 remote、对象引用或 alternates。运行公开树自己的 `scripts/check-public-source.mjs`（在独立、有完整索引的公开检出中）和 `node scripts/release-manifest.mjs --verify-source`。人工检查自己的配置、交付物及归档内容是否可公开，避免对未经评审的全树批量刷新 OID。完成后清理本次 scratch 目录。

运行 `python3 test_export_public_tree.py` 可在本地临时仓库复查正常导出与拒绝路径。

## English

Pin a reviewed private commit and keep an explicit, content-pinned TSV manifest in a dedicated directory. Each row contains mode, Git blob OID and public path, optionally followed by the exact committed replacement path under the manifest directory's `overrides/` subtree. Run the commands above in private CI. The first command exports regular files into a fresh directory. The second checks that every path, mode and blob matches an independent public commit. Review public ancestry, credentials, archive provenance and the public source receipt separately.
