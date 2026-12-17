const byId = (id) => document.getElementById(id);
const stage = byId("stage");
const canvas = byId("canvas");
const ctx = canvas.getContext("2d");
const fileInput = byId("file");
const refList = byId("references");
const guideColor = "#a7e790";
const lineColor = "#ffd17d";
const pointColor = "#d4e5ef";

let image = null;
let references = [];
let nextReference = 1;
let anchor = null;
let start = null;
let hover = null;
let mode = "reference";
let fit = null;
let request = null;
let loadingImage = 0;
let gesture = null;
let spaceDown = false;
let frame = null;
let noticeTimer = null;

const view = { width: 0, height: 0, point: null, camera: null };
const zoomStep = 1.25;
const maxZoom = zoomStep ** 12;

function fittedFrame([x, y] = [0, 0]) {
  const left = Math.min(0, x);
  const top = Math.min(0, y);
  const right = Math.max(image.naturalWidth, x);
  const bottom = Math.max(image.naturalHeight, y);
  const padding = Math.min(22, view.width / 12, view.height / 12);
  const scale = Math.min(
    Math.max(1, view.width - 2 * padding) / (right - left),
    Math.max(1, view.height - 2 * padding) / (bottom - top),
  );
  return { x: (left + right) / 2, y: (top + bottom) / 2, scale };
}

function currentCamera() {
  const imageScale = fittedFrame().scale;
  if (view.camera) return { ...view.camera, scale: imageScale * view.camera.zoom };
  const frame = fittedFrame(view.point ?? undefined);
  return { ...frame, zoom: frame.scale / imageScale };
}

function placement() {
  const { x, y, scale } = currentCamera();
  const width = scale * image.naturalWidth;
  const height = scale * image.naturalHeight;
  return { scale, width, height, x: view.width / 2 - x * scale, y: view.height / 2 - y * scale };
}

function toImage([x, y], place = placement()) {
  return [(x - place.x) / place.scale, (y - place.y) / place.scale];
}

function onImage(point) {
  return point && point[0] >= 0 && point[0] <= image.naturalWidth
    && point[1] >= 0 && point[1] <= image.naturalHeight;
}

function referenceExtension(a, b, point) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  // End at the closest point on the original line so any fitting gap stays visible.
  const t = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy);
  if (t >= 0 && t <= 1) return null;
  return [t < 0 ? a : b, [a[0] + t * dx, a[1] + t * dy]];
}

function canvasPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return [event.clientX - bounds.left, event.clientY - bounds.top];
}

function queueDraw() {
  if (frame === null) {
    frame = requestAnimationFrame(() => {
      frame = null;
      draw();
    });
  }
}

