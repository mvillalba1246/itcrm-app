"""Baja el ITCRM del BCRA y las cotizaciones de ArgentinaDatos, valida y escribe data/.

Si encuentra un problema, no escribe nada y termina con error (el workflow falla y GitHub avisa por mail).
"""
import json, os, sys, datetime as dt, urllib.request
import pandas as pd

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(RAIZ, 'data')
TMP = os.path.join(RAIZ, '.tmp')
os.makedirs(TMP, exist_ok=True)
URL_ITCRM = 'https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/itcrm-serie.xlsx'
URL_COT = 'https://raw.githubusercontent.com/enzonotario/esjs-argentina-datos-api/main/datos/v1/cotizaciones/dolares/{}/index.json'
problemas = []


def bajar(url, dest):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (itcrm-app)'})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, 'wb') as f:
        f.write(r.read())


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
d['fecha'] = d.fecha.dt.strftime('%Y-%m-%d'); d['itcrm'] = d.itcrm.round(3); m['itcrm'] = m.itcrm.round(3)

# ---- Cotizaciones (venta) ----
series = {}
for casa, col in [('oficial', 'oficial'), ('mayorista', 'mayorista'), ('blue', 'blue'), ('contadoconliqui', 'ccl')]:
    p = os.path.join(TMP, f'{casa}.json'); bajar(URL_COT.format(casa), p)
    x = pd.DataFrame(json.load(open(p)))
    series[col] = x.assign(fecha=pd.to_datetime(x.fecha)).drop_duplicates('fecha', keep='last').set_index('fecha').venta.astype(float)
q = pd.concat(series, axis=1).sort_index()
q = q[q.index >= '2011-01-01']
# mayorista sin actualizar en la fuente (oficial/mayorista > 1,15, desde 2016): se reemplaza por oficial / 1,025
congelado = (q.oficial / q.mayorista > 1.15) & (q.index >= '2016-01-01')
q.loc[congelado, 'mayorista'] = q.loc[congelado, 'oficial'] / 1.025
for c in ['oficial', 'mayorista', 'blue', 'ccl']: q[c] = q[c].round(4)
q.index = q.index.strftime('%Y-%m-%d'); q.index.name = 'fecha'
ultq = pd.to_datetime(q.index.max())
if (pd.Timestamp(dt.date.today()) - ultq).days > 5: problemas.append(f'cotizaciones sin datos nuevos desde {ultq.date()}')

if problemas:
    print('No se actualizó nada. Problemas:\n- ' + '\n- '.join(problemas))
    sys.exit(1)

os.makedirs(DATA, exist_ok=True)
d.to_csv(os.path.join(DATA, 'itcrm_diario.csv'), index=False)
m.to_csv(os.path.join(DATA, 'itcrm_mensual.csv'), index=False)
q[['oficial', 'mayorista', 'blue', 'ccl']].to_csv(os.path.join(DATA, 'cotizaciones.csv'))
meta = {'itcrm_ultima_fecha': str(ult.date()), 'cotizaciones_ultima_fecha': str(ultq.date()),
        'actualizado': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'fuentes': {'itcrm': URL_ITCRM, 'cotizaciones': 'ArgentinaDatos (github.com/enzonotario/esjs-argentina-datos-api)'}}
json.dump(meta, open(os.path.join(DATA, 'meta.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps({**meta, 'ultimo_itcrm': float(d.itcrm.iloc[-1]), 'ultimas_cotizaciones': q.iloc[-1].to_dict()}, ensure_ascii=False, indent=1))
