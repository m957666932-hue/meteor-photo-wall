# 上游作品与本版本改动

本项目的基础模板为 **Stream / Undertow**，属于 Haichao Li 的 Create Photo Flipbook UI。上游著作权声明为 Copyright (c) 2026 Haichao Li，上游原创代码沿用 MIT。仓库保留其完整授权文本。[上游源代码](https://github.com/HaichaoLihc/create-photo-flipbook-ui/tree/main/ui-collections/stream-implement-3d) · [MIT 全文](licenses/Undertow-MIT.txt)

| 组成部分 | 文件与来源 |
| --- | --- |
| 上游原样保留 | 光幕数学工具 `dist/js/math.js`。 |
| 从上游改编 | `dist/index.html`、`dist/style.css`、`dist/js/` 中的 `app.js`、`catalog.js`、`gl.js`、`photos.js`、`shaders.js`、`stories.js`、`story.js`。上游提供 WebGL 光幕、照片纹理、镜头交互、故事切换与渲染效果，本版本在其上扩展画面与交互。 |
| 从上游改编的工具与测试 | `serve.py`、`package.json`、`scripts/add-photo.py`、`scripts/check-catalog.js`、`tests/catalog.test.js`。 |
| 本版本新增 | 其余场景模块，包括流星与星空、山谷、双人光束、心形光场、开场演出、时间线追溯及相册署名。另有浏览器照片导入、同一 Wi-Fi 下的访问、Windows 启动脚本、配套样式及新增测试。 |
| 演示素材 | `scripts/create-demo.py` 在本地程序化生成 `dist/demo/` 的演示目录和 `dist/assets/photos/_demo/` 的五张 PNG 色卡。 |

含有上游代码的文件仍保留原有 MIT 授权。新增部分的权利说明见仓库根目录的 [LICENSE](LICENSE)。
