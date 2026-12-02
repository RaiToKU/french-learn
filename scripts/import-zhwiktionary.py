# -*- coding: utf-8 -*-
"""扩展词表：从中文维基词典（kaikki.org 解析版，CC BY-SA 4.0）补充有中文释义的法语词。

只收「能确认是真词」的条目：
  · 单词形、法语拼写、词性在常用集合内
  · 在 Lexique383 里是词元（islem=1）且频次 > 0（语言学意义上的真词）
  · 释义含中文、长度合理
  · 不与现有 A1–C1 核心词表重复
没有 CECR 分级、没有例句 —— 因此单独标为 EXT，只用于查词，不进练习题库。

用法：python3 scripts/import-zhwiktionary.py [zhwik-fr.jsonl 路径]
"""
import csv, json, os, re, sys

SRC = sys.argv[1] if len(sys.argv) > 1 else '/tmp/zhwik-fr.jsonl'
LEX = os.environ.get('LEXIQUE', '/tmp/lexique/Lexique383/Lexique383.tsv')
OUTDIR = os.path.join(os.path.dirname(__file__), '..', 'data')
POSMAP = {'noun': 'n.', 'verb': 'v.', 'adj': 'adj.', 'adv': 'adv.', 'pron': 'pron.',
          'prep': 'prép.', 'conj': 'conj.', 'intj': 'interj.', 'num': 'num.', 'article': 'art.'}
POS_ORDER = ['n.', 'v.', 'adj.', 'adv.', 'pron.', 'prép.', 'conj.', 'interj.', 'num.', 'art.']
POS_RANK = {p: i for i, p in enumerate(POS_ORDER)}
CN_MAX = 70          # 只限制「合并追加的那一段」；单条原释义本身可到 80 字（源数据真实长度）
CJK = re.compile(r'[\u4e00-\u9fff]')
WORD_RE = re.compile(r"[a-zàâäçéèêëîïôöùûüÿœæ'’‑-]+")


def existing_words():
    out = set()
    for lv in ['a1', 'a2', 'b1', 'b2', 'c1']:
        p = os.path.join(OUTDIR, 'lexicon-%s.js' % lv)
        if not os.path.exists(p):
            continue
        for m in re.finditer(r'\{w:("(?:[^"\\]|\\.)*")', open(p, encoding='utf-8').read()):
            out.add(json.loads(m.group(1)).lower())
    return out


def lexique():
    out = {}
    for r in csv.DictReader(open(LEX, encoding='utf-8'), delimiter='\t'):
        o = r['ortho'].strip().lower()
        if r['islem'] != '1':
            continue
        f = float(r['freqlemfilms2'] or 0)
        b = float(r['freqlemlivres'] or 0)
        cur = out.get(o)
        if not cur or f > cur[0]:
            out[o] = (f, b, int(r['nbsyll'] or 0), r['cgram'])
    return out


INFLECT = re.compile(
    "^[A-Za-z\u00C0-\u017F\\-\u2019']+\\s*\u7684.*?"
    "(?:\u7b2c[\u4e00\u4e8c\u4e09]\u4eba|\u4eba\u7a31|\u4eba\u79f0|\u8907\u6578|\u590d\u6570|\u55ae\u6578|\u5355\u6570|"
    "\u9670\u6027|\u9633\u6027|\u967d\u6027|\u9634\u6027|\u5206\u8a5e|\u5206\u8bcd|\u904e\u53bb|\u8fc7\u53bb|"
    "\u73fe\u5728|\u73b0\u5728|\u5c07\u4f86|\u5c06\u6765|\u689d\u4ef6|\u6761\u4ef6|\u865b\u64ec|\u865a\u62df|"
    "\u547d\u4ee4\u5f0f|\u8b8a\u4f4d|\u53d8\u4f4d|\u8b8a\u5f62|\u53d8\u5f62|\u8a5e\u5f62|\u8bcd\u5f62)")
