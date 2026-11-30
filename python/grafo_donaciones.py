"""
TB1 - Distribución de donaciones a II.EE. públicas de Lima
==========================================================

Toda la lógica del proyecto

  * Construcción del grafo (lista de adyacencia)
  * Modelo de tráfico (hora, tipo de día, clima y congestión por distrito)
  * UFDS - Quick-Union ponderado (componentes conexas)
  * Bellman-Ford + reconstrucción del camino
  * Algoritmo voraz de distribución (siempre el destino pendiente más cercano;
    los colegios en situación crítica se atienden primero)
  * Almacenes fijos (nodos extra conectados a los colegios más cercanos)
  * Tiempo de reparto (viaje + descarga según la cantidad de alumnos)
"""
import json
import math

# ============================================================
# 1. Datos y tramos de cada integrante
# ============================================================
TRAMOS = [
    ("Josue",   1,    375,  "#e0b100"),
    ("Alexs",   376,  750,  "#ff4500"),
    ("Maria",   751,  1125, "#2e8b57"),
    ("Gabriel", 1126, 1500, "#4682b4"),
]

# Almacenes fijos (ubicaciones propuestas por el equipo, no son datos oficiales).
# Se agregan al grafo como nodos extra: índices 1500, 1501, ...
ALMACENES = [
    {"id": 9001, "nom": "Almacén Norte", "dis": "INDEPENDENCIA", "lat": -11.9905, "lon": -77.0590},
    {"id": 9002, "nom": "Almacén Centro", "dis": "LIMA", "lat": -12.0560, "lon": -77.0370},
    {"id": 9003, "nom": "Almacén Este", "dis": "ATE", "lat": -12.0300, "lon": -76.9300},
    {"id": 9004, "nom": "Almacén Sur", "dis": "VILLA EL SALVADOR", "lat": -12.2000, "lon": -76.9400},
]
VECINOS_ALMACEN = 3   # cada almacén se conecta con sus 3 colegios más cercanos

nodos = []       # colegios: dicts con id, nom, dis, lat, lon, alu
puntos = []      # colegios + almacenes (los índices del grafo)
aristas = []     # origen, destino, distancia_km, factor_trafico_08, peso_08
enlaces_alm = [] # (índice almacén, índice colegio, km)
puentes = []     # (índice u, índice v, km) aristas añadidas por Kruskal para unir componentes
comp_original = []  # tamaños de las componentes ANTES de unificar (solo colegios)
raiz_original = []  # raíz UFDS de cada colegio ANTES de unificar
labels = []      # índice -> nombre
ids = []         # índice -> ID_Nodo
w2i = {}         # ID_Nodo -> índice
G_KM = []        # grafo con peso = distancia_km


def haversine_km(a, b):
    r = 6371.0
    la1, lo1, la2, lo2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def cargar(texto_json):
    global nodos, puntos, aristas, enlaces_alm, labels, ids, w2i, G_KM
    data = json.loads(texto_json)
    nodos = data["nodos"]
    aristas = data["aristas"]
    puntos = nodos + ALMACENES
    labels, ids, w2i = [], [], {}
    for fila in puntos:
        w2i[fila["id"]] = len(labels)
        labels.append(fila["nom"])
        ids.append(fila["id"])
    enlaces_alm = []
    for k, alm in enumerate(ALMACENES):
        a = len(nodos) + k
        cercanos = sorted((haversine_km(alm, nodos[i]), i) for i in range(len(nodos)))[:VECINOS_ALMACEN]
        enlaces_alm += [(a, i, km) for km, i in cercanos]
    # Unir las componentes separadas (las aristas originales no se tocan)
    unificar_componentes()
    _cache_grafos.clear()
    G_KM = construir_grafo({"metrica": "km"})
    return len(nodos), len(aristas)


# ============================================================
# 2. Modelo de tráfico
#    peso = distancia_km x f_hora x f_dia x f_clima x f_zona
# ============================================================
# factor de la hora y que tan hora punta es (0 = nada, 1 = máxima)
HORAS = {
    "06:00": (1.3, 0.3),
    "08:00": (2.0, 1.0),
    "11:00": (1.4, 0.4),
    "13:00": (1.6, 0.6),
    "15:00": (1.3, 0.3),
    "18:00": (2.2, 1.0),
    "21:00": (1.2, 0.2),
    "23:00": (1.0, 0.0),
}
DIAS = {"Laborable": 1.0, "Sábado": 0.85, "Domingo / feriado": 0.7}
CLIMAS = {"Despejado": 1.0, "Garúa": 1.1, "Lluvia fuerte": 1.3}

