import json, numpy as np
from PIL import Image
def lum(c):
    c = np.asarray(c, float) / 255; c = np.where(c <= .03928, c / 12.92, ((c + .055) / 1.055) ** 2.4); return c @ [.2126, .7152, .0722]
for name in ('desktop', 'phone'):
    low, n = [], 0
    for v in json.load(open(f'c-{name}.json', encoding='utf-8')):
        im = np.asarray(Image.open(v['f']).convert('RGB'))
        for i in v['items']:
            x, y, w, h = i['r']; box = im[y:y + h, x:x + w].reshape(-1, 3)
            if not len(box): continue
            n += 1; a = lum(i['c']); l = lum(box); r = (np.maximum(a, l) + .05) / (np.minimum(a, l) + .05)
            worst, mid, need = np.percentile(r, 5), np.median(r), 3 if i['big'] else 4.5
            if worst < need: low.append((round(float(worst), 1), round(float(mid), 1), need, v['s'], i['t']))
    print(name, n, 'pieces of text; below the minimum somewhere behind the letters:', len(low))
    for l in sorted(low, key=lambda l: l[0]): print('  worst 5%%: %s, typical: %s, needs %s | section %s | %s' % l)
