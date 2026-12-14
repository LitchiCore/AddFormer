"""Regenerate the three core figures from real checkpoint evaluations."""
from pathlib import Path
import csv
import json
import sys
import matplotlib as mpl
mpl.use('Agg')
from matplotlib import pyplot as plt
from matplotlib.ticker import PercentFormatter

root = Path(sys.argv[1]) if len(sys.argv)>1 else Path('runs/first')
out = Path('figures')
out.mkdir(exist_ok=True)
names = ['A  正序','B  答案逆序','C  全部逆序','D  逆序＋数位对齐']
colors = ['#C04B28','#4875AD','#9670B9','#007D68']
mpl.rcParams.update({'font.sans-serif':['Microsoft YaHei','SimHei','DejaVu Sans'],
                     'font.size':11,'axes.spines.top':False,'axes.spines.right':False,
                     'axes.spines.left':False,'axes.edgecolor':'#B3BEC6','text.color':'#172F43',
                     'xtick.color':'#405A70','ytick.color':'#405A70','axes.labelcolor':'#405A70'})

def chart(title,note,xlabel,name):
    fig,ax=plt.subplots(figsize=(9.2,5.15))
    fig.subplots_adjust(top=.70,bottom=.16,left=.10,right=.95)
    fig.text(.06,.88,title,fontsize=18,fontweight='bold')
    fig.text(.06,.80,note,fontsize=10.5,color='#476076')
    ax.set_xlabel(xlabel,labelpad=7)
    ax.set_ylim(-3,105)
    ax.set_yticks(range(0,101,20))
    ax.yaxis.set_major_formatter(PercentFormatter(decimals=0))
    ax.set_axisbelow(True)
    ax.grid(axis='y',color='#E1E8EC')
    ax.tick_params(length=0,pad=6)
    if name=='length':
        ax.axvspan(6.5,20.4,color='#F1F6F8')
        ax.set_xlim(.6,20.4)
        ax.set_xticks(range(1,21))
        ax.text(14,66,'超出训练范围',ha='center',color='#587083')
    if name=='carry':
        ax.set_xticks(range(1,6))
    for i,mode in enumerate('ABCD'):
        m=json.loads((root/mode/'metrics.json').read_text())
        if name=='training':
            with (root/mode/'history.csv').open() as f:
                entries=list(csv.DictReader(f))
            x=[int(r['step']) for r in entries]
            y=[100*int(r['validation_correct'])/int(r['validation_size']) for r in entries]
        else:
            stats=m['width' if name=='length' else 'paired']
            x=[int(k) for k in stats if k!='0']
            y=[100*stats[str(k)][0]/stats[str(k)][1] for k in x]
        ax.plot(x,y,color=colors[i],label=names[i],lw=2,marker='os^D'[i],
                markersize=5,linestyle=['-','--',':','-'][i])
    ax.legend(loc='lower center',bbox_to_anchor=(.5,1.01),frameon=False,ncol=4,fontsize=10,borderaxespad=0)
    fig.savefig(out/(name+'.png'),dpi=155)
    plt.close(fig)

chart('数位对齐组最早在验证集上达到全对','每次验证使用相同的 2,305 道题，纵轴为整题正确率。每组训练 4,000 步。','训练步数','training')
chart('超过六位后，四组模型的表现如何？','横轴取两个加数中较长的位数，纵轴为整题正确率。七至二十位每档测试 1,000 题。','加数位数','length')
chart('连续进位对正序组的影响最明显','专项构造的六位加法，每档 300 题。纵轴为整题正确率，结果只适用于这组题。','连续进位长度','carry')

