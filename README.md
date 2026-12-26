# AddFormer

信息与计算科学课程项目《基于 Transformer 的整数加法器设计与探究》。研究对象为两个非负十进制整数。模型只在 1 至 6 位算式上训练，使用逐个字符自由生成的方式推理。正确答案只用于制作训练标签和核对输出。

- [打开本地实验室](web/index.html) · [两分钟演示指南](web/使用说明.txt) · [界面预览](results/lab-preview.png)
- [首轮实验记录](首轮实验记录.md) 介绍模型结构、学习曲线和第一轮错题。
- [论文调研](论文调研.md) 记录数位对齐、逆序输出与连续进位的相关研究。
- [第二轮实验方案](第二轮实验方案.md) 列出 A 至 J 的对照关系、控制条件和独立测试要求。
- [第二轮实验结果](第二轮实验结果.md) 汇总三次重复、错误分析及 K 组补充实验。

## 离线交互演示

把整个 `web` 目录复制到演示机，或将 `AddFormer-Lab.zip` 完整解压，用浏览器打开 `index.html`。本机 CPU 即可推理，无需服务器或 Python。界面默认选用 J 组、种子 1214。Windows 7 建议使用 Firefox 115 ESR。新版已在 Windows 11 的 Edge 上断网测试，早期版本也在该系统的 Firefox 115 ESR 上测试过，尚未在 Windows 7 上实测。

实验室按需读取 11 组、每组 3 份本地权重。预设题与手动输入走同一个推理流程，每个加数最多 20 位。竖式独立计算标准答案。实验数据页展示训练和测试记录，默认按每个测试档取三次训练的中位数。

「Transformer 原理」用带箭头的分层图追踪一次预测。点击薄层可展开这一层的四个头、拼接投影、残差和前馈网络。短色条显示折叠层各位置输出的前五维，青色表示正数，橙色表示负数。宽度有限时长题会省略部分字符。主图仅展开所选头到末位的读取路径。下方播放键逐字符回放，右上角「分步讲解」在同一次预测内依次展开四层。[查看完整画布](results/transformer-preview.png)

「注意力实验」显示当前头的来源、匹配分数、归一化权重和加权求和过程。可逐一选择全部 32 维。点「原始矩阵」能检查其他查询位置。[查看加权过程](results/attention-preview.png) · [查看矩阵](results/matrix-preview.png)

屏蔽实验只修改一次预测中一个头的一条连接。保持前缀不变，在 Softmax 前将指定来源的分数设为负无穷，重新计算后续网络，并在该步停止。面板中字符的分数指输出层在 Softmax 前给该字符的分数，与图内注意力匹配分数属于两种量。原始整题答案和统计不变。默认算式中屏蔽第 12 个字符「5」到末尾等号的连接，对第 3 层头 1 与头 4 分别操作，预测分别为 2 和 7。结论限于这一次预测。[查看屏蔽结果](results/mask-preview.png)

如需从原始训练快照重建网页数据，先完成下方全部实验，包括 K 组及补充测试。导出脚本需额外安装 wasmtime 51.0.0，验证脚本使用支持全局 atob 的 Node.js。仅打开网页无需这些工具。

```powershell
.\.venv\Scripts\python.exe export_web.py
node verify_web.cjs
.\.venv\Scripts\python.exe verify_probe.py
```

导出脚本重写 `web/weights` 下的模型脚本、`web/data.js` 和 `web/weights.sha256`。验证脚本检查权重哈希、概率归一化、加权和与残差，从 33 份模型的测试记录抽取共 450 道题，逐字符核对 WebAssembly 推理与原始预测。每份模型另取一道题检查纯 JavaScript 回退路径。抽查结果一致，其他算式仍可能受浮点舍入影响。`verify_probe.py` 在 PyTorch 的因果掩码中独立屏蔽相同位置，复核默认题的两次干预。

## 在本机用 CPU 复算

本机保留了训练好的权重。在项目目录内打开 PowerShell，运行下列任意一条。命令行输出保留失败的预测，最后一行给出竖式结果、进位次数和最长连续输出进位的列数。

