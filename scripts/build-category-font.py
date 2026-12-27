"""Subset But Ko's OFL BpmfZihiSans-Regular.ttf (ButTaiwan/bpmfvs).
Run manually with the original TTF path. The subset uses a new family name.
"""
import json
import sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1]
categories = json.loads((root / 'assets/coloring/categories.json').read_text())
chars = set('自由畫畫' + ''.join(c['name'] for c in categories))
font = TTFont(sys.argv[1], recalcTimestamp=False)
assert all(ord(c) in font.getBestCmap() for c in chars)
opts = subset.Options()
opts.flavor = 'woff2'
cut = subset.Subsetter(options=opts)
cut.populate(text=''.join(sorted(chars)))
cut.subset(font)
names = font['name']
names.names = [n for n in names.names if n.nameID not in (1,2,3,4,6,16,17,18,21,22)]
for num, value in [(1,'Playground Bopomofo'),(2,'Regular'),(3,'Playground Bopomofo Regular 1'),(4,'Playground Bopomofo Regular'),(6,'PlaygroundBopomofo-Regular')]:
    names.setName(value,num,3,1,0x409)
    names.setName(value,num,1,0,0)
subset.save_font(font,str(root / 'assets/fonts/category-bopomofo.woff2'),opts)
