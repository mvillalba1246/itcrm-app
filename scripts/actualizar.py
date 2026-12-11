"""Baja el ITCRM y el mayorista (Com. A 3500) del BCRA y las cotizaciones de ArgentinaDatos, valida y escribe data/.

- El mayorista sale del BCRA (planilla com3500.xls; si falla, su API). Cada candidato se compara con el
  mayorista de ArgentinaDatos y se usa solo si coincide; si ninguno sirve, queda el de ArgentinaDatos.

- Si el ITCRM o las cotizaciones tienen errores de forma, no escribe nada y termina con error.
- Si el ITCRM viene con más de 7 días de atraso, igual actualiza las cotizaciones y deja el aviso
  en data/meta.json (el workflow falla al final para que GitHub mande el mail).
"""
import json, os, sys, datetime as dt, urllib.request
import numpy as np
import pandas as pd

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(RAIZ, 'data')
TMP = os.path.join(RAIZ, '.tmp')
os.makedirs(TMP, exist_ok=True)
URL_ITCRM = 'https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/itcrm-serie.xlsx'
URL_A3500 = 'https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/com3500.xls'
URL_API = 'https://api.bcra.gob.ar/estadisticas/v4.0/monetarias'
URL_COT = 'https://raw.githubusercontent.com/enzonotario/esjs-argentina-datos-api/main/datos/v1/cotizaciones/dolares/{}/index.json'
problemas, avisos, notas = [], [], []
hoy = pd.Timestamp(dt.date.today())


def bajar(url, dest):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (itcrm-app)'})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, 'wb') as f:
        f.write(r.read())


def a_fechas(col):
    """Columna de una planilla a fechas: celdas de fecha, texto dd/mm/aaaa o número de serie de Excel."""
    v = pd.to_numeric(col, errors='coerce')
    f = pd.to_datetime(col.where(v.isna()), errors='coerce', dayfirst=True, format='mixed')
    serie = v.between(20000, 80000)
    f[serie] = pd.to_datetime(v[serie], unit='D', origin='1899-12-30')
    return f.where(f.between('2000-01-01', hoy + pd.Timedelta(days=1)))


def candidatos_planilla(hojas):
    """Pares (columna de fechas, columna de valores) de cualquier hoja que parezcan una serie diaria."""
    out = []
    for nombre, df in hojas.items():
        for cf in df.columns:
            f = a_fechas(df[cf])
            if f.notna().sum() < 500: continue
            for cv in df.columns:
                if cv == cf: continue
                v = pd.to_numeric(df[cv], errors='coerce')
                ok = f.notna() & v.between(0.5, 100000)
                if ok.sum() < 500: continue
                s = pd.Series(v[ok].values, index=pd.DatetimeIndex(f[ok].values)).sort_index()
                out.append((f'com3500.xls, hoja {nombre}, columna {cv}', s[~s.index.duplicated(keep='last')]))
    return out


def serie_api():
    """Mayorista A3500 de la API v4 del BCRA: busca la variable en el catálogo y baja la serie por años."""
    def leer(url):
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (itcrm-app)', 'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=60) as r: return json.load(r)
    cat = leer(URL_API + '?limit=3000')['results']
    ids = [r['idVariable'] for r in cat if '3500' in str(r.get('descripcion', ''))]
    if not ids: raise ValueError('el catálogo no tiene una variable con "3500"')
    filas = []
    for anio in range(2011, hoy.year + 1):
        res = leer(f'{URL_API}/{ids[0]}?desde={anio}-01-01&hasta={anio}-12-31&limit=3000')['results']
        for r in res:
            filas += r.get('detalle', [r]) if isinstance(r, dict) else []
    s = pd.Series({pd.Timestamp(x['fecha']): float(x['valor']) for x in filas if 'fecha' in x and 'valor' in x}).sort_index()
    return [(f'API del BCRA, variable {ids[0]}', s)]


