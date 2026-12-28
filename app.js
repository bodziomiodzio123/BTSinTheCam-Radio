const WORKER_URL = "https://tiny-wildflower-43c1" + ".boguslaw-gutomski.workers.dev";
let userLat = null, userLon = null;
let lastInitLat = null, lastInitLon = null;
let smoothHeading = null, anchorHeading = null;
let headingBuffer = [];
let manualOffset = 0;
let startTime = 0;
const BUFFER_SIZE = 20;
const SMOOTH_FACTOR = 0.04;
const LOCK_THRESHOLD = 4.0;
let maxDistKm = 5.0;
let fetchedRadiusKm = 5.0;
const FOV = 65;
let markerElements = [];

const startBtn = document.getElementById('start-btn');
const statusEl = document.getElementById('status');
const gpsEl = document.getElementById('gps');
const countEl = document.getElementById('count');
const sensorInfoEl = document.getElementById('sensor-info');
const overlay = document.getElementById('ar-overlay');
const crosshair = document.getElementById('crosshair');
const azimuthBadge = document.getElementById('azimuth-badge');

const calibBar = document.createElement('div');
calibBar.style.cssText = 'position:fixed;bottom:15px;left:10px;right:10px;z-index:4;background:rgba(0,0,0,0.85);padding:8px 12px;border-radius:8px;display:none;text-align:center;font-size:12px;';
calibBar.innerHTML = `
  <div style="margin-bottom:6px;">
    Korekta: <strong id="offset-val">0°</strong>
    <button id="reset-buf-btn" style="margin-left:6px;padding:4px 8px;background:#007bff;color:#fff;border:none;border-radius:4px;">Kompas</button>
    <button id="update-bts-btn" style="margin-left:6px;padding:4px 8px;background:#009900;color:#fff;border:none;border-radius:4px;font-weight:bold;">Pobierz (GPS)</button>
  </div>
  <input type="range" id="offset-slider" min="-180" max="180" value="0" style="width:90%;margin-bottom:6px;">
  <div style="margin-bottom:4px;">
    Zasięg stacji: <strong id="radius-val">5 km</strong>
  </div>
  <input type="range" id="radius-slider" min="2" max="10" step="1" value="5" style="width:90%;">
`;
document.body.appendChild(calibBar);

const offsetSlider = document.getElementById('offset-slider');
const offsetVal = document.getElementById('offset-val');
const radiusSlider = document.getElementById('radius-slider');
const radiusVal = document.getElementById('radius-val');
const resetBufBtn = document.getElementById('reset-buf-btn');
const updateBtsBtn = document.getElementById('update-bts-btn');

offsetSlider.addEventListener('input', (e) => {
  manualOffset = parseInt(e.target.value, 10);
  offsetVal.textContent = `${manualOffset > 0 ? '+' : ''}${manualOffset}°`;
});

let radiusFetchTimer = null;
radiusSlider.addEventListener('input', (e) => {
  maxDistKm = parseFloat(e.target.value);
  radiusVal.textContent = `${maxDistKm} km`;
  const currentGps = document.getElementById('gps');
  const currentCount = document.getElementById('count');
  const hudLabel = currentCount?.parentElement;
  if (hudLabel && currentGps && currentCount) {
    const gpsText = currentGps.textContent;
    const countText = currentCount.textContent;
    hudLabel.innerHTML = `<strong>GPS:</strong> <span id="gps">${gpsText}</span> | <strong>Stacje do ${maxDistKm} km:</strong> <span id="count">${countText}</span>`;
  }
  if (maxDistKm > fetchedRadiusKm && userLat !== null) {
    clearTimeout(radiusFetchTimer);
    radiusFetchTimer = setTimeout(() => updateBtsBtn.click(), 500);
  }
});

resetBufBtn.addEventListener('click', () => {
  headingBuffer = [];
  smoothHeading = null;
  anchorHeading = null;
  startTime = performance.now();
});