function draw() {
  if (!image || !view.width || !view.height) return;
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(view.width * dpr);
  const height = Math.round(view.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(width / view.width, 0, 0, height / view.height, 0, 0);
  ctx.clearRect(0, 0, view.width, view.height);
  const place = placement();
  ctx.drawImage(image, place.x, place.y, place.width, place.height);

  const viewportPoint = ([x, y]) => [place.x + x * place.scale, place.y + y * place.scale];
  const stroke = (a, b, color, width, dashed = false) => {
    ctx.beginPath();
    ctx.moveTo(...viewportPoint(a));
    ctx.lineTo(...viewportPoint(b));
    ctx.setLineDash(dashed ? [5, 5] : []);
    ctx.lineWidth = width + 2;
    ctx.strokeStyle = "#10150fd9";
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const marker = (point, color, radius) => {
    ctx.beginPath();
    ctx.arc(...viewportPoint(point), radius, 0, 2 * Math.PI);
    ctx.fillStyle = "#10150f";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
  };

  if (fit?.point) {
    for (const { a, b } of references) {
      const extension = referenceExtension(a, b, fit.point);
      if (extension) stroke(...extension, guideColor, 1.4, true);
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(place.x, place.y, place.width, place.height);
  ctx.clip();
  for (const { a, b } of references) {
    stroke(a, b, guideColor, 1.7);
    marker(a, guideColor, 3);
    marker(b, guideColor, 3);
  }
  if (start) {
    if (hover) stroke(start, hover, guideColor, 1.5, true);
    marker(start, guideColor, 4);
  }
  if (fit?.line) {
    stroke(...fit.line, lineColor, 2.5);
    marker(anchor, lineColor, 4.5);
  }
  ctx.restore();

  if (fit?.point) {
    const point = fit.point;
    if (fit.line && !onImage(point)) {
      const [a, b] = fit.line;
      const distance = ([x, y]) => Math.hypot(x - point[0], y - point[1]);
      const edge = distance(a) <= distance(b) ? a : b;
      stroke(edge, point, lineColor, 1.8, true);
    }

    const [x, y] = viewportPoint(point);
    marker(point, pointColor, 5.5);
    const label = "消失點";
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    const labelOnRight = x + 12 + ctx.measureText(label).width <= view.width - 4;
    ctx.textAlign = labelOnRight ? "left" : "right";
    const labelX = x + (labelOnRight ? 12 : -12);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#10150f";
    ctx.strokeText(label, labelX, y);
    ctx.fillStyle = pointColor;
    ctx.fillText(label, labelX, y);
  }
}

function fitAvailable() {
  return fit?.state === "finite" || fit?.state === "infinite";
}

function renderTools() {
  const referenceButton = byId("reference-mode");
  const projectButton = byId("project-mode");
  const pressed = (button, active) => button.setAttribute("aria-pressed", String(active));
  referenceButton.disabled = !image;
  projectButton.disabled = !fitAvailable();
  pressed(referenceButton, mode === "reference");
  pressed(projectButton, mode === "project");
  referenceButton.lastElementChild.textContent = start ? "點選第二個端點" : "標記參考線";
  projectButton.lastElementChild.textContent = mode === "project"
    ? (fit?.line ? "可點選新的場地位置" : "點選場地位置")
    : "畫越位參考線";
  byId("clear-anchor").hidden = !anchor;
}

function renderReferences() {
  byId("count").textContent = `${references.length} 條`;
  byId("reference-list").hidden = references.length === 0;
  refList.replaceChildren(...references.map(({ id }) => {
    const row = document.createElement("li");
    const remove = document.createElement("button");
    const label = `參考線 ${id}`;
    row.textContent = label;
    remove.type = "button";
    remove.dataset.reference = id;
    remove.setAttribute("aria-label", `移除${label}`);
    remove.textContent = "×";
    row.append(remove);
    return row;
  }));
}

function renderFit(state, title, detail) {
  byId("fit-state").dataset.state = state;
  byId("fit-title").textContent = title;
  byId("fit-detail").textContent = detail;
}

function renderZoom() {
  if (!image) return;
  const { zoom } = currentCamera();
  byId("zoom-out").disabled = zoom <= minimumZoom();
  byId("zoom-in").disabled = zoom >= maxZoom;
  byId("zoom-fit").disabled = false;
  byId("zoom-fit").textContent = zoom < 0.01 ? "<1%" : `${Math.round(zoom * 100)}%`;
  byId("zoom-image").hidden = !view.point || onImage(view.point);
}

function minimumZoom() {
  return fittedFrame(view.point ?? undefined).scale / fittedFrame().scale;
}

function zoomAt(factor, screen = [view.width / 2, view.height / 2]) {
  if (!image) return;
  const minimum = minimumZoom();
  const camera = currentCamera();
  const zoom = Math.min(maxZoom, Math.max(minimum, camera.zoom * factor));
  if (zoom === minimum) {
    resetView();
    return;
  }
  const [x, y] = toImage(screen);
  const scale = fittedFrame().scale * zoom;
  view.camera = {
    zoom,
    x: x - (screen[0] - view.width / 2) / scale,
    y: y - (screen[1] - view.height / 2) / scale,
  };
  renderZoom();
  queueDraw();
}

function resetView() {
  view.camera = null;
  renderZoom();
  queueDraw();
}

function frameVanishingPoint(point) {
  const wasExpanded = view.point && !onImage(view.point);
  view.point = point;
  if (wasExpanded && (!point || onImage(point))) view.camera = null;
  if (point && view.camera) {
    const place = placement();
    const x = place.x + point[0] * place.scale;
    const y = place.y + point[1] * place.scale;
    const margin = 12;
    if (x < margin || x > view.width - margin || y < margin || y > view.height - margin) {
      view.camera = null;
    }
  }
  renderZoom();
}

function showNotice(message) {
  clearTimeout(noticeTimer);
  const notice = byId("notice");
  notice.textContent = message;
  notice.hidden = !message;
  if (message) noticeTimer = setTimeout(() => showNotice(""), 4500);
}

function setMode(next) {
  mode = next;
  start = null;
  hover = null;
  showNotice("");
  renderTools();
  queueDraw();
}

async function recalculate(keepFit = false) {
  request?.abort();
  request = null;
  fit = keepFit && fitAvailable() ? { ...fit, line: null } : null;
  const count = references.length;
  if (count < 2) {
    frameVanishingPoint(null);
    renderFit("waiting", "等待參考線", count ? "再標記至少一條不同位置的參考線。" : "消失點會隨參考線更新。");
    if (mode === "project") setMode("reference");
    renderTools();
    queueDraw();
    return;
  }

  const controller = new AbortController();
  request = controller;
  if (!keepFit) renderFit("waiting", "正在擬合", `使用 ${count} 條參考線`);
  renderTools();
  queueDraw();

  const body = [
    image.naturalWidth, image.naturalHeight, count,
    ...references.flatMap(({ a, b }) => [...a, ...b]),
    ...(anchor ?? []),
  ].join(" ");
  try {
    const response = await fetch("/api/geometry", { method: "POST", body, signal: controller.signal });
    if (!response.ok) throw new Error("Geometry request failed");
    const result = await response.json();
    if (request !== controller) return;
    fit = result;
    if (!keepFit) frameVanishingPoint(fit.point ?? null);
    if (fit.state === "ambiguous") {
      renderFit("warning", "無法確定消失點", "請使用不同位置、同一球場方向的參考線。");
      if (mode === "project") setMode("reference");
    } else if (fit.state === "infinite") {
      renderFit("ready", "已擬合平行方向", "消失點位於無限遠。");
    } else if (fit.state === "finite") {
      const title = onImage(fit.point) ? "已擬合消失點" : "已延伸畫布顯示消失點";
      const [x, y] = fit.point.map(Math.round);
      renderFit("ready", title, `(${x}, ${y}) px`);
    }
    if (anchor && fitAvailable() && !fit.line) showNotice("此位置無法在圖片內畫出一條線，請改點附近的位置。");
  } catch {
    if (request !== controller) return;
    if (!keepFit) frameVanishingPoint(null);
    renderFit("warning", "幾何計算失敗", "請調整標記以重新計算。");
    if (!fitAvailable() && mode === "project") setMode("reference");
  } finally {
    if (request === controller) {
      request = null;
      renderTools();
      queueDraw();
    }
  }
}

function clearMarks() {
  references = [];
  nextReference = 1;
  anchor = null;
  setMode("reference");
  renderReferences();
  recalculate();
}

async function openImage(file) {
  if (!file) return;
  const revision = ++loadingImage;
  const url = URL.createObjectURL(file);
  try {
    const candidate = new Image();
    candidate.src = url;
    await candidate.decode();
    if (revision !== loadingImage) return;
    image = candidate;
    byId("filename").textContent = file.name;
    byId("filename").title = file.name;
    byId("dimensions").textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
    byId("empty").hidden = true;
    byId("nav-hint").hidden = false;
    canvas.hidden = false;
    clearMarks();
    resetView();
  } catch {
    if (revision === loadingImage) showNotice("無法開啟這張圖片。請選擇 PNG、JPEG 或 WebP 等圖片檔。");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function mark(point) {
  if (!onImage(point)) return;
  showNotice("");
  if (mode === "project") {
    if (!fitAvailable()) return;
    anchor = point;
    recalculate(true);
    return;
  }
  if (!start) {
    start = point;
    renderTools();
    queueDraw();
    return;
  }
  const length = Math.hypot(point[0] - start[0], point[1] - start[1]);
  if (length < 1) {
    showNotice("兩個端點太近，請選擇更遠的端點。");
    return;
  }
  references.push({ id: nextReference++, a: start, b: point });
  start = null;
  hover = null;
  renderReferences();
  recalculate();
}

new ResizeObserver(([entry]) => {
  view.width = entry.contentRect.width;
  view.height = entry.contentRect.height;
  renderZoom();
  queueDraw();
}).observe(stage);

for (const id of ["open-image", "choose-image"]) byId(id).onclick = () => fileInput.click();
fileInput.onchange = () => {
  openImage(fileInput.files[0]);
  fileInput.value = "";
};
stage.addEventListener("dragover", (event) => {
  event.preventDefault();
  stage.classList.add("dragging");
});
stage.addEventListener("dragleave", (event) => {
  if (!stage.contains(event.relatedTarget)) stage.classList.remove("dragging");
});
stage.addEventListener("drop", (event) => {
  event.preventDefault();
  stage.classList.remove("dragging");
  openImage(event.dataTransfer.files[0]);
});

byId("reference-mode").onclick = () => {
  setMode("reference");
  canvas.focus({ preventScroll: true });
};
byId("project-mode").onclick = () => {
  setMode("project");
  canvas.focus({ preventScroll: true });
};
byId("clear").onclick = clearMarks;
byId("clear-anchor").onclick = () => {
  anchor = null;
  showNotice("");
  recalculate(fitAvailable());
};
refList.onclick = (event) => {
  const button = event.target.closest("button[data-reference]");
  if (!button) return;
  references = references.filter(({ id }) => id !== Number(button.dataset.reference));
  showNotice("");
  renderReferences();
  recalculate();
};
byId("zoom-in").onclick = () => zoomAt(zoomStep);
byId("zoom-out").onclick = () => zoomAt(1 / zoomStep);
byId("zoom-fit").onclick = resetView;
byId("zoom-image").onclick = () => {
  const { x, y } = fittedFrame();
  view.camera = { x, y, zoom: 1 };
  renderZoom();
  queueDraw();
};
canvas.addEventListener("wheel", (event) => {
  if (!event.deltaY) return;
  event.preventDefault();
  const factor = event.deltaY < 0 ? zoomStep : 1 / zoomStep;
  zoomAt(factor, canvasPoint(event));
}, { passive: false });

canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
  const screen = canvasPoint(event);
  gesture = { id: event.pointerId, from: screen, pan: spaceDown || event.button === 1, camera: currentCamera() };
  if (gesture.pan) {
    event.preventDefault();
    canvas.classList.add("panning");
  }
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  const screen = canvasPoint(event);
  if (gesture?.id === event.pointerId) {
    const dx = screen[0] - gesture.from[0];
    const dy = screen[1] - gesture.from[1];
    if (gesture.pan || (event.pointerType === "touch" && Math.hypot(dx, dy) > 5)) {
      gesture.pan = true;
      const { x, y, zoom, scale } = gesture.camera;
      view.camera = { zoom, x: x - dx / scale, y: y - dy / scale };
      hover = null;
      queueDraw();
      return;
    }
  }
  if (start) {
    const point = toImage(screen);
    hover = onImage(point) ? point : null;
    queueDraw();
  }
});
canvas.addEventListener("pointerup", (event) => {
  if (gesture?.id !== event.pointerId) return;
  const point = canvasPoint(event);
  const distance = Math.hypot(point[0] - gesture.from[0], point[1] - gesture.from[1]);
  if (!gesture.pan && distance <= 5) mark(toImage(point));
  gesture = null;
  canvas.classList.remove("panning");
});
canvas.addEventListener("lostpointercapture", () => {
  gesture = null;
  canvas.classList.remove("panning");
});
canvas.addEventListener("pointerleave", () => {
  hover = null;
  queueDraw();
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && start) setMode(mode);
  if (event.code !== "Space" || !image || event.target.closest("button, input")) return;
  event.preventDefault();
  spaceDown = true;
  canvas.classList.add("can-pan");
});
function releaseSpace() {
  spaceDown = false;
  canvas.classList.remove("can-pan");
}
window.addEventListener("keyup", (event) => { if (event.code === "Space") releaseSpace(); });
window.addEventListener("blur", releaseSpace);
