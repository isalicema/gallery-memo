# gallery-memo 协作约定

## 产品边界

看展备忘录以「作品」而不是「照片」为基本单位。V0 先完成本地优先的真实数据闭环，不提前建设账号、云同步、视觉归组或外部作品搜索。

## 架构约束

- 元数据使用 IndexedDB，图片资产优先使用 OPFS，并提供 IndexedDB Blob 兜底。
- 原始照片永不被处理图覆盖；现场证据只能来自真实输入照片。
- 云端计算必须按能力取得用户授权。当前 OCR 使用本地 Tesseract，不上传照片；未来如接入云端服务必须单独授权。
- 当前已进入 V0.5 首轮：视觉归组与角色识别只提供可确认的建议，不静默覆盖人工关系；本地计算并记录采用、修正和忽略。
- 不提交 API Key、授权文件或用户真实照片。演示资产仅限公有领域图像。
- 数据结构变更必须包含 Schema 版本与迁移路径。

## 开发命令

```bash
npm install
npm run dev
npm run probe
```

本地预览：`http://127.0.0.1:4174`。

## 验证纪律

- 修改后运行 `npm run probe`，并补充覆盖新行为的浏览器检查。
- probe 使用 playwright-core、`channel: 'chrome'` headless 和 CDP 禁缓存。
- probe 脚本放 `_probe/`，截图输出到 `shots/`。
- 截图路径必须由脚本位置通过 `fileURLToPath(new URL('../shots/', import.meta.url))` 推导，禁止使用 `URL.pathname`。
- 交付前目检关键桌面与手机截图，并检查浏览器错误。

## 团队协作

- `main` 保持可运行、可测试；协作改动优先使用独立分支。
- 提交前检查 `git status`，不提交 `node_modules`、截图、日志和本地环境文件。
- 每个阶段完成时更新 README 的当前状态、验证结果和下一步。

## Git 提交署名

- 保持实际项目所有者 `isalicema` 为 commit author；新提交使用 `47548794+isalicema@users.noreply.github.com`，不再向历史外新增真实 Gmail 地址。
- 项目打磨完成前保持私有，计划开源后再转为公开；既有历史不重写。
- Kimi Code 参与完成的新提交，在 commit message 末尾添加：
  `Co-authored-by: Kimi Agent <317908118+kimi-agent-bot@users.noreply.github.com>`
- 该地址对应 GitHub 账号 [`kimi-agent-bot`](https://github.com/kimi-agent-bot)，用户 ID 为 `317908118`。
- 不把 bot 设置为本地 Git author；bot 只作为共同作者署名。