updateBtsBtn.addEventListener('click', async () => {
  if (userLat === null || userLon === null) {
    statusEl.textContent = "Poczekaj na złapanie sygnału GPS!";
    return;
  }
  const reqRadius = maxDistKm;
  updateBtsBtn.textContent = "Pobieranie...";
  try {
    const res = await fetch(`${WORKER_URL}?lat=${userLat}&lon=${userLon}&r=${reqRadius}`);
    const newStations = await res.json();
    if (Array.isArray(newStations) && newStations.length > 0) {
      const base = window.btsDatabase || (typeof btsDatabase !== 'undefined' ? btsDatabase : []);
      const map = new Map();
      base.forEach(s => map.set(s.btId || `${s.lat}_${s.lon}`, s));
      newStations.forEach(s => {
        const k = s.btId || `${s.lat}_${s.lon}`;
        const existing = map.get(k);
        if (existing && existing.enbs && (!s.enbs || s.enbs.length === 0)) {
          s.enbs = existing.enbs;
        }
        map.set(k, s);
      });
      window.btsDatabase = Array.from(map.values());
      fetchedRadiusKm = reqRadius;
      initMarkers();
      statusEl.textContent = `Zaktualizowano (+${newStations.length} z Workera, baza: ${window.btsDatabase.length})!`;
    } else {
      initMarkers();
      statusEl.textContent = `Lokalna baza BTS (${reqRadius} km).`;
    }
  } catch (e) {
    initMarkers();
    statusEl.textContent = "Tryb offline: lokalna baza BTS.";
  }
  updateBtsBtn.textContent = "Pobierz (GPS)";
});
function initMarkers() {
  const db = window.btsDatabase || (typeof btsDatabase !== 'undefined' ? btsDatabase : []);
  overlay.innerHTML = '';
  if (userLat === null || userLon === null) return;
  lastInitLat = userLat;
  lastInitLon = userLon;

  const nearbyPlus = db.filter(bts => {
    if (!bts.op || !bts.op.toLowerCase().includes('plus')) return false;
    return getDistance(userLat, userLon, bts.lat, bts.lon) <= 15.0;
  });

  markerElements = nearbyPlus.map(bts => {
    const m = document.createElement('div');
    m.className = 'bts-marker op-Plus';
    m.style.cssText = 'display:block; opacity:0; transition:opacity 0.25s ease; padding:4px 7px; font-size:11px; line-height:1.25; pointer-events:auto; cursor:pointer; user-select:none; z-index:1;';

    const codeLabel = bts.btId || 'BTS';
    m.innerHTML = `
      <div style="text-align:center; white-space:nowrap;">
        <div class="bts-op" style="font-weight:bold;">${codeLabel}</div>
        <div class="bts-dist" style="font-size:10px; opacity:0.9;"></div>
      </div>
      <div class="bts-details" style="display:none; margin-top:4px; padding-top:4px; border-top:1px solid rgba(255,255,255,0.25); max-width:175px; white-space:normal; text-align:left;">
        <div style="font-size:10px; margin-bottom:2px;">${bts.name}</div>
        <div style="font-size:9px; opacity:0.85;">${bts.bands}</div>
      </div>
    `;

    const itemObj = {
      data: bts,
      el: m,
      distEl: m.querySelector('.bts-dist'),
      visible: false,
      isConnected: false,
      isExpanded: false
    };

    m.addEventListener('click', (e) => {
      e.stopPropagation();
      const details = m.querySelector('.bts-details');
      const willExpand = !itemObj.isExpanded;

      markerElements.forEach(other => {
        other.isExpanded = false;
        other.el.querySelector('.bts-details').style.display = 'none';
        other.el.style.zIndex = other.isConnected ? '100' : '1';
      });

      if (willExpand) {
        itemObj.isExpanded = true;
        details.style.display = 'block';
        m.style.zIndex = '200';
      }
    });

    overlay.appendChild(m);
    return itemObj;
  });
}

document.addEventListener('click', () => {
  markerElements.forEach(item => {
    item.isExpanded = false;
    item.el.querySelector('.bts-details').style.display = 'none';
    item.el.style.zIndex = item.isConnected ? '100' : '1';
  });
});

startBtn.addEventListener('click', async () => {
  startBtn.style.display = 'none';
  crosshair.style.display = 'block';
  calibBar.style.display = 'block';
  startTime = performance.now();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    document.getElementById('camera').srcObject = stream;
  } catch (err) {
    statusEl.textContent = "Błąd kamery: " + err.message;
    return;
  }
  let autoFetched = false;
  if ("geolocation" in navigator) {
    navigator.geolocation.watchPosition(pos => {
      userLat = pos.coords.latitude;
      userLon = pos.coords.longitude;
      const acc = Math.round(pos.coords.accuracy);
      const currentGpsEl = document.getElementById('gps');
      if (currentGpsEl) {
        currentGpsEl.textContent = `${userLat.toFixed(4)}, ${userLon.toFixed(4)} (±${acc}m)`;
      }
      if (!autoFetched) {
        autoFetched = true;
        statusEl.textContent = "Aktywny (Baza UKE/CLF + GPS)";
        initMarkers();
        updateBtsBtn.click();
      } else if (lastInitLat !== null && getDistance(userLat, userLon, lastInitLat, lastInitLon) > 3.0) {
        initMarkers();
      }
    }, err => {
      statusEl.textContent = "Błąd GPS: " + err.message;
    }, { enableHighAccuracy: true, maximumAge: 0 });
  }
  startSensors();
  requestAnimationFrame(renderLoop);
});
function angleDiff(a, b) {
  let d = a - b;
  while (d < -180) d += 360;
  while (d > 180) d -= 360;
  return d;
}