# Congestion tipica por distrito
ZONA_ALTA = {
    "LIMA", "LA VICTORIA", "SAN JUAN DE LURIGANCHO", "ATE", "SAN MARTIN DE PORRES",
    "LOS OLIVOS", "COMAS", "INDEPENDENCIA", "BREÑA", "RIMAC", "SANTA ANITA",
    "EL AGUSTINO", "SANTIAGO DE SURCO", "MIRAFLORES", "SAN ISIDRO", "LINCE",
    "SURQUILLO", "SAN JUAN DE MIRAFLORES",
}
ZONA_BAJA = {
    "ANCON", "SANTA ROSA", "PUCUSANA", "SAN BARTOLO", "PUNTA NEGRA", "PUNTA HERMOSA",
    "CIENEGUILLA", "CHACLACAYO", "PACHACAMAC", "LURIN", "LURIGANCHO", "CARABAYLLO",
}
EXTRA_ZONA = {"alta": 0.35, "media": 0.15, "baja": 0.0}


def nivel_zona(distrito):
    if distrito in ZONA_ALTA:
        return "alta"
    if distrito in ZONA_BAJA:
        return "baja"
    return "media"


def factor_zona(u, v, pico):
    """Recargo por congestion del distrito: mayor en hora punta."""
    extra = (EXTRA_ZONA[nivel_zona(puntos[u]["dis"])] + EXTRA_ZONA[nivel_zona(puntos[v]["dis"])]) / 2
    return 1 + extra * pico


def factor_global(escenario):
    """Factor de hora x día x clima (sin zona). Se usa para ajustar los tiempos de OSRM."""
    if escenario.get("metrica") != "trafico":
        return 1.0
    f_hora, _ = HORAS[escenario.get("hora", "08:00")]
    return f_hora * DIAS[escenario.get("dia", "Laborable")] * CLIMAS[escenario.get("clima", "Despejado")]


def peso_arista(km, escenario, u, v):
    if escenario.get("metrica", "km") == "km":
        return km
    # metrica == "trafico"
    _, pico = HORAS[escenario.get("hora", "08:00")]
    f = factor_global(escenario)
    if escenario.get("zonas", True):
        f *= factor_zona(u, v, pico)
    return km * f


def construir_grafo(escenario):
    """Lista de adyacencia no dirigida (colegios + almacenes + aristas puente).
    Las aristas puente usan la misma fórmula de peso que las originales (peso_arista)."""
    G = [[] for _ in range(len(puntos))]
    enlaces = [(w2i[f[0]], w2i[f[1]], f[2]) for f in aristas] + enlaces_alm + puentes
    for u, v, km in enlaces:
        w = peso_arista(km, escenario, u, v)
        if w < 0:
            raise ValueError("Se encontró un peso negativo.")
        G[u].append((v, w))
        G[v].append((u, w))
    return G


# ============================================================
# 3. UFDS - Quick-Union ponderado
# ============================================================
def find(s, a):
    i = a
    while s[i] >= 0:
        i = s[i]
    return i


def union(s, a, b):
    pa = find(s, a)
    pb = find(s, b)
    if pa == pb:
        return
    if s[pa] <= s[pb]:
        s[pa] += s[pb]
        s[pb] = pa
    else:
        s[pb] += s[pa]
        s[pa] = pb


def componentes(G):
    s = [-1] * len(G)
    for u in range(len(G)):
        for v, w in G[u]:
            union(s, u, v)
    tamaños = sorted([-x for x in s if x < 0], reverse=True)
    return s, tamaños


