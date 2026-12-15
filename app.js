const MODEL_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/model/";

const EMOTION_LABELS = {
  happy: "Senang",
  sad: "Sedih",
  angry: "Marah",
  surprised: "Terkejut",
  fearful: "Takut",
  disgusted: "Jijik",
  neutral: "Netral",
};

const EMOTION_COLORS = {
  happy: "#10b981",
  sad: "#3b82f6",
  angry: "#ef4444",
  surprised: "#f59e0b",
  fearful: "#8b5cf6",
  disgusted: "#84cc16",
  neutral: "#94a3b8",
};

const elements = {
  status: document.getElementById("modelStatus"),
  video: document.getElementById("videoFeed"),
  imagePreview: document.getElementById("imagePreview"),
  canvas: document.getElementById("overlayCanvas"),
  placeholder: document.getElementById("placeholderMsg"),
  btnStartCam: document.getElementById("btnStartCam"),
  btnStopCam: document.getElementById("btnStopCam"),
  imageUpload: document.getElementById("imageUpload"),
  thresholdSlider: document.getElementById("thresholdSlider"),
  thresholdVal: document.getElementById("thresholdVal"),
  toggleLandmarks: document.getElementById("toggleLandmarks"),
  dominantEmotion: document.getElementById("dominantEmotion"),
  dominantScore: document.getElementById("dominantScore"),
  fpsCounter: document.getElementById("fpsCounter"),
  emotionBars: document.getElementById("emotionBars"),
  logCount: document.getElementById("logCount"),
  btnExportCsv: document.getElementById("btnExportCsv"),
  btnExportJson: document.getElementById("btnExportJson"),
  btnClearLog: document.getElementById("btnClearLog"),
};

let mediaStream = null;
let detectionTimer = null;
let sessionLogs = [];
let lastTick = performance.now();

// Inisialisasi UI 7 bar emosi
function initEmotionBars() {
  elements.emotionBars.innerHTML = Object.entries(EMOTION_LABELS)
    .map(
      ([key, label]) => `
      <div class="bar-row">
        <span>${label}</span>
        <div class="bar-track">
          <div class="bar-fill" id="bar-${key}" style="background:${EMOTION_COLORS[key]}"></div>
        </div>
        <span id="pct-${key}">0%</span>
      </div>
    `
    )
    .join("");
}

// Muat bobot model AI ke memori browser
async function loadModels() {
  try {
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL),
    ]);

    elements.status.textContent = "Model AI Siap (WebGL)";
    elements.status.classList.add("ready");
    elements.btnStartCam.disabled = false;
    elements.imageUpload.disabled = false;
  } catch (err) {
    elements.status.textContent = "Gagal memuat model AI";
    console.error("Model load error:", err);
  }
}

// Mulai streaming webcam
async function startCamera() {
  stopCamera();
  elements.imagePreview.hidden = true;
  elements.video.hidden = false;

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
      audio: false,
    });

    elements.video.srcObject = mediaStream;
    elements.placeholder.hidden = true;
    elements.btnStartCam.disabled = true;
    elements.btnStopCam.disabled = false;

    elements.video.onloadedmetadata = () => {
      // Batasi inferensi pada ~20 FPS (50 ms) untuk menjaga stabilitas thermal perangkat
      detectionTimer = setInterval(() => runDetection(elements.video), 50);
    };
  } catch (err) {
    alert("Akses kamera ditolak atau tidak tersedia. Pastikan menggunakan HTTPS atau localhost.");
    console.error(err);
  }
}