```powershell
.\.venv\Scripts\python.exe cpu.py 653 49 --root runs/second/1214 --modes ABDEFGHIJ
.\.venv\Scripts\python.exe cpu.py 999999 1 --root runs/second/1215 --modes ABJ
.\.venv\Scripts\python.exe cpu.py 12345678901234567890 98765432109876543210 --root runs/second/1216 --modes DJ
.\.venv\Scripts\python.exe cpu.py 12345678901234567890 98765432109876543210 --root runs/followup/1216 --modes K
```

F、G、H、K 在较长加数的宽度上再预留一位，生成结束符后再还原书写顺序。输出中的 raw 指还原书写方向、保留预留位的原始数字串。评分以完整数字串为准。无结束符或字符无效分别显示为 `<no_end>` 和 `<invalid>`。命令行允许输入至多 100 位，两位数以上的前导零会在输入解析时去掉。可接受输入的上限不等于模型的可靠范围。

## 复现实验

使用 Python 3.15.2、PyTorch 2.15.0+cu132、NumPy 2.5.4 和 Matplotlib 3.11.2。训练及批量测试在 NVIDIA RTX 3080 上运行，CPU 复算仅依赖 Python 和 PyTorch。版本号为实验环境记录。不同硬件、库版本及 GPU 浮点运算可能影响精确结果。

在空的运行目录中依次执行下列命令。在已有结果的目录中只需执行测试与汇总命令。首轮训练及独立测试题生成会拒绝覆盖已有数据。保留原始结果时应将源码复制到另一个空目录重做。

```powershell
$py = '.\.venv\Scripts\python.exe'
& $py -m unittest -v
& $py train.py
& $py evaluate.py
& $py figures.py
& $py challenge.py
& $py round2.py
& $py score_round2.py
& $py summarize.py
& $py round2_figures.py
& $py followup.py
& $py followup_summary.py
```

- `runs/first/pairs.csv` 保存训练、验证和首轮测试集。第二轮复用训练题和验证题，各组共享对应种子的抽样序列。
- `runs/second/cases.csv` 保存第二轮样本。extra 是条件触发的 50、100 位候选题，只生成题目不代表已评估。protocol 目录保留开始补充实验前的主要训练和评估脚本，便于核对各配置记录的代码哈希。
- `runs/second/种子/组名/` 包含 history.csv、三个权重快照、逐题 result.csv 及汇总 result.json。tokens 按生成顺序保存，数字的值就是编号，13 代表结束符。日志中的 loss 是记录时那一批的损失。
- `runs/followup/` 使用另外的测试集。D、F、J 使用第二轮权重，只有 K 从头训练。每个种子目录下按组保存 CSV 和 JSON。
- `results/` 是汇总图表和统计表。1 至 6 位含 8,510 题，7 至 20 位每档 1,000 题，专项进位题按位数、类型和列数另计。1,000 道二十位题指长加数有二十位，其中 500 道两数等长。
- `.venv/` 和 `runs/` 只在本地保存。单独复制 Git 源代码不会带上模型。迁移时应同时保留所需权重和原始统计，使用本地虚拟环境的机器无需联网推理。

## 许可

本项目按材料分别授权，详见[许可范围与署名示例](LICENSE-DOCS.md)。

五篇原创研究文档及配套研究图表采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)。分享时请署名、标明来源和改动，仅限非商业性使用，分享改编作品时须遵守相同方式共享条款。

原创代码、模型权重、离线实验室、实验数据文件及其余原创说明采用 [MITNC-1.0（MIT + NO CLAUDE）](LICENSE)。该许可允许未被排除的用户商用、修改和分发，排除 Anthropic 及第 2 条定义的其他主体。再分发时须保留许可声明和排除条款。

单独分发离线实验室时，请保留 [web/LICENSE](web/LICENSE) 和 [Lucide 图标许可](web/lucide-LICENSE.txt)。其他第三方材料仍遵循各自的许可。