def kruskal_puentes():
    """
    Kruskal restringido (voraz + Union-Find) para UNIR las componentes del grafo original.

    A diferencia de un MST desde cero:
      * el UFDS se inicializa con las 3758 aristas originales (6 componentes), que se mantienen;
      * solo son candidatas las parejas (u, v) con find(u) != find(v), es decir, de componentes distintas;
      * el peso de cada candidata es la distancia Haversine entre sus coordenadas
        (la misma fórmula de distancia_km del dataset);
      * se detiene en cuanto queda 1 componente  ->  se añaden (componentes - 1) = 5 aristas.
    Devuelve (result, tamaños_antes, raiz_antes).
    """
    V = len(nodos)
    parent = [-1] * V                       # UFDS Quick-Union ponderado
    for o, d, *_ in aristas:                # aristas originales: no se modifican
        union(parent, w2i[o], w2i[d])
    raiz_antes = [find(parent, u) for u in range(V)]
    tam_antes = sorted([-x for x in parent if x < 0], reverse=True)
    num_comp = len(tam_antes)

    # Candidatas: solo entre nodos de componentes distintas
    grupos = {}
    for u in range(V):
        grupos.setdefault(raiz_antes[u], []).append(u)
    claves = list(grupos)
    graph = []
    for a in range(len(claves)):
        for b in range(a + 1, len(claves)):
            for u in grupos[claves[a]]:
                for v in grupos[claves[b]]:
                    graph.append((u, v, haversine_km(nodos[u], nodos[v])))

    # Kruskal: ordenar por peso y tomar la más barata que una dos componentes distintas
    graph = sorted(graph, key=lambda item: item[2])
    result = []
    i = 0
    while num_comp > 1:
        u, v, w = graph[i]
        i = i + 1
        x = find(parent, u)
        y = find(parent, v)
        if x != y:
            result.append((u, v, w))
            union(parent, x, y)
            num_comp -= 1
    return result, tam_antes, raiz_antes


def unificar_componentes():
    """Calcula las aristas puente y actualiza el estado global."""
    global puentes, comp_original, raiz_original
    puentes, comp_original, raiz_original = kruskal_puentes()
    return puentes


def subgrafo(G, conjunto):
    sub = sorted(conjunto)
    idx = {u: i for i, u in enumerate(sub)}
    Gs = [[] for _ in sub]
    for u in sub:
        for v, w in G[u]:
            if v in idx:
                Gs[idx[u]].append((idx[v], w))
    return Gs, sub


# ============================================================
# 4. Bellman-Ford y reconstrucción del camino
# ============================================================
def bellman_ford(G, origen):
    n = len(G)
    dist = [float("inf")] * n
    pred = [-1] * n
    dist[origen] = 0
    iteraciones = 0
    relajaciones = 0

    for _ in range(n - 1):
        cambio = False
        iteraciones += 1
        for u in range(n):
            if dist[u] == float("inf"):
                continue
            for v, peso in G[u]:
                nueva_distancia = dist[u] + peso
                if nueva_distancia < dist[v]:
                    dist[v] = nueva_distancia
                    pred[v] = u
                    cambio = True
                    relajaciones += 1
        if not cambio:
            break

    return dist, pred, iteraciones, relajaciones


def reconstruir_camino(pred, origen, destino):
    if origen == destino:
        return [origen]
    if pred[destino] == -1:
        return []
    camino = []
    actual = destino
    while actual != -1:
        camino.append(actual)
        if actual == origen:
            break
        actual = pred[actual]
    if camino[-1] != origen:
        return []
    camino.reverse()
    return camino


# ============================================================
# 5. Algoritmo voraz de distribución
# ============================================================
def planificar_distribucion(G, origen_idx, destinos_idx, criticos_idx=()):
    """Voraz: siempre el destino pendiente más cercano.
    Si hay colegios en situación crítica, primero se elige entre ellos."""
    pendientes = set(destinos_idx)
    criticos = set(criticos_idx) & pendientes
    actual = origen_idx
    ruta = [actual]
    entregas = []
    distancia_total = 0
    # Bellman-Ford desde cada punto de partida (se reutiliza para comparar ordenes)
    cache_bf = {}

    while pendientes:
        dist, pred, iteraciones, relajaciones = bellman_ford(G, actual)
        cache_bf[actual] = dist

        # prioridad: mientras queden críticos alcanzables, solo se elige entre ellos
        candidatos_validos = [c for c in criticos if dist[c] < float("inf")]
        grupo = candidatos_validos if candidatos_validos else pendientes

        mejor_destino = -1
        menor_distancia = float("inf")
        for destino in sorted(grupo):
            if dist[destino] < menor_distancia:
                menor_distancia = dist[destino]
                mejor_destino = destino
        if mejor_destino == -1:
            break

        camino = reconstruir_camino(pred, actual, mejor_destino)
        if not camino:
            break

        ruta.extend(camino[1:])
        distancia_total += menor_distancia
        candidatos = sorted(((dist[p], p) for p in grupo))
        entregas.append({
            "desde": actual,
            "destino": mejor_destino,
            "camino": camino,
            "costo": menor_distancia,
            "iteraciones": iteraciones,
            "relajaciones": relajaciones,
            "critico": mejor_destino in criticos,
            "candidatos": [{"idx": p, "dist": d} for d, p in candidatos],
        })
        pendientes.remove(mejor_destino)
        criticos.discard(mejor_destino)
        actual = mejor_destino

    return ruta, entregas, distancia_total, pendientes, cache_bf