// Hentikan webcam & bersihkan overlay
function stopCamera() {
  if (detectionTimer) {
    clearInterval(detectionTimer);
    detectionTimer = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  elements.video.srcObject = null;
  elements.btnStartCam.disabled = false;
  elements.btnStopCam.disabled = true;
  elements.fpsCounter.textContent = "0 FPS";
}

// Jalankan deteksi wajah, landmarks, dan klasifikasi 7 ekspresi
async function runDetection(sourceEl) {
  const displayWidth = sourceEl.clientWidth;
  const displayHeight = sourceEl.clientHeight;
  if (!displayWidth || !displayHeight) return;

  const displaySize = { width: displayWidth, height: displayHeight };
  faceapi.matchDimensions(elements.canvas, displaySize);

  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
  const detections = await faceapi
    .detectAllFaces(sourceEl, options)
    .withFaceLandmarks()
    .withFaceExpressions();

  const resized = faceapi.resizeResults(detections, displaySize);
  const ctx = elements.canvas.getContext("2d");
  ctx.clearRect(0, 0, displayWidth, displayHeight);

  const threshold = parseFloat(elements.thresholdSlider.value);

  if (resized.length > 0) {
    // Gunakan wajah utama (pertama) untuk metrik dashboard & logging
    const primary = resized[0];
    const sorted = Object.entries(primary.expressions).sort((a, b) => b[1] - a[1]);
    const [topKey, topScore] = sorted[0];

    const isConfident = topScore >= threshold;
    const labelText = isConfident ? EMOTION_LABELS[topKey] : "Tidak Pasti";

    elements.dominantEmotion.textContent = labelText;
    elements.dominantScore.textContent = `${(topScore * 100).toFixed(1)}%`;

    updateBars(primary.expressions);
    recordSessionLog(topKey, topScore, primary.expressions);

    // Gambar bounding box & landmarks untuk semua wajah terdeteksi
    resized.forEach((det) => {
      const box = det.detection.box;
      const [faceTopKey, faceTopScore] = Object.entries(det.expressions).sort((a, b) => b[1] - a[1])[0];
      const faceLabel =
        faceTopScore >= threshold
          ? `${EMOTION_LABELS[faceTopKey]} (${(faceTopScore * 100).toFixed(0)}%)`
          : `Tidak Pasti (${(faceTopScore * 100).toFixed(0)}%)`;

      const drawBox = new faceapi.draw.DrawBox(box, {
        label: faceLabel,
        boxColor: faceTopScore >= threshold ? EMOTION_COLORS[faceTopKey] : "#64748b",
      });
      drawBox.draw(elements.canvas);

      if (elements.toggleLandmarks.checked) {
        faceapi.draw.drawFaceLandmarks(elements.canvas, det);
      }
    });
  }

  // Hitung FPS aktual
  const now = performance.now();
  const fps = Math.round(1000 / Math.max(now - lastTick, 1));
  lastTick = now;
  elements.fpsCounter.textContent = `${fps} FPS`;
}

function updateBars(expressions) {
  Object.keys(EMOTION_LABELS).forEach((key) => {
    const pct = ((expressions[key] || 0) * 100).toFixed(1);
    document.getElementById(`bar-${key}`).style.width = `${pct}%`;
    document.getElementById(`pct-${key}`).textContent = `${Math.round(pct)}%`;
  });
}

function recordSessionLog(dominant, confidence, expressions) {
  sessionLogs.push({
    timestamp: new Date().toISOString(),
    dominant_emotion: EMOTION_LABELS[dominant],
    confidence: Number(confidence.toFixed(4)),
    ...Object.fromEntries(
      Object.entries(expressions).map(([k, v]) => [k, Number(v.toFixed(4))])
    ),
  });

  elements.logCount.textContent = sessionLogs.length;
  elements.btnExportCsv.disabled = false;
  elements.btnExportJson.disabled = false;
  elements.btnClearLog.disabled = false;
}

// Unggah foto lokal untuk analisis statis
elements.imageUpload.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;

  stopCamera();
  elements.video.hidden = true;
  elements.placeholder.hidden = true;
  elements.imagePreview.hidden = false;

  const url = URL.createObjectURL(file);
  elements.imagePreview.src = url;
  elements.imagePreview.onload = () => {
    runDetection(elements.imagePreview);
    URL.revokeObjectURL(url);
  };
});

// Ekspor CSV & JSON menggunakan Blob API
function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

elements.btnExportJson.addEventListener("click", () => {
  downloadBlob(JSON.stringify(sessionLogs, null, 2), "visionsense-fer-report.json", "application/json");
});

elements.btnExportCsv.addEventListener("click", () => {
  if (!sessionLogs.length) return;
  const headers = Object.keys(sessionLogs[0]);
  const rows = sessionLogs.map((row) => headers.map((h) => row[h]).join(","));
  downloadBlob([headers.join(","), ...rows].join("\n"), "visionsense-fer-report.csv", "text/csv");
});

elements.btnClearLog.addEventListener("click", () => {
  sessionLogs = [];
  elements.logCount.textContent = "0";
  elements.btnExportCsv.disabled = true;
  elements.btnExportJson.disabled = true;
  elements.btnClearLog.disabled = true;
});

elements.thresholdSlider.addEventListener("input", (e) => {
  elements.thresholdVal.textContent = parseFloat(e.target.value).toFixed(2);
});

elements.btnStartCam.addEventListener("click", startCamera);
elements.btnStopCam.addEventListener("click", stopCamera);

initEmotionBars();
loadModels();