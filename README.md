# Lumin·循小伴

Lumin·循小伴是一款面向中老年人与家属的居家健康管理网站，提供用药提醒、血压血糖体重自测、历史记录与趋势查看，并支持用语音或文字整理生活安排、识别居家测量照片。AI 可协助整理信息，用户核对后再保存。大字显示、语音朗读和家属联系等功能，让使用更方便。项目用于学习与演示，健康信息仅供记录参考，不能替代医生诊断。

## 本地运行

1. 安装 Node.js。
2. 在项目目录运行 `npm install`。
3. 复制 `.env.example` 为 `.env.local`，填写 `DEEPSEEK_API_KEY`。
4. 运行 `npm run dev`，在终端显示的本地地址打开网站。

> `.env.local` 包含个人密钥，仅用于本地运行；不要提交到 GitHub。线上部署时应在托管平台的环境变量设置中配置密钥。

## 部署到腾讯云 CloudBase（体验版）

项目已提供一个 CloudBase HTTP 云函数：`cloudfunctions/lumin-api/`。服务在 9000 端口运行，通过 HTTP 网关处理以下接口：

- `POST /api/plan`
- `POST /api/asr`
- `POST /api/home-check-ocr`
- `POST /api/health-analysis`

### 1. 创建并部署云函数

在 CloudBase 控制台左侧选择「云函数 / 托管」，创建 **HTTP 云函数**，函数名可用 `lumin-api`，运行环境选择控制台支持的 Node.js 24。上传代码包 [`cloudfunctions/lumin-api.zip`](cloudfunctions/lumin-api.zip)。如果云函数详情页有执行超时设置，建议先设为 120 秒，避免等待图片识别时超时。

在该函数的环境变量中添加 `DEEPSEEK_API_KEY`，值填你的 DeepSeek 密钥。可选添加 `APP_ORIGIN`，值设为静态网站托管成功后显示的完整网站来源（例如 `https://你的站点地址`）；暂时留空时接口允许跨域来源访问，演示后建议填上站点来源。

### 2. 配置 HTTP 网关

在 CloudBase 左侧「HTTP 网关」为 `lumin-api` 新增 4 条路由，触发路径分别为 `/api/plan`、`/api/asr`、`/api/home-check-ocr`、`/api/health-analysis`，资源类型都选云函数，目标函数都选 `lumin-api`。保存后复制网关域名。

### 3. 部署前端

进入「静态网站托管」新建部署，连接 GitHub 仓库并选择 `main` 分支。项目框架选 Vite，安装命令 `npm install`，构建命令 `npm run build`，产物目录 `dist`。构建环境变量中添加 `VITE_API_BASE_URL`，值填上一步复制的 HTTP 网关域名（不要在末尾加 `/`）。

如果你先部署前端，之后才拿到网关域名，需要在静态网站托管中更新 `VITE_API_BASE_URL` 并重新构建部署。`DEEPSEEK_API_KEY` 只能配置在云函数运行环境，不能放入前端环境变量。

CloudBase 免费体验版的资源额度、期限和续期规则以控制台套餐页面为准。照片和录音会通过云函数发送给 DeepSeek；测试时请使用虚构数据，不要上传真实身份信息或病历。