GRAM = re.compile(r'^(?:[（(].*?[）)]\s*)')
# 「第X人稱單數現在時直陳式」这类纯屈折说明不是词义。判据必须严格：**整串**都由屈折词组成
# 才算说明 —— 按「开头命中就丢」会误杀真义项（「變形」「分詞」本身就是词义）。
INFLECT_UNIT = re.compile(
    r'(?:第[一二三]人[稱称]|[人稱称]稱|單數|单数|複數|复数|陰性|陽性|分詞|分词|'
    r'現在時|现在时|過去時|过去时|將來時|将来时|條件式|条件式|虛擬式|虚拟式|命令式|'
    r'變位|变位|變形|变形|詞形|词形|直陳式|直陈式)')
INFLECT_SEP = re.compile(r'[/／、，,；;：:\s（）()［］\[\]〈〉…\.]+')


def is_inflect_note(s):
    t = INFLECT_SEP.sub('', s or '')
    if len(t) < 4:                       # 两字义项（變形 / 分詞）不冤杀
        return False
    parts = INFLECT_UNIT.findall(t)
    return len(parts) >= 2 and ''.join(parts) == t


# 释义开头残留的词性/语法缩写（中文维基里常见 n. / v. / interj. / prép.，以及 tr./intr. 被截成 t. / i.、
# 「adj. et n. xxx」的 et 连接词、n.m.pl. 这种叠写、以及罗马数字分义 I v.t. …）
GLOSS_PREFIX = re.compile(
    r'^(?:'
    r'[，、；,;]\s*[A-Za-z\u00C0-\u017F]{2,9}(?=adj\.|n\.|v\.|adv\.)'    # 「…，triceadj. …」挤压出来的词尾（必须跟标点，否则会把 inv. 的 "in" 吃掉）
    r'|(?:et\s+)?(?:n\.\s*m\.\s*pl\.|n\.\s*f\.\s*pl\.|n\.\s*m\.|n\.\s*f\.|n\.m\.pl\.|n\.f\.pl\.|n\.m\.|n\.f\.|n\.|'
    r'v\.\s*pr\.|v\.\s*t\.|v\.\s*i\.|v\.pr\.|v\.t\.|v\.i\.|v\.|'
    r'adj\.\s*inv\.|adj\.\s*m\.|adj\.\s*f\.|adj\.|adv\.|loc\.(?:ution)?|'
    r'interj\.|prép\.|conj\.|pron\.|art\.|num\.|tr\.|intr\.|pl\.|sing\.|t\.|i\.|pr\.|inv\.|ind\.|fig\.|fam\.|m\.|f\.)'
    r'|[IVX]{1,4}\.?\s+'
    r'|et\s+[A-Za-z\u00C0-\u017F\'’\-]+\s*'      # 「et beurk interj. …」这类变体词形开头
    r')\s*[:：]?\s*', re.I)
# 释义里的语域/领域括注（〈雅〉［史］（转）），比较两条释义是否同一义项时先去掉
STYLE_NOTE = re.compile(r'〈[^〉]*〉|［[^］]*］|[（(][^）)]*[）)]')
# 释义中间夹着的词性残留（「本地人，土著n. 原始的」）：只在中文字/右括号后面才替换，
# 避免误伤正文里的拉丁缩写
CN_INLINE_POS = re.compile(
    r'(?<=[\u4e00-\u9fff）)～］、，；])\s*[；;]?\s*'
    r'(?:n\.\s*m\.\s*ou\s*n\.\s*f\.|n\.\s*m\.|n\.\s*f\.|n\.m\.|n\.f\.|n\.|'
    r'adj\.\s*inv\.|adj\.\s*m\.|adj\.\s*f\.|adj\.|adv\.|'
    r'v\.\s*t\.\s*ind\.|v\.\s*aux\.|v\.\s*t\.|v\.\s*i\.|v\.\s*pr\.|v\.t\.|v\.i\.|v\.pr\.|v\.aux\.|v\.|'
    r'interj\.|prép\.|conj\.|pron\.|inv\.|ind\.|pl\.|sing\.|m\.)'
    r'(?![\w\u00C0-\u017F.])'            # 右边界：别把 adj.m. 的前半截当 adj. 切走
    r'\s*')