function pushHeadingSample(deg) {
  if (isNaN(deg)) return;
  const rad = deg * (Math.PI / 180);
  headingBuffer.push({ x: Math.cos(rad), y: Math.sin(rad) });
  if (headingBuffer.length > BUFFER_SIZE) {
    headingBuffer.shift();
  }
}

function getFilteredTargetHeading() {
  if (headingBuffer.length === 0) return null;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < headingBuffer.length; i++) {
    sumX += headingBuffer[i].x;
    sumY += headingBuffer[i].y;
  }
  return (Math.atan2(sumY, sumX) * (180 / Math.PI) + 360) % 360;
}

function startSensors() {
  if ('AbsoluteOrientationSensor' in window) {
    try {
      const sensor = new AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'device' });
      sensor.addEventListener('reading', () => {
        const [x, y, z, w] = sensor.quaternion;
        const east = -2 * (x * z + w * y);
        const north = -2 * (y * z - w * x);
        const deg = (Math.atan2(east, north) * (180 / Math.PI) + 360) % 360;
        pushHeadingSample(deg);
        sensorInfoEl.textContent = "Kompas 3D (OK)";
      });
      sensor.addEventListener('error', () => fallbackCompass());
      sensor.start();
      return;
    } catch (e) {
      fallbackCompass();
    }
  } else {
    fallbackCompass();
  }
}

function fallbackCompass() {
  sensorInfoEl.textContent = "Tryb zapasowy";
  window.addEventListener('deviceorientationabsolute', (e) => {
    if (e.alpha !== null) pushHeadingSample((360 - e.alpha) % 360);
  }, true);
  window.addEventListener('deviceorientation', (e) => {
    if (e.webkitCompassHeading) pushHeadingSample(e.webkitCompassHeading);
    else if (e.alpha !== null && e.absolute) pushHeadingSample((360 - e.alpha) % 360);
  }, true);
}

function getCardinalDirection(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(deg / 45) % 8];
}

