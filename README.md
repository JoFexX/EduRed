# EduRed – TB1 Complejidad Algorítmica

Interfaz web interactiva para el grafo de 1500 II.EE. públicas de Lima.

**Todo el código de algoritmos está en Python**: `python/grafo_donaciones.py`
(UFDS, Kruskal para unir componentes, Bellman-Ford, reconstrucción de caminos, voraz de distribución, modelo de tráfico
y resumen por tramo). La web ejecuta ese mismo archivo en el navegador con
[Pyodide](https://pyodide.org) (Python compilado a WebAssembly), así que no hace falta
servidor ni pagar hosting. JavaScript solo dibuja el mapa y maneja los clics.

## Ejecutar el código Python en consola

```
python python/grafo_donaciones.py
```

Imprime las componentes del UFDS y el plan de distribución del ejemplo
(origen 210 → 9 destinos: **39.767 km**, igual que el notebook) y el mismo caso con tráfico.
Solo usa la librería estándar.

## Datos y servicios externos (gratuitos)

- **Alumnos**: matrícula oficial del MINEDU, *SIAGIE Reporte Matrícula 2025* (ESCALE → Archivo
  de datos → Bases de datos → I. SIAGIE), cruzada por Código Modular y Anexo con
  `scripts/agregar_alumnos.py`. 1465 de 1500 colegios tienen dato.
- **Calles reales**: servidor público de [OSRM](https://project-osrm.org) (perfil auto, respeta
  el sentido de las vías). Solo dibuja la ruta y mide el tiempo; el **orden** lo decide el voraz +
  Bellman-Ford sobre el grafo del TB1. Si OSRM no responde, se usa un tiempo estimado a 25 km/h.
- **Almacenes**: 4 ubicaciones propuestas por el equipo (Norte, Centro, Este, Sur), no son datos
  oficiales. Cada uno se conecta en el grafo con sus 3 colegios más cercanos.

## Qué se puede hacer en la web

- **Simulación**: elegir origen y destinos haciendo clic en el mapa o con el buscador,
  ejecutar el plan (UFDS valida conectividad → voraz + Bellman-Ford en Python), ver el
  orden de entregas, el costo de cada tramo, iteraciones/relajaciones de Bellman-Ford,
  comparar con el orden en que se eligieron los destinos y **animar el recorrido**.
  - Salir desde un **almacén** fijo o desde cualquier colegio.
  - Marcar colegios en **situación crítica** (también desde la etiqueta al pasar el cursor);
    el voraz los atiende primero. «+ 8 aleatorios» incluye entre 1 y 3 críticos.
  - **Tiempo de reparto** = viaje (OSRM × factor de tráfico) + descarga (10 min + 2 min por
    cada 100 alumnos, máx. 60 min). Muestra la hora de llegada a cada colegio.
- **Peso de las aristas**:
  - `distancia_km`
  - **Modelo de tráfico**: `peso = distancia × f_hora × f_día × f_clima × f_zona`
    - Hora: 06:00, 08:00 (=2.0, igual al dataset), 11:00, 13:00, 15:00, 18:00, 21:00, 23:00
    - Día: laborable, sábado, domingo/feriado
    - Clima: despejado, garúa, lluvia fuerte
    - Congestión por distrito (alta / media / baja), mayor en hora punta. Como varía por
      arista, puede cambiar la ruta y no solo el costo.
    Los factores son supuestos del modelo y se ajustan en la sección 2 del archivo Python.
- **Explorar grafo**: resumen de qué significa cada color del mapa y de los niveles de congestión
  por distrito (recargo y distritos de cada nivel).
- **Conectividad**: las 6 componentes del grafo original (UFDS) y las **aristas puente** que las unen.

## Unión de componentes (Kruskal restringido)

`kruskal_puentes()` en `python/grafo_donaciones.py` une las 6 componentes **sin borrar ni modificar**
las 3758 aristas originales:

1. El Union-Find se inicializa con las aristas originales (6 componentes).
2. Candidatas: solo pares `(u, v)` con `find(u) != find(v)`; peso = distancia Haversine (la misma
   fórmula de `distancia_km` del dataset; con tráfico se aplica `peso_arista` igual que al resto).
3. Se ordenan por peso y se toma la más corta que une dos componentes distintas (`union`).
4. Se detiene cuando queda 1 componente: se añaden exactamente **5 aristas** (16.899 km en total).

Después, `simular` valida con UFDS sobre el grafo unificado, así que cualquier origen llega a cualquier destino.

## Estructura

```
index.html                  página
css/styles.css              estilos (paleta: #080708, #3772FF, #DF2935, #E6E8E6)
js/app.js                   mapa Leaflet + interacción (llama a Python vía Pyodide)
python/grafo_donaciones.py  TODA la lógica de grafos
data/grafo.json             nodos y aristas exportados del Excel
scripts/exportar_datos.py   regenera data/grafo.json desde el Excel
```

Si cambian el Excel:

```
python scripts/exportar_datos.py "dataset_1500_instituciones_educativas_nodos.xlsx"
```

## Probar en tu computadora

```
python -m http.server 8000
```

y abrir http://localhost:8000. La primera carga descarga Pyodide (~10 MB, unos segundos).

## Desplegar gratis

### Opción A – GitHub Pages (recomendada, sin instalar nada)
1. Crear cuenta en https://github.com (gratis).
2. **New repository** → nombre p. ej. `tb1-donaciones` → **Public** → Create.
3. **uploading an existing file** → arrastrar *el contenido* de esta carpeta
   (`index.html`, `css`, `js`, `python`, `data`, `scripts`, `README.md`) → **Commit changes**.
4. **Settings → Pages → Branch: `main` / `(root)` → Save**.
5. En 1–2 minutos queda en `https://TU-USUARIO.github.io/tb1-donaciones/`.

### Opción B – Netlify Drop
1. Crear cuenta gratis en https://app.netlify.com.
2. Ir a https://app.netlify.com/drop y arrastrar la carpeta `tb1-donaciones-web`.

Todo lo usado es gratuito y libre: Python, Pyodide (MPL-2.0), Leaflet (BSD) y
OpenStreetMap (ODbL, con atribución).