def mayorista_bcra(ref):
    """Primer candidato del BCRA que coincide con el mayorista de ArgentinaDatos (mediana de diferencias < 1%)."""
    ref = ref.dropna(); ref = ref[ref.index >= ref.index.max() - pd.Timedelta(days=730)]
    for nombre, intento in [('planilla com3500.xls', lambda: candidatos_planilla(leer_planilla())), ('API del BCRA', serie_api)]:
        try:
            cands = intento()
        except Exception as e:  # la fuente no respondió o cambió de forma: se prueba la siguiente
            notas.append(f'{nombre}: {type(e).__name__}: {e}'[:300]); continue
        mejores = []
        for desc, s in cands:
            comun = ref.index.intersection(s.index)
            if len(comun) < 100 or (hoy - s.index.max()).days > 7: continue
            dif = (s[comun] / ref[comun] - 1).abs().median()
            if dif < 0.01: mejores.append((dif, desc, s))
        if mejores:
            dif, desc, s = min(mejores, key=lambda x: x[0])
            return desc, s
        notas.append(f'{nombre}: ninguna serie coincidió con el mayorista de ArgentinaDatos')
    return None, None


def leer_planilla():
    p = os.path.join(TMP, 'com3500.xls'); bajar(URL_A3500, p)
    return pd.read_excel(p, sheet_name=None, header=None)


# ---- ITCRM: columna multilateral de las hojas diaria y mensual ----
xl = os.path.join(TMP, 'itcrm-serie.xlsx')
bajar(URL_ITCRM, xl)
d = pd.read_excel(xl, sheet_name=0, skiprows=1).iloc[:, :2]; d.columns = ['fecha', 'itcrm']
d = d[pd.to_datetime(d.fecha, errors='coerce').notna()].dropna()
d['fecha'] = pd.to_datetime(d.fecha); d['itcrm'] = d.itcrm.astype(float)
m = pd.read_excel(xl, sheet_name=1, skiprows=1).iloc[:, :2]; m.columns = ['mes', 'itcrm']
m = m[pd.to_datetime(m.mes, errors='coerce').notna()].dropna()
m['mes'] = pd.to_datetime(m.mes).dt.strftime('%Y-%m'); m['itcrm'] = m.itcrm.astype(float)
if d.fecha.duplicated().any(): problemas.append('ITCRM diario con fechas duplicadas')
if (d.fecha.diff().dropna() != pd.Timedelta(days=1)).any(): problemas.append('ITCRM diario con días faltantes')
if not d.itcrm.between(30, 300).all(): problemas.append('ITCRM diario con valores fuera de rango (30-300)')
if d.itcrm.tail(60).pct_change().abs().max() > 0.15: problemas.append('ITCRM diario con un salto mayor al 15% en los últimos 60 días')
dm = d.groupby(d.fecha.dt.strftime('%Y-%m')).itcrm.mean()
chk = m.set_index('mes').itcrm.sub(dm).abs().dropna()
if len(chk) and chk.max() > 0.5: problemas.append('ITCRM mensual no coincide con el promedio del diario')
ult = d.fecha.max()
if (hoy - ult).days > 7: avisos.append(f'El ITCRM del BCRA no se actualiza desde el {ult:%d/%m/%Y}')
d['fecha'] = d.fecha.dt.strftime('%Y-%m-%d'); d['itcrm'] = d.itcrm.round(3); m['itcrm'] = m.itcrm.round(3)

# ---- Cotizaciones (venta) ----
series = {}
for casa, col in [('oficial', 'oficial'), ('mayorista', 'mayorista'), ('blue', 'blue'), ('contadoconliqui', 'ccl')]:
    p = os.path.join(TMP, f'{casa}.json'); bajar(URL_COT.format(casa), p)
    x = pd.DataFrame(json.load(open(p)))
    series[col] = x.assign(fecha=pd.to_datetime(x.fecha)).drop_duplicates('fecha', keep='last').set_index('fecha').venta.astype(float)
