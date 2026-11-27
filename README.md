# 流星照片墙 · Meteor Photo Wall

流星从光幕上掠过，2,400 条光束里藏着可以展开的照片故事。滚轮或双指缩放可以拉近光束，点击一条光束便能逐张翻看。点击「追溯时光线」可以按故事名、日期或光束编号回到某段回忆。

## 本机运行

使用 Python 3.9 或更高版本，以及支持 WebGL 2 的浏览器。在仓库目录执行以下命令，无需安装运行依赖或构建前端。

```sh
python serve.py 8806
```

浏览器打开 [本机照片墙](http://127.0.0.1:8806/)。首次运行时，光幕展示五张程序绘制的示例色卡，右上角的「导入照片」可以创建自己的第一条故事。关闭终端或按 Ctrl+C 即可停止服务。在 macOS 或 Linux 上可使用 `python3`。

## 创建自己的故事

1. 点击「导入照片」，选择图片并填写故事名称。支持 JPEG、PNG、WebP 及浏览器能解码的 AVIF。
2. 逐张填写标题、日期或说明，调整顺序后点「导入并保存」。每条故事最多 8 张，网页导入的个人库最多 72 张。
3. 点击「查看故事」进入刚才的光束。下次在同一目录启动服务时，浏览器会读取保存在电脑上的照片和故事。带 `?demo=1` 的页面始终展示示例。

本机导入后的图片保存在 `dist/assets/photos/`，相册目录保存在 `dist/photos.json` 和 `dist/stories.json`。备份目录为 `work/`。如需修改首页署名，可以编辑首次运行时生成的 `dist/couple.json`，例如 `{"names":["你","我"],"subtitle":"一路同行"}`，也可添加形如 `"anniversary":"2024-01-01"` 的日期。Git 默认忽略本机照片、个人目录、署名与备份。

Windows 用户也可以在 PowerShell 中运行 `./start-ipad.ps1`，让同一 Wi-Fi 下的 iPad 使用命令返回的专属链接访问并导入照片。拥有该链接的局域网设备可以查看相册和添加照片，导入内容保存在启动服务的电脑上。

## 开发与验证

`dist/` 存放可直接编辑的 HTML、CSS 和 JavaScript 源码。使用 Node.js 22 或更高版本运行前两条检查，第三条使用 Python 标准库。导入测试在临时相册中执行。

```sh
node --test "tests/*.test.js"
node scripts/check-catalog.js --demo
python -m unittest discover -s tests
```

## 作品来源与授权

光纤渲染和沿光束展开故事的基础实现来自 Haichao Li 的 Create Photo Flipbook UI 项目中的 Stream / Undertow 模板。本版本在其基础上增加流星、开场演出、按时间线追溯、相册署名与照片导入。[上游模板](https://github.com/HaichaoLihc/create-photo-flipbook-ui/tree/main/ui-collections/stream-implement-3d)

上游代码保留原作者的 MIT 许可。此版本作者保留原创增量代码及本仓库新增素材的全部权利；使用时请分别核对具体组成部分的许可。[来源与改动范围](THIRD_PARTY_NOTICES.md) · [本版本授权说明](LICENSE) · [上游 MIT 许可全文](licenses/Undertow-MIT.txt)
