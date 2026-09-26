# KeeCo 品牌图形素材

根据 2026-09-24 提供的品牌展示图重新绘制。SVG 为可缩放主文件；PNG 和 ICO 为导出文件。原图只有展示图，没有独立矢量源，因此轮廓与渐变是按视觉参考重建，并非逐像素裁切。

## Logo

| 文件             | 用途                              |
| ---------------- | --------------------------------- |
| `logo-light.svg` | 浅色背景，黑色图形与 Kee，渐变 Co |
| `logo-dark.svg`  | 深色背景，白色图形与 Kee，渐变 Co |
| `logo-black.svg` | 单色黑，透明背景                  |
| `logo-white.svg` | 单色白，透明背景                  |

## 图标与标记

| 文件                                                                                   | 用途                        |
| -------------------------------------------------------------------------------------- | --------------------------- |
| `app-square.svg` / `app-round.svg`                                                     | 渐变方形应用图标 / 圆形头像 |
| `mono-black-square.svg` / `mono-black-round.svg`                                       | 白底黑色图标                |
| `mono-white-square.svg` / `mono-white-round.svg`                                       | 深底白色图标                |
| `mark-black.svg` / `mark-white.svg`                                                    | 透明底独立符号              |
| `favicon.svg` / `favicon-16.png` / `favicon-32.png` / `favicon-48.png` / `favicon.ico` | 浏览器图标                  |

`app-square-512.png`、`app-round-512.png` 与六个单色图标的 PNG 是高分辨率位图，`preview.png` 是一页预览。应用接入时，优先使用对应 SVG；favicon 使用 PNG 或 ICO。

## 项目接入

默认品牌图已接入 `src/client/shared/assets/`、`public/` 和 `src/client/index.html`。`/keeco.png` 保持现有 URL 并改为新方形图标；`/collaboration/keeco-ai-avatar.svg` 使用新圆形图标。企业自定义品牌上传仍由原有 branding 配置覆盖默认图。