def costo_orden_fijo(G, origen_idx, destinos_idx, cache_bf=None):
    """Costo de visitar los destinos en el orden dado para comparar con el voraz."""
    cache_bf = cache_bf or {}
    actual = origen_idx
    total = 0
    for d in destinos_idx:
        if actual not in cache_bf:
            cache_bf[actual] = bellman_ford(G, actual)[0]
        dist = cache_bf[actual]
        if dist[d] == float("inf"):
            return float("inf")
        total += dist[d]
        actual = d
    return total


# ============================================================
# 6. Funciones que usa la interfaz web (devuelven JSON)
# ============================================================
_cache_grafos = {}


def grafo_de(escenario):
    clave = json.dumps(escenario, sort_keys=True)
    if clave not in _cache_grafos:
        _cache_grafos[clave] = construir_grafo(escenario)
    return _cache_grafos[clave]


def _num(x):
    return None if x == float("inf") else x


# ============================================================
# 6.1 Tiempo de reparto
# ============================================================
VELOCIDAD_KMH = 25          # velocidad media urbana si no hay datos de calles (OSRM)
DESCARGA_BASE_MIN = 10      # minutos fijos por entrega
DESCARGA_POR_100_ALU = 2    # minutos extra por cada 100 alumnos
DESCARGA_SIN_DATO_MIN = 15  # si el colegio no tiene dato de alumnos


def tiempo_descarga(idx):
    alu = puntos[idx].get("alu")
    if alu is None:
        return DESCARGA_SIN_DATO_MIN
    return min(60, DESCARGA_BASE_MIN + DESCARGA_POR_100_ALU * alu / 100)


def tiempo_viaje_estimado(costo):
    """costo ya incluye el tráfico si la métrica es «trafico» (km equivalentes)."""
    return costo / VELOCIDAD_KMH * 60


def simular(origen_id, destinos_ids, escenario_json, criticos_ids=()):
    """Valida con UFDS, planifica con voraz + Bellman-Ford y devuelve el resultado en JSON."""
    import time
    escenario = json.loads(escenario_json)
    G = grafo_de(escenario)
    origen_idx = w2i[int(origen_id)]
    destinos_idx = [w2i[int(x)] for x in destinos_ids]
    criticos_idx = [w2i[int(x)] for x in criticos_ids]

    # 1) Validación de conectividad con UFDS
    s, _ = componentes(G)
    raiz = find(s, origen_idx)
    alcanzables = [d for d in destinos_idx if find(s, d) == raiz]
    inaccesibles = [d for d in destinos_idx if find(s, d) != raiz]

    # 2) Voraz + Bellman-Ford (críticos primero)
    t0 = time.perf_counter()
    ruta, entregas, total, pendientes, cache = planificar_distribucion(G, origen_idx, alcanzables, criticos_idx)
    ms = (time.perf_counter() - t0) * 1000
    fijo = costo_orden_fijo(G, origen_idx, alcanzables, cache)

    # 3) Tiempo de reparto estimado (la web lo reemplaza por el de OSRM si está disponible)
    for e in entregas:
        e["candidatos"] = [{"idx": c["idx"], "dist": _num(c["dist"])} for c in e["candidatos"]]
        e["viajeMin"] = tiempo_viaje_estimado(e["costo"])
        e["descargaMin"] = tiempo_descarga(e["destino"])
        e["alumnos"] = puntos[e["destino"]].get("alu")
    return json.dumps({
        "ruta": ruta,
        "entregas": entregas,
        "distanciaTotal": total,
        "pendientes": sorted(pendientes),
        "inaccesibles": inaccesibles,
        "alcanzables": alcanzables,
        "costoFijo": _num(fijo),
        "factorTrafico": factor_global(escenario),
        "ms": ms,
    })


def info_almacenes():
    return json.dumps([dict(a, idx=w2i[a["id"]]) for a in ALMACENES])


def _indice_componentes(raiz_de):
    """raíz de cada colegio -> (índice de componente 0 = la más grande, tamaños)."""
    n = len(nodos)
    cuenta = {}
    for i in range(n):
        cuenta[raiz_de(i)] = cuenta.get(raiz_de(i), 0) + 1
    raices = sorted(cuenta, key=lambda r: -cuenta[r])
    indice = {r: k for k, r in enumerate(raices)}
    comp = [indice[raiz_de(i)] for i in range(n)] + [0] * (len(puntos) - n)  # almacenes: en la principal
    return comp, [cuenta[r] for r in raices]


