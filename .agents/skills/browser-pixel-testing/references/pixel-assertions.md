# 像素采集和断言示例

以下代码是嵌入现有 Playwright/Vitest 测试的模板。`svg` 必须由被测产品渲染器生成；`page` 使用现有测试浏览器创建。画布尺寸、像素阈值和坐标范围根据夹具确定。

## 从透明 SVG 采集 RGBA

对于自包含的 SVG，可以使用浏览器的 SVG 图片解码和 Canvas 光栅化路径：

```ts
const pixels = await page.evaluate(
  async ({ svg, width, height }) => {
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await image.decode();

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);
    return { width, height, rgba: Array.from(data) };
  },
  { svg, width: 400, height: 120 }
);
```

小夹具可以传回 RGBA 数组。较大的图片应在 `page.evaluate` 内计算统计信息，只传回边界、列轮廓等结果，减少序列化成本。

这个路径验证 SVG 作为图片的浏览器渲染。它不能替代页面中的内联 SVG 测试：图片中的外部字体、外部资源和页面样式可能不可用。依赖这些资源的测试应加载实际组件，等待资源就绪，再采集页面截图并用项目已有的 PNG 解码工具读取像素。不要为省事将渲染依赖悄悄换成另一套字体或估算宽度。

## 逐行统计

在透明背景、目标同色的夹具中：

```ts
const rows: Array<{ y: number; left: number; right: number; count: number }> = [];
for (let y = 0; y < pixels.height; y++) {
  const xs: number[] = [];
  for (let x = 0; x < pixels.width; x++) {
    const alpha = pixels.rgba[(y * pixels.width + x) * 4 + 3]!;
    if (alpha > 128) xs.push(x);
  }
  if (xs.length) rows.push({ y, left: xs[0]!, right: xs.at(-1)!, count: xs.length });
}

expect(rows.length).toBeGreaterThan(0);
expect(rows.every((row) => row.count === row.right - row.left + 1)).toBe(true);
```

最后一条只验证每个非空像素行内部没有空洞，尚不足以验证整条线均匀。继续比较各行端点，或采用下面的逐列方法。断言实际宽度和位置，防止一小段孤立线条也通过。

## 比较内部采样列的厚度

先根据夹具独立确定连续线段的内部范围，避开端点抗锯齿。简单的单条线夹具也可以使用像素边界推导内部范围，但应额外断言总体宽度，防止漏画部分改变边界后仍通过。

```ts
const left = Math.min(...rows.map((row) => row.left));
const right = Math.max(...rows.map((row) => row.right));
expect(right - left + 1).toBeGreaterThan(100); // 仅适用于此固定夹具

const columns: number[][] = [];
for (let x = left + 2; x <= right - 2; x++) {
  const ys: number[] = [];
  for (let y = 0; y < pixels.height; y++) {
    if (pixels.rgba[(y * pixels.width + x) * 4 + 3]! > 128) ys.push(y);
  }
  columns.push(ys);
}
expect(columns.length).toBeGreaterThan(0);
expect(columns[0]!.length).toBeGreaterThan(0);
for (const ys of columns) expect(ys).toEqual(columns[0]);
```

这会要求内部每一列的可见纵坐标相同：高度偏移、间断和粗细差异都会失败。如果需要允许抗锯齿误差，应比较顶部、底部和厚度，并设定经过验证的像素容差。不要用足以掩盖一个文字片段明显变细的容差。

alpha 阈值不能发现所有亚像素亮度差异。需要验证视觉浓淡一致时，在同色夹具中比较内部列的完整 alpha 轮廓，并明确允许的误差。多颜色下划线应按预期颜色区间分别分析，不能直接比较 RGB 相等。

## 检查判据能识别错误

确认测试至少拒绝这些有代表性的形状：

```text
正确：每一列的上下边界相同
████████████████████
████████████████████
████████████████████

错误：上下标处较细，但仍有一行贯通
█████          █████
████████████████████
█████          █████

错误：每一行自身都连续，但端点不同
████████████████████
     ██████████
```

第二种形状能通过 `rows.some(...)`；第三种能通过只检查每行 `count === width` 的判据。逐列覆盖范围或完整 alpha 轮廓比较能拒绝它们。优先在真实旧实现上运行回归确认失败，不要只验证人造形状。

## 实际组件截图比较

```ts
await page.goto(fixtureUrl);
await page.locator('[data-render-ready]').waitFor(); // 使用实际夹具的就绪信号
await page.evaluate(() => document.fonts.ready);

const board = page.locator('.office-ppt-board');
const before = await board.screenshot();
await page.locator('#toggle').click();
await page.locator('[data-office-text-editor]').waitFor();
expect(await board.screenshot()).toEqual(before);
```

比较前确保预期变化不会干扰截图，比如正在闪烁的光标、选区、动画、时间戳或鼠标悬停。只屏蔽与目标无关的动态部分；验证光标或选区本身时不能屏蔽它们。

字节级 PNG 相等适合同一进程内、相同画面和编码条件下的前后比较。跨环境基准图应使用项目现有的图像差异工具和有依据的阈值，不要把 PNG 编码差异当成视觉差异。

## 失败证据

失败时保存原始 SVG、目标截图、采样区域、每行边界和采样列的 alpha 轮廓。先区分字形干扰、资源未就绪、渲染器缺陷和检测算法缺陷，再调整实现或判据。临时证据应放入仓库忽略的目录，不含账号数据、Cookie 或真实私有文档。
