'use strict';

const scanRoot = new URL('./scans/', document.currentScript.src);

const isThai = document.documentElement.lang === 'th';
const captions = isThai ? {
  softTissue: 'แนวนอน (เนื้อเยื่ออ่อน)',
  lung: 'แนวนอน (ปอด)',
  coronal: 'แนวหน้าตัด',
  sagittal: 'แนวด้านข้าง',
  preparing: percentage => 'กำลังเตรียมภาพ CT… ' + percentage + '%',
  downloaded: (completed, total) => 'ดาวน์โหลดได้ ' + completed + ' จาก ' + total + ' ภาพ',
  firstSliceError: 'เปิดภาพแรกไม่สำเร็จ',
  sliceError: 'เปิดภาพนี้ไม่สำเร็จ ลองเลือกภาพอื่น',
  slice: 'ภาพตัดขวาง CT',
  pause: 'หยุดเล่นภาพ',
  play: 'เล่นภาพต่อเนื่อง',
} : {
  softTissue: 'Axial (soft tissue)',
  lung: 'Axial (lung)',
  coronal: 'Coronal',
  sagittal: 'Sagittal',
  preparing: percentage => 'Preparing CT images… ' + percentage + '%',
  downloaded: (completed, total) => 'Downloaded ' + completed + ' of ' + total + ' images',
  firstSliceError: 'Could not open the first slice',
  sliceError: 'Could not open this slice. Try another slice.',
  slice: 'CT slice',
  pause: 'Pause playback',
  play: 'Play slices',
};

const series = [
  { key: 'ax_body', label: captions.softTissue, count: 122 },
  { key: 'ax_lung', label: captions.lung, count: 122 },
  { key: 'cor', label: captions.coronal, count: 87 },
  { key: 'sag', label: captions.sagittal, count: 120 },
].map(stack => ({
  ...stack,
  index: Math.floor(stack.count / 2),
  slices: new Array(stack.count),
}));

const tabs = document.querySelector('.tabs');
const frame = document.querySelector('.frame');
const preloadPanel = document.querySelector('.preload');
const downloadStatus = document.querySelector('#download-status');
const progress = document.querySelector('progress');
const retry = document.querySelector('#retry');
const alert = document.querySelector('.alert');
const slider = document.querySelector('#slice');
const counter = document.querySelector('.counter');
const play = document.querySelector('#play');
const controls = [...document.querySelectorAll('.controls button, .controls input')];
const decoded = new Map();
let active = series[0];
let shownImage;
let ready = false;
let rendering = false;
let renderQueued = false;
let playing = false;
let playback;
let gesture;

for (const stack of series) {
  const button = document.createElement('button');
  button.textContent = stack.label;
  button.disabled = true;
  button.onclick = () => {
    active = stack;
    requestSlice();
  };
  stack.button = button;
  tabs.append(button);
}

function updateControls() {
  slider.max = active.count - 1;
  slider.value = active.index;
  for (const stack of series) {
    stack.button.setAttribute('aria-pressed', String(stack === active));
  }
}

