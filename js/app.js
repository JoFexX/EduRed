/*
 * Interfaz web del TB1.
 */
(() => {
  "use strict";

  const C = { origen: "#16a34a", destino: "#DF2935", critico: "#b026ff", gris: "#6b6f6b", ruta: "#f59e0b", puente: "#22d3ee" };
  const OSRM = "https://router.project-osrm.org/route/v1/driving/";
  // Ícono de almacén (SVG propio)
  const SVG_ALMACEN = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor"
    d="M12 2 1 7v15h4V11h14v11h4V7L12 2zm-5 11v3h4v-3H7zm6 0v3h4v-3h-4zm-6 5v4h4v-4H7zm6 0v4h4v-4h-4z"/></svg>`;
  const SVG_ALUMNOS = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor"
    d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 13c-3.3 0-7 1.6-7 4.5V20h14v-2.5C16 14.6 12.3 13 9 13zm8 0c-.5 0-1 0-1.6.1 1.6 1.1 2.6 2.6 2.6 4.4V20h4v-2.5c0-2.9-3-4.5-5-4.5z"/></svg>`;
  const COLOR_NODO = "#3772FF"; // todos los colegios del mismo color
  const PALETA_COMP = ["#94a3b8", "#DF2935", "#a78bfa", "#22d3ee", "#fb923c", "#4ade80", "#f472b6", "#3772FF"];
  const COLOR_ZONA = { alta: "#ff7a00", media: "#FDCA40", baja: "#7fb3d5" };

  // ---------------------------------------------------------------- estado
  // puntos = colegios (0..1499) + almacenes (1500..); P(i) devuelve cualquiera de ellos
  let py, nodos, almacenes, puntos, aristas, ids, w2i, adyKm, compDe, compOrig, tamanos, puentes, zonas, extraZona;
  const P = i => puntos[i];
  const esAlmacen = i => i >= nodos.length;
  const ll = i => [puntos[i].lat, puntos[i].lon];
  const st = {
    tab: "sim", metrica: "km", modo: "destino", origen: null, destinos: [], criticos: new Set(), verGrafo: false,
    compSel: null,
    resultado: null, legSel: null,
  };

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const fmt = x => (x == null || !Number.isFinite(x) ? "∞" : x.toFixed(3));
  const unidad = () => (st.metrica === "km" ? "km" : "km-eq");
  const sinTildes = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // deja repintar la pantalla antes de un cálculo largo (setTimeout también avanza con la pestaña en segundo plano)
  const nextFrame = () => new Promise(r => setTimeout(r, 30));

  // ---------------------------------------------------------------- mapa
  const mapa = L.map("mapa", { preferCanvas: true }).setView([-12.06, -77.03], 11);
  const fondo = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mapa);
  const render = L.canvas({ padding: 0.5 });
  const capaAristas = L.layerGroup().addTo(mapa);
  const capaNodos = L.layerGroup().addTo(mapa);
  const capaRuta = L.layerGroup().addTo(mapa);
  const capaAlmacenes = L.layerGroup().addTo(mapa);
  let marcadores = [], marcAlmacen = [], camion = null, polisLeg = [];

  // ---------------------------------------------------------------- arranque
  iniciar().catch(e => {
    console.error(e);
    $("#cargandoTxt").textContent = "Error al iniciar: " + e.message;
  });

  async function iniciar() {
    const [pyodide, codigo, datos] = await Promise.all([
      loadPyodide(),
      fetch("python/grafo_donaciones.py", { cache: "no-cache" }).then(r => r.text()),
      fetch("data/grafo.json", { cache: "no-cache" }).then(r => r.text()),
    ]);
    $("#cargandoTxt").textContent = "Construyendo el grafo en Python…";
    await nextFrame();
    pyodide.FS.writeFile("grafo_donaciones.py", codigo);
    py = pyodide.pyimport("grafo_donaciones");
    py.cargar(datos);

    const data = JSON.parse(datos);
    nodos = data.nodos;
    aristas = data.aristas;
    almacenes = JSON.parse(py.info_almacenes());
    puntos = nodos.concat(almacenes);
    ids = puntos.map(n => n.id);
    w2i = new Map(ids.map((id, i) => [id, i]));
    // adyacencia solo para mostrar vecinos en la ficha del nodo
    adyKm = nodos.map(() => []);
    for (const [o, d, km] of aristas) {
      const u = w2i.get(o), v = w2i.get(d);
      adyKm[u].push([v, km]); adyKm[v].push([u, km]);
    }

    // compDe: componentes tras unir con Kruskal (todas = 0, valida rutas)
    // compOrig / tamanos: las 6 componentes del grafo original (para mostrarlas)
    ({ compDe, compOrig, tamanos, puentes } = JSON.parse(py.info_componentes()));
    for (const p of puentes) { adyKm[p.u].push([p.v, p.km, true]); adyKm[p.v].push([p.u, p.km, true]); }
    const op = JSON.parse(py.opciones_trafico());
    zonas = op.zonas;
    extraZona = op.extraZona;
    llenarSelect("#tHora", op.horas, "18:00");
    llenarSelect("#tDia", op.dias);
    llenarSelect("#tClima", op.climas);

    crearMarcadores();
    crearAlmacenes();
    construirResumen();
    construirConectividad();
    renderSeleccion();
    refrescarVista();
    mapa.fitBounds(L.latLngBounds(nodos.map(n => [n.lat, n.lon])), { padding: [20, 20] });
    $("#cargando").remove();
  }

  function llenarSelect(sel, valores, def) {
    $(sel).innerHTML = valores.map(v => `<option${v === def ? " selected" : ""}>${esc(v)}</option>`).join("");
  }

  function escenario() {
    if (st.metrica !== "trafico") return { metrica: st.metrica };
    return { metrica: "trafico", hora: $("#tHora").value, dia: $("#tDia").value, clima: $("#tClima").value, zonas: $("#tZonas").checked };
  }

  // ---------------------------------------------------------------- nodos y aristas
  function crearMarcadores() {
    marcadores = nodos.map((n, i) => {
      // interactive:false → el mapa decide qué nodo está bajo el cursor (con tolerancia)
      return L.circleMarker([n.lat, n.lon], { renderer: render, radius: 4, weight: 1, color: "#080708", fillOpacity: 0.95, interactive: false });
    });
    // Etiqueta al pasar el cursor: ID, nombre, alumnos y botón para marcarlo como crítico.
    // Es interactiva: se mantiene abierta un momento para poder llevar el cursor hasta el botón.
    const etiqueta = L.tooltip({ direction: "top", offset: [0, -8], className: "tip-nodo", opacity: 1, interactive: true });
    let hoverIdx = null, cierre = null;
    const cancelarCierre = () => { clearTimeout(cierre); cierre = null; };
    const cerrarEtiqueta = () => { cancelarCierre(); hoverIdx = null; mapa.closeTooltip(etiqueta); mapa.getContainer().style.cursor = ""; };
    const sobreEtiqueta = ev => { const el = etiqueta.getElement(); return !!(el && ev && el.contains(ev.target)); };

    function mostrarEtiqueta(i) {
      const n = nodos[i], crit = st.criticos.has(i);
      const boton = i === st.origen ? "" :
        `<button class="tip-btn${crit ? " on" : ""}" type="button">${crit ? "✓ Crítico · quitar" : "! Marcar como crítico"}</button>`;
      etiqueta.setLatLng([n.lat, n.lon]).setContent(
        `<div class="tip-cab"><span class="tip-id${crit ? " crit" : ""}">#${n.id}</span><span class="tip-dis">${esc(n.dis)}</span></div>` +
        `<div class="tip-nom">${esc(n.nom)}</div>` +
        `<div class="tip-alu${n.alu == null ? " sin" : ""}">${SVG_ALUMNOS}${alumnosTxt(n)}</div>` + boton);
      if (!mapa.hasLayer(etiqueta)) mapa.openTooltip(etiqueta);
      const el = etiqueta.getElement();
      if (!el._listo) { L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el); el._listo = true; }
      const b = el.querySelector(".tip-btn");
      if (b) b.onclick = ev => { ev.stopPropagation(); alternarCritico(i); mostrarEtiqueta(i); };
    }

    mapa.on("mousemove", e => {
      if (sobreEtiqueta(e.originalEvent)) return cancelarCierre();   // el cursor está sobre la etiqueta
      const i = nodoCercano(e.containerPoint, 8);
      if (i != null) cancelarCierre();
      if (i === hoverIdx) return;
      if (i == null) {                                                 // salió del nodo: cerrar con un pequeño retraso
        mapa.getContainer().style.cursor = "";
        if (!cierre) cierre = setTimeout(cerrarEtiqueta, 400);
        return;
      }
      hoverIdx = i;
      mapa.getContainer().style.cursor = "pointer";
      mostrarEtiqueta(i);
    });
    mapa.on("mouseout", e => { if (!sobreEtiqueta({ target: e.originalEvent && e.originalEvent.relatedTarget })) cerrarEtiqueta(); });
    // Un solo manejador en el mapa: elige el nodo visible más cercano al clic.
    // Así no hace falta acertar exactamente sobre el círculo de 4 px.
    mapa.on("click", e => {
      const i = nodoCercano(e.containerPoint, 12);
      if (i != null) clicNodo(i);
    });
  }

  const alumnosTxt = n => (n.alu == null ? "Alumnos: sin dato" : `${n.alu.toLocaleString("es-PE")} alumnos`);

  // ---------------------------------------------------------------- almacenes
  function iconoAlmacen(activo) {
    return L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 15],
      html: `<div class="almacen${activo ? " activo" : ""}">${SVG_ALMACEN}</div>` });
  }
  function crearAlmacenes() {
    marcAlmacen = almacenes.map(a => L.marker([a.lat, a.lon], { icon: iconoAlmacen(false), zIndexOffset: 1500 })
      .bindTooltip(`<b>${esc(a.nom)}</b><br><small>${esc(a.dis)} · clic para usarlo como origen</small>`, { direction: "top", offset: [0, -14] })
      .on("click", () => (st.tab === "sim" ? fijarOrigen(a.idx) : abrirPopup(a.idx)))
      .addTo(capaAlmacenes));
    $("#almacenesBox").innerHTML = almacenes.map(a =>
      `<button class="sec" data-alm="${a.idx}">${SVG_ALMACEN}<span>${esc(a.nom.replace("Almacén ", ""))}</span></button>`).join("");
    $$("#almacenesBox button").forEach(b => (b.onclick = () => { fijarOrigen(+b.dataset.alm); irA(+b.dataset.alm, false); }));
  }
  function pintarAlmacenes() {
    almacenes.forEach((a, k) => marcAlmacen[k].setIcon(iconoAlmacen(a.idx === st.origen)));
    $$("#almacenesBox button").forEach(b => b.classList.toggle("activo", +b.dataset.alm === st.origen));
  }

  function nodoCercano(pt, tolerancia) {
    let mejor = null, dMin = Infinity;
    marcadores.forEach((m, i) => {
      if (!capaNodos.hasLayer(m)) return;
      const d = mapa.latLngToContainerPoint(m.getLatLng()).distanceTo(pt);
      if (d < dMin) { dMin = d; mejor = i; }
    });
    return dMin <= tolerancia + (mejor != null ? marcadores[mejor].getRadius() : 0) ? mejor : null;
  }



  function pintarNodos() {
    const enRuta = new Set(st.destinos);
    if (st.origen != null) enRuta.add(st.origen);
    capaNodos.clearLayers();
    nodos.forEach((n, i) => {
      let color = COLOR_NODO, radio = 4, opac = 0.95;
      if (st.compSel != null) { if (compOrig[i] !== st.compSel) opac = 0.15; else radio = 6; }
      if (st.resultado && !enRuta.has(i)) opac = Math.min(opac, 0.35);
      if (i === st.origen) { color = C.origen; radio = 8; opac = 1; }
      else if (st.criticos.has(i)) { color = C.critico; radio = 8; opac = 1; }
      else if (enRuta.has(i)) { color = C.destino; radio = 7; opac = 1; }
      marcadores[i].setStyle({ fillColor: color, radius: radio, fillOpacity: opac, opacity: opac });
      capaNodos.addLayer(marcadores[i]);
    });
    pintarAlmacenes();
  }

  function dibujarAristas() {
    capaAristas.clearLayers();
    const segs = [];
    for (const [o, d] of aristas) {
      const u = w2i.get(o), v = w2i.get(d);
      segs.push([[nodos[u].lat, nodos[u].lon], [nodos[v].lat, nodos[v].lon]]);
    }
    L.polyline(segs, { renderer: render, color: "#4b4f5a", weight: 1, opacity: st.resultado ? 0.25 : 0.6, interactive: false }).addTo(capaAristas);
    // Aristas puente añadidas por Kruskal para unir las componentes
    const segsP = puentes.map(p => [ll(p.u), ll(p.v)]);
    L.polyline(segsP, { renderer: render, color: C.puente, weight: 3, dashArray: "6 5", opacity: st.resultado ? 0.5 : 0.95, interactive: false }).addTo(capaAristas);
  }

  function refrescarVista() {
    dibujarAristas();
    pintarNodos();
  }

  // ---------------------------------------------------------------- interacción con nodos
  function clicNodo(i) {
    // fuera de «Simulación» el clic solo muestra la ficha (que tiene botones de origen/destino)
    if (st.tab !== "sim") return abrirPopup(i);
    if (st.modo === "origen") { fijarOrigen(i); return ponerModo("destino"); }
    if (st.modo === "destino") alternarDestino(i);
    else if (st.modo === "critico") alternarCritico(i);
    else abrirPopup(i);
  }
  function fijarOrigen(i) {
    st.destinos = st.destinos.filter(d => d !== i);
    st.criticos.delete(i);
    st.origen = i;
    if (st.modo === "origen") ponerModo("destino");
    invalidar();
  }
  function alternarDestino(i) {
    if (i === st.origen || esAlmacen(i)) return abrirPopup(i);
    const k = st.destinos.indexOf(i);
    if (k >= 0) { st.destinos.splice(k, 1); st.criticos.delete(i); } else st.destinos.push(i);
    invalidar();
  }
  // Colegio en situación crítica: si no era destino, se agrega; se atiende antes que el resto
  function alternarCritico(i) {
    if (i === st.origen || esAlmacen(i)) return abrirPopup(i);
    if (st.criticos.has(i)) st.criticos.delete(i);
    else { st.criticos.add(i); if (!st.destinos.includes(i)) st.destinos.push(i); }
    invalidar();
  }
  function invalidar() {
    limpiarRuta();
    renderSeleccion();
    pintarNodos();
  }

  function abrirPopup(i) {
    if (esAlmacen(i)) return popupAlmacen(i);
    const n = nodos[i];
    const esDest = st.destinos.includes(i);
    const esCrit = st.criticos.has(i);
    const vec = adyKm[i].slice().sort((a, b) => a[1] - b[1])
      .map(([v, w, puente]) => `<div>• <a data-ir="${v}">${ids[v]} ${esc(nodos[v].nom)}</a> — ${fmt(w)} km${puente ? ` <b class="tag-puente">puente</b>` : ""}</div>`).join("");
    const html = `
      <div class="pop">
        <h3>${esc(n.nom)}</h3>
        <div class="meta">ID ${n.id} · Cód. ${n.cod}<br>${esc(n.dis)} · ${esc(n.niv)}<br>${esc(n.dir)}<br>
          <b>${alumnosTxt(n)}</b> <small>(SIAGIE 2025)</small><br>
          Grado ${adyKm[i].length} · Componente original #${compOrig[i] + 1} (${tamanos[compOrig[i]]} nodos)<br>
          Congestión de la zona: <b style="color:${COLOR_ZONA[zonas[n.dis]]}">${zonas[n.dis]}</b></div>
        <div class="acciones">
          <button data-acc="origen" style="background:${C.origen}">${i === st.origen ? "Es el origen" : "Fijar origen"}</button>
          <button data-acc="destino" style="background:${C.destino}">${esDest ? "Quitar destino" : "Agregar destino"}</button>
          <button data-acc="critico" style="background:${C.critico}">${esCrit ? "Quitar crítico" : "Crítico"}</button>
        </div>
        <div class="vec"><b>Vecinos (${adyKm[i].length})</b>${vec || "<div>Sin vecinos</div>"}</div>
      </div>`;
    const p = L.popup({ maxWidth: 300 }).setLatLng([n.lat, n.lon]).setContent(html).openOn(mapa);
    const el = p.getElement();
    el.querySelector('[data-acc="origen"]').onclick = () => { fijarOrigen(i); mapa.closePopup(); };
    el.querySelector('[data-acc="destino"]').onclick = () => { if (i !== st.origen) { alternarDestino(i); mapa.closePopup(); } };
    el.querySelector('[data-acc="critico"]').onclick = () => { if (i !== st.origen) { alternarCritico(i); mapa.closePopup(); } };
    el.querySelectorAll("[data-ir]").forEach(a => (a.onclick = () => irA(+a.dataset.ir, true)));
  }

  function popupAlmacen(i) {
    const a = P(i);
    const html = `<div class="pop"><h3>${esc(a.nom)}</h3>
      <div class="meta">${esc(a.dis)} · ubicación propuesta por el equipo<br>Conectado a sus 3 colegios más cercanos en el grafo</div>
      <div class="acciones"><button data-acc="origen" style="background:${C.origen}">${i === st.origen ? "Es el origen" : "Usar como origen"}</button></div></div>`;
    const p = L.popup({ maxWidth: 260 }).setLatLng(ll(i)).setContent(html).openOn(mapa);
    p.getElement().querySelector('[data-acc="origen"]').onclick = () => { fijarOrigen(i); mapa.closePopup(); };
  }

  function irA(i, popup) {
    const n = P(i);
    mapa.flyTo([n.lat, n.lon], Math.max(mapa.getZoom(), 15), { duration: 0.6 });
    if (popup) mapa.once("moveend", () => abrirPopup(i));
  }

  // ---------------------------------------------------------------- panel: selección
  function renderSeleccion() {
    const ob = $("#origenBox");
    if (st.origen == null) {
      ob.className = "origen vacio";
      ob.textContent = "Ninguno. Haz clic en un nodo (modo «Fijar origen») o búscalo.";
      ob.onclick = null;
    } else {
      const n = P(st.origen);
      ob.className = "origen";
      ob.innerHTML = esAlmacen(st.origen)
        ? `<span class="ico-alm">${SVG_ALMACEN}</span><b>${esc(n.nom)}</b><br><small>${esc(n.dis)}</small>`
        : `<b>${n.id}</b> · ${esc(n.nom)}<br><small>${esc(n.dis)}</small>`;
      ob.onclick = () => irA(st.origen, true);
    }
    const ul = $("#destinos");
    $("#nDest").textContent = st.destinos.length;
    const res = $("#resumenDest");
    if (!st.destinos.length) {
      res.innerHTML = "";
      ul.innerHTML = `<li class="vacio">Haz clic en nodos del mapa o usa el buscador para agregarlos.</li>`;
    } else {
      const cO = st.origen != null ? compDe[st.origen] : null;
      const esInacc = d => cO != null && compDe[d] !== cO;
      const nCrit = st.destinos.filter(d => st.criticos.has(d)).length;
      const nInacc = st.destinos.filter(esInacc).length;
      const nAlu = st.destinos.reduce((s, d) => s + (nodos[d].alu || 0), 0);
      res.innerHTML =
        `<span class="rd crit"><i></i>${nCrit} crítico${nCrit === 1 ? "" : "s"}</span>` +
        `<span class="rd"><i></i>${st.destinos.length - nCrit} normal${st.destinos.length - nCrit === 1 ? "" : "es"}</span>` +
        (nInacc ? `<span class="rd inacc" title="En otra componente del grafo: no se pueden alcanzar desde el origen">⚠ ${nInacc} sin ruta</span>` : "") +
        `<span class="rd alu">${SVG_ALUMNOS}${nAlu.toLocaleString("es-PE")}</span>`;
      ul.innerHTML = st.destinos.map(d => {
        const n = nodos[d], inacc = esInacc(d), crit = st.criticos.has(d);
        return `<li class="${crit ? "critico" : ""}${inacc ? " inacc" : ""}">
          <span class="d-id">${ids[d]}</span>
          <span class="d-txt" data-ver="${d}" title="Ver en el mapa">
            <b>${esc(n.nom)}</b>
            <small>${esc(n.dis)}${n.alu != null ? ` · ${n.alu.toLocaleString("es-PE")} alumnos` : ""}${inacc ? ` · <em>⚠ sin ruta desde el origen</em>` : ""}</small>
          </span>
          <button data-crit="${d}" class="b-crit" aria-pressed="${crit}" title="${crit ? "Quitar de críticos" : "Marcar como crítico"}">${crit ? "Crítico" : "! Crítico"}</button>
          <button data-quitar="${d}" class="b-quitar" aria-label="Quitar destino" title="Quitar destino">×</button></li>`;
      }).join("");
      ul.querySelectorAll("[data-quitar]").forEach(b => (b.onclick = () => alternarDestino(+b.dataset.quitar)));
      ul.querySelectorAll("[data-crit]").forEach(b => (b.onclick = () => alternarCritico(+b.dataset.crit)));
      ul.querySelectorAll("[data-ver]").forEach(s => (s.onclick = () => irA(+s.dataset.ver, true)));
    }
    $("#btnEjecutar").disabled = st.origen == null || st.destinos.length === 0;
  }

  function ponerModo(modo) {
    st.modo = modo;
    $$("#modoClic button").forEach(x => x.classList.toggle("activo", x.dataset.modo === modo));
  }
  $$("#modoClic button").forEach(b => (b.onclick = () => ponerModo(b.dataset.modo)));
  $("#metrica").onchange = e => {
    st.metrica = e.target.value;
    $("#trafico").hidden = st.metrica !== "trafico";
    if (st.resultado) ejecutar();
  };
  ["#tHora", "#tDia", "#tClima", "#tZonas"].forEach(s => ($(s).onchange = () => { if (st.resultado) ejecutar(); }));

  $("#btnAleatorio").onclick = () => {
    const usados = new Set([st.origen, ...st.destinos]);
    if (st.origen == null) { st.origen = Math.floor(Math.random() * nodos.length); usados.add(st.origen); }
    const nuevos = [];
    while (nuevos.length < 8) {
      const r = Math.floor(Math.random() * nodos.length);
      if (!usados.has(r)) { usados.add(r); nuevos.push(r); }
    }
    st.destinos.push(...nuevos);
    // entre 1 y 3 de los nuevos destinos salen como colegios en situación crítica
    const nCrit = 1 + Math.floor(Math.random() * 3);
    nuevos.slice().sort(() => Math.random() - 0.5).slice(0, nCrit).forEach(i => st.criticos.add(i));
    invalidar();
  };
  $("#btnLimpiar").onclick = () => { st.origen = null; st.destinos = []; st.criticos.clear(); invalidar(); };
  $("#chkGrafo").onchange = e => { st.verGrafo = e.target.checked; if (st.resultado) dibujarRuta(false); };
  $("#btnEjecutar").onclick = () => ejecutar();

  // ---------------------------------------------------------------- buscador
  const inp = $("#buscar"), sug = $("#sugerencias");
  let sugIdx = [], sugSel = 0;
  inp.addEventListener("input", () => {
    const q = sinTildes(inp.value.trim());
    if (!q || !nodos) { sug.hidden = true; return; }
    const num = /^\d+$/.test(q);
    sugIdx = [];
    for (let i = 0; i < nodos.length && sugIdx.length < 10; i++) {
      const n = nodos[i];
      const ok = num ? String(n.id).startsWith(q) || String(n.cod).startsWith(q)
                     : sinTildes(n.nom).includes(q) || sinTildes(n.dis).includes(q);
      if (ok) sugIdx.push(i);
    }
    if (num && w2i.has(+q) && w2i.get(+q) < nodos.length) { const e = w2i.get(+q); sugIdx = [e, ...sugIdx.filter(x => x !== e)].slice(0, 10); }
    sugSel = 0;
    sug.innerHTML = sugIdx.length
      ? sugIdx.map((i, k) => `<li data-i="${i}" class="${k === 0 ? "sel" : ""}"><span><b>${ids[i]}</b> ${esc(nodos[i].nom)}</span><small>${esc(nodos[i].dis)} · ${esc(nodos[i].niv)}</small></li>`).join("")
      : `<li><small>Sin resultados</small></li>`;
    sug.hidden = false;
    sug.querySelectorAll("[data-i]").forEach(li => (li.onmousedown = e => { e.preventDefault(); elegir(+li.dataset.i); }));
  });
  inp.addEventListener("keydown", e => {
    if (sug.hidden || !sugIdx.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sugSel = (sugSel + (e.key === "ArrowDown" ? 1 : -1) + sugIdx.length) % sugIdx.length;
      sug.querySelectorAll("li").forEach((li, k) => li.classList.toggle("sel", k === sugSel));
    } else if (e.key === "Enter") { e.preventDefault(); elegir(sugIdx[sugSel]); }
    else if (e.key === "Escape") sug.hidden = true;
  });
  inp.addEventListener("blur", () => setTimeout(() => (sug.hidden = true), 120));
  function elegir(i) {
    sug.hidden = true; inp.value = "";
    if (st.modo === "origen") fijarOrigen(i);
    else if (st.modo === "destino" && i !== st.origen && !st.destinos.includes(i)) alternarDestino(i);
    else if (st.modo === "critico" && i !== st.origen && !st.criticos.has(i)) alternarCritico(i);
    irA(i, st.modo === "info");
  }

  // ---------------------------------------------------------------- simulación (Python)
  async function ejecutar() {
    if (st.origen == null || !st.destinos.length) return;
    detenerAnimacion();
    const btn = $("#btnEjecutar");
    btn.disabled = true;
    btn.textContent = "Calculando…";
    await nextFrame();
    try {
      const criticos = st.destinos.filter(d => st.criticos.has(d)).map(d => ids[d]);
      const r = JSON.parse(py.simular(ids[st.origen], st.destinos.map(d => ids[d]), JSON.stringify(escenario()), criticos));
      r.calles = null;        // geometría por calles reales (OSRM), se completa después
      r.fuenteTiempo = "estimado";
      st.resultado = r;
      st.legSel = null;
      dibujarAristas();
      pintarNodos();
      dibujarRuta(true);
      renderResultado();
      cargarCalles(r);        // asíncrono: no bloquea la simulación
    } catch (e) {
      console.error(e);
      alert("Error en Python: " + e.message);
    } finally {
      btn.textContent = "Ejecutar simulación";
      btn.disabled = false;
    }
  }

  function limpiarRuta() {
    detenerAnimacion();
    capaRuta.clearLayers();
    if (st.resultado) { st.resultado = null; dibujarAristas(); }
    $("#resultado").hidden = true;
  }

  // Puntos de un tramo: por calles reales (OSRM) si ya llegaron; si no, el camino del grafo
  const ptsLeg = (r, k) => (r.calles ? r.calles[k] : r.entregas[k].camino.map(ll));

  function dibujarRuta(encuadrar) {
    detenerAnimacion();
    capaRuta.clearLayers();
    polisLeg = [];
    const r = st.resultado;
    const conCalles = !!r.calles;
    r.entregas.forEach((e, k) => {
      const pts = ptsLeg(r, k);
      // camino que eligió Bellman-Ford en el grafo (línea punteada) cuando se piden ambos
      if (conCalles && st.verGrafo) {
        L.polyline(e.camino.map(ll), { color: "#E6E8E6", weight: 2, opacity: 0.7, dashArray: "4 6", interactive: false }).addTo(capaRuta);
      }
      const halo = L.polyline(pts, { color: "#080708", weight: 8, opacity: 0.8, interactive: false }).addTo(capaRuta);
      const p = L.polyline(pts, { color: C.ruta, weight: 4, opacity: 0.95, bubblingMouseEvents: false }).addTo(capaRuta);
      p.bindTooltip(`Tramo ${k + 1}: ${fmt(e.costo)} ${unidad()} · ${minTxt(e.viajeMin)} de viaje`, { sticky: true });
      p.on("click", () => seleccionarLeg(k));
      if (!conCalles || st.verGrafo) {
        e.camino.slice(1, -1).forEach(i => L.circleMarker(ll(i), {
          renderer: render, radius: 3, color: "#b45309", weight: 1, fillColor: "#fde68a", fillOpacity: 1, interactive: false,
        }).addTo(capaRuta));
      }
      polisLeg.push({ halo, p, pts });
    });
    if (!esAlmacen(st.origen)) {   // un almacén ya tiene su propio ícono
      L.marker(ll(st.origen), {
        icon: L.divIcon({ className: "", html: `<div class="num-icono origen" style="width:26px;height:26px">O</div>`, iconSize: [26, 26] }),
        zIndexOffset: 1000,
      }).bindTooltip(`Origen: ${esc(P(st.origen).nom)}`).on("click", () => abrirPopup(st.origen)).addTo(capaRuta);
    }
    r.marcadoresNum = r.entregas.map((e, k) => L.marker(ll(e.destino), {
      icon: iconoNum(k, false, e.critico), zIndexOffset: 900,
    }).bindTooltip(`${k + 1}. ${esc(P(e.destino).nom)}${e.critico ? " (crítico)" : ""}`).on("click", () => seleccionarLeg(k)).addTo(capaRuta));
    if (encuadrar) mapa.fitBounds(L.latLngBounds(r.ruta.map(ll)), { padding: [40, 40] });
    if (st.legSel != null) { const k = st.legSel; st.legSel = null; seleccionarLeg(k, false); }
  }

  // ---------------------------------------------------------------- OSRM (calles reales)
  // Servidor público y gratuito de OSRM. Respeta el sentido de las calles (perfil «driving»).
  // Solo dibuja y mide el tiempo: el ORDEN de visita lo sigue decidiendo el voraz + Bellman-Ford.
  async function cargarCalles(r) {
    const paradas = [st.origen, ...r.entregas.map(e => e.destino)];
    if (paradas.length < 2) return;
    const calles = [], segundos = [], metros = [];
    try {
      for (let ini = 0; ini < paradas.length - 1; ini += 50) {          // bloques de 50 tramos
        const tramo = paradas.slice(ini, ini + 51);
        const coords = tramo.map(i => `${P(i).lon.toFixed(6)},${P(i).lat.toFixed(6)}`).join(";");
        const resp = await fetch(`${OSRM}${coords}?overview=false&steps=true&geometries=geojson`);
        const data = await resp.json();
        if (data.code !== "Ok") throw new Error(data.code);
        for (const leg of data.routes[0].legs) {
          const pts = [];
          leg.steps.forEach(s => s.geometry.coordinates.forEach(([lon, lat]) => pts.push([lat, lon])));
          calles.push(pts); segundos.push(leg.duration); metros.push(leg.distance);
        }
      }
    } catch (err) {
      console.warn("OSRM no disponible, se usa el tiempo estimado:", err);
      if (st.resultado === r) { r.fuenteTiempo = "sin-osrm"; renderResultado(); }
      return;
    }
    if (st.resultado !== r) return;                 // el usuario ya cambió la simulación
    r.calles = calles;
    r.fuenteTiempo = "osrm";
    r.entregas.forEach((e, k) => {
      e.viajeMin = (segundos[k] / 60) * r.factorTrafico;
      e.kmCalle = metros[k] / 1000;
    });
    dibujarRuta(false);
    renderResultado();
  }

  function renderResultado() {
    const r = st.resultado;
    $("#resultado").hidden = false;
    const al = [];
    if (r.inaccesibles.length) {
      al.push(`<div class="alerta"><b>UFDS:</b> ${r.inaccesibles.length} destino(s) en otra componente conexa, no se pueden alcanzar: ${r.inaccesibles.map(d => ids[d]).join(", ")}</div>`);
    } else {
      al.push(`<p class="nota ok">✔ UFDS: los ${st.destinos.length} destinos están en la misma componente que el origen.</p>`);
    }
    if (r.pendientes.length) al.push(`<div class="alerta">Quedaron ${r.pendientes.length} destinos sin planificar.</div>`);
    $("#alertas").innerHTML = al.join("");
    const viaje = r.entregas.reduce((a, e) => a + e.viajeMin, 0);
    const descarga = r.entregas.reduce((a, e) => a + e.descargaMin, 0);
    const alumnos = r.entregas.reduce((a, e) => a + (e.alumnos || 0), 0);
    const sinDato = r.entregas.filter(e => e.alumnos == null).length;
    const nCrit = r.entregas.filter(e => e.critico).length;
    $("#kTotal").textContent = `${fmt(r.distanciaTotal)} ${unidad()}`;
    $("#kTiempo").textContent = minTxt(viaje + descarga);
    $("#kEntregas").textContent = r.entregas.length + (nCrit ? ` (${nCrit} crít.)` : "");
    $("#kAlumnos").textContent = alumnos.toLocaleString("es-PE") + (sinDato ? "*" : "");
    const iters = r.entregas.reduce((a, e) => a + e.iteraciones, 0);
    const relaj = r.entregas.reduce((a, e) => a + e.relajaciones, 0);
    const esc_ = escenario();
    const u = unidad();
    const fila = (k, v, cls = "") => `<div class="d-fila ${cls}"><span>${k}</span><b>${v}</b></div>`;

    let html = "";
    if (esc_.metrica === "trafico") {
      html += `<div class="d-escenario">
        <span>🕒 ${esc(esc_.hora)}</span><span>📅 ${esc(esc_.dia)}</span><span>🌦 ${esc(esc_.clima)}</span>
        ${esc_.zonas ? "<span>🚦 Congestión por distrito</span>" : ""}</div>`;
    }
    // Tiempo de reparto
    const fuente = { osrm: "OSRM, calles reales", estimado: "calculando con OSRM…", "sin-osrm": `estimado a ${25} km/h (OSRM no respondió)` }[r.fuenteTiempo];
    const salida = esc_.metrica === "trafico" ? esc_.hora : null;
    html += `<div class="d-grupo"><div class="d-titulo">Tiempo de reparto</div>
      ${fila(`Viaje <small>(${fuente}${r.factorTrafico !== 1 ? ` × ${r.factorTrafico.toFixed(2)} tráfico` : ""})</small>`, minTxt(viaje))}
      ${fila(`Descarga <small>(10 min + 2 min/100 alumnos)</small>`, minTxt(descarga))}
      ${r.fuenteTiempo === "osrm" ? fila("Distancia por calles", `${r.entregas.reduce((a, e) => a + e.kmCalle, 0).toFixed(1)} km`) : ""}
      ${fila("Tiempo total", minTxt(viaje + descarga), "positivo")}
      ${salida ? fila(`Salida ${salida} → fin estimado`, horaMas(salida, viaje + descarga)) : ""}
      ${sinDato ? `<p class="nota">* ${sinDato} colegio(s) sin dato de alumnos en SIAGIE 2025.</p>` : ""}</div>`;

    html += `<div class="d-grupo"><div class="d-titulo">Bellman-Ford</div>
      ${fila("Ejecuciones", r.entregas.length)}
      ${fila("Iteraciones totales", iters)}
      ${fila("Relajaciones totales", relaj.toLocaleString("es-PE"))}
      ${fila("Tiempo", `${r.ms.toFixed(1)} ms`)}</div>`;

    if (r.costoFijo != null) {
      const ahorro = r.costoFijo - r.distanciaTotal;
      const pct = r.costoFijo > 0 ? (ahorro / r.costoFijo) * 100 : 0;
      let veredicto;
      if (ahorro > 1e-9) veredicto = fila("Ahorro del voraz", `${fmt(ahorro)} ${u} (${pct.toFixed(1)}%)`, "positivo");
      else if (ahorro < -1e-9) veredicto = fila("Tu orden es mejor por", `${fmt(-ahorro)} ${u}`, "negativo") +
        `<p class="nota">El voraz no garantiza el óptimo global.</p>`;
      else veredicto = fila("Diferencia", "ninguna");
      html += `<div class="d-grupo"><div class="d-titulo">Comparación de órdenes</div>
        ${fila("Orden en que elegiste los destinos", `${fmt(r.costoFijo)} ${u}`)}
        ${fila("Orden voraz (más cercano primero)", `${fmt(r.distanciaTotal)} ${u}`)}
        ${veredicto}</div>`;
    }
    $("#comparacion").innerHTML = html;
    let reloj = 0;
    $("#entregas").innerHTML = r.entregas.map((e, k) => {
      const n = nodos[e.destino];
      const sig = e.candidatos[1];
      reloj += e.viajeMin;
      const llegada = reloj;
      reloj += e.descargaMin;
      const desde = esAlmacen(e.desde) ? P(e.desde).nom : ids[e.desde];
      return `<li data-k="${k}" class="${e.critico ? "critico" : ""}">
        <div><div class="nom">${e.critico ? `<span class="tag-crit">CRÍTICO</span> ` : ""}${n.id} · ${esc(n.nom)}</div>
        <div class="det">${alumnosTxt(n)} · llega en ${minTxt(llegada)}${salida ? ` (${horaMas(salida, llegada)})` : ""} · descarga ${minTxt(e.descargaMin)}
        <br>desde ${esc(desde)} · ${e.camino.length - 2} nodos intermedios · BF: ${e.iteraciones} iter., ${e.relajaciones} relaj.
        ${sig ? `<br>Elegido sobre ${ids[sig.idx]} (${fmt(sig.dist)} ${unidad()}) — el más cercano de ${e.candidatos.length} ${e.critico ? "críticos" : "pendientes"}` : ""}</div></div>
        <div class="km">${fmt(e.costo)} ${unidad()}<small>${minTxt(e.viajeMin)}</small></div></li>`;
    }).join("");
    $$("#entregas li").forEach(li => (li.onclick = () => seleccionarLeg(+li.dataset.k)));
    $("#barra").style.width = "0";
    $("#btnPlay").textContent = "▶ Animar recorrido";
  }

  function seleccionarLeg(k, encuadrar = true) {
    st.legSel = st.legSel === k ? null : k;
    polisLeg.forEach(({ p, halo }, j) => {
      const on = st.legSel == null || j === st.legSel;
      p.setStyle({ opacity: on ? 0.95 : 0.15, weight: j === st.legSel ? 6 : 4 });
      halo.setStyle({ opacity: on ? 0.8 : 0 });
    });
    $$("#entregas li").forEach((li, j) => li.classList.toggle("activo", j === st.legSel));
    if (st.legSel != null && encuadrar) {
      mapa.fitBounds(L.latLngBounds(polisLeg[k].pts), { padding: [60, 60], maxZoom: 16 });
    }
  }

  function minTxt(m) {
    if (m == null || !Number.isFinite(m)) return "–";
    const total = Math.round(m);                      // redondear primero evita «3 h 60 min»
    const h = Math.floor(total / 60), mm = total % 60;
    return h ? `${h} h ${String(mm).padStart(2, "0")} min` : `${total} min`;
  }
  function horaMas(hhmm, minutos) {
    const [h, m] = hhmm.split(":").map(Number);
    const t = Math.round(h * 60 + m + minutos);
    const dias = Math.floor(t / 1440);
    return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}${dias ? ` (+${dias} d)` : ""}`;
  }

  // ---------------------------------------------------------------- animación
  let anim = null;
  function iconoNum(k, hecho, critico) {
    return L.divIcon({
      className: "", iconSize: [22, 22],
      html: `<div class="num-icono${hecho ? " hecho" : ""}${critico ? " critico" : ""}" style="width:22px;height:22px">${hecho ? "✓" : k + 1}</div>`,
    });
  }

  $("#btnPlay").onclick = () => {
    if (!st.resultado || !st.resultado.entregas.length) return;
    if (anim && anim.corriendo) { anim.corriendo = false; $("#btnPlay").textContent = "▶ Continuar"; return; }
    if (!anim || anim.terminado) prepararAnimacion();
    anim.corriendo = true;
    anim.ultimo = performance.now();
    $("#btnPlay").textContent = "⏸ Pausar";
    requestAnimationFrame(paso);
  };

  function prepararAnimacion() {
    detenerAnimacion();
    const r = st.resultado;
    const pts = [], finLeg = [];
    // el camión sigue las calles reales si OSRM respondió; si no, el camino del grafo
    r.entregas.forEach((e, k) => {
      const leg = ptsLeg(r, k);
      (k === 0 ? leg : leg.slice(1)).forEach(p => pts.push(L.latLng(p[0], p[1])));
      finLeg.push(pts.length - 1);
    });
    const acum = [0];
    for (let i = 1; i < pts.length; i++) acum.push(acum[i - 1] + mapa.distance(pts[i - 1], pts[i]));
    r.marcadoresNum.forEach((m, k) => m.setIcon(iconoNum(k, false, r.entregas[k].critico)));
    $$("#entregas li").forEach(li => li.classList.remove("hecho"));
    camion = L.marker(pts[0], {
      icon: L.divIcon({ className: "", html: `<div class="camion">🚚</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
      zIndexOffset: 2000, interactive: false,
    }).addTo(capaRuta);
    anim = { pts, acum, finLeg, d: 0, total: Math.max(acum[acum.length - 1], 1), hechas: 0, corriendo: false, terminado: false };
  }

  function paso(t) {
    if (!anim || !anim.corriendo) return;
    const dt = Math.min((t - anim.ultimo) / 1000, 0.1);
    anim.ultimo = t;
    const vel = +$("#velocidad").value;                                    // 1..10
    anim.d = Math.min(anim.total, anim.d + (anim.total * vel / 40) * dt);  // vel 1 = 40 s

    let i = 1;
    while (i < anim.acum.length - 1 && anim.acum[i] < anim.d) i++;
    const a = anim.pts[i - 1], b = anim.pts[i] || a;
    const seg = anim.acum[i] - anim.acum[i - 1] || 1;
    const f = Math.min(1, Math.max(0, (anim.d - anim.acum[i - 1]) / seg));
    camion.setLatLng([a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f]);

    while (anim.hechas < anim.finLeg.length && anim.acum[anim.finLeg[anim.hechas]] <= anim.d + 1e-6) {
      const k = anim.hechas++;
      $$("#entregas li")[k]?.classList.add("hecho");
      st.resultado.marcadoresNum[k].setIcon(iconoNum(k, true));
    }
    $("#barra").style.width = `${(anim.d / anim.total) * 100}%`;

    if (anim.d >= anim.total) {
      anim.corriendo = false;
      anim.terminado = true;
      $("#btnPlay").textContent = "↺ Repetir";
      return;
    }
    requestAnimationFrame(paso);
  }

  function detenerAnimacion() {
    if (anim) anim.corriendo = false;
    anim = null;
    if (camion) { capaRuta.removeLayer(camion); camion = null; }
  }

  // ---------------------------------------------------------------- explorar
  function construirResumen() {
    const punto = c => `<i class="sw-punto" style="background:${c}"></i>`;
    const linea = (c, extra = "") => `<i class="sw-linea" style="border-top-color:${c};${extra}"></i>`;
    const colores = [
      [punto(COLOR_NODO), "Colegio", "Institución educativa pública (nodo del grafo)."],
      [punto(C.origen), "Origen", "Punto de salida del reparto."],
      [punto(C.destino), "Destino", "Colegio que recibirá donaciones."],
      [punto(C.critico), "Crítico", "Colegio en situación crítica: se atiende antes que el resto."],
      [`<i class="sw-alm">${SVG_ALMACEN}</i>`, "Almacén", "Ubicación fija desde donde puede salir el reparto."],
      [linea("#4b4f5a"), "Arista", "Conexión original entre dos colegios (distancia_km)."],
      [linea(C.puente, "border-top-style:dashed"), "Arista puente", "Añadida por Kruskal para unir componentes separadas."],
      [linea(C.ruta), "Ruta de reparto", "Recorrido por calles reales (OSRM) en el orden del voraz."],
      [linea("#E6E8E6", "border-top-style:dashed"), "Camino del grafo", "Camino de Bellman-Ford (opcional, punteado)."],
      [`<i class="sw-num">1</i>`, "Número de entrega", "Orden de visita; se pone verde al pasar el camión."],
    ];
    $("#leyColores").innerHTML = colores.map(([sw, t, d]) =>
      `<li><span class="sw">${sw}</span><span><b>${t}</b><small>${d}</small></span></li>`).join("");

    const porNivel = { alta: [], media: [], baja: [] };
    for (const [dis, nivel] of Object.entries(zonas)) porNivel[nivel].push(dis);
    const colegios = nivel => nodos.filter(n => zonas[n.dis] === nivel).length;
    const titulo = { alta: "Alta", media: "Media", baja: "Baja" };
    $("#leyCongestion").innerHTML = ["alta", "media", "baja"].map(nivel => {
      const pct = Math.round((extraZona[nivel] || 0) * 100);
      const lista = porNivel[nivel].sort((a, b) => a.localeCompare(b, "es"));
      return `<details class="cong ${nivel}" style="--c:${COLOR_ZONA[nivel]}">
        <summary><i class="sw-punto" style="background:${COLOR_ZONA[nivel]}"></i>
          <b>${titulo[nivel]}</b><span class="cong-pct">${pct ? `+${pct} %` : "sin recargo"}</span>
          <small>${lista.length} distritos · ${colegios(nivel)} colegios</small></summary>
        <p>${lista.map(esc).join(" · ")}</p></details>`;
    }).join("");
  }

  // ---------------------------------------------------------------- conectividad
  function construirConectividad() {
    $("#cNodos").textContent = nodos.length;
    $("#cAristas").textContent = `${aristas.length} + ${puentes.length}`;
    $("#cComp").textContent = `${tamanos.length} → ${compDe.length ? new Set(compDe.slice(0, nodos.length)).size : 1}`;

    // Aristas puente (Kruskal restringido a componentes distintas)
    const totalP = puentes.reduce((s, p) => s + p.km, 0);
    $("#puentesTotal").textContent = `${puentes.length} aristas · ${totalP.toFixed(3)} km`;
    const ulP = $("#listaPuentes");
    ulP.innerHTML = puentes.map((p, k) => `<li data-p="${k}">
        <span class="p-num">${k + 1}</span>
        <span class="p-txt"><b>${ids[p.u]} – ${ids[p.v]}</b>
          <small>${esc(nodos[p.u].nom)} ↔ ${esc(nodos[p.v].nom)}</small>
          <small>Componente ${p.cu + 1} ↔ Componente ${p.cv + 1}</small></span>
        <b class="p-km">${p.km.toFixed(3)} km</b></li>`).join("");
    ulP.querySelectorAll("li").forEach(li => (li.onclick = () => {
      const p = puentes[+li.dataset.p];
      mapa.fitBounds(L.latLngBounds([ll(p.u), ll(p.v)]), { padding: [80, 80], maxZoom: 16 });
    }));

    const ul = $("#listaComp");
    ul.innerHTML = tamanos.map((n, k) => {
      const distritos = [...new Set(nodos.filter((_, i) => compOrig[i] === k).map(x => x.dis))].slice(0, 3).join(", ");
      return `<li data-k="${k}"><span><span class="punto" style="background:${PALETA_COMP[Math.min(k, PALETA_COMP.length - 1)]}"></span>
        Componente ${k + 1}<br><small class="nota">${esc(distritos)}</small></span><b>${n} nodos</b></li>`;
    }).join("");
    ul.querySelectorAll("li").forEach(li => (li.onclick = () => {
      const k = +li.dataset.k;
      st.compSel = st.compSel === k ? null : k;
      ul.querySelectorAll("li").forEach(x => x.classList.toggle("activo", +x.dataset.k === st.compSel));
      pintarNodos();
      if (st.compSel != null) {
        mapa.fitBounds(L.latLngBounds(nodos.filter((_, i) => compOrig[i] === k).map(n => [n.lat, n.lon])), { padding: [60, 60], maxZoom: 15 });
      }
    }));
  }

  // ---------------------------------------------------------------- pestañas
  $$(".tab").forEach(b => (b.onclick = () => {
    if (!nodos) return;
    $$(".tab").forEach(x => x.classList.toggle("activo", x === b));
    $$(".vista").forEach(v => v.classList.toggle("activo", v.id === "tab-" + b.dataset.tab));
    st.tab = b.dataset.tab;
    if (st.tab !== "conect" && st.compSel != null) {
      st.compSel = null; $$("#listaComp li").forEach(x => x.classList.remove("activo"));
    }
    refrescarVista();
  }));
})();