def info_componentes():
    """
    Componentes ANTES de unificar (grafo original: 6) y DESPUÉS (con las aristas puente: 1).
    compDe se usa para validar rutas (después); compOrig y tamanos para mostrar las 6 originales.
    """
    s, _ = componentes(G_KM)
    comp_desp, tam_desp = _indice_componentes(lambda i: find(s, i))
    comp_orig, tam_orig = _indice_componentes(lambda i: raiz_original[i])
    return json.dumps({
        "compDe": comp_desp,
        "tamanosDespues": tam_desp,
        "compOrig": comp_orig,
        "tamanos": tam_orig,
        "puentes": [{"u": u, "v": v, "km": km, "cu": comp_orig[u], "cv": comp_orig[v]} for u, v, km in puentes],
    })


def subgrafo_tramo(ini, fin):
    mios = set(w2i[i] for i in range(ini, fin + 1))
    vecinos = set()
    for u in mios:
        for v, w in G_KM[u]:
            if v not in mios and v < len(nodos):   # los almacenes no cuentan como vecinos
                vecinos.add(v)
    return mios, vecinos


def resumen_tramo(ini, fin):
    """indicadores"""
    mios, vecinos = subgrafo_tramo(ini, fin)
    G_mio, _ = subgrafo(G_KM, mios)
    G_ext, _ = subgrafo(G_KM, mios | vecinos)
    _, tam_mio = componentes(G_mio)
    _, tam_ext = componentes(G_ext)
    internas = frontera = 0
    suma_km = 0.0
    for o, d, km, f, p in aristas:
        a = ini <= o <= fin
        b = ini <= d <= fin
        if a and b:
            internas += 1
            suma_km += km
        elif a != b:
            frontera += 1
    grados = [len(G_KM[u]) for u in mios]
    return json.dumps({
        "mios": sorted(mios),
        "vecinos": sorted(vecinos),
        "filas": [
            ["II.EE.", len(mios)],
            ["Vecinos externos", len(vecinos)],
            ["Aristas internas", internas],
            ["Aristas a otros tramos", frontera],
            ["Componentes (solo tramo)", len(tam_mio)],
            ["Componentes (con vecinos)", len(tam_ext)],
            ["Grado promedio", round(sum(grados) / len(grados), 2)],
            ["Dist. media (km)", round(suma_km / internas, 3)],
        ],
    })


def opciones_trafico():
    return json.dumps({
        "horas": list(HORAS.keys()),
        "dias": list(DIAS.keys()),
        "climas": list(CLIMAS.keys()),
        "zonas": {n["dis"]: nivel_zona(n["dis"]) for n in nodos},
        "extraZona": EXTRA_ZONA,
    })


# ============================================================
# 7. Ejecución en consola
# ============================================================
if __name__ == "__main__":
    from pathlib import Path

    ruta_json = Path(__file__).resolve().parent.parent / "data" / "grafo.json"
    n, m = cargar(ruta_json.read_text(encoding="utf-8"))
    print("Nodos:", n, "| Aristas originales:", m)
    info = json.loads(info_componentes())
    print("Componentes conexas (original):", len(info["tamanos"]), info["tamanos"])
    print(f"\nKruskal - {len(puentes)} aristas puente añadidas:")
    tot_weight = 0
    for u, v, w in puentes:
        tot_weight += w
        print(f"{ids[u]} - {ids[v]}: {w:.3f} km  ({labels[u]} - {labels[v]})")
    print("Costo total de los puentes:", round(tot_weight, 3), "km")
    print("Componentes conexas (después):", len(info["tamanosDespues"]), info["tamanosDespues"])
    print("Aristas totales:", m + len(puentes))
    print("Almacenes:", ", ".join(a["nom"] for a in ALMACENES))

    ORIGEN_ID = 210
    DESTINOS_ID = [297, 1297, 1193, 710, 78, 58, 1077, 120, 103]
    for esc in ({"metrica": "km"},
                {"metrica": "trafico", "hora": "18:00", "dia": "Laborable", "clima": "Garúa", "zonas": True}):
        r = json.loads(simular(ORIGEN_ID, DESTINOS_ID, json.dumps(esc)))
        print("\nEscenario:", esc)
        for i, e in enumerate(r["entregas"], start=1):
            print(f"{i} - ID: {ids[e['destino']]} | {labels[e['destino']]} | {e['costo']:.3f}")
        print("COSTO TOTAL:", round(r["distanciaTotal"], 3), f"({r['ms']:.0f} ms)")