async function preload() {
  retry.hidden = true;
  const total = series.reduce((sum, stack) => sum + stack.count, 0);
  const missing = series.flatMap(stack =>
    Array.from({ length: stack.count }, (_, index) => index)
      .filter(index => !stack.slices[index])
      .map(index => ({ stack, index }))
  );
  let completed = total - missing.length;
  let next = 0;
  progress.max = total;
  function updateProgress() {
    progress.value = completed;
    downloadStatus.textContent = captions.preparing(Math.round(completed * 100 / total));
  }
  updateProgress();

  async function downloadSlices() {
    while (next < missing.length) {
      const { stack, index } = missing[next++];
      try {
        const name = String(index).padStart(3, '0') + '.jpg';
        const reply = await fetch(new URL(stack.key + '/' + name, scanRoot));
        if (!reply.ok) throw new Error('HTTP ' + reply.status);
        const jpeg = await reply.blob();
        if (!jpeg.size) throw new Error('Empty scan slice');
        stack.slices[index] = jpeg;
        completed++;
        updateProgress();
      } catch (error) {
        console.warn('Scan download failed', stack.key, index, error);
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, downloadSlices));

  if (completed !== total) {
    downloadStatus.textContent = captions.downloaded(completed, total);
    retry.hidden = false;
    return;
  }

  try {
    paint(await decodeSlice(active, active.index), active, active.index);
  } catch (error) {
    active.slices[active.index] = undefined;
    downloadStatus.textContent = captions.firstSliceError;
    retry.hidden = false;
    return;
  }
  updateControls();
  ready = true;
  preloadPanel.hidden = true;
  for (const control of controls) control.disabled = false;
  for (const stack of series) {
    stack.button.disabled = false;
    if (stack !== active) decodeSlice(stack, stack.index).catch(() => {});
  }
  warmNearby(active, active.index);
}

function sliceKey(stack, index) {
  return stack.key + '/' + index;
}

function decodeSlice(stack, index) {
  const key = sliceKey(stack, index);
  let entry = decoded.get(key);
  if (entry) {
    decoded.delete(key);
    decoded.set(key, entry);
    return entry.promise;
  }
  const image = new Image();
  image.alt = captions.slice;
  image.draggable = false;
  image.decoding = 'async';
  const url = URL.createObjectURL(stack.slices[index]);
  image.src = url;
  entry = { image, url, ready: false };
  entry.promise = image.decode().then(() => {
    entry.ready = true;
    return image;
  }).catch(error => {
    decoded.delete(key);
    URL.revokeObjectURL(url);
    throw error;
  });
  decoded.set(key, entry);
  return entry.promise;
}

function trimDecoded() {
  const requested = sliceKey(active, active.index);
  for (const [key, entry] of decoded) {
    if (decoded.size <= 16) break;
    if (!entry.ready || entry.image === shownImage || key === requested) continue;
    decoded.delete(key);
    URL.revokeObjectURL(entry.url);
  }
}

function warmNearby(stack, index) {
  const neighbors = [1, 2, 3, -1, -2].map(offset => index + offset)
    .filter(i => i >= 0 && i < stack.count);
  Promise.allSettled(neighbors.map(i => decodeSlice(stack, i))).then(trimDecoded);
}

function paint(image, stack, index) {
  if (shownImage !== image) {
    if (shownImage) shownImage.replaceWith(image);
    else frame.prepend(image);
    shownImage = image;
  }
  counter.value = (index + 1) + ' / ' + stack.count;
  alert.textContent = '';
}

function requestSlice() {
  if (!ready) return;
  clearTimeout(playback);
  updateControls();
  renderQueued = true;
  if (!rendering) render();
}

async function render() {
  rendering = true;
  try {
    while (renderQueued) {
      renderQueued = false;
      const stack = active;
      const index = stack.index;
      try {
        const image = await decodeSlice(stack, index);
        if (stack !== active || index !== active.index) continue;
        paint(image, stack, index);
        warmNearby(stack, index);
      } catch (error) {
        if (stack !== active || index !== active.index) continue;
        alert.textContent = captions.sliceError;
        setPlaying(false);
        console.warn('Scan decode failed', stack.key, index, error);
      }
      trimDecoded();
    }
  } finally {
    rendering = false;
    if (playing) schedulePlayback();
  }
}

function step(amount) {
  active.index = Math.max(0, Math.min(active.count - 1, active.index + amount));
  requestSlice();
}

function schedulePlayback() {
  clearTimeout(playback);
  playback = setTimeout(() => {
    active.index = (active.index + 1) % active.count;
    requestSlice();
  }, 130);
}

function setPlaying(value) {
  playing = value;
  clearTimeout(playback);
  play.setAttribute('aria-pressed', String(value));
  play.setAttribute('aria-label', value ? captions.pause : captions.play);
  play.textContent = value ? '⏸' : '▶';
  if (value && !rendering) schedulePlayback();
}

slider.oninput = () => {
  active.index = Number(slider.value);
  requestSlice();
};
document.querySelector('#previous').onclick = () => step(-1);
document.querySelector('#next').onclick = () => step(1);
play.onclick = () => setPlaying(!playing);
retry.onclick = preload;
frame.addEventListener('wheel', event => {
  if (!ready || !event.deltaY || event.ctrlKey) return;
  event.preventDefault();
  step(Math.sign(event.deltaY));
}, { passive: false });
document.addEventListener('keydown', event => {
  if (!ready || event.target === slider || event.altKey || event.ctrlKey || event.metaKey) return;
  if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)) {
    event.preventDefault();
    step(['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1);
  }
});
frame.addEventListener('pointerdown', event => {
  if (!ready || event.target !== shownImage || !event.isPrimary || event.button !== 0) return;
  gesture = { id: event.pointerId, y: event.clientY };
  frame.setPointerCapture(event.pointerId);
});
frame.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  const spacing = event.pointerType === 'mouse' ? 8 : 18;
  const steps = Math.trunc((gesture.y - event.clientY) / spacing);
  if (steps) {
    gesture.y -= steps * spacing;
    step(steps);
  }
});
frame.addEventListener('lostpointercapture', () => { gesture = undefined; });
preload();
