# Splits brand/source/corkfolk-logo-trace.svg into the brand/ SVGs.
# Run from the repo root: python3 scripts/split_logo.py brand/source/corkfolk-logo-trace.svg brand 20

import re, sys, os
src, out = sys.argv[1], sys.argv[2]
MINAREA = float(sys.argv[3]) if len(sys.argv)>3 else 2
os.makedirs(out, exist_ok=True)
s = open(src, encoding='utf-8').read()
paths = re.findall(r'<path fill="(#[0-9A-Fa-f]{6})"[^>]*?d="([^"]+)"', s)
cmds = set(re.findall(r'[A-Za-z]', ''.join(d for _, d in paths)))
print('paths', len(paths), 'commands', cmds)

def num(d): return [float(x) for x in re.findall(r'-?\d+(?:\.\d+)?', d)]
def light(f):
    r,g,b = (int(f[i:i+2],16) for i in (1,3,5)); return min(r,g,b) >= 0xE6
def tidy(d):
    d = re.sub(r'-?\d+\.\d+', lambda m: ('%.1f' % float(m.group(0))).rstrip('0').rstrip('.'), d)
    d = re.sub(r'\s*([MCZz])\s*', r'\1', d)
    return re.sub(r'\s+', ' ', d).strip()

groups = {k: [] for k in ('mark','word','tag','under')}
for i,(f,d) in enumerate(paths):
    if i == 0: continue                       # background rect with holes
    n = num(d); xs, ys = n[0::2], n[1::2]
    x0,x1,y0,y1 = min(xs),max(xs),min(ys),max(ys)
    cx, cy = (x0+x1)/2, (y0+y1)/2
    if (x1-x0)*(y1-y0) < MINAREA: continue   # specks
    if cx < 540 or (cy > 650 and cx < 560): g = 'mark'
    elif 650 <= cy <= 705: g = 'under'
    elif 575 <= cy <= 645: g = 'tag'
    elif 300 <= cy <= 565: g = 'word'
    else: print('unclassified', f, round(cx), round(cy)); continue
    inside_o = x0 >= 662 and x1 <= 806 and y0 >= 396 and y1 <= 541
    if g != 'mark' and light(f) and not inside_o: continue      # drop paper-coloured halos/counters
    groups[g].append((f, tidy(d), (x0,y0,x1,y1)))

def bbox(items):
    b = [it[2] for it in items]
    return min(x[0] for x in b), min(x[1] for x in b), max(x[2] for x in b), max(x[3] for x in b)

DARK = {'#2d2d33','#2d2e34','#33343a','#39393e','#231e21','#2c2d33'}
def write(name, keys, pad=6, title='Corkfolk', light_ink=False, filt=None):
    items = [it for k in keys for it in groups[k] if not filt or filt(it)]
    if light_ink: items = [('#FCFAF5' if f.lower() in DARK else f, d, b) for f,d,b in items]
    x0,y0,x1,y1 = bbox(items)
    vb = f'{x0-pad:.0f} {y0-pad:.0f} {x1-x0+2*pad:.0f} {y1-y0+2*pad:.0f}'
    body = '\n'.join(f'<path fill="{f.lower()}" d="{d}"/>' for f,d,_ in items)
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="{title}"><title>{title}</title>\n{body}\n</svg>\n'
    p = os.path.join(out, name); open(p,'w').write(svg)
    print(name, len(items), 'paths', vb, os.path.getsize(p)//1024, 'KB')

for k,v in groups.items(): print(k, len(v), [round(c) for c in bbox(v)])
write('corkfolk-mark.svg', ['mark'])
write('corkfolk-wordmark.svg', ['word'])
write('corkfolk-lockup.svg', ['mark','word'])
write('corkfolk-logo.svg', ['mark','word','tag','under'], title='Corkfolk: stories, pinned where they happened')
write('corkfolk-wordmark-light.svg', ['word'], light_ink=True)
corko = lambda it: 640 <= (it[2][0]+it[2][2])/2 <= 820 and it[0].lower() not in DARK
write('favicon.svg', ['word'], pad=2, filt=corko)
