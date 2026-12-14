"""Classroom figures. Read per-seed measurements rather than hard-coded series."""
import argparse
from pathlib import Path
from statistics import median

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter,MultipleLocator
import numpy as np

from summarize import LABELS, OUTPUT, SEEDS, values, center, read_results

INK='#142D40'
GREY='#435A6F'
GRID='#DCE4EA'
TEAL='#00786D'
RUST='#BC481F'
BLUE='#3469AD'
PURPLE='#815099'
plt.rcParams.update({'font.sans-serif':['Microsoft YaHei','SimHei','DejaVu Sans'],
                     'font.size':11,'axes.spines.top':False,'axes.spines.right':False,
                     'axes.spines.left':False,'axes.spines.bottom':False,'text.color':INK,
                     'xtick.color':GREY,'ytick.color':GREY,'axes.labelcolor':GREY,
                     'axes.unicode_minus':False,'axes.axisbelow':True})


def base(title,sub,foot,h=5.6):
    f=plt.figure(figsize=(10,h))
    f.text(.055,1-.5/h,title,fontsize=18,fontweight='bold')
    f.text(.055,1-.85/h,sub,fontsize=11.3,color=GREY)
    f.text(.055,.22/h,foot,fontsize=10,color=GREY)
    return f


def finish(f,path):
    f.savefig(path,dpi=160)
    plt.close(f)


def axes(ax):
    ax.set_ylim(-3,104)
    ax.set_yticks(range(0,101,20))
    ax.yaxis.set_major_formatter(PercentFormatter(decimals=0))
    ax.grid(axis='y',color=GRID,lw=.8)
    ax.tick_params(length=0,pad=6)


def length(res,out):
    f=base('只学到六位，加数变长后还能算对吗？',
           '每个点表示三次独立训练的整题正确率中位数。七至二十位每档使用同一组 1,000 道新题。',
           '六位是训练范围的上限。位数按较长加数计算，六位档使用首轮的 2,000 道测试题。')
    ax=f.add_axes([.105,.19,.845,.52])
    axes(ax)
    ax.set_xlim(5.8,20.25)
    ax.set_xticks(range(6,21))
    ax.axvspan(5.8,6.5,color='#EFF3F5')
    ax.set_xlabel('加数位数',labelpad=6)
    for m,c,shape in [('D',RUST,'o'),('G',BLUE,'s'),('H',PURPLE,'^'),('J',TEAL,'D')]:
        x=range(6,21)
        y=[center(res,m,n) for n in x]
        ax.plot(x,y,marker=shape,color=c,lw=2.3,ms=5.3,label=m+'  '+LABELS[m])
    ax.legend(loc='lower center',bbox_to_anchor=(.5,1.025),frameon=False,ncol=4,borderaxespad=0)
    finish(f,out/'length.png')


def dotplot(res,out):
    f=base('同一个模型，重新训练三次会差多少？',
           '横线连接最低和最高正确率，圆点表示中位数。各组使用相同题目，列末数字为中位数。',
           '前六位沿用首轮独立于训练的题库。七、十和二十位每档 1,000 题。所有模型都在第 4,000 步评估。',6.15)
    for i,(label,key) in enumerate([('1 至 6 位','regression'),('7 位','7'),('10 位','10'),('20 位','20')]):
        ax=f.add_axes([.213+.201*i,.145,.132,.60])
        ax.set_title(label,pad=13,fontsize=12,fontweight='bold',color=INK)
        ax.set_ylim(-.55,9.55)
        ax.set_xlim(-3,103)
        ax.set_xticks([0,50,100])
        ax.xaxis.set_major_formatter(PercentFormatter(decimals=0))
        ax.grid(axis='x',color=GRID,lw=.8)
        ax.set_yticks(range(10))
        ax.set_yticklabels([m+'   '+LABELS[m] for m in reversed(list(res))] if not i else [])
        ax.tick_params(length=0,pad=8,axis='y')
        ax.tick_params(length=0,pad=6,axis='x',labelsize=9)
        for j,m in enumerate(reversed(list(res))):
            a=values(res,m,key)
            c=TEAL if m=='J' else BLUE if m in 'GH' else GREY
            ax.hlines(j,min(a),max(a),color=c,lw=2.6)
            ax.plot(median(a),j,'o',color=c,ms=6)
            ax.text(110,j,f'{median(a):.1f}',va='center',color=INK,fontsize=10)
    finish(f,out/'stability.png')


