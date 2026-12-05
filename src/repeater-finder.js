// RadioDock repeater finder. Data is an offline CC0 snapshot; map tiles load on demand.
/* global L */
(function (root) {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const miles = (a, b, c, d) => {
    const r = Math.PI / 180;
    const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
    return 3958.8 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  };
  let host, map, layer, rangeLayer, locationLayer, entries = [], picked = null, snapshotDate = '';

  function init(callbacks) {
    host = callbacks;
    $('#repSearch').addEventListener('click', searchLocation);
    $('#repLocation').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchLocation(); });
    $('#repNearMe').addEventListener('click', nearMe);
    $('#repFilter').addEventListener('input', render);
    $('#repResults').addEventListener('click', (e) => {
      const button = e.target.closest('[data-repeater]');
      if (button) openSheet(button.dataset.repeater);
    });
    $('#repResults').addEventListener('mouseover', (e) => {
      const button = e.target.closest('[data-repeater]');
      if (button) focusRange(button.dataset.repeater);
    });
    $('#repResults').addEventListener('mouseleave', () => { if (rangeLayer && !picked) rangeLayer.clearLayers(); });
    $('#repCancel').addEventListener('click', closeSheet);
    $('#repSheet').addEventListener('click', (e) => { if (e.target.id === 'repSheet') closeSheet(); });
    $('#repCommit').addEventListener('click', commit);
    for (const radio of document.querySelectorAll('input[name="repAction"]')) radio.addEventListener('change', updateAction);
  }

  async function show() {
    if (!map) {
      map = L.map('repeaterMap', { zoomControl: true }).setView([39.5, -98.5], 5);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).addTo(map);
      layer = L.layerGroup().addTo(map);
      rangeLayer = L.layerGroup().addTo(map);
      locationLayer = L.layerGroup().addTo(map);
      map.on('moveend', render);
      try {
        const data = await root.api.invoke('repeaters:list');
        entries = data.entries || [];
        snapshotDate = data.updated || '';
      } catch (e) { host.toast(e.message, 'bad'); }
    }
    setTimeout(() => { map.invalidateSize(); render(); }, 30);
  }

  function closest() {
    const center = map.getCenter();
    const q = $('#repFilter').value.trim().toLowerCase();
    return entries.filter((r) => !q || `${r.call} ${r.city} ${r.state} ${r.band} ${r.rx} ${r.tx}`.toLowerCase().includes(q))
      .map((r) => ({ r, distance: miles(center.lat, center.lng, r.lat, r.lon) }))
      .sort((a, b) => a.distance - b.distance).slice(0, 60);
  }

  function render() {
    if (!map) return;
    const found = closest();
    $('#repCount').textContent = `${found.length} closest repeater${found.length === 1 ? '' : 's'} to map center${snapshotDate ? ` · data ${snapshotDate}` : ''}`;
    $('#repResults').innerHTML = found.length ? found.map(({ r, distance }) => `
      <button class="repeater-card" data-repeater="${esc(r.id)}">
        <span class="repeater-card-top"><strong>${esc(r.call || 'Repeater')}</strong><span>${Math.round(distance)} mi</span></span>
        <span>${esc([r.city, r.state].filter(Boolean).join(', '))}</span>
        <span class="repeater-freq">${Number(r.rx).toFixed(4)} MHz · ${esc(r.band)}</span>
      </button>`).join('') : '<p class="hint">No repeaters match here. Try another place or filter.</p>';
    layer.clearLayers();
    rangeLayer.clearLayers();
    for (const { r } of found) {
      L.circleMarker([r.lat, r.lon], { radius: 9, color: '#dbf6ff', weight: 2.5,
        fillColor: '#219bde', fillOpacity: .95 }).addTo(layer)
        .bindTooltip(`${esc(r.call)} · ${esc(r.city)}`)
        .on('mouseover', () => focusRange(r.id))
        .on('mouseout', () => { if (!picked) rangeLayer.clearLayers(); })
        .on('click', () => openSheet(r.id));
    }
  }

  function focusRange(id) {
    const r = entries.find((entry) => entry.id === id);
    if (!r || !rangeLayer) return;
    rangeLayer.clearLayers();
    L.circle([r.lat, r.lon], { radius: 40234, color: '#2ec5ff', weight: 2, opacity: .85,
      fillColor: '#2ec5ff', fillOpacity: .12, interactive: false }).addTo(rangeLayer);
  }

  function markLocation(place, approximate = false) {
    locationLayer.clearLayers();
    L.circleMarker([place.lat, place.lon], { radius: 14, color: '#ffcf87', weight: 2,
      fillColor: '#ff9b3d', fillOpacity: .30, interactive: false }).addTo(locationLayer);
    L.circleMarker([place.lat, place.lon], { radius: 6, color: '#fff5de', weight: 2,
      fillColor: '#ff9b3d', fillOpacity: 1, interactive: false }).addTo(locationLayer)
      .bindTooltip(`${esc(place.name)}${approximate ? ' (approximate)' : ''}`, {
        permanent: true, direction: 'top', offset: [0, -12], className: 'repeater-location-label',
      }).openTooltip();
  }

  async function searchLocation() {
    const q = $('#repLocation').value.trim();
    if (!q) return host.toast('Enter a city or ZIP code.', 'bad');
    const button = $('#repSearch'); button.disabled = true;
    try {
      const results = await root.api.invoke('repeaters:geocode', q);
      if (!results.length) return host.toast('No US location found. Try a nearby city or ZIP code.', 'bad');
      const place = results[0];
      $('#repLocation').value = place.name;
      map.setView([place.lat, place.lon], 8);
      markLocation(place);
      host.toast(`Showing repeaters near ${place.name}.`, 'good');
    } catch (e) { host.toast(e.message, 'bad'); }
    finally { button.disabled = false; }
  }

  async function nearMe() {
    if (!confirm('Use your approximate network location? Your IP address will be sent to the location provider. This does not use GPS.')) return;
    const button = $('#repNearMe'); button.disabled = true;
    try {
      const place = await root.api.invoke('repeaters:whereami');
      $('#repLocation').value = place.name;
      map.setView([place.lat, place.lon], 8);
      markLocation(place, true);
      host.toast(`Showing repeaters near ${place.name} (approximate).`, 'good');
    } catch (e) { host.toast(e.message, 'bad'); }
    finally { button.disabled = false; }
  }

  function openSheet(id) {
    picked = entries.find((r) => r.id === id);
    if (!picked) return;
    focusRange(id);
    $('#repSheetTitle').textContent = picked.call || 'Repeater';
    $('#repSheetDetail').innerHTML = `
      <div><span>Location</span><b>${esc([picked.city, picked.state].filter(Boolean).join(', '))}${picked.precise ? '' : ' (approximate site)'}</b></div>
      <div><span>Listen / receive</span><b>${Number(picked.rx).toFixed(4)} MHz</b></div>
      <div><span>Repeater input / transmit</span><b>${Number(picked.tx).toFixed(4)} MHz</b></div>
      <div><span>Transmit tone</span><b>${picked.tone ? `${Number(picked.tone).toFixed(1)} Hz` : 'Not listed'}</b></div>
      <div><span>Band</span><b>${esc(picked.band || 'Not listed')}</b></div>`;
    const rows = host.getRows();
    $('#repReplace').innerHTML = rows.map((r, i) => `<option value="${i}">#${r.number} · ${esc(r.name || r.rx)}</option>`).join('');
    $('#repPosition').innerHTML = '<option value="0">Start of list</option>' + rows.map((r, i) =>
      `<option value="${i + 1}">#${r.number} · ${esc(r.name || r.rx)}</option>`).join('');
    $('#repPosition').value = String(rows.length);
    document.querySelector('input[name="repAction"][value="add"]').checked = true;
    updateAction();
    $('#repSheet').classList.remove('hidden');
  }

  function closeSheet() { $('#repSheet').classList.add('hidden'); picked = null; if (rangeLayer) rangeLayer.clearLayers(); }

  function updateAction() {
    const replace = document.querySelector('input[name="repAction"]:checked').value === 'replace';
    $('#repPositionWrap').classList.toggle('hidden', replace);
    $('#repReplaceWrap').classList.toggle('hidden', !replace);
    $('#repCommit').textContent = replace ? 'Replace channel' : 'Add to channels';
  }

  function commit() {
    if (!picked) return;
    const radio = host.getRadio();
    if (!radio) return host.toast('Read your radio or open a radio file first, then add this repeater.', 'bad');
    const f = radio.features;
    const replace = document.querySelector('input[name="repAction"]:checked').value === 'replace';
    const rows = host.getRows().slice();
    const i = replace ? Number($('#repReplace').value) : Number($('#repPosition').value);
    if (replace && !rows[i]) return host.toast('Choose a channel to replace.', 'bad');
    const number = replace ? rows[i].number : host.channels.freeNumber(rows, f);
    if (number == null) return host.toast('This radio has no free channel slots. Choose Replace instead.', 'bad');
    const mode = f.modes.includes('FM') ? 'FM' : f.modes.includes('NFM') ? 'NFM' : null;
    if (!mode) return host.toast('This radio does not support an analog FM repeater channel.', 'bad');
    const tones = f.tones || [];
    const tone = picked.tone && (!tones.length || tones.some((t) => Math.abs(t - picked.tone) < .05)) ? String(picked.tone) : '';
    const row = { number, name: (picked.call || 'REPEATER').slice(0, f.nameLength || 16),
      rx: String(picked.rx), kind: 'repeater', tx: String(picked.tx), tone, toneMode: 'Tone',
      advanced: false, power: f.power[0] || null, mode, locked: [] };
    const error = host.channels.checkRow(row, f).find((p) => p.level === 'error');
    if (error) return host.toast(error.message, 'bad');
    if (replace) rows[i] = row;
    else {
      const numbers = [...rows.map((r) => r.number), number];
      rows.splice(i, 0, row);
      rows.splice(0, rows.length, ...host.channels.renumber(rows, numbers));
    }
    const call = picked.call || 'Repeater';
    host.setRows(rows);
    closeSheet();
    host.showChannels();
    host.toast(`${call} added. Review the channel before saving or sending it.`, 'good');
  }

  root.RepeaterFinder = { init, show, miles };
})(window);
