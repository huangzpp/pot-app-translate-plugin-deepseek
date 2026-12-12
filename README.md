# Pot DeepSeek 翻译插件（二次开发版）

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)
[![Pot](https://img.shields.io/badge/Pot-translate%20plugin-4D6BFE)](https://github.com/pot-app/pot-app)

> **开源声明**
> 本项目为自由软件，依据 **GNU General Public License v3.0** 发布，完整条款见 [LICENSE](LICENSE)。
> 本项目衍生自 [Tzulao55/pot-app-translate-plugin-deepseek](https://github.com/Tzulao55/pot-app-translate-plugin-deepseek)（Copyright © 2025 Tzulao55），二次开发部分的修改说明与署名见 [NOTICE](NOTICE)。
> 本程序不提供任何担保，使用风险自负。

给 [pot-app](https://github.com/pot-app/pot-app) 用的 DeepSeek 翻译插件，基于 [Tzulao55/pot-app-translate-plugin-deepseek](https://github.com/Tzulao55/pot-app-translate-plugin-deepseek) 二次开发，**适配 DeepSeek 当前在售模型（V4.1-Flash / V4-Pro）**。

原版最后一次提交是 2025 年 1 月，里面用的 `deepseek-chat` / `deepseek-reasoner` 两个模型名已按官方公告于 **2026-07-24 停止使用**。本版按现行 API 规范重写了请求逻辑。

---

## 相比原版改了什么

| 项目 | 原版（2025-01） | 本版（v2.1.0） |
| --- | --- | --- |
| 模型名 | `deepseek-chat` / `deepseek-reasoner`（已停用） | `deepseek-flash` / `deepseek-v4-pro`，另支持自定义模型名 |
| 思考模式 | 靠选 reasoner 隐式开启，无法控制 | 显式 `thinking.type` 开关，可选 low / high / max 推理强度 |
| 翻译延迟 | 选 reasoner 会先吐一大段思维链 | **默认关闭思考**，翻译直接出结果，更快更省 token |
| temperature | 固定 0.1 | 可配置，默认 1.3（官方对翻译场景的推荐值）；思考模式下自动不发送 |
| max_tokens | 硬编码 2000，长文必截断 | 按输入长度动态计算，上限 65536 |
| 长文本 | 不支持，超出就断 | 自动按行/句分段翻译，并逐段回显 |
| 语言指令 | `Translate into zh`（裸语言代码） | 转成 `Simplified Chinese` 等自然语言名 |
| API 地址 | 写死官方域名 | 可填中转 / 私有部署 / 带 `/v1` 的地址 |
| 错误提示 | 只丢一坨 JSON | 401/402/403/404/429/5xx 分类中文提示 |
| 输出清洗 | 正则删首尾引号（会误伤原文引号） | 只去掉整段包裹的引号，原文自带引号不动 |
| 英语音标与发音 | 无 | 英文单词/短语（≤ 3 词）自动展示英/美 IPA 音标、词性释义及 Google TTS 英/美发音按钮 |

## 安装

### 方式一：直接放进 Pot 插件目录（免开界面）

Pot 的插件目录在：

```
%APPDATA%\com.pot-app.desktop\plugins\translate\
```

把 `plugin.com.TzuLao.deepseek` 整个文件夹放进去，重启 Pot 即可在翻译服务列表里看到 DeepSeek。目录结构必须是：

```
plugins\translate\plugin.com.TzuLao.deepseek\
    ├─ info.json
    ├─ main.js
    └─ deepseek.svg
```

### 方式二：安装 .potext

Pot → 偏好设置 → 服务设置 → 翻译 → 添加外部插件 → 安装外部插件，选中 `plugin.com.TzuLao.deepseek.potext`。

插件 id 与原版一致，安装后会**覆盖**原插件。已有的 API 密钥配置会保留（Pot 按插件实例 id 存配置），但新增的配置项需要确认一次。

## 配置项

| 配置 | 说明 |
| --- | --- |
| API 密钥 | DeepSeek 开放平台的 key，`sk-` 开头 |
| 模型 | `deepseek-flash`（推荐，便宜快）/ `deepseek-v4-pro`（更强更贵） |
| 思考模式 | **默认关闭**。翻译不需要推理链，开启只会变慢变贵；只有翻译晦涩长文想让它多想一会儿时才开 |
| 温度 | 0–2，默认 1.3。想更贴字面就调低（0.3~0.7），想更地道就保持 1.3 |
| 自定义模型名 | 填了就覆盖上面的模型选择，方便官方上新模型时无需改插件 |
| API 地址 | 默认 `https://api.deepseek.com`，填中转地址也行（带不带 `/v1` 都能识别） |
| 长文分段字符数 | 默认 3000。分段越多请求越多，按需调整 |
| 英语单词音标与英/美发音 | **默认开启**。英文单词/短语（≤ 3 词，且未填自定义提示词）并发拉取 IPA 音标释义与 Google TTS 英/美发音；关闭或遇到长句时走纯文本翻译 |
| 自定义提示词 | 留空用内置提示词；支持 `{target}` / `{source}` 占位符 |

### 关于思考模式（最容易踩的坑）

DeepSeek 新模型**默认开启思考模式**。如果不显式关闭，每次划词翻译都会先输出一段 `reasoning_content` 思维链——翻译结果要等好几秒才出来，而且思维链也按输出 token 计费。

所以本插件在非思考档位下会显式发送：

```json
{ "thinking": { "type": "disabled" } }
```

同时，思考模式下 `temperature` / `presence_penalty` / `frequency_penalty` 三个参数**官方明确不生效**（传了也不报错）。本插件在思考档位下直接不发送这三个参数，避免"我明明调了温度却没变化"的困惑。

## 长文本处理

原文按以下顺序切分，尽量保住段落和 Markdown 结构：

1. 先按行累积到接近分段上限；
2. 单行超限则按句末标点（`. ! ? 。！？；;`）切；
3. 句子仍超限才硬切。

每段翻译完成后立即通过 `setResult` 回显已完成的译文，长文翻译时能边译边看。分段时会把每段的首尾空白单独摘出、译完补回，避免段落之间的换行被吃掉。

## 常见问题

**提示"API 密钥无效"**：key 填错、已删除，或用了别家的 key。到 platform.deepseek.com 重新生成。

**提示"接口地址或模型名不存在"**：多半是 API 地址填错（比如填了中转地址但路径不对），或自定义模型名拼错。

**返回空译文，提示"只有思考内容"**：把「思考模式」改成"关闭"。

**提示"输出被截断"**：把「长文分段字符数」调小（比如 1500）。

**翻译结果多了解释性文字**：模型偶发不听话，可把温度降到 0.5 以下；仍不行就在自定义提示词里强调"只输出译文"。

**放好文件夹后 Pot 里看不到插件**：确认目录层级是 `plugins\translate\plugin.com.TzuLao.deepseek\main.js`，别多套一层；然后完全退出 Pot 再打开（托盘图标也要退出）。

## 开发与测试

```bash
node test/run-test.js
```

28 项用例，覆盖请求体构造、思考模式参数裁剪、分段逻辑、换行结构保持、端点解析、错误提示、输出清洗、老版本 Pot 的 `tauriFetch` 回退，以及英语单词识别与 IPA 音标/发音返回。测试全程 mock 网络，不消耗 API 额度。

真实接口联调（会消耗 token）：

```bash
export DEEPSEEK_API_KEY=sk-xxxx
node test/live-test.js
```

## 打包成 .potext

`.potext` 本质是 zip：把 `info.json`、`main.js`、`deepseek.svg` 三个文件打包，改名为 `plugin.com.TzuLao.deepseek.potext`。

```powershell
Compress-Archive -Path info.json,main.js,deepseek.svg -DestinationPath plugin.com.TzuLao.deepseek.zip -Force
Move-Item plugin.com.TzuLao.deepseek.zip plugin.com.TzuLao.deepseek.potext -Force
```

仓库自带的 GitHub Actions 会在每次 push 后自动打包上传 artifact，打 tag 时自动发 Release。

## 开源声明

### 许可

本项目依据 **GNU General Public License v3.0**（GPL-3.0）发布。

- 完整许可条款：[LICENSE](LICENSE)
- SPDX 标识：`GPL-3.0-only`

这意味着你可以自由地使用、修改、分发本插件，包括商业用途，但分发时必须：

1. 附带完整的 GPL-3.0 许可文本；
2. 公开修改后的源代码；
3. 保留原作者的版权声明与署名；
4. 同样以 GPL-3.0 授权你的衍生作品。

### 版权归属

| 部分 | 版权 |
| --- | --- |
| 原版插件（2025-01） | Copyright © 2025 [Tzulao55](https://github.com/Tzulao55) |
| 二次开发与修改（2026） | Copyright © 2026 [huangzpp](https://github.com/huangzpp) |

### 衍生说明

本项目是对 [Tzulao55/pot-app-translate-plugin-deepseek](https://github.com/Tzulao55/pot-app-translate-plugin-deepseek) 的衍生修改。依据 GPL-3.0 第 5 条，修改说明与逐项变更记录见 [NOTICE](NOTICE) 文件，功能层面的对比见上文「相比原版改了什么」。

### 免责声明

本程序为自由软件，按"现状"提供，**不附带任何明示或默示的担保**，包括但不限于适销性、特定用途适用性和非侵权性的担保。在任何情况下，作者或版权持有人均不对因本程序或本程序的使用而产生的任何索赔、损害或其他责任承担责任。

使用本插件需自行在 DeepSeek 开放平台注册账号并承担相应的 API 调用费用。插件仅将待翻译文本发送至你配置的 API 地址，不收集、不上传任何其他数据。