q = pd.concat(series, axis=1).sort_index()
q = q[q.index >= '2011-01-01']

# Desfase de un día: en algunos meses la fuente fecha cada cierre al día siguiente (el sábado trae el
# cierre del viernes y el lunes lo repite). Se detecta por mes y se corre la fecha al día hábil anterior.
nuevo = q[['oficial', 'mayorista', 'blue', 'ccl']].diff().abs().sum(axis=1) > 0
info = pd.DataFrame({'nuevo': nuevo, 'dow': q.index.dayofweek, 'mes': q.index.to_period('M')})
tasa = info.groupby(['mes', 'dow']).nuevo.mean().unstack()
desfasados = tasa.index[(tasa.get(5, 0) > 0.5) & (tasa.get(0, 1) < 0.25)]
corrida = info.mes.isin(desfasados)
nuevas = q.index.where(~corrida, q.index - pd.offsets.BDay(1))
q.index = pd.DatetimeIndex(nuevas); q.index.name = 'fecha'
# Solo días hábiles (lunes a viernes) y sin filas que repiten exactamente la anterior
q = q[q.index.dayofweek < 5]
q = q[~q.index.duplicated(keep='last')].sort_index()
q = q[q.diff().abs().sum(axis=1).fillna(1) > 0]
# Mayorista sin actualizar en la fuente (oficial/mayorista > 1,15 desde 2016): se deja vacío
congelado = (q.oficial / q.mayorista > 1.15) & (q.index >= '2016-01-01')
q.loc[congelado, 'mayorista'] = np.nan
# Mayorista oficial del BCRA (Com. A 3500) en cada día que lo publica; el resto queda con ArgentinaDatos
fuente_may, a3500 = mayorista_bcra(q.mayorista)
dias_bcra = 0
if a3500 is not None:
    a = a3500.reindex(q.index)
    dias_bcra = int(a.notna().sum())
    q['mayorista'] = a.combine_first(q.mayorista)
else:
    avisos.append('No se pudo usar el mayorista del BCRA; se usa el de ArgentinaDatos')
for c in ['oficial', 'mayorista', 'blue', 'ccl']: q[c] = q[c].round(4)
ultq = q.index.max()
if (hoy - ultq).days > 6: problemas.append(f'cotizaciones sin datos nuevos desde {ultq.date()}')

if problemas:
    print('No se actualizó nada. Problemas:\n- ' + '\n- '.join(problemas))
    sys.exit(1)

os.makedirs(DATA, exist_ok=True)
d.to_csv(os.path.join(DATA, 'itcrm_diario.csv'), index=False)
m.to_csv(os.path.join(DATA, 'itcrm_mensual.csv'), index=False)
q.index = q.index.strftime('%Y-%m-%d')
q[['oficial', 'mayorista', 'blue', 'ccl']].to_csv(os.path.join(DATA, 'cotizaciones.csv'))
meta = {'itcrm_ultima_fecha': str(ult.date()), 'cotizaciones_ultima_fecha': str(ultq.date()),
        'actualizado': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'avisos': avisos,
        'meses_con_desfase_corregido': [str(p) for p in desfasados], 'dias_mayorista_vacio': int(q.mayorista.isna().sum()),
        'mayorista': {'fuente': fuente_may or 'ArgentinaDatos', 'dias_del_bcra': dias_bcra}, 'notas': notas,
        'fuentes': {'itcrm': URL_ITCRM, 'mayorista': URL_A3500, 'cotizaciones': 'ArgentinaDatos (github.com/enzonotario/esjs-argentina-datos-api)'}}
json.dump(meta, open(os.path.join(DATA, 'meta.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps({**meta, 'ultimo_itcrm': float(d.itcrm.iloc[-1]), 'ultimas_cotizaciones': q.iloc[-1].to_dict()}, ensure_ascii=False, indent=1))
