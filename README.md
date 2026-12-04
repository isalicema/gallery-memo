# 看展备忘录 · Gallery Memo

[English](README.en.md) · [产品介绍与页内演示](https://gallery-memo-landing.vercel.app/) · [Apache 2.0](LICENSE)

**把看展拍下的所有照片，整理成属于你的私人图录。**

一次看展拍了三百张。回家翻开相册，画歪着，展签糊着，两张照片之间还夹着几张展厅背影。看展备忘录把画作照、展签和现场照片放回同一件作品。整理过的画面可以单独欣赏，原片和当时的记录也随时能翻出来。

![看展备忘录的中文作品库，展示梵高和莫奈的演示作品](docs/screenshots/collection-zh.webp)

> 截图均来自实际运行的应用。作品库使用公有领域画作，整理台和暗房使用由这些画作生成的演示场景。

## 从相册到作品库

1. **导入原片。** 批量选取照片，应用读取 EXIF 拍摄时间。iPhone 的 HEIC 可在本地生成预览，原始文件独立保存。
2. **确认归组。** 先按拍摄时间整理，再查看本地视觉建议。你可以合并或拆分作品，指定主体、展签和现场照，也可以让多件作品引用同一张展签。
3. **拉直画作，识读展签。** 在暗房调整四个角点，选择是否保留画框，再微调亮度、曝光和对比度。框选展签后用本地 OCR 读取文字，核对回填的作品名、作者、年代和媒介。识别语言支持简体中文、英语、俄语和亚美尼亚语。
4. **入库欣赏。** 按作品名或作者检索，打开详情查看原片和处理记录，也可以全屏看画。界面可随时切换中文和 English，展签原文保留原样。

![整理台按作品呈现主体照、展厅照和展签照](docs/screenshots/organizer-zh.webp)

![暗房里为莫奈《睡莲》的演示斜拍照片调整四角和画框范围](docs/screenshots/darkroom-zh.webp)

## 试用与安装

[产品介绍页](https://gallery-memo-landing.vercel.app/)可以直接体验示例作品的检索、筛选和校正前后对比。完整的导入、暗房和作品库在本地应用里运行。

需要 Node.js 和 npm。以下步骤使用 Node.js 24 验证。

```bash
git clone https://github.com/isalicema/gallery-memo.git
cd gallery-memo
npm ci
npm run build
npm run preview
```

在桌面 Chrome 打开 [http://127.0.0.1:4175](http://127.0.0.1:4175/)，从地址栏或浏览器菜单安装「看展备忘录」。首次缓存完成后，独立窗口可以离线打开，照片导入与展签 OCR 也可以离线使用。

开发时运行 `npm run dev`，打开 [http://127.0.0.1:4174](http://127.0.0.1:4174/)。可用 `npm run probe` 运行 Chrome 浏览器回归。开发和构建预览同时启动后，可用 `npm run probe:desktop` 验证桌面安装与离线流程。

## 照片和作品库留在本地

照片解码、视觉匹配、透视校正和展签 OCR 都在浏览器本地运行。作品数据保存在 IndexedDB，图片优先保存在 OPFS，浏览器不支持时由 IndexedDB 保存。归组建议结合拍摄时间、OpenCV.js 的 ORB 特征匹配和画面线索，由你确认。展签识别使用 Tesseract.js 和本地语言数据。

作品库随浏览器配置和访问地址独立保存。清除站点数据可能删除收藏。换设备、浏览器或地址前，可以导出完整 ZIP，带走作品、整理分组、原片、处理图和微调历史。恢复前会检查格式与图片的 SHA-256，确认后替换当前作品库。

## 许可与致谢

项目自有源码和文档采用 [Apache License 2.0](LICENSE)。演示画作、字体、OCR 语言数据和运行时依赖的来源及许可见 [NOTICE](NOTICE)。

**Made with Kimi K3.1 Pro, Gemini 4 Neon, GPT 6.2 Sol by Machiwhale Studio**

[工作室](https://www.machiwhale.com/) · [姊妹产品《我的美术馆》](https://museum.machiwhale.com/)
