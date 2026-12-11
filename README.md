# ITCRM · Dólar teórico

App web instalable (PWA) con el tipo de cambio real multilateral (ITCRM) de Argentina y el dólar teórico que surge de él, comparado con el CCL y el blue de hoy.

## Secciones
- **Dólar**: dólar teórico de cada promedio (5, 10, 15, 20, 25 años y toda la serie) contra el CCL y el blue de hoy.
- **ITCRM**: serie diaria, promedios por período, puntaje z, percentil y variación interanual.
- **Ciclo**: filtro HP (λ = 14.400) y filtro de Hamilton (h = 24, p = 12).
- **Calculadora**: conversiones ITCRM ↔ dólar y cotizaciones cargadas a mano.

**Dólar teórico** = dólar oficial de hoy × ITCRM del período ÷ ITCRM de hoy.

## Datos
- ITCRM: BCRA, `itcrm-serie.xlsx` (columna multilateral).
- Mayorista: BCRA, Com. A 3500 (`com3500.xls`; si falla, la API de estadísticas v4). Solo se usa si coincide con el mayorista de ArgentinaDatos; si no, queda el de ArgentinaDatos y el workflow avisa.
- Oficial BNA, CCL y blue (venta): ArgentinaDatos.
- `scripts/actualizar.py` baja y valida los datos y escribe `data/`. El workflow `.github/workflows/actualizar-datos.yml` lo corre de lunes a viernes y guarda los cambios. Si la validación falla, no se publica nada y el workflow queda en rojo.

## Publicación
GitHub Pages desde la rama `main`, carpeta raíz. En el celular: abrir la página → “Agregar a pantalla de inicio”.
