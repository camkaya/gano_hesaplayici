#!/usr/bin/env python3
"""
Dokuz Eylül Üniversitesi ders kataloğundan müfredat paketi üretir.

Kullanım:
    python3 tools/deu_paket.py 9752          # ogrBirimKod ile
    python3 tools/deu_paket.py --ara "bilişim" # program kodunu bulmak için ara

Çıktı: paketler/deu-<kod>.json yazılır ve packages.js tüm paketlerden yeniden oluşturulur.
Program kodu (ogrBirimKod), katalogda programı açtığınızda tarayıcının
GetYayimlanmisProgramAsync isteğinde gönderdiği sayıdır; --ara ile de bulunabilir.
"""
import json
import sys
import urllib.request
from pathlib import Path

API = 'https://derskatalogu.deu.edu.tr/bolognaapi/Web/'
ROOT = Path(__file__).resolve().parent.parent
PAKET_DIR = ROOT / 'paketler'

ROMAN = {'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'}
KISALTMA = {'YBS', 'YZ', 'AB', 'KOBİ', 'ERP', 'CBS', 'İK', 'SQL', 'GIS'}
KUCUK = {'ve', 'ile', 'için', 'veya', 'ya', 'da', 'de', 'ki'}
# Katalogdaki bariz yazım hataları
DUZELT = {'BİTİME': 'BİTİRME'}


def api(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method='POST' if data else 'GET',
                                 headers={'Content-Type': 'application/json', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)['data']


def tr_lower(s):
    return s.replace('I', 'ı').replace('İ', 'i').lower()


def tr_cap(w):
    for i, ch in enumerate(w):
        if ch.isalpha():
            up = {'i': 'İ', 'ı': 'I'}.get(ch, ch.upper())
            return w[:i] + up + w[i + 1:]
    return w


def duzgun_ad(ad):
    """Tamamı büyük harfle yazılmış ders adlarını düzgün yazıma çevirir."""
    ad = ' '.join(ad.split())
    for yanlis, dogru in DUZELT.items():
        ad = ad.replace(yanlis, dogru)
    if ad != ad.upper():
        return ad  # zaten karışık yazılmış
    out = []
    for i, w in enumerate(ad.split(' ')):
        cekirdek = w.strip('()/,')
        if cekirdek in ROMAN or cekirdek in KISALTMA:
            out.append(w)
            continue
        lw = tr_lower(w)
        if i > 0 and lw in KUCUK:
            out.append(lw)
            continue
        out.append('-'.join(tr_cap(p) for p in lw.split('-')))
    return ' '.join(out)


def paket(kod):
    program = api('GetYayimlanmisProgramAsync', {'ogrBirimKod': kod})
    icerik = program['programIcerik']
    tum = api('ListTumProgramlarAsync')
    yol = next((p['path']['tr'] for p in tum if p['ogrBirimKod'] == kod), '')
    parcalar = [p.strip() for p in yol.split('>')]
    fakulte = parcalar[0] if parcalar else ''

    terms = {}
    for blok in icerik['ogretimPlani']:
        baslik = blok['baslik']['tr']
        if not baslik.split('.')[0].isdigit():
            continue  # Erasmus vb. dönem dışı bloklar
        n = int(baslik.split('.')[0])
        if not 1 <= n <= 8:
            continue
        dersler = []
        for d, secmeli in [(d, False) for d in blok.get('dersler', [])] + [(d, True) for d in blok.get('secmeliDersler', [])]:
            secmeli = secmeli or 'Seçmeli' in d['dersTuru']['tr']
            ders = {'c': d['dersOzelKodu'], 'n': duzgun_ad(d['dersAdi']['tr']), 'uk': d['yerelKredi'], 'akts': d['ects']}
            if secmeli:
                ders['s'] = 1
            dersler.append(ders)
        terms[f'y{n}'] = dersler

    return {
        'id': f'deu-{kod}',
        'university': 'Dokuz Eylül Üniversitesi',
        'faculty': fakulte,
        'program': icerik['programAdi']['tr'],
        'source': 'https://derskatalogu.deu.edu.tr/',
        'updated': program['yayimlamaTarih'][:10],
        'terms': terms,
    }


def packages_js():
    paketler = [json.loads(p.read_text('utf-8')) for p in sorted(PAKET_DIR.glob('*.json'))]
    paketler.sort(key=lambda p: (p['university'], p['program']))
    govde = ',\n'.join(json.dumps(p, ensure_ascii=False, separators=(',', ':')) for p in paketler)
    (ROOT / 'packages.js').write_text(
        '/*\n'
        ' * Hazır müfredat paketleri. ELLE DÜZENLEMEYİN: tools/deu_paket.py ile paketler/*.json dosyalarından üretilir.\n'
        ' * Ders: c = kod (gösterilmez), n = ad, uk = ulusal kredi, akts, s = 1 ise seçmeli.\n'
        ' */\n'
        f'window.GANO_PACKAGES = [\n{govde}\n];\n', 'utf-8')
    return len(paketler)


def main(argv):
    if len(argv) == 2 and argv[0] == '--ara':
        q = tr_lower(argv[1])
        for p in api('ListTumProgramlarAsync'):
            if q in tr_lower(p['path']['tr']):
                print(p['ogrBirimKod'], '-', p['path']['tr'])
        return
    if len(argv) != 1 or not argv[0].isdigit():
        print(__doc__)
        sys.exit(1)
    p = paket(int(argv[0]))
    PAKET_DIR.mkdir(exist_ok=True)
    (PAKET_DIR / f"{p['id']}.json").write_text(json.dumps(p, ensure_ascii=False, indent=1), 'utf-8')
    toplam = sum(len(v) for v in p['terms'].values())
    print(f"{p['university']} · {p['faculty']} · {p['program']}: {toplam} ders")
    print(f'packages.js güncellendi ({packages_js()} paket).')


if __name__ == '__main__':
    main(sys.argv[1:])
