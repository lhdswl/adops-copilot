# 贡献与二次开发指南

欢迎为 **AdOps Copilot** 贡献新平台知识手册、只读取数配方、Bug 修复或交互改进。本项目追求**零运行时依赖、零构建工具链负担**，仅需 Node.js 20+ 即可完成全部编译、单测与真浏览器验证。

---

## 1. 本地开发流程

```bash
# 克隆仓库
git clone git@github.com:lhdswl/adops-copilot.git
cd adops-copilot

# 修改 src/core/ 或 knowledge/ 后重新生成 extension/core/ 与图标
npm run build

# 运行单元测试
npm test

# 运行真实 Chrome / Edge MV3 端到端测试
npm run test:e2e

# 打包发布用 zip（输出至 dist/adops-copilot-v<version>-chrome.zip）
npm run pack
```

> 注意：`src/core/` 是核心逻辑的唯一源码目录，`extension/core/` 是由 `npm run build` 自动生成的浏览器 ESM 产物。修改核心逻辑后请务必执行 `npm run build`，并在浏览器 `chrome://extensions/` 中刷新扩展。

---

## 2. 如何扩充投流知识库

1. 在 `knowledge/<平台目录>/` 下新增或编辑 `.md` 文件（例如 `knowledge/qianchuan/02_直播起号实操.md`）；
2. 用标准 Markdown 标题（`#`、`##`、`###`）组织章节，每节尽量写具体可执行的判断阈值与动作条件；
3. **禁止写入任何真实客户名称、账户 ID、手机号、内部链接或敏感商业数据**；
4. 运行 `npm run build` 与 `npm test`，确认章节解析与检索正常。

---

## 3. 如何新增平台只读取数配方

内置种子配方位于 `src/core/recipe-engine.js` 的 `DEFAULT_RECIPES` 中，遵循以下安全红线：

- **必须严格只读**：
  - `GET` 请求须为同源相对路径（`/` 开头）；
  - `POST` 请求除同源相对路径外，路径中必须命中只读查询白名单（如 `get / list / query / stat / board / detail`），且绝对不能包含任何写操作动词（`create / update / edit / set / pause / delete / boost / raise / submit` 等）。
- **19 位长整数精度保护**：JSON 中超过 15 位的数字 ID（如 `room_id`、`advertiser_id`）会自动经 `protectLongIds()` 转字符串，避免 JS `Number` 精度丢失。
- **两阶段级联（`forEach`）**：支持从第一阶段响应中提取动态列表（如在播直播间 ID），再对每个元素并发静默拉取详情接口。

---

## 4. 提交 PR 前自检清单

- [ ] 已运行 `npm run build` 同步 `extension/core/`
- [ ] `npm test` 全部通过
- [ ] `npm run test:e2e` 全部通过（0 JS 异常）
- [ ] 无任何真实账户 ID、客户名、API Key 或个人路径残留
- [ ] 所有改动均遵守**严格只读**原则，不引入任何自动修改投放后台数据的写操作
