import { scriptStart } from './title-timing.js';
import { clock } from './audio.js';
import { icon } from './icons.js';

export function setupMonitor(onTime, onError, getTitle) {
  const byId = id => document.getElementById(id);
  const player = byId('player');
  const content = byId('monitor-content');
  const canvas = byId('wave');
  const play = byId('play');
  const pause = byId('pause-audio');
  const rewind = byId('rewind');
  const forward = byId('forward');
  const seek = byId('seek');
  const link = byId('download');
  const exportDialog = byId('audio-export');
  const filename = byId('audio-filename');
  let track;
  let objectUrl;
  let frame;
  let ticks = 0;
  let waveColour;
  function syncTheme() {
    waveColour = getComputedStyle(canvas).getPropertyValue('--waveform').trim();
    draw();
  }
  syncTheme();
  window.addEventListener('studio-theme-change', syncTheme);

  link.onclick = event => {
    event.preventDefault();
    if (!track) return;
    filename.value = '';
    filename.placeholder = link.download;
    exportDialog.showModal();
  };
  byId('cancel-audio-export').onclick = () => exportDialog.close();
  exportDialog.querySelector('form').onsubmit = () => {
    if (!track) return;
    const name = filename.value.trim().replace(/(?:\.wav)+$/i, '').trim();
    const save = document.createElement('a');
    save.href = objectUrl;
    save.download = name ? name + '.wav' : link.download;
    save.click();
  };

  function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const scale = window.devicePixelRatio || 1;
    if (!width || !height) return;
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = waveColour;
    ctx.globalAlpha = .42;
    ctx.fillRect(0, height / 2, width, 0.7);
    ctx.globalAlpha = 1;
    const columns = Math.max(2, Math.floor(width / 3.7));
    const position = track ? player.currentTime / track.duration : 0;
    for (let i = 0; i < columns; i++) {
      const x = i / (columns - 1);
      // An idle trace identifies the monitor before a generated waveform is available.
      const envelope = Math.abs(Math.sin(x * 14 - .3) * Math.cos(x * 7 + .6)) ** .8;
      const idle = (.06 + envelope * .93) * (.22 + .78 * Math.abs(Math.sin(i * 8.37) * Math.cos(i * .19)));
      const peak = track ? Math.sqrt(track.peaks[Math.floor(x * (track.peaks.length - 1))]) : idle;
      const size = Math.max(1.5, peak * height * .95);
      ctx.fillStyle = track && x < position ? '#f7fafc' : waveColour;
      ctx.fillRect(i * width / columns, (height - size) / 2, 2, size);
    }
    if (track) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.min(width - 1, position * width), 2, 1, height - 4);
    }
    const count = width < 420 ? 5 : 9;
    if (ticks !== count) {
      byId('ruler').replaceChildren(...Array.from({ length: count }, (_, i) => {
        const label = document.createElement('span');
        label.textContent = clock(i * (track?.duration ?? 32) / (count - 1));
        return label;
      }));
      ticks = count;
    }
  }

  function update() {
    byId('skip-title').disabled = !(track && player.currentTime < scriptStart(track, getTitle()));
    rewind.disabled = !track || player.currentTime <= 0;
    forward.disabled = !track || player.currentTime >= track.duration;
    byId('elapsed').textContent = clock(player.currentTime);
    seek.value = player.currentTime || 0;
    seek.setAttribute('aria-valuetext', clock(player.currentTime));
    onTime(player.currentTime);
    draw();
  }
  function animate() {
    draw();
    if (!player.paused) frame = requestAnimationFrame(animate);
  }
  function playbackChanged() {
    const playing = !player.paused && !player.ended;
    play.disabled = !track || playing;
    pause.disabled = !track || !playing;
    byId('monitor-state').textContent = track ? (playing ? 'Playing' : 'Ready') : 'Standby';
    cancelAnimationFrame(frame);
    if (playing) animate();
    update();
  }
  const start = () => player.play().catch(() => onError('Playback could not start. Try playing the exported WAV.'));
  play.onclick = start;
  pause.onclick = () => player.pause();
  player.onplay = player.onpause = player.onended = playbackChanged;
  player.ontimeupdate = update;
  function seekTo(seconds) {
    if (!track) return;
    player.currentTime = Math.max(0, Math.min(track.duration, seconds));
    update();
  }
  seek.oninput = () => seekTo(Number(seek.value));
  byId('skip-title').onclick = () => seekTo(scriptStart(track, getTitle()));
  rewind.onclick = () => seekTo(player.currentTime - 5);
  forward.onclick = () => seekTo(player.currentTime + 5);
  byId('mute').onclick = () => {
    player.muted = !player.muted;
    byId('mute').innerHTML = icon(player.muted ? 'muted' : 'volume');
    byId('mute').setAttribute('aria-label', player.muted ? 'Unmute audio' : 'Mute audio');
    byId('mute').setAttribute('aria-pressed', String(player.muted));
  };
  new ResizeObserver(draw).observe(canvas);
  return {
    setLoading(label) {
      const busy = Boolean(label);
      if (busy) player.pause();
      content.inert = busy;
      content.setAttribute('aria-busy', String(busy));
      byId('loading-label').textContent = label;
      byId('generation-count').textContent = '';
      byId('monitor-loading').hidden = !busy;
    },
    autoplay() {
      const url = objectUrl;
      player.play().catch(error => {
        if (error.name !== 'AbortError' && url === objectUrl && !content.inert) {
          onError('Voiceover ready. Select Play audio to listen.');
        }
      });
    },
    load(result, name) {
      if (exportDialog.open) exportDialog.close();
      player.pause();
      track = result;
      const previous = objectUrl;
      objectUrl = URL.createObjectURL(result.blob);
      player.src = objectUrl;
      link.href = objectUrl;
      link.download = name + '.wav';
      link.removeAttribute('aria-disabled');
      if (previous) URL.revokeObjectURL(previous);
      byId('track-name').textContent = link.download;
      byId('duration').textContent = clock(result.duration);
      seek.disabled = byId('mute').disabled = false;
      seek.max = result.duration;
      ticks = 0;
      playbackChanged();
    },
    clear() {
      if (exportDialog.open) exportDialog.close();
      player.pause();
      track = undefined;
      player.removeAttribute('src');
      player.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
      byId('track-name').textContent = 'No audio loaded';
      byId('duration').textContent = '00:00';
      seek.disabled = byId('mute').disabled = true;
      ticks = 0;
      playbackChanged();
    },
    audition(seconds) {
      if (content.inert) return;
      player.currentTime = seconds;
      start();
    }
  };
}