KEEP_TAIL = ('的', '地', '者', '人', '儿', '性')


def plain_cn(c):
    return STYLE_NOTE.sub('', c or '').strip(' ；;，,')


def is_same_sense(a, b):
    """两条释义是不是同一义项：去语域括注后**完全相等**，或短的只是长的 + 的/地/者/人/儿。
    不能用「互相包含」—— 上位词「蜘蛛」⊂ 下位词「蜘蛛蟹」，那样会把本义删掉。"""
    x, y = plain_cn(a), plain_cn(b)
    if not x or not y:
        return False
    if x == y:
        return True
    short, long_ = (x, y) if len(x) <= len(y) else (y, x)
    return long_.startswith(short) and long_[len(short):] in KEEP_TAIL


def clean_gloss(g):
    g = g.strip()
    g = re.sub(r'^[：:]\s*', '', g)                 # 「:ballade n.f.」「:Template:…」这类前导冒号
    g = re.sub(r'^Template:[^\s]*\s*', '', g)
    g = re.sub(r'\[\[([^\]|]*)(?:\|[^\]]*)?\]\]', r'\1', g)   # [[嫉妒]] / [[x|y]] → 嫉妒 / x
    for _ in range(4):                       # 「v. pr.」「I v.t.」「et n.」这类可叠好几层
        g2 = GLOSS_PREFIX.sub('', g)
        if g2 == g:
            break
        g = g2
    for _ in range(3):                      # 「阶段adj.inv. ［体］」这种连着两段
        g2 = CN_INLINE_POS.sub('；', g)
        if g2 == g:
            break
        g = g2
    m0 = re.match(r'^［([^］]*)］\s*[；;]?\s*', g)   # 开头混进释义的音标（［bz6rk］），不含中文才剥
    if m0 and not CJK.search(m0.group(1)):
        g = g[m0.end():]
    g = re.sub(r'[、，]\s*[；;]', '；', g)      # 「钩子、；单人囚室」这种粘连
    g = re.sub(r'[；;]{2,}', '；', g)
    g = re.sub(r'\s+', ' ', g)
    return g.strip(' ；;，,')


