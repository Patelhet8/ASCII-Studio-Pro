'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const studio = window.ASCIIStudioMotion, canvas = $('motionCanvas'), ctx = canvas.getContext('2d');
  const audio = $('musicPlayer'), waveform = $('waveform'), waveCtx = waveform.getContext('2d');
  let image = null, imageData = '', audioData = '', audioUrl = '', audioContext = null, audioBuffer = null;
  let audioSource = null, audioDestination = null, analysis = null;
  let playhead = 0, playing = false, raf = 0, exportRecorder = null, exportChunks = [], exportStart = 0, exportTimer = 0, exportCancelled = false;
  let effects = [], clips = [], beatMarkers = [], selectedClip = null, undoStack = [], redoStack = [];
  const trackNames = ['Original photo', 'ASCII artwork', 'Music', 'Animations', 'Visual effects', 'Text & captions', 'Particles', 'Transitions'];
  const hiddenTracks = new Set(), lockedTracks = new Set();
  const visualEffects = new Set([8, 15, 20, 21, 22, 23, 24, 25, 27, 28, 29, 35, 36]);
  const particleEffects = new Set([10, 12, 13, 24, 28, 33, 36]);
  const transitionEffects = new Set([9, 16, 17, 27, 34, 35, 38]);
  const projectMime = 'application/json';
  const validImage = file => file && file.type.startsWith('image/') && file.size <= 30 * 1024 * 1024;
  const validAudio = file => file && (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name)) && file.size <= 80 * 1024 * 1024;
  const duration = () => Math.max(1, Number($('duration').value) || 15);
  const trimStart = () => Math.max(0, Number($('trimStart').value) || 0);
  const trimEnd = () => Math.max(trimStart(), Number($('trimEnd').value) || audio.duration || 0);
  const effectId = index => `effect-${index}`;
  const fmt = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;

  function status(message) { $('motionStatus').textContent = message; }
  function measureAspect() {
    const ratioValue = $('aspect').value;
    let ratio = ratioValue === 'original' && image ? image.width / image.height : ({ '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5 }[ratioValue] || 9 / 16);
    const height = 720, width = Math.round(height * ratio);
    const scale = Math.min(1, 1280 / width, 1440 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
  }
  function imageReady() {
    $('motionEmpty').hidden = !!image;
    measureAspect();
    renderAt(playhead);
    updateTimeline();
  }
  async function loadImage(file) {
    if (!validImage(file)) throw Error('Choose a supported image smaller than 30 MB.');
    const url = URL.createObjectURL(file), next = new Image();
    try {
      next.src = url;
      await next.decode();
      if (next.width * next.height > 40000000) throw Error('Photo exceeds 40 megapixels.');
      image = next;
      imageData = await fileToDataUrl(file);
      imageReady();
      status(`Photo ready · ${next.width} × ${next.height} · processed locally`);
    } finally { URL.revokeObjectURL(url); }
  }
  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('Could not read the selected file.'));
      reader.readAsDataURL(file);
    });
  }
  function getAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw Error('Web Audio is unavailable in this browser.');
    if (!audioContext) audioContext = new AudioContextClass();
    return audioContext;
  }
  function drawWaveform(buffer) {
    const samples = buffer.getChannelData(0), width = waveform.width, height = waveform.height;
    waveCtx.clearRect(0, 0, width, height);
    waveCtx.fillStyle = '#07121a'; waveCtx.fillRect(0, 0, width, height);
    waveCtx.strokeStyle = '#47e9f4'; waveCtx.lineWidth = 1.5; waveCtx.beginPath();
    const step = Math.max(1, Math.floor(samples.length / width));
    for (let x = 0; x < width; x++) {
      let peak = 0;
      for (let i = 0; i < step; i++) peak = Math.max(peak, Math.abs(samples[x * step + i] || 0));
      const y = height / 2 - peak * height * .44;
      waveCtx.moveTo(x, y); waveCtx.lineTo(x, height / 2 + peak * height * .44);
    }
    waveCtx.stroke();
    waveCtx.strokeStyle = 'rgba(255,255,255,.2)'; waveCtx.beginPath(); waveCtx.moveTo(0, height / 2); waveCtx.lineTo(width, height / 2); waveCtx.stroke();
  }
  async function analyzeAudio() {
    if (!audioUrl) { $('analysisInfo').textContent = 'Add music first. Beat detection is an estimate.'; return; }
    $('analysisInfo').textContent = 'Analyzing locally…';
    const ctxAudio = getAudioContext();
    try {
      const response = await fetch(audioUrl);
      const data = await response.arrayBuffer();
      audioBuffer = await ctxAudio.decodeAudioData(data);
      if (audioBuffer.duration > 600) throw Error('For memory safety, audio is limited to 10 minutes.');
      analysis = studio.analyzeBuffer(audioBuffer, $('sensitivity').value);
      beatMarkers = analysis.markers.slice();
      $('trimEnd').value = Math.min(audioBuffer.duration, duration()).toFixed(2);
      drawWaveform(audioBuffer);
      $('analysisInfo').textContent = `${analysis.bpm ? `Estimated ${analysis.bpm} BPM · ` : 'Tempo estimate unavailable · '}${beatMarkers.length} beat markers · Local analysis; accuracy varies by song.`;
      updateTimeline();
      renderAt(playhead);
    } catch (error) {
      analysis = null; audioBuffer = null;
      $('analysisInfo').textContent = `Could not analyze this audio: ${error.message}`;
    }
  }
  async function loadAudio(file) {
    if (!validAudio(file)) throw Error('Choose a supported audio file smaller than 80 MB.');
    stopPlayback();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(file);
    audioData = await fileToDataUrl(file);
    const metadata = new Promise((resolve, reject) => {
      audio.onloadedmetadata = () => {
        if (audio.duration > 600) { reject(Error('For memory safety, audio is limited to 10 minutes.')); return; }
        const end = Math.min(audio.duration, duration());
        $('trimStart').max = audio.duration; $('trimEnd').max = audio.duration;
        $('trimEnd').value = end.toFixed(2);
        $('audioInfo').textContent = `${file.name} · ${fmt(audio.duration)} · ${file.type || 'browser-decoded format'}`;
        resolve();
      };
      audio.onerror = () => reject(Error('The browser could not read this audio file.'));
    });
    audio.src = audioUrl;
    audio.load();
    await metadata;
    status('Music loaded locally · No upload or account required');
    await analyzeAudio();
  }
  function audioAt(time) {
    if (!analysis || !analysis.frames.length) return { amplitude: 0, bass: 0, mid: 0, treble: 0 };
    const sampleTime = Math.max(0, time + trimStart());
    const index = Math.min(analysis.frames.length - 1, Math.floor(sampleTime / (analysis.duration / analysis.frames.length)));
    return analysis.frames[index] || { amplitude: 0, bass: 0, mid: 0, treble: 0 };
  }
  function activeEffects(time) {
    return clips.filter(clip => time >= clip.start && time <= clip.end).map(clip => clip.effectId);
  }
  function renderAt(time) {
    if (!image) {
      ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      $('motionEmpty').hidden = false;
      return;
    }
    $('motionEmpty').hidden = true;
    let selected = hiddenTracks.has(3) ? [] : activeEffects(time);
    if (hiddenTracks.has(1)) selected = selected.filter(id => {
      const index = Number(id.slice(7));
      return !(index >= 11 && index <= 19) && index !== 39;
    });
    if (hiddenTracks.has(4)) selected = selected.filter(id => !visualEffects.has(Number(id.slice(7))));
    if (hiddenTracks.has(6)) selected = selected.filter(id => !particleEffects.has(Number(id.slice(7))));
    if (hiddenTracks.has(7)) selected = selected.filter(id => !transitionEffects.has(Number(id.slice(7))));
    const mode = hiddenTracks.has(1) ? 'original' : $('artworkMode').value;
    const selectedAudio = hiddenTracks.has(2) ? { amplitude: 0, bass: 0, mid: 0, treble: 0 } : audioAt(time);
    studio.render(ctx, image, {
      time: Math.max(0, time), duration: duration(), selected,
      intensity: Number($('intensity').value) / 100, mode,
      audio: selectedAudio, reducedFlash: $('reducedFlash').checked,
      keyframes: {
        scaleStart: $('keyScaleStart').value, scaleEnd: $('keyScaleEnd').value,
        rotationEnd: $('keyRotationEnd').value, opacityEnd: $('keyOpacityEnd').value, easing: $('keyEasing').value
      },
      visualizer: hiddenTracks.has(2) ? 'off' : $('visualizer').value, visualizerSize: $('visualizerSize').value,
      visualizerOpacity: $('visualizerOpacity').value, visualizerColor: $('visualizerColor').value,
      caption: hiddenTracks.has(5) ? '' : $('captionText').value, captionPosition: $('captionPosition').value,
      captionSize: $('captionSize').value, captionColor: $('captionColor').value, captionAnimation: $('captionAnimation').value,
      baseVisible: !hiddenTracks.has(0)
    });
  }
  function updatePlayhead(value) {
    playhead = Math.max(0, Math.min(duration(), Number(value) || 0));
    $('timelineScrub').value = playhead;
    $('timelineScrub').max = duration();
    $('playheadLabel').textContent = fmt(playhead);
    renderAt(playhead);
    updateTimeline();
    if (playing && audioUrl) {
      const start = trimStart(), end = trimEnd();
      if (audio.currentTime < start || audio.currentTime > end || Math.abs(audio.currentTime - (start + playhead)) > .7)
        audio.currentTime = Math.min(end, start + playhead);
      applyVolume();
    }
  }
  function animationFrame() {
    if (!playing) return;
    const next = (performance.now() - exportStart) / 1000;
    if (next >= duration()) { stopPlayback(); return; }
    updatePlayhead(next);
    raf = requestAnimationFrame(animationFrame);
  }
  function startPlayback() {
    if (!image) { status('Add a photo before previewing.'); return; }
    if (playing) return;
    playing = true;
    exportStart = performance.now() - playhead * 1000;
    $('motionPlay').textContent = 'Pause';
    if (audioUrl && !$('muteAudio').checked) {
      const start = trimStart(), end = trimEnd();
      if (audio.currentTime < start || audio.currentTime >= end || Math.abs(audio.currentTime - (start + playhead)) > .8)
        audio.currentTime = Math.min(end, start + playhead);
      audio.loop = $('loopAudio').checked;
      audio.play().catch(error => status(`Music playback needs a tap to start: ${error.message}`));
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(animationFrame);
  }
  function stopPlayback() {
    playing = false; cancelAnimationFrame(raf);
    audio.pause();
    $('motionPlay').textContent = 'Play';
  }
  function applyVolume() {
    let volume = Number($('volume').value) / 100;
    const elapsed = audio.currentTime - trimStart(), remaining = trimEnd() - audio.currentTime;
    if (Number($('fadeIn').value) > 0) volume *= Math.min(1, elapsed / Number($('fadeIn').value));
    if (Number($('fadeOut').value) > 0) volume *= Math.min(1, remaining / Number($('fadeOut').value));
    audio.volume = Math.max(0, Math.min(1, volume));
    audio.muted = $('muteAudio').checked || hiddenTracks.has(2);
  }
  function pushUndo() {
    undoStack.push(JSON.stringify({ effects, clips, selectedClip }));
    if (undoStack.length > 30) undoStack.shift();
    redoStack = [];
  }
  function restoreHistory(source, destination) {
    if (!source.length) return;
    destination.push(JSON.stringify({ effects, clips, selectedClip }));
    const snapshot = JSON.parse(source.pop());
    effects = snapshot.effects; clips = snapshot.clips; selectedClip = snapshot.selectedClip;
    renderEffects(); updateTimeline(); renderAt(playhead);
  }
  function addClip(id, start = 0, end = duration(), shouldSave = true) {
    if (shouldSave) pushUndo();
    const clip = { id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, effectId: id, start, end };
    clips.push(clip); if (!effects.includes(id)) effects.push(id); selectedClip = clip.id;
    renderEffects(); updateTimeline(); renderAt(playhead);
    return clip;
  }
  function renderEffects(query = $('effectSearch').value) {
    const search = query.toLowerCase();
    $('effectList').innerHTML = '';
    for (const group of ['cinematic', 'ascii', 'future', 'social']) {
      const groupEffects = studio.effects.filter(effect => effect.group === group && effect.name.toLowerCase().includes(search));
      if (!groupEffects.length) continue;
      const section = document.createElement('details');
      section.open = !search || group === 'cinematic';
      const summary = document.createElement('summary');
      summary.textContent = { cinematic: 'Cinematic', ascii: 'ASCII motion', future: 'Futuristic', social: 'Social & music' }[group];
      section.append(summary);
      for (const effect of groupEffects) {
        const label = document.createElement('label'); label.className = 'effect-option';
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.value = effect.id;
        checkbox.checked = clips.some(clip => clip.effectId === effect.id);
        checkbox.addEventListener('change', () => {
          if (lockedTracks.has(3)) { checkbox.checked = !checkbox.checked; status('Animations track is locked.'); return; }
          pushUndo();
          if (checkbox.checked) addClip(effect.id, 0, duration(), false);
          else clips = clips.filter(clip => clip.effectId !== effect.id);
          effects = [...new Set(clips.map(clip => clip.effectId))];
          updateTimeline(); renderAt(playhead);
        });
        label.append(checkbox, document.createTextNode(effect.name)); section.append(label);
      }
      $('effectList').append(section);
    }
    $('animationCount').textContent = `${studio.effects.length} effects`;
  }
  function updateTimeline() {
    const tracks = $('tracks'), seconds = duration();
    $('timelineScrub').max = seconds; $('timelineScrub').value = Math.min(playhead, seconds);
    $('beatRuler').innerHTML = '';
    for (const marker of beatMarkers) {
      if (marker > seconds) continue;
      const mark = document.createElement('span'); mark.className = 'beat-marker';
      mark.style.left = `${marker / seconds * 100}%`; mark.title = `Beat · ${marker.toFixed(2)} s`; $('beatRuler').append(mark);
    }
    tracks.innerHTML = '';
    trackNames.forEach((name, index) => {
      const row = document.createElement('div'); row.className = `track-row${index === 3 ? ' animation-track' : ''}`;
      row.dataset.track = index;
      row.classList.toggle('track-hidden', hiddenTracks.has(index));
      row.classList.toggle('track-locked', lockedTracks.has(index));
      const title = document.createElement('span'); title.className = 'track-title'; title.textContent = name;
      const visibility = document.createElement('button'); visibility.textContent = hiddenTracks.has(index) ? '○' : '◉'; visibility.title = `Toggle ${name} visibility`; visibility.className = 'track-toggle'; visibility.setAttribute('aria-pressed', String(!hiddenTracks.has(index)));
      visibility.addEventListener('click', () => {
        if (hiddenTracks.has(index)) hiddenTracks.delete(index); else hiddenTracks.add(index);
        row.classList.toggle('track-hidden', hiddenTracks.has(index));
        visibility.textContent = hiddenTracks.has(index) ? '○' : '◉';
        visibility.setAttribute('aria-pressed', String(!hiddenTracks.has(index)));
        applyVolume(); renderAt(playhead);
      });
      const lock = document.createElement('button'); lock.textContent = '▣'; lock.title = `Lock ${name} track`; lock.className = 'track-toggle'; lock.setAttribute('aria-pressed', String(lockedTracks.has(index)));
      lock.addEventListener('click', () => {
        if (lockedTracks.has(index)) lockedTracks.delete(index); else lockedTracks.add(index);
        row.classList.toggle('track-locked', lockedTracks.has(index));
        lock.setAttribute('aria-pressed', String(lockedTracks.has(index)));
      });
      const lane = document.createElement('div'); lane.className = 'track-lane'; lane.dataset.track = index;
      lane.style.width = `${Math.max(1, Number($('timelineZoom').value) || 1) * 100}%`;
      lane.addEventListener('dragover', e => e.preventDefault());
      lane.addEventListener('drop', e => {
        e.preventDefault();
        const id = e.dataTransfer.getData('text/effect');
        const movingId = e.dataTransfer.getData('text/clip');
        if (lockedTracks.has(index)) return;
        const rect = lane.getBoundingClientRect(), start = Math.max(0, (e.clientX - rect.left) / rect.width * seconds);
        if (movingId) {
          const moving = clips.find(clip => clip.id === movingId);
          if (!moving) return;
          const span = moving.end - moving.start;
          pushUndo();
          moving.start = Math.min(seconds - span, start);
          moving.end = moving.start + span;
          updateTimeline(); renderAt(playhead);
        } else if (id) addClip(id, start, seconds);
      });
      if (index === 0 && image) lane.append(makeClip({ effectId: 'Photo', start: 0, end: seconds }, seconds));
      if (index === 1 && image && $('artworkMode').value !== 'original') lane.append(makeClip({ effectId: 'ASCII', start: 0, end: seconds }, seconds));
      if (index === 2 && audioUrl) lane.append(makeClip({ effectId: 'Music', start: 0, end: Math.min(seconds, trimEnd() - trimStart()) }, seconds));
      if (index === 3) clips.forEach(clip => lane.append(makeClip(clip, seconds)));
      row.append(title, visibility, lock, lane); tracks.append(row);
    });
    $('playheadLabel').textContent = fmt(playhead);
  }
  function makeClip(clip, seconds) {
    const el = document.createElement('button'); el.type = 'button'; el.className = `timeline-clip${clip.id === selectedClip ? ' selected' : ''}`;
    const info = studio.effects.find(effect => effect.id === clip.effectId);
    el.textContent = info ? info.name : clip.effectId;
    el.style.left = `${clip.start / seconds * 100}%`;
    el.style.width = `${Math.max(2, (clip.end - clip.start) / seconds * 100)}%`;
    el.draggable = true; el.dataset.clip = clip.id || '';
    el.addEventListener('click', () => { if (clip.id) { selectedClip = clip.id; updateTimeline(); } });
    el.addEventListener('dragstart', e => {
      if (clip.id) e.dataTransfer.setData('text/clip', clip.id);
      else e.dataTransfer.setData('text/effect', clip.effectId);
    });
    return el;
  }
  function setSelectedEffects(indices) {
    pushUndo(); clips = [];
    indices.forEach(index => {
      const id = effectId(index);
      clips.push({ id: `clip-${Date.now()}-${index}`, effectId: id, start: index % 2 ? duration() * .35 : 0, end: duration() * (index % 2 ? 1 : .68) });
    });
    effects = [...new Set(clips.map(clip => clip.effectId))];
    selectedClip = clips[0]?.id || null;
    renderEffects(); updateTimeline(); renderAt(playhead);
  }
  function autoReel() {
    if (!image) { status('Add a photo before generating an Auto Reel.'); return; }
    const style = $('reelStyle').value;
    const mapping = {
      Cinematic: [0, 2, 8, 9, 36], Attitude: [5, 20, 31, 29, 34], Aesthetic: [3, 7, 33, 38, 36],
      Romantic: [7, 8, 9, 33, 37], Emotional: [4, 9, 34, 38, 37], Dark: [5, 20, 28, 29, 36],
      Hacker: [10, 15, 19, 29, 39], Cyberpunk: [20, 21, 22, 24, 29], Luxury: [2, 8, 25, 33, 36],
      Energetic: [30, 31, 32, 24, 37]
    };
    const picks = mapping[style] || mapping.Cinematic;
    const imageCanvas = document.createElement('canvas'); imageCanvas.width = 24; imageCanvas.height = 24;
    const small = imageCanvas.getContext('2d'); small.drawImage(image, 0, 0, 24, 24);
    const pixels = small.getImageData(0, 0, 24, 24).data;
    const brightness = pixels.reduce((sum, n, i) => i % 4 === 0 ? sum + n * .2126 : i % 4 === 1 ? sum + n * .7152 : i % 4 === 2 ? sum + n * .0722 : sum, 0) / (24 * 24) / 255;
    const moodPick = brightness < .34 && !picks.includes(20) ? [20, ...picks.slice(1)] : picks;
    setSelectedEffects(moodPick);
    const beatInterval = analysis?.bpm ? 60 / analysis.bpm : duration() / moodPick.length;
    clips = moodPick.map((index, i) => ({
      id: `auto-${Date.now()}-${i}`, effectId: effectId(index),
      start: Math.min(duration() - .4, i * Math.max(beatInterval * 2, duration() / moodPick.length)),
      end: Math.min(duration(), (i + 1) * Math.max(beatInterval * 2, duration() / moodPick.length) + .15)
    }));
    selectedClip = clips[0]?.id || null;
    renderEffects(); updateTimeline(); renderAt(playhead);
    status(`Auto Reel · ${style} · ${analysis?.bpm ? `${analysis.bpm} BPM estimate` : 'no tempo estimate'} · editable effects and timeline`);
  }
  function setRecorderAudio() {
    const audioCtx = getAudioContext();
    if (audioCtx.state === 'suspended') return audioCtx.resume().then(setRecorderAudio);
    if (!audioSource) {
      audioSource = audioCtx.createMediaElementSource(audio);
      audioDestination = audioCtx.createMediaStreamDestination();
      audioSource.connect(audioCtx.destination);
      audioSource.connect(audioDestination);
    }
    return Promise.resolve(audioDestination);
  }
  function supportedMime() {
    if (!window.MediaRecorder) return null;
    const candidates = [
      'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', 'video/mp4',
      'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'
    ];
    return candidates.find(type => MediaRecorder.isTypeSupported(type)) || '';
  }
  async function exportVideo() {
    if (!image) { status('Add a photo before export.'); return; }
    if (!window.MediaRecorder || !canvas.captureStream) { status('Video export is unavailable in this browser.'); return; }
    if (audioUrl && trimEnd() <= trimStart()) { status('Set a valid music trim end later than the start.'); return; }
    const mime = supportedMime();
    if (mime === null) { status('MediaRecorder is unavailable in this browser.'); return; }
    if (!mime) { status('No supported MP4 or WebM video codec was detected.'); return; }
    stopPlayback();
    const resolution = Number($('resolution').value), rate = Number($('frameRate').value);
    const aspect = canvas.width / canvas.height;
    const previousWidth = canvas.width, previousHeight = canvas.height;
    canvas.height = resolution; canvas.width = Math.round(resolution * aspect);
    const stream = canvas.captureStream(rate);
    if (audioUrl) {
      try {
        const destination = await setRecorderAudio();
        destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
      } catch (error) {
        canvas.width = previousWidth; canvas.height = previousHeight;
        status(`Audio capture could not be initialized: ${error.message}`); return;
      }
    }
    if (audioUrl && !stream.getAudioTracks().length) {
      canvas.width = previousWidth; canvas.height = previousHeight;
      status('This browser cannot capture the music track; export was stopped to avoid a silent video.'); return;
    }
    const bitsPerSecond = Number($('videoQuality').value) * 1000000;
    try { exportRecorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitsPerSecond }); }
    catch (error) { canvas.width = previousWidth; canvas.height = previousHeight; status(`Could not start ${mime}: ${error.message}`); return; }
    exportChunks = []; exportCancelled = false; $('exportProgress').hidden = false; $('exportProgress').value = 0;
    $('cancelExport').hidden = false; $('exportVideo').disabled = true;
    const total = duration(), expected = Math.round(bitsPerSecond * total / 8);
    $('exportEstimate').textContent = `${resolution}p · ${rate} FPS · ${mime} · estimated ${Math.max(1, Math.round(expected / 1048576))} MB before audio`;
    exportRecorder.ondataavailable = event => { if (event.data.size) exportChunks.push(event.data); };
    exportRecorder.onstop = () => {
      clearInterval(exportTimer);
      stream.getTracks().forEach(track => track.stop());
      canvas.width = previousWidth; canvas.height = previousHeight;
      $('exportVideo').disabled = false; $('cancelExport').hidden = true;
      $('exportProgress').value = 100;
      if (exportCancelled) { $('exportProgress').hidden = true; $('exportEstimate').textContent = 'Export cancelled.'; return; }
      const blob = new Blob(exportChunks, { type: mime.split(';')[0] });
      const extension = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `ascii-motion-reel.${extension}`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      $('exportEstimate').textContent = `Export complete · ${extension.toUpperCase()} · ${(blob.size / 1048576).toFixed(1)} MB`;
      status(`Exported ${extension.toUpperCase()} with ${audioUrl ? 'the selected music' : 'no music'}.`);
      updatePlayhead(0);
    };
    exportRecorder.onerror = event => {
      status(`Video export failed: ${event.error?.message || 'browser recorder error'}`);
      if (exportRecorder?.state !== 'inactive') exportRecorder.stop();
    };
    exportRecorder.start(250);
    if (audioUrl) {
      audio.currentTime = trimStart();
      audio.loop = $('loopAudio').checked;
      applyVolume();
      try { await audio.play(); }
      catch (error) { exportCancelled = true; exportRecorder.stop(); status(`Could not start music for export: ${error.message}`); return; }
    }
    exportStart = performance.now(); playing = true;
    const paintExport = () => {
      if (!playing || !exportRecorder || exportRecorder.state === 'inactive') return;
      const current = (performance.now() - exportStart) / 1000;
      updatePlayhead(current);
      if (current >= total) { playing = false; exportRecorder.stop(); return; }
      $('exportProgress').value = current / total * 100;
      raf = requestAnimationFrame(paintExport);
    };
    raf = requestAnimationFrame(paintExport);
    exportTimer = setInterval(() => {
      if (audioUrl && audio.currentTime >= trimEnd() && $('loopAudio').checked) audio.currentTime = trimStart();
      if (audioUrl) applyVolume();
    }, 100);
    status(`Rendering ${resolution}p ${rate} FPS locally…`);
  }
  function cancelExport() {
    if (!exportRecorder || exportRecorder.state === 'inactive') return;
    exportCancelled = true; playing = false; cancelAnimationFrame(raf); audio.pause(); exportRecorder.stop();
  }
  async function saveProject() {
    if (!imageData && !audioData) { status('Add a photo or music before saving a motion project.'); return; }
    status('Preparing local project file…');
    const project = {
      version: 1, image: imageData, audio: audioData,
      settings: {
        effects, clips, beatMarkers, hiddenTracks: [...hiddenTracks], lockedTracks: [...lockedTracks],
        aspect: $('aspect').value, duration: $('duration').value,
        artworkMode: $('artworkMode').value, intensity: $('intensity').value, reelStyle: $('reelStyle').value,
        trimStart: $('trimStart').value, trimEnd: $('trimEnd').value, volume: $('volume').value,
        fadeIn: $('fadeIn').value, fadeOut: $('fadeOut').value, loopAudio: $('loopAudio').checked, muteAudio: $('muteAudio').checked,
        visualizer: $('visualizer').value, visualizerSize: $('visualizerSize').value, visualizerOpacity: $('visualizerOpacity').value,
        visualizerColor: $('visualizerColor').value, caption: $('captionText').value, captionPosition: $('captionPosition').value,
        captionSize: $('captionSize').value, captionColor: $('captionColor').value, captionAnimation: $('captionAnimation').value,
        keyScaleStart: $('keyScaleStart').value, keyScaleEnd: $('keyScaleEnd').value, keyRotationEnd: $('keyRotationEnd').value,
        keyOpacityEnd: $('keyOpacityEnd').value, keyEasing: $('keyEasing').value
      }
    };
    const blob = new Blob([JSON.stringify(project)], { type: projectMime });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'ascii-motion-project.asciimotion'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    status(`Motion project saved locally · ${(blob.size / 1048576).toFixed(1)} MB`);
  }
  async function openProject(file) {
    if (!file || file.size > 160 * 1024 * 1024) throw Error('Project file must be smaller than 160 MB.');
    const project = JSON.parse(await file.text());
    if (project.version !== 1 || !project.settings) throw Error('Unsupported motion project version.');
    if (project.image) await loadDataImage(project.image);
    if (project.audio) await loadDataAudio(project.audio);
    const settings = project.settings;
    $('aspect').value = settings.aspect || '9:16';
    $('duration').value = settings.duration || '15';
    $('artworkMode').value = settings.artworkMode || 'original';
    $('intensity').value = settings.intensity || '55';
    $('reelStyle').value = settings.reelStyle || 'Cinematic';
    ['trimStart', 'trimEnd', 'volume', 'fadeIn', 'fadeOut', 'visualizer', 'visualizerSize', 'visualizerOpacity',
      'visualizerColor', 'captionText', 'captionPosition', 'captionSize', 'captionColor', 'captionAnimation',
      'keyScaleStart', 'keyScaleEnd', 'keyRotationEnd', 'keyOpacityEnd', 'keyEasing'].forEach(key => {
      if (settings[key] !== undefined) $(key).value = settings[key];
    });
    $('loopAudio').checked = !!settings.loopAudio; $('muteAudio').checked = !!settings.muteAudio;
    effects = Array.isArray(settings.effects) ? settings.effects : [];
    clips = Array.isArray(settings.clips) ? settings.clips.filter(item => item && studio.effects.some(effect => effect.id === item.effectId) && Number.isFinite(item.start) && Number.isFinite(item.end)) : [];
    beatMarkers = Array.isArray(settings.beatMarkers) ? settings.beatMarkers.filter(item => Number.isFinite(item) && item >= 0) : [];
    hiddenTracks.clear(); lockedTracks.clear();
    (Array.isArray(settings.hiddenTracks) ? settings.hiddenTracks : []).forEach(index => { if (Number.isInteger(index) && index >= 0 && index < trackNames.length) hiddenTracks.add(index); });
    (Array.isArray(settings.lockedTracks) ? settings.lockedTracks : []).forEach(index => { if (Number.isInteger(index) && index >= 0 && index < trackNames.length) lockedTracks.add(index); });
    measureAspect(); renderEffects(); updateTimeline(); renderAt(0);
    status('Motion project restored locally.');
  }
  async function loadDataImage(data) {
    if (!/^data:image\/(png|jpeg|webp|gif|bmp|avif);base64,/i.test(data)) throw Error('Project contains an unsupported image.');
    const next = new Image(); next.src = data; await next.decode();
    if (next.width * next.height > 40000000) throw Error('Project photo exceeds 40 megapixels.');
    image = next; imageData = data; imageReady();
  }
  async function loadDataAudio(data) {
    if (!/^data:audio\/[^;]+;base64,/i.test(data)) throw Error('Project contains an unsupported audio format.');
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioData = data;
    const blob = await (await fetch(data)).blob(); audioUrl = URL.createObjectURL(blob);
    audio.src = audioUrl; audio.load(); await analyzeAudio();
  }
  function addManualBeat() {
    beatMarkers.push(playhead); beatMarkers.sort((a, b) => a - b);
    $('analysisInfo').textContent = `Manual beat added at ${playhead.toFixed(2)} s · ${beatMarkers.length} markers.`;
    updateTimeline();
  }
  function editClip(action) {
    if (lockedTracks.has(3)) { status('Animations track is locked.'); return; }
    if (action !== 'delete' && !selectedClip) { status('Select an animation clip on the timeline first.'); return; }
    const index = clips.findIndex(clip => clip.id === selectedClip);
    if (index < 0) { status('Select an animation clip on the timeline first.'); return; }
    pushUndo();
    if (action === 'delete') clips.splice(index, 1);
    if (action === 'duplicate') {
      const original = clips[index];
      const span = original.end - original.start;
      clips.push({ ...original, id: `clip-${Date.now()}`, start: Math.min(duration() - span, original.start + span / 2) });
    }
    if (action === 'split') {
      const original = clips[index];
      if (playhead <= original.start || playhead >= original.end) { status('Move the playhead inside the selected clip to split it.'); return; }
      const right = { ...original, id: `clip-${Date.now()}`, start: playhead };
      original.end = playhead; clips.splice(index + 1, 0, right);
    }
    effects = [...new Set(clips.map(clip => clip.effectId))];
    renderEffects(); updateTimeline(); renderAt(playhead);
  }
  function bindDrop() {
    $('motionStage').addEventListener('dragover', e => e.preventDefault());
    $('motionStage').addEventListener('drop', e => {
      e.preventDefault();
      const file = [...e.dataTransfer.files].find(item => item.type.startsWith('image/'));
      if (file) loadImage(file).catch(error => status(error.message));
    });
  }

  document.querySelectorAll('#modeNav [data-mode]').forEach(button => button.addEventListener('click', () => {
    const motion = button.dataset.mode !== 'photo';
    $('photoMode').hidden = motion; $('motionMode').hidden = !motion;
    document.querySelectorAll('#modeNav [data-mode]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    if (motion) renderAt(playhead);
  }));
  $('modeNav').addEventListener('click', e => {
    const button = e.target.closest('[data-mode="music"]');
    if (button) $('motionMode').classList.add('music-focus');
    else $('motionMode').classList.remove('music-focus');
  });
  $('motionPhoto').addEventListener('change', e => {
    if (lockedTracks.has(0)) { status('Original photo track is locked.'); e.target.value = ''; return; }
    loadImage(e.target.files[0]).catch(error => status(error.message));
  });
  $('audioFile').addEventListener('change', e => {
    if (lockedTracks.has(2)) { status('Music track is locked.'); e.target.value = ''; return; }
    loadAudio(e.target.files[0]).catch(error => status(error.message));
  });
  $('photo').addEventListener('change', e => {
    const file = e.target.files[0];
    if (file && !lockedTracks.has(0)) loadImage(file).catch(error => status(`Photo Studio image loaded; Motion Studio could not use it: ${error.message}`));
  });
  $('camera').addEventListener('change', e => {
    const file = e.target.files[0];
    if (file && !lockedTracks.has(0)) loadImage(file).catch(error => status(error.message));
  });
  $('effectSearch').addEventListener('input', () => renderEffects());
  $('motionPlay').addEventListener('click', () => playing ? stopPlayback() : startPlayback());
  $('motionStop').addEventListener('click', () => { stopPlayback(); updatePlayhead(0); });
  $('timelineScrub').addEventListener('input', e => { if (playing) exportStart = performance.now() - Number(e.target.value) * 1000; updatePlayhead(e.target.value); });
  $('duration').addEventListener('change', () => { updateTimeline(); updatePlayhead(Math.min(playhead, duration())); });
  $('aspect').addEventListener('change', () => { measureAspect(); renderAt(playhead); });
  $('artworkMode').addEventListener('change', () => { updateTimeline(); renderAt(playhead); });
  $('intensity').addEventListener('input', () => renderAt(playhead));
  $('reducedFlash').addEventListener('change', () => renderAt(playhead));
  ['visualizer', 'visualizerSize', 'visualizerOpacity', 'visualizerColor', 'captionText', 'captionPosition', 'captionSize',
    'captionColor', 'captionAnimation', 'keyScaleStart', 'keyScaleEnd', 'keyRotationEnd', 'keyOpacityEnd', 'keyEasing']
    .forEach(id => $(id).addEventListener('input', () => renderAt(playhead)));
  $('musicPlay').addEventListener('click', () => {
    if (!audioUrl) return status('Add music first.');
    audio.currentTime = Math.max(trimStart(), audio.currentTime);
    audio.play().then(() => { playing = true; exportStart = performance.now() - playhead * 1000; raf = requestAnimationFrame(animationFrame); }).catch(error => status(error.message));
  });
  $('musicStop').addEventListener('click', () => { audio.pause(); audio.currentTime = trimStart(); stopPlayback(); });
  $('musicRemove').addEventListener('click', () => {
    stopPlayback(); if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = ''; audioData = ''; audio.removeAttribute('src'); audio.load(); audioBuffer = null; analysis = null; beatMarkers = [];
    $('audioInfo').textContent = 'No audio loaded · Local decoding only'; $('analysisInfo').textContent = 'Beat detection is an estimate and varies by recording.';
    waveCtx.clearRect(0, 0, waveform.width, waveform.height); updateTimeline();
  });
  $('analyzeAudio').addEventListener('click', analyzeAudio);
  $('sensitivity').addEventListener('change', () => { if (audioBuffer) { analysis = studio.analyzeBuffer(audioBuffer, $('sensitivity').value); beatMarkers = analysis.markers.slice(); updateTimeline(); } });
  ['volume', 'fadeIn', 'fadeOut', 'muteAudio', 'loopAudio'].forEach(id => $(id).addEventListener('input', applyVolume));
  audio.addEventListener('timeupdate', () => {
    applyVolume();
    if (audioUrl && audio.currentTime >= trimEnd()) {
      if ($('loopAudio').checked) audio.currentTime = trimStart();
      else audio.pause();
    }
  });
  ['trimStart', 'trimEnd'].forEach(id => $(id).addEventListener('change', () => {
    if (trimEnd() <= trimStart() && audio.duration) {
      $('trimEnd').value = Math.min(audio.duration, trimStart() + .1).toFixed(2);
    }
    updateTimeline(); applyVolume();
  }));
  $('markBeat').addEventListener('click', addManualBeat);
  $('splitClip').addEventListener('click', () => editClip('split'));
  $('duplicateClip').addEventListener('click', () => editClip('duplicate'));
  $('deleteClip').addEventListener('click', () => editClip('delete'));
  $('undoTimeline').addEventListener('click', () => restoreHistory(undoStack, redoStack));
  $('redoTimeline').addEventListener('click', () => restoreHistory(redoStack, undoStack));
  $('autoReel').addEventListener('click', autoReel);
  $('exportVideo').addEventListener('click', exportVideo);
  $('cancelExport').addEventListener('click', cancelExport);
  $('saveMotion').addEventListener('click', saveProject);
  $('openMotion').addEventListener('change', e => openProject(e.target.files[0]).catch(error => status(error.message)));
  $('clearMotion').addEventListener('click', () => {
    stopPlayback(); cancelExport();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    image = null; imageData = ''; audioData = ''; audioUrl = ''; audioBuffer = null; analysis = null;
    audio.removeAttribute('src'); audio.load(); effects = []; clips = []; beatMarkers = []; selectedClip = null; playhead = 0;
    hiddenTracks.clear(); lockedTracks.clear();
    $('motionPhoto').value = ''; $('audioFile').value = ''; $('motionEmpty').hidden = false;
    $('audioInfo').textContent = 'No audio loaded · Local decoding only'; waveCtx.clearRect(0, 0, waveform.width, waveform.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height); renderEffects(); updateTimeline(); status('Motion project cleared; temporary media URLs released.');
  });
  $('previewFullscreen').addEventListener('click', () => {
    const element = $('motionStage');
    if (document.fullscreenElement) document.exitFullscreen().catch(error => status(error.message));
    else element.requestFullscreen?.().catch(error => status(error.message));
  });
  $('timelineZoom').addEventListener('input', () => updateTimeline());
  bindDrop();
  renderEffects();
  updateTimeline();
  renderAt(0);
  const exportMime = supportedMime();
  $('exportEstimate').textContent = exportMime ? `Video export ready · ${exportMime.split(';')[0]} detected · local browser encoder` : 'Video export unavailable · No supported local encoder detected.';
  window.addEventListener('pagehide', () => {
    stopPlayback();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    if (audioContext) audioContext.close().catch(() => {});
  });
})();
