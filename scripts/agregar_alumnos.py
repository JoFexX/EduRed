"""
Agrega la cantidad de alumnos a data/grafo.json usando datos oficiales del MINEDU.

Fuente: ESCALE - "SIAGIE Reporte Matrícula 2025" (matrícula al 31/12/2025, una fila
por sección). Descarga: https://escale.minedu.gob.pe -> Archivo de datos ->
Bases de datos -> I. SIAGIE. El archivo viene en .rar y contiene un .dbf.

Se suma la columna TOTAL por (Código Modular, Anexo) y se cruza con el Excel del TB1.

Uso:
    python scripts/agregar_alumnos.py "SIAGIE Reporte Matricula 2025.dbf" "dataset_1500_instituciones_educativas_nodos.xlsx"
"""
import json
import struct
import sys
from collections import defaultdict
from pathlib import Path

import pandas as pd

DBF, EXCEL = sys.argv[1], sys.argv[2]
GRAFO = Path(__file__).resolve().parent.parent / "data" / "grafo.json"


def leer_dbf(ruta, columnas):
    """Lector mínimo de DBF (solo librería estándar). Devuelve tuplas con las columnas pedidas."""
    with open(ruta, "rb") as f:
        n, largo_cab, largo_reg = struct.unpack("<IHH", f.read(32)[4:12])
        campos, pos = [], 1                      # el byte 0 de cada registro es la marca de borrado
        while True:
            d = f.read(32)
            if d[0] == 0x0D:
                break
            nombre, largo = d[:11].split(b"\0")[0].decode(), d[16]
            campos.append((nombre, pos, largo))
            pos += largo
        idx = {c[0]: c for c in campos}
        f.seek(largo_cab)
        for _ in range(n):
            r = f.read(largo_reg)
            if not r or r[0:1] == b"*":
                continue
            yield tuple(r[idx[c][1]: idx[c][1] + idx[c][2]].decode("latin-1").strip() for c in columnas)


alumnos = defaultdict(int)
for cod_mod, anexo, total in leer_dbf(DBF, ["COD_MOD", "ANEXO", "TOTAL"]):
    try:
        alumnos[(int(cod_mod), int(anexo or 0))] += int(float(total or 0))
    except ValueError:
        pass

nodos = pd.read_excel(EXCEL, sheet_name="Nodos_1500")
por_id = {int(f["ID_Nodo"]): alumnos.get((int(f["Código Modular"]), int(f["Anexo"])))
          for _, f in nodos.iterrows()}

grafo = json.loads(GRAFO.read_text(encoding="utf-8"))
con_dato = 0
for n in grafo["nodos"]:
    n["alu"] = por_id.get(n["id"])
    con_dato += n["alu"] is not None
GRAFO.write_text(json.dumps(grafo, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"Alumnos encontrados para {con_dato} de {len(grafo['nodos'])} colegios -> {GRAFO}")