def main():
    have = existing_words()
    lex = lexique()
    entries = []
    for line in open(SRC, encoding='utf-8'):
        try:
            e = json.loads(line)
        except Exception:
            continue
        w = (e.get('word') or '').strip()
        if not w or ' ' in w or not WORD_RE.fullmatch(w.lower()):
            continue
        pos = POSMAP.get(e.get('pos'))
        if not pos:
            continue
        glosses = []
        for s in (e.get('senses') or []):
            for g in (s.get('glosses') or []):
                raw = g.strip()
                if GRAM.match(raw):
                    raw = GRAM.sub('', raw)      # 原文就以（书）（转）这类语法标签开头才算标签
                g2 = clean_gloss(raw)
                if not g2 or not CJK.search(g2) or len(g2) > 80:
                    continue
                if INFLECT.search(g2) or re.match(r"^[A-Za-z\u00C0-\u017F'\u2019-]+\s*\u7684", g2):
                    continue                    # 「abattre 的第三人称单数现在时 / 的屈折」这类说明不是词义
                if is_inflect_note(g2):
                    continue                    # 「第一人稱單數現在時直陳式」这类整串屈折说明不是词义
                if '{{' in g2 or '}}' in g2 or '[[' in g2 or ']]' in g2:
                    continue                    # 没清干净的 wiki 模板 / 链接残片
                glosses.append(g2)
        if not glosses:
            continue
        key = w.lower()
        if key in have or key not in lex:
            continue
        freq_film, freq_book, nsyl, cgram = lex[key]
        if freq_film < 0.5:
            continue
        ipa = ''
        for snd in (e.get('sounds') or []):
            if snd.get('ipa'):
                ipa = snd['ipa']
                break
        seen, uniq = set(), []
        for g in glosses:
            if g in seen:
                continue
            seen.add(g)
            dup = False
            for u in uniq:
                if is_same_sense(g, u):
                    dup = True
                    break
            if not dup:
                uniq.append(g)
        cn = '；'.join(uniq[:2])
        entries.append(((key, pos), {'w': w, 'p': pos, 'cn': cn, 'th': '扩展', 'ipa': ipa}))

    # 同形不同词性（accro 名词「入迷者」/ 形容词「入迷的」）**合并**而不是二选一 —— 二选一会
    # 把常用义丢掉（adhérent「党员」被换成「粘着的」）。组内先按「有音标 → 词性序（名词优先）→
    # 释义长 → 字典序」定主词性，其余词性各带一条首义并进 cn，p 写成「adj./n.」。
    byword = {}
    for k, v in sorted(entries, key=lambda kv: (
            kv[0][0], 0 if kv[1]['ipa'] else 1, POS_RANK.get(kv[1]['p'], 99),
            -len(kv[1]['cn']), kv[1]['cn'])):
        byword.setdefault(k[0], []).append(v)

    items = []
    for key, group in sorted(byword.items()):
        primary = dict(group[0])
        lower = [x for x in group if x['w'][:1].islower()]
        if lower and primary['w'][:1].isupper():
            primary['w'] = lower[0]['w']      # 同形里取小写词头（libanais 而不是 Libanais）
        pos_list, seen = [primary['p']], {primary['p']}
        for g in group[1:]:
            if g['p'] in seen:
                continue                     # 同词性：只留最优的一条
            seen.add(g['p'])
            if is_same_sense(g['cn'], primary['cn']):
                continue                     # 同一义项（「通奸的」vs「通奸」）→ 不重复叠加
            merged = primary['cn'] + '；' + g['cn']
            if len(merged) > CN_MAX or len(pos_list) >= 2:
                continue                     # 放不下 / 最多合并两个词性
            primary['cn'] = merged
            pos_list.append(g['p'])
        primary['p'] = '/'.join(pos_list)
        items.append(primary)
    items.sort(key=lambda x: x['w'].lower())
    head = ('/* 扩展词表（%d 条）：中文维基词典的法语词条，只用于查词，不进练习题库\n'
            '   来源：zh.wiktionary.org（CC BY-SA 4.0），经 kaikki.org 解析\n'
            '   筛选：真词（Lexique383 词元且口语频次 ≥0.5）、有中文释义、不与核心词表重复\n'
            '   字段：w 词形 / p 词性 / cn 中文释义 / ipa 音标（有则填） / th 固定为「扩展」 */\n'
            'window.FR = window.FR || {};\nFR.LEXICON = FR.LEXICON || {};\nFR.LEXICON.EXT = [\n') % len(items)
    body = ''.join('  {w:%s,p:%s,cn:%s,ipa:%s,th:"扩展"},\n' % (
        json.dumps(i['w'], ensure_ascii=False), json.dumps(i['p'], ensure_ascii=False),
        json.dumps(i['cn'], ensure_ascii=False), json.dumps(i['ipa'], ensure_ascii=False)) for i in items)
    text = head + body + '];\n'
    open(os.path.join(OUTDIR, 'lexicon-ext.js'), 'w', encoding='utf-8').write(text)
    print('lexicon-ext.js', len(items), '条', round(len(text.encode()) / 1024), 'KB',
          '| 带音标', sum(1 for i in items if i['ipa']))

    # meta 里记一笔（关于页/词库页展示用）
    meta_path = os.path.join(OUTDIR, 'lexicon-meta.js')
    txt = open(meta_path, encoding='utf-8').read()
    m = re.search(r'FR\.LEXICON_META\s*=\s*(\{.*\});', txt, re.S)
    if m:
        meta = json.loads(m.group(1))
        meta['ext'] = len(items)
        meta['totalAll'] = meta.get('total', 0) + len(items)
        open(meta_path, 'w', encoding='utf-8').write(
            '/* 语料元信息（很小，始终加载） */\nwindow.FR = window.FR || {};\nFR.LEXICON_META = '
            + json.dumps(meta, ensure_ascii=False) + ';\n')
        print('meta.ext →', len(items), '| totalAll', meta['totalAll'])


if __name__ == '__main__':
    main()
