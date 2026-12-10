"""
Build data/sailboats.json from the Wikipedia pages fetched by fetch_wikipedia.py.

One-off provenance tool (stdlib Python): run it to rebuild the dataset, not at plugin run time.
  python3 fetch_wikipedia.py pages.json     # every article using Infobox sailboat specifications
  python3 build_dataset.py pages.json ../../data/sailboats.json
Implausible single values (e.g. a waterline longer than LOA) are dropped, not the whole boat.
"""
import json, re, sys

FT, LB, IN = 0.3048, 0.45359237, 0.0254
LINK = re.compile(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]')

def field(box, name):
    m = re.search(r'^\|\s*' + name + r'\s*=(.*?)(?=^\||^\}\})', box, re.M | re.S)
    return m.group(1).strip() if m else ''

def text(v):
    return re.sub(r'<.*?>', ' ', LINK.sub(r'\1', v)).strip()

def quantity(v, kind):
    m = re.search(r'\{\{\s*(?:convert|cvt)\s*\|\s*([\d.,]+)\s*\|\s*(\w+)', v)
    if not m:
        return None
    x, u = float(m.group(1).replace(',', '')), m.group(2)
    if kind == 'length':
        return {'ft': x * FT, 'm': x, 'in': x * IN}.get(u)
    return {'lb': x * LB, 'kg': x, 't': x * 1000, 'tonne': x * 1000}.get(u)

def keel_type(keel, draft):
    k = (keel + ' ' + draft).lower()
    if any(w in k for w in ('lift', 'swing', 'centerboard', 'centreboard', 'dagger', 'retract')):
        return 'lifting'
    if 'wing' in k:
        return 'wing'
    if 'long' in k or 'full' in k:
        return 'long'
    if 'bulb' in k:
        return 'bulb'
    if 'fin' in k:
        return 'fin'
    return None

def plausible(b):
    loa = b['loaM']
    checks = {
        'lwlM': lambda v: 0.6 <= v / loa <= 1.0,
        'beamM': lambda v: 0.2 <= v / loa <= 0.45,
        'draftM': lambda v: 0.05 <= v / loa <= 0.3,
    }
    out = {k: (v if v is None or k not in checks or checks[k](v) else None) for k, v in b.items()}
    lwl, disp = out['lwlM'], out['displacementKg']
    if lwl and disp and not (50 <= (disp / 1016.0469) / ((lwl / FT) / 100) ** 3 <= 600):
        out['displacementKg'] = None
    if out['ballastKg'] and disp and not (0.1 <= out['ballastKg'] / disp <= 0.7):
        out['ballastKg'] = None
    return out

def boat(page):
    s = page['text']
    i = s.find('{{Infobox sailboat')
    if i < 0:
        return None
    box = s[i:]
    if 'monohull' not in text(field(box, 'type')).lower():
        return None
    loa = quantity(field(box, 'loa'), 'length')
    if loa is None or not 6 <= loa <= 25:
        return None
    year = re.search(r'\d{4}', field(box, 'year'))
    b = plausible({
        'model': page['title'],
        'loaM': loa,
        'lwlM': quantity(field(box, 'lwl'), 'length'),
        'beamM': quantity(field(box, 'beam'), 'length'),
        'draftM': quantity(field(box, 'draft'), 'length'),
        'displacementKg': quantity(field(box, 'displacement'), 'mass'),
        'ballastKg': quantity(field(box, 'ballast'), 'mass'),
        'designYear': int(year.group()) if year else None,
        'keelType': keel_type(text(field(box, 'keel')), field(box, 'draft')[:200]),
        'role': text(field(box, 'role')) or None,
        'builder': text(field(box, 'builder')).split('\n')[0][:60] or None,
        'revision': page['revid'],
    })
    known = sum(b[k] is not None for k in ('lwlM', 'beamM', 'draftM', 'displacementKg'))
    return b if known >= 2 else None

def rounded(b):
    return {k: (round(v, 3) if isinstance(v, float) and k != 'displacementKg' and k != 'ballastKg'
                else round(v) if isinstance(v, float) else v) for k, v in b.items()}

if __name__ == '__main__':
    pages = json.load(open(sys.argv[1]))
    boats = sorted((rounded(b) for b in map(boat, pages) if b), key=lambda b: b['model'].lower())
    doc = {
        'source': 'English Wikipedia, articles using {{Infobox sailboat specifications}}; '
                  'each boat keeps its article title (model) and revision id. Most articles cite SailboatData.com.',
        'licence': 'CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), from Wikipedia contributors',
        'fields': {'lengths': 'm', 'masses': 'kg', 'keelType': 'fin | bulb | wing | long | lifting | null'},
        'boats': boats,
    }
    json.dump(doc, open(sys.argv[2], 'w'), indent=0, ensure_ascii=False)
    print(len(boats), 'boats')