function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371, p = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * p / 2) ** 2 + Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin((lon2 - lon1) * p / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getBearing(lat1, lon1, lat2, lon2) {
  const p = Math.PI / 180, dLon = (lon2 - lon1) * p;
  const y = Math.sin(dLon) * Math.cos(lat2 * p);
  const x = Math.cos(lat1 * p) * Math.sin(lat2 * p) - Math.sin(lat1 * p) * Math.cos(lat2 * p) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function renderLoop() {
  const target = getFilteredTargetHeading();
  if (target !== null) {
    if (smoothHeading === null) {
      smoothHeading = target;
      anchorHeading = target;
    } else {
      smoothHeading = (smoothHeading + angleDiff(target, smoothHeading) * SMOOTH_FACTOR + 360) % 360;
      const diffFromAnchor = angleDiff(smoothHeading, anchorHeading);
      if (Math.abs(diffFromAnchor) > LOCK_THRESHOLD) {
        const excess = diffFromAnchor - Math.sign(diffFromAnchor) * LOCK_THRESHOLD;
        anchorHeading = (anchorHeading + excess + 360) % 360;
      }
    }
    const finalHeading = (anchorHeading + manualOffset + 360) % 360;
    const displayDeg = Math.round(finalHeading) % 360;
    azimuthBadge.textContent = `${displayDeg}° ${getCardinalDirection(displayDeg)}`;

    if (userLat !== null && markerElements.length > 0) {
      let count = 0;
      let visibleBearings = [];
      const screenW = window.innerWidth;
      const screenH = window.innerHeight;

      markerElements.forEach(item => {
        const dist = getDistance(userLat, userLon, item.data.lat, item.data.lon);
        if (dist <= maxDistKm) {
          count++;
          const bearing = getBearing(userLat, userLon, item.data.lat, item.data.lon);
          const diff = angleDiff(bearing, finalHeading);
          const enterLimit = (FOV / 2) + 3;
          const exitLimit = (FOV / 2) + 10;
          const shouldShow = item.visible ? (Math.abs(diff) <= exitLimit) : (Math.abs(diff) <= enterLimit);

          if (shouldShow) {
            item.visible = true;
            let stackIndex = visibleBearings.filter(b => Math.abs(b - bearing) < 4).length;
            visibleBearings.push(bearing);
            const xPx = (0.5 + (diff / FOV)) * screenW;
            const baseYPx = (0.46 - (dist / maxDistKm) * 0.12) * screenH;
            const yPx = baseYPx + (stackIndex * 42);
            item.distEl.textContent = `${dist.toFixed(1)}km · ${Math.round(bearing)}°`;
            item.el.style.opacity = '1';
            item.el.style.transform = `translate3d(${xPx.toFixed(1)}px, ${yPx.toFixed(1)}px, 0) translate(-50%, -50%)`;
          } else {
            item.visible = false;
            item.el.style.opacity = '0';
          }
        } else {
          item.visible = false;
          item.el.style.opacity = '0';
        }
      });
      const currentCountEl = document.getElementById('count');
      if (currentCountEl) currentCountEl.textContent = count;
    }
  }
  requestAnimationFrame(renderLoop);
}
const radioHud = document.createElement('div');
radioHud.style.cssText = 'margin-top:6px;padding-top:6px;border-top:1px solid #555;color:#ffd700;font-weight:bold;font-size:12px;';
radioHud.textContent = 'Modem: Oczekiwanie na dane z Androida...';
document.getElementById('hud').appendChild(radioHud);

const activeConnBadge = document.createElement('div');
activeConnBadge.style.cssText = 'position:fixed; top:calc(50% + 28px); left:50%; transform:translateX(-50%); z-index:5; background:rgba(0,0,0,0.8); border:1px solid #ffd700; box-shadow:0 0 10px rgba(255,215,0,0.5); border-radius:6px; padding:3px 8px; text-align:center; pointer-events:none; display:none; line-height:1.2;';
activeConnBadge.innerHTML = `<div id="conn-band" style="color:#ffd700; font-weight:bold; font-size:11px; white-space:nowrap;"></div><div id="conn-rsrp" style="color:#fff; font-size:10px; white-space:nowrap;"></div>`;
document.body.appendChild(activeConnBadge);

function getBandName(data) {
  if (data.tech && data.tech.includes("LTE") && data.earfcn && data.earfcn > 0) {
    const e = data.earfcn;
    if (e >= 0 && e <= 599) return "LTE2100";
    if (e >= 1200 && e <= 1949) return "LTE1800";
    if (e >= 2750 && e <= 3449) return "LTE2600";
    if (e >= 3450 && e <= 3799) return "LTE900";
    if (e >= 6150 && e <= 6449) return "LTE800";
    if (e >= 37750 && e <= 38249) return "LTE2600 TDD";
    return `LTE (CH:${e})`;
  }
  if (data.tech && data.tech.includes("5G") && data.nrarfcn && data.nrarfcn > 0) {
    const n = data.nrarfcn;
    if (n >= 499200 && n <= 537999) return "5G N41 (2600)";
    if (n >= 422000 && n <= 434000) return "5G N1 (2100)";
    if (n >= 620000 && n <= 680000) return "5G N78 (3500)";
    return `5G (CH:${n})`;
  }
  return data.tech || "";
}

const enbToCellCache = {};
const pendingEnbLookups = new Set();

async function resolveCellFromEnb(data) {
  const enb = data.enb && data.enb > 0 ? String(data.enb) : "";
  if (!enb || userLat === null || userLon === null) return;
  const cacheKey = `${enb}_${data.pci || ""}`;
  if (enbToCellCache[cacheKey] !== undefined || pendingEnbLookups.has(cacheKey)) return;
  pendingEnbLookups.add(cacheKey);
  try {
    const params = new URLSearchParams({
      enb: enb,
      pci: data.pci !== undefined && data.pci !== 2147483647 ? String(data.pci) : "",
      earfcn: data.earfcn ? String(data.earfcn) : "",
      lat: String(userLat),
      lon: String(userLon)
    });
    const res = await fetch(`${WORKER_URL}?${params.toString()}`);
    const json = await res.json();
    enbToCellCache[cacheKey] = json || null;
    enbToCellCache[enb] = json || null;
  } catch (e) {
    enbToCellCache[cacheKey] = null;
  } finally {
    pendingEnbLookups.delete(cacheKey);
  }
}

window.onAndroidRadioData = function(data) {
  if (!data || !data.tech) return;
  const bandLabel = getBandName(data);
  const activeEnb = data.enb && data.enb > 0 ? String(data.enb) : "";
  const cachedCell = activeEnb ? enbToCellCache[activeEnb] : null;
  let resolvedBt = cachedCell?.btId || "";

  const connBandEl = document.getElementById('conn-band');
  const connRsrpEl = document.getElementById('conn-rsrp');
  if (connBandEl && connRsrpEl) {
    connBandEl.textContent = bandLabel || data.tech;
    connRsrpEl.textContent = (data.rsrp !== undefined && data.rsrp !== 2147483647) ? `${data.rsrp} dBm` : '';
    activeConnBadge.style.display = 'block';
  }

  markerElements.forEach(item => {
    const stationCode = (item.data.btId || "").replace(/\D/g, "");
    const stationEnbs = item.data.enbs || [];
    const idMatch = activeEnb && (
      stationEnbs.includes(activeEnb) ||
      (stationCode && stationCode === activeEnb) ||
      (resolvedBt && item.data.btId === resolvedBt)
    );
    const geoMatch = cachedCell && !isNaN(cachedCell.lat) && !isNaN(cachedCell.lon) &&
      getDistance(item.data.lat, item.data.lon, cachedCell.lat, cachedCell.lon) < 0.15;

    const isConfirmedStation = Boolean(idMatch || geoMatch);
    item.isConnected = isConfirmedStation;

    const opHeader = item.el.querySelector('.bts-op');

    if (isConfirmedStation) {
      if (item.data.btId) resolvedBt = item.data.btId;
      if (!item.isExpanded) item.el.style.zIndex = "100";
      item.el.style.borderColor = "#ffd700";
      item.el.style.boxShadow = "0 0 12px rgba(255, 215, 0, 0.7)";
      opHeader.style.color = "#ffd700";
      opHeader.textContent = `● ${item.data.btId || 'BTS'}`;
    } else {
      if (!item.isExpanded) item.el.style.zIndex = "1";
      item.el.style.borderColor = "#009900";
      item.el.style.boxShadow = "none";
      opHeader.style.color = "#4dff4d";
      opHeader.textContent = `${item.data.btId || 'BTS'}`;
    }
  });

  if (activeEnb && userLat !== null && enbToCellCache[`${activeEnb}_${data.pci || ""}`] === undefined) {
    resolveCellFromEnb(data);
  }

  const idLabel = resolvedBt ? `${resolvedBt} (eNB:${activeEnb})` : (activeEnb ? `eNB:${activeEnb}` : "");
  const idText = idLabel ? ` | ${idLabel}` : '';
  const mod = estimateModulation(data);
  const modText = mod ? ` | ${mod}` : '';
  const rssiText = (data.rssi && data.rssi !== 2147483647 && data.rssi !== -1) ? ` | RSSI: ${data.rssi}` : '';
  const pciText = (data.pci !== undefined && data.pci !== 2147483647 && data.pci >= 0) ? ` | PCI: ${data.pci}` : '';
  radioHud.textContent = `${bandLabel}${pciText}${idText}${modText} | RSRP: ${data.rsrp} dBm | RSRQ: ${data.rsrq} dB${rssiText} | SNR: ${data.snr} dB`;
};

function estimateModulation(data) {
  if (data.cqi !== undefined && data.cqi >= 0 && data.cqi <= 15) {
    if (data.cqi >= 12) return "~256QAM (CQI:" + data.cqi + ")";
    if (data.cqi >= 10) return "~64QAM (CQI:" + data.cqi + ")";
    if (data.cqi >= 7) return "~16QAM (CQI:" + data.cqi + ")";
    return "~QPSK (CQI:" + data.cqi + ")";
  }
  if (data.snr !== undefined && data.snr !== 2147483647) {
    const snrDb = Math.abs(data.snr) > 50 ? data.snr / 10 : data.snr;
    if (snrDb >= 20) return "~256QAM";
    if (snrDb >= 13) return "~64QAM";
    if (snrDb >= 5) return "~16QAM";
    return "~QPSK";
  }
  return "";
}
