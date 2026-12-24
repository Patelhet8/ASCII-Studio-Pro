'use strict';
(function (root) {
  const effects = [
    ['Cinematic slow zoom', 'cinematic'], ['Smooth zoom out', 'cinematic'], ['Ken Burns effect', 'cinematic'],
    ['2.5D parallax motion', 'cinematic'], ['Slow-motion camera drift', 'cinematic'], ['Cinematic camera shake', 'cinematic'],
    ['Smooth rotation', 'cinematic'], ['Floating photo', 'cinematic'], ['Dramatic light sweep', 'cinematic'],
    ['Cinematic fade reveal', 'cinematic'], ['Matrix digital rain', 'ascii'], ['Character-by-character reveal', 'ascii'],
    ['ASCII particle explosion', 'ascii'], ['ASCII particle reconstruction', 'ascii'], ['Character scrambling', 'ascii'],
    ['Digital scanning', 'ascii'], ['Photo-to-ASCII transformation', 'ascii'], ['ASCII-to-photo transformation', 'ascii'],
    ['Character wave animation', 'ascii'], ['ASCII typing animation', 'ascii'], ['RGB glitch', 'future'],
    ['Cyberpunk neon pulse', 'future'], ['Holographic scan', 'future'], ['Digital distortion', 'future'],
    ['Electric energy particles', 'future'], ['Neon outline animation', 'future'], ['Simulated 3D depth', 'future'],
    ['Digital portal transition', 'future'], ['Pixel disintegration', 'future'], ['Cybernetic HUD animation', 'future'],
    ['Beat-synchronized zoom', 'social'], ['Bass-reactive shake', 'social'], ['Velocity-style motion', 'social'],
    ['Aesthetic floating particles', 'social'], ['Black-and-white transition', 'social'], ['Flash transition', 'social'],
    ['Film grain animation', 'social'], ['Heartbeat pulse', 'social'], ['Smooth blur transition', 'social'],
    ['Music-reactive character animation', 'social']
  ].map((item, index) => ({ id: 'effect-' + index, name: item[0], group: item[1], index }));
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const escapeText = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function analyzeBuffer(buffer, sensitivity) {
    const channel = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const frameSize = 2048;
    const hop = Math.max(frameSize, Math.floor(sampleRate * 0.1 / frameSize) * frameSize);
    const frames = [];
    const goertzel = (start, size, frequency) => {
      const omega = 2 * Math.PI * frequency / sampleRate, coeff = 2 * Math.cos(omega);
      let q0 = 0, q1 = 0, q2 = 0;
      for (let i = 0; i < size; i++) { q0 = coeff * q1 - q2 + channel[start + i]; q2 = q1; q1 = q0; }
      return Math.max(0, (q1 * q1 + q2 * q2 - coeff * q1 * q2) / size);
    };
    for (let start = 0; start + frameSize < channel.length; start += hop) {
      let square = 0;
      for (let i = 0; i < frameSize; i++) square += channel[start + i] * channel[start + i];
      const time = start / sampleRate;
      frames.push({
        time,
        amplitude: Math.sqrt(square / frameSize),
        bass: goertzel(start, frameSize, 90),
        mid: goertzel(start, frameSize, 900),
        treble: goertzel(start, frameSize, Math.min(6000, sampleRate * 0.42))
      });
    }
    const maxBass = Math.max(1e-9, ...frames.map(frame => frame.bass));
    const maxMid = Math.max(1e-9, ...frames.map(frame => frame.mid));
    const maxTreble = Math.max(1e-9, ...frames.map(frame => frame.treble));
    const bands = frames.map(frame => ({
      ...frame,
      bass: Math.sqrt(frame.bass / maxBass),
      mid: Math.sqrt(frame.mid / maxMid),
      treble: Math.sqrt(frame.treble / maxTreble)
    }));
    const flux = bands.map((frame, i) => Math.max(0, frame.bass - (bands[i - 1]?.bass || 0)));
    const sortedFlux = [...flux].sort((a, b) => a - b);
    const median = sortedFlux[Math.floor(sortedFlux.length * 0.5)] || 0;
    const factor = clamp(Number(sensitivity) || 100, 10, 200) / 100;
    const markers = [];
    const minGap = 0.24;
    for (let i = 2; i < flux.length - 2; i++) {
      const threshold = Math.max(0.075, median * 1.8) / factor;
      if (flux[i] > threshold && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] &&
          (!markers.length || bands[i].time - markers[markers.length - 1] >= minGap)) markers.push(bands[i].time);
    }
    const intervals = markers.slice(1).map((time, i) => time - markers[i]).filter(delta => delta >= 0.28 && delta <= 1.5).sort((a, b) => a - b);
    let bpm = intervals.length ? Math.round(60 / intervals[Math.floor(intervals.length / 2)]) : null;
    if (bpm && bpm < 75) bpm *= 2;
    if (bpm && bpm > 170) bpm = Math.round(bpm / 2);
    return { bpm, markers, frames: bands, duration: buffer.duration };
  }

  function drawAscii(ctx, image, time, amount, width, height, palette) {
    const cols = 70, rows = Math.max(1, Math.round(cols * height / width * 0.52));
    const sample = document.createElement('canvas');
    sample.width = cols; sample.height = rows;
    const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
    sampleCtx.drawImage(image, 0, 0, cols, rows);
    const pixels = sampleCtx.getImageData(0, 0, cols, rows).data;
    const ramp = ' .:-=+*#%@';
    ctx.save();
    ctx.globalAlpha = clamp(amount, 0, 1);
    ctx.font = `${Math.max(7, width / cols * 1.35)}px monospace`;
    ctx.textBaseline = 'top';
    const cellW = width / cols, cellH = height / rows;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4;
      const luminance = (pixels[i] * .2126 + pixels[i + 1] * .7152 + pixels[i + 2] * .0722) / 255;
      const wave = Math.sin(x * .42 - time * 4 + y * .16) * 0.05;
      const ch = ramp[Math.round(clamp(luminance + wave, 0, 1) * (ramp.length - 1))];
      ctx.fillStyle = `rgb(${pixels[i]},${pixels[i + 1]},${pixels[i + 2]})`;
      ctx.fillText(ch, x * cellW, y * cellH);
    }
    ctx.restore();
  }

  function render(ctx, image, options) {
    const { time, duration, selected, intensity = 0.55, mode = 'original', audio = {}, reducedFlash = true,
      keyframes = {}, visualizer = 'off', visualizerSize = 50, visualizerOpacity = 80, visualizerColor = '#53e5f4',
      caption = '', captionPosition = 'bottom', captionSize = 38, captionColor = '#ffffff', captionAnimation = 'none',
      baseVisible = true } = options;
    const width = ctx.canvas.width, height = ctx.canvas.height, phase = time * Math.PI * 2 / Math.max(duration, 1);
    const ids = (selected || []).map(id => Number(String(id).replace('effect-', ''))).filter(Number.isFinite);
    const scale = clamp(intensity, 0, 1);
    const active = (index) => ids.includes(index);
    const progress = clamp(time / Math.max(duration, 1), 0, 1);
    const easing = keyframes.easing || 'linear';
    const eased = easing === 'ease-in' ? progress * progress :
      easing === 'ease-out' ? 1 - Math.pow(1 - progress, 2) :
      easing === 'ease-in-out' ? progress < .5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2 : progress;
    const scaleStart = Number(keyframes.scaleStart) || 100, scaleEnd = Number(keyframes.scaleEnd) || 100;
    const keyScale = (scaleStart + (scaleEnd - scaleStart) * eased) / 100;
    const keyRotation = (Number(keyframes.rotationEnd) || 0) * eased * Math.PI / 180;
    const keyOpacity = 1 + (clamp(keyframes.opacityEnd === undefined ? 100 : Number(keyframes.opacityEnd), 0, 100) / 100 - 1) * eased;
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, width, height);

    let zoom = 1, rotation = 0, dx = 0, dy = 0, blur = 0, gray = 0;
    if (active(0)) zoom += .2 * time / Math.max(duration, 1) * scale;
    if (active(1)) zoom += .2 * (1 - time / Math.max(duration, 1)) * scale;
    if (active(2)) { zoom += .12 * time / Math.max(duration, 1) * scale; dx = Math.sin(phase) * width * .035; dy = Math.cos(phase) * height * .025; }
    if (active(3)) { dx += Math.sin(phase * 1.3) * width * .035; dy += Math.cos(phase) * height * .04; }
    if (active(4)) { dx += Math.sin(time * .35) * width * .055; dy += Math.sin(time * .23) * height * .035; }
    if (active(5) || active(31)) { const beat = Math.max(audio.bass || 0, audio.amplitude || 0); const jitter = active(5) ? Math.sin(time * 37) : Math.sin(time * 48); dx += jitter * width * .012 * beat * scale; dy += Math.cos(time * 41) * height * .009 * beat * scale; }
    if (active(6)) rotation += Math.sin(phase) * .06 * scale;
    if (active(7)) { dy += Math.sin(time * 1.7) * height * .025; rotation += Math.sin(time * 1.5) * .012; }
    if (active(26)) { zoom += .06 * Math.sin(phase) * scale; dx += Math.sin(phase * 2) * width * .018; }
    if (active(30) && (audio.bass || 0) > .35) zoom += (audio.bass || 0) * .18 * scale;
    if (active(32)) { zoom += .1 * Math.sin(time * 3) * scale; dx += Math.sin(time * 5) * 8; }
    if (active(37)) zoom += (1 + Math.sin(time * 5) * .035 + (audio.bass || 0) * .06) * scale;
    if (active(38)) blur = 2 + Math.abs(Math.sin(time * 2)) * 5;
    if (active(34)) gray = clamp(time / Math.max(duration, 1), 0, 1);
    zoom *= keyScale;
    rotation += keyRotation;
    const filters = [];
    if (gray > 0) filters.push(`grayscale(${gray})`);
    if (active(21)) filters.push(`saturate(${1.3 + Math.sin(time * 4) * .5})`);
    if (active(38)) filters.push(`blur(${blur}px)`);
    if (active(20)) filters.push(`contrast(${1.3 + Math.sin(time * 17) * .2})`);
    ctx.filter = filters.join(' ') || 'none';
    ctx.translate(width / 2 + dx, height / 2 + dy);
    ctx.rotate(rotation);
    ctx.scale(zoom, zoom);
    ctx.globalAlpha = keyOpacity;
    if (mode === 'ascii' || !baseVisible) {
      ctx.fillStyle = '#05070a'; ctx.fillRect(-width / 2, -height / 2, width, height);
    } else {
      const ratio = Math.max(width / image.width, height / image.height);
      const iw = image.width * ratio, ih = image.height * ratio;
      ctx.drawImage(image, -iw / 2, -ih / 2, iw, ih);
    }
    ctx.restore();

    if (mode === 'ascii' || mode === 'hybrid' || active(16) || active(17) || active(11) || active(19) || active(39))
      drawAscii(ctx, image, time, mode === 'hybrid' ? .55 : (mode === 'ascii' ? 1 : .7), width, height);

    const beat = Math.max(audio.bass || 0, audio.mid || 0, audio.treble || 0);
    if (active(8)) {
      const x = ((time / Math.max(duration, 1)) * 1.6 - .3) * width;
      const gradient = ctx.createLinearGradient(x - width * .25, 0, x + width * .25, height);
      gradient.addColorStop(0, 'rgba(100,220,255,0)'); gradient.addColorStop(.5, 'rgba(255,235,180,.3)'); gradient.addColorStop(1, 'rgba(100,220,255,0)');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
    }
    if (active(9)) { ctx.fillStyle = `rgba(0,0,0,${clamp(1 - time / 1.5, 0, .9)})`; ctx.fillRect(0, 0, width, height); }
    if (active(10) || active(24) || active(33) || active(28)) {
      const count = active(10) ? 75 : 40;
      for (let i = 0; i < count; i++) {
        const x = (i * 97.3 + Math.sin(i * 3 + time) * 30) % width;
        let y = (i * 157 + time * (active(10) ? 230 : 35) * (1 + i % 4)) % height;
        if (active(28)) y = (i * 119 + time * 200) % height;
        ctx.fillStyle = active(10) ? '#39ff70' : active(24) ? '#4deaff' : active(28) ? '#ff668c' : '#d6f4ff';
        ctx.globalAlpha = .25 + (i % 5) / 10; ctx.fillRect(x, y, active(10) ? 2 : 3, active(10) ? 13 : 3);
      }
      ctx.globalAlpha = 1;
    }
    if (active(12) || active(13) || active(14) || active(15) || active(18) || active(19) || active(39)) {
      const scanY = (time * 170) % height;
      if (active(15) || active(18)) { ctx.fillStyle = 'rgba(40,230,255,.5)'; ctx.fillRect(0, scanY, width, 2); }
      if (active(14) || active(18)) {
        ctx.fillStyle = active(14) ? 'rgba(255,50,185,.16)' : 'rgba(80,255,220,.12)';
        for (let y = 0; y < height; y += 7) ctx.fillRect(0, y + Math.sin(y * .05 + time * 5) * 5, width, 1);
      }
      if (active(12) || active(13)) {
        ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(0, 0, width, height);
        if (active(12)) {
          const progress = (time % 1.8) / 1.8;
          for (let i = 0; i < 48; i++) {
            const angle = i * 2.399, distance = progress * width * (.35 + (i % 7) * .09);
            ctx.fillStyle = i % 3 ? '#ffb04d' : '#fff2b0';
            ctx.fillRect(width / 2 + Math.cos(angle) * distance, height / 2 + Math.sin(angle) * distance, 2 + i % 4, 2 + i % 4);
          }
        } else {
          const progress = 1 - (time % 2) / 2;
          for (let i = 0; i < 48; i++) {
            const targetX = i * 73 % width, targetY = i * 127 % height;
            ctx.fillStyle = '#72faff';
            ctx.fillRect(width / 2 + (targetX - width / 2) * progress, height / 2 + (targetY - height / 2) * progress, 2, 2);
          }
        }
      }
    }
    if (active(20)) {
      const shift = Math.sin(time * 18) * width * .012;
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = .25;
      ctx.drawImage(ctx.canvas, shift, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    if (active(22) || active(29)) {
      ctx.strokeStyle = active(22) ? 'rgba(73,235,255,.65)' : 'rgba(91,255,220,.8)'; ctx.lineWidth = 2;
      const y = (time * 65) % height;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
      if (active(29)) {
        ctx.strokeRect(width * .06, height * .06, width * .88, height * .88);
        for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(width / 2, height / 2, width * (.2 + i * .07), time * .2 + i, time * .2 + i + Math.PI * 1.3); ctx.stroke(); }
      }
    }
    if (active(23) || active(27) || active(28)) {
      ctx.save(); ctx.strokeStyle = active(27) ? 'rgba(80,230,255,.8)' : 'rgba(255,60,190,.55)';
      ctx.lineWidth = 2 + beat * 8;
      const radius = active(27) ? width * (.12 + (time % 2) / 2 * .42) : (time % 3) / 3 * Math.max(width, height);
      ctx.beginPath(); ctx.arc(width / 2, height / 2, active(27) ? radius : width * .42, 0, Math.PI * 2); ctx.stroke();
      if (active(27)) {
        ctx.strokeStyle = 'rgba(195,105,255,.8)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(width / 2, height / 2, radius * .72, radius * 1.08, time * .18, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
    if (active(25) || active(21)) {
      ctx.save(); ctx.shadowColor = '#00eaff'; ctx.shadowBlur = 18 + Math.sin(time * 5) * 12;
      ctx.strokeStyle = 'rgba(65,245,255,.8)'; ctx.lineWidth = 3; ctx.strokeRect(width * .04, height * .04, width * .92, height * .92); ctx.restore();
    }
    if (active(35) && !reducedFlash && Math.sin(time * 22) > .92) { ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillRect(0, 0, width, height); }
    if (active(36)) {
      let seed = Math.floor(time * 24) + 37;
      for (let i = 0; i < 450; i++) { seed = (seed * 16807) % 2147483647; const x = seed / 2147483647 * width; seed = (seed * 16807) % 2147483647; const y = seed / 2147483647 * height; ctx.fillStyle = `rgba(255,255,255,${(seed / 2147483647) * .2})`; ctx.fillRect(x, y, 2, 2); }
    }
    if (active(30) || active(31) || active(37) || active(39)) {
      ctx.save(); ctx.strokeStyle = active(30) ? '#70faff' : active(37) ? '#ff4565' : '#79f5ff';
      ctx.globalAlpha = clamp(.35 + beat * .65, .2, 1); ctx.lineWidth = 4 + beat * 12;
      ctx.beginPath(); ctx.arc(width / 2, height / 2, width * (.43 + beat * .03), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    if (active(34)) { ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(0, 0, width, height); }
    if (active(35) && reducedFlash) { ctx.fillStyle = 'rgba(250,245,220,.16)'; ctx.fillRect(0, 0, width, height); }
    if (active(37)) {
      const pulse = .5 + Math.sin(time * 5) * .5;
      ctx.strokeStyle = `rgba(255,35,65,${.2 + pulse * .65})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, height * .85); ctx.lineTo(width * .25, height * .85); ctx.lineTo(width * .34, height * (.85 - pulse * .3)); ctx.lineTo(width * .4, height * .91); ctx.lineTo(width * .49, height * .85); ctx.lineTo(width, height * .85); ctx.stroke();
    }
    if (active(4) || active(5) || active(31) || active(32) || active(36)) {
      const vignette = ctx.createRadialGradient(width / 2, height / 2, width * .16, width / 2, height / 2, Math.max(width, height) * .68);
      vignette.addColorStop(0, 'rgba(0,0,0,0)'); vignette.addColorStop(1, 'rgba(0,0,0,.45)');
      ctx.fillStyle = vignette; ctx.fillRect(0, 0, width, height);
    }
    if (active(5) || active(36)) {
      ctx.fillStyle = 'rgba(210,235,255,.055)';
      for (let y = 0; y < height; y += 5) ctx.fillRect(0, y, width, 1);
    }
    if (active(16) || active(17)) {
      const progress = clamp(time / Math.max(1, duration), 0, 1);
      const reveal = active(16) ? progress : 1 - progress;
      ctx.fillStyle = `rgba(0,0,0,${reveal * .35})`; ctx.fillRect(0, 0, width * (1 - reveal), height);
    }
    if (active(11)) {
      const reveal = clamp(time / Math.max(1, duration * .45), 0, 1);
      const edge = width * reveal;
      ctx.fillStyle = `rgba(0,0,0,${1 - reveal})`; ctx.fillRect(edge, 0, width - edge, height);
      ctx.fillStyle = '#53f5ff'; ctx.fillRect(edge, 0, Math.max(2, width * .004), height);
    }
    if (active(19)) {
      const count = Math.floor(clamp(time / Math.max(.25, duration * .35), 0, 1) * 26);
      ctx.fillStyle = 'rgba(0,0,0,.62)'; ctx.fillRect(width * .06, height * .83, width * .88, height * .1);
      ctx.fillStyle = '#75ffce'; ctx.font = `${Math.max(12, width * .028)}px monospace`; ctx.textAlign = 'left';
      ctx.fillText('> ASCII_RENDER'.slice(0, count), width * .09, height * .9, width * .8);
      if (Math.sin(time * 10) > 0) ctx.fillRect(width * (.09 + count * .018), height * .855, 3, height * .035);
    }
    if (active(39)) {
      const size = Math.max(11, width * .031), step = Math.max(16, width * .075), glyphs = ' .:-=+*#%@';
      ctx.save(); ctx.font = `${size}px monospace`; ctx.fillStyle = '#83f9ff'; ctx.textAlign = 'center';
      for (let i = 0; i < 11; i++) {
        const x = width * .1 + i * step, level = clamp((audio.bass || 0) * .65 + (audio.treble || 0) * .35, 0, 1);
        const count = 2 + Math.floor((.2 + level * .8) * (3 + Math.abs(Math.sin(time * 4 + i)) * 8));
        for (let row = 0; row < count; row++) {
          const glyph = glyphs[(row + Math.floor(time * 7 + i)) % glyphs.length];
          ctx.fillText(glyph, x, height * .55 + row * size * .9);
        }
      }
      ctx.restore();
    }
    if (caption) {
      const reveal = captionAnimation === 'typing' ? clamp(time / Math.max(.2, duration * .35), 0, 1) :
        captionAnimation === 'beat' ? clamp((audio.amplitude || 0) * 3, 0, 1) : 1;
      const text = caption.slice(0, Math.max(1, Math.ceil(caption.length * reveal)));
      ctx.save();
      ctx.font = `600 ${Math.max(14, Number(captionSize) || 38)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.globalAlpha = captionAnimation === 'beat' ? Math.max(.18, reveal) : 1;
      ctx.fillStyle = captionColor;
      ctx.shadowColor = captionAnimation === 'neon' ? captionColor : 'rgba(0,0,0,.85)';
      ctx.shadowBlur = captionAnimation === 'neon' ? 18 : 5;
      const y = captionPosition === 'top' ? height * .12 : captionPosition === 'center' ? height * .5 : height * .87;
      ctx.fillText(text, width / 2, y, width * .88);
      ctx.restore();
    }
    drawVisualizer(ctx, visualizer, { time, audio, size: visualizerSize, opacity: visualizerOpacity, color: visualizerColor });
    ctx.restore();
  }

  function drawVisualizer(ctx, style, options) {
    if (!style || style === 'off') return;
    const { time, audio, size, opacity, color } = options;
    const width = ctx.canvas.width, height = ctx.canvas.height;
    const levels = [audio.bass || 0, audio.mid || 0, audio.treble || 0];
    const strength = clamp(Number(size) || 50, 10, 100) / 100;
    const alpha = clamp(Number(opacity) || 80, 10, 100) / 100;
    const bars = 48, centerX = width / 2, centerY = height * .76;
    const valueAt = i => clamp(levels[i % 3] * (.5 + .5 * Math.abs(Math.sin(i * .73 + time * (2 + i % 5)))), 0, 1);
    ctx.save(); ctx.globalAlpha = alpha; ctx.lineWidth = Math.max(2, width / 320);
    if (style === 'circular' || style === 'ring') {
      ctx.strokeStyle = color;
      for (let i = 0; i < bars; i++) {
        const angle = i / bars * Math.PI * 2, level = valueAt(i);
        const radius = width * (.14 + strength * .05 + (style === 'ring' ? level * .08 : 0));
        const extent = style === 'ring' ? 3 : width * (.025 + level * .08);
        ctx.beginPath(); ctx.moveTo(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
        ctx.lineTo(centerX + Math.cos(angle) * (radius + extent), centerY + Math.sin(angle) * (radius + extent)); ctx.stroke();
      }
    } else if (style === 'wave' || style === 'minimal' || style === 'hologram' || style === 'cyberpunk') {
      const layers = style === 'hologram' ? 3 : style === 'cyberpunk' ? 2 : 1;
      for (let layer = 0; layer < layers; layer++) {
        ctx.strokeStyle = style === 'minimal' ? '#ffffff' : style === 'hologram' ? ['#65faff', '#c269ff', '#ffffff'][layer] : style === 'cyberpunk' ? ['#ff42b9', '#3af6ff'][layer] : color;
        ctx.globalAlpha = alpha / layers; ctx.beginPath();
        for (let x = 0; x <= width; x += Math.max(2, width / 150)) {
          const value = valueAt(Math.floor(x / width * bars));
          const frequency = style === 'cyberpunk' ? 7 : 3;
          const y = centerY + Math.sin(x / width * Math.PI * frequency + time * 5 + layer) * (height * (.018 + value * .085));
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else if (style === 'heartbeat') {
      ctx.strokeStyle = color; ctx.beginPath();
      const points = [[0,.76],[.35,.76],[.39,.71],[.42,.82],[.46,.58],[.5,.9],[.54,.76],[1,.76]];
      points.forEach(([x,y],i)=>{const px=x*width,py=(y-Math.sin(time*5)*.02*levels[0])*height;if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);});
      ctx.stroke();
    } else if (style === 'particles') {
      for (let i = 0; i < 90; i++) {
        const x = (i * 83 + Math.sin(time * (1 + i % 4) + i) * width * .025 + width) % width;
        const y = (height * .55 + i * 37 + time * (22 + valueAt(i) * 50)) % height;
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 1 + valueAt(i) * 4, 0, Math.PI * 2); ctx.fill();
      }
    } else if (style === 'matrix') {
      ctx.fillStyle = '#39ff5b';
      for (let i = 0; i < 45; i++) {
        const x = i / 45 * width, y = (i * 53 + time * (70 + valueAt(i) * 120)) % height;
        ctx.fillText(['0','1','ア','ツ'][i % 4], x, y);
      }
    } else if (style === 'ascii') {
      const glyphs = ' .:-=+*#%@';
      ctx.font = `${Math.max(9, width / bars * 1.2)}px monospace`; ctx.fillStyle = color;
      for (let i = 0; i < bars; i++) ctx.fillText(glyphs[Math.floor(valueAt(i) * (glyphs.length - 1))], i / bars * width, centerY - valueAt(i) * height * .14);
    } else if (style === 'background') {
      const gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.max(width, height));
      gradient.addColorStop(0, `rgba(40,220,255,${levels[0] * .35})`); gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
    } else if (style === 'border') {
      ctx.strokeStyle = color; ctx.lineWidth = 4 + levels[0] * 18;
      ctx.strokeRect(width * .025, height * .025, width * .95, height * .95);
    } else {
      const rgb = style === 'rgb', gold = style === 'gold';
      for (let i = 0; i < bars; i++) {
        const x = i / bars * width, level = valueAt(i), h = height * (.025 + level * .19);
        const gradient = ctx.createLinearGradient(0, centerY - h, 0, centerY);
        gradient.addColorStop(0, gold ? '#fff0a1' : rgb ? '#ff48bd' : color);
        gradient.addColorStop(.55, gold ? '#d9a83e' : rgb ? '#53f9ff' : '#7b5cff');
        gradient.addColorStop(1, gold ? '#705013' : rgb ? '#4266ff' : color);
        ctx.fillStyle = gradient;
        if (rgb) { ctx.globalAlpha = alpha * .25; ctx.fillRect(x - 2, centerY - h, width / bars * .7, h); ctx.globalAlpha = alpha; }
        ctx.fillRect(x, centerY - h, Math.max(2, width / bars * .7), h);
      }
    }
    ctx.restore();
  }

  root.ASCIIStudioMotion = { effects, analyzeBuffer, render, clamp, escapeText };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ASCIIStudioMotion;
})(typeof self !== 'undefined' ? self : globalThis);