def carry(res,out):
    f=base('同样有五列进位，难度一样吗？',
           '六位数加法，每种情况每档 200 题。线条表示三次训练的整题正确率中位数。',
           '各列独立产生时，每列的两个数字相加已达到 10。跨列传递时，只有个位主动进位，后续各列本身之和为 9。')
    for j,(m,c) in enumerate([('A',RUST),('B',TEAL)]):
        ax=f.add_axes([.09+.47*j,.22,.373,.48])
        axes(ax)
        ax.set_xticks(range(1,6))
        ax.set_xlim(.8,5.25)
        ax.set_title(m+'   '+LABELS[m],pad=12,fontsize=12,fontweight='bold',color=INK)
        ax.set_xlabel('产生进位的列数',labelpad=6)
        for condition,label,mark,col in [('direct','各列独立产生','s',BLUE),('relay','从个位向前传递','o',c)]:
            x=range(1,6)
            y=[center(res,m,f'{condition}-6-{k}') for k in x]
            ax.plot(x,y,color=col,lw=2.4,marker=mark,ms=7 if condition=='direct' else 5,
                    linestyle='--' if condition=='direct' else '-',label=label)
        ax.legend(loc='upper center',bbox_to_anchor=(.5,-.235),frameon=False,ncol=2,
                  fontsize=9.5,columnspacing=1,borderaxespad=0)
    finish(f,out/'carry.png')


def errors(res,out):
    f=base('错误出现在哪个生成步骤？',
           '二十位新题，从个位起依次生成。每行合计三次训练的 3,000 次预测，颜色表示首次出错的位置。',
           '高位或结束符错误指前六步都正确，第七步或更晚首次出错。这里汇总所有预测，区别于按训练次数取中位数。',4.7)
    ax=f.add_axes([.21,.23,.73,.425])
    models='JHGFED'
    ax.set_yticks(range(len(models)),[m+'   '+LABELS[m] for m in models])
    ax.set_xlim(0,100)
    ax.xaxis.set_major_formatter(PercentFormatter(decimals=0))
    ax.tick_params(length=0,pad=6)
    counts=[]
    for m in models:
        total=sum(r['20']['n'] for r in res[m])
        done=sum(r['20']['right'] for r in res[m])
        first=sum(r['20']['first_wrong'].get('1',0) for r in res[m])
        mid=sum(r['20']['first_wrong'].get(str(j),0) for r in res[m] for j in range(2,7))
        counts.append([first,mid,total-done-first-mid,done])
    shares=np.array(counts)*100/np.sum(counts,axis=1,keepdims=True)
    left=np.zeros(len(models))
    for vals,color,label in zip(shares.T,[RUST,'#E8AF66','#92AFCE',TEAL],
                                 ['个位先错','第 2 至 6 步先错','高位或结束符错误','整题正确']):
        ax.barh(range(len(models)),vals,left=left,height=.68,color=color,label=label)
        for j,n in enumerate(vals):
            if n>10:
                ax.text(left[j]+n/2,j,f'{n:.1f}%',va='center',ha='center',fontsize=9.5,
                        color='white' if color in (RUST,TEAL) else INK)
        left+=vals
    ax.legend(ncol=4,loc='lower center',bbox_to_anchor=(.46,1.04),frameon=False,fontsize=10,
              columnspacing=1.5,borderaxespad=0)
    finish(f,out/'errors.png')


def charts(res,out):
    out.mkdir(exist_ok=True,parents=True)
    for func in (length,dotplot,carry,errors):
        func(res,out)


if __name__=='__main__':
    charts(read_results(),OUTPUT)

