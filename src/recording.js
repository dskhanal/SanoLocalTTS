import { setupRecordingCuts } from './recording-cuts.js';
import { spaceControls } from './space-controls.js';
import { decodeMono, wavBlob, waveform, clock } from './audio.js';
import { expressionControls } from './expression.js';
import { icon } from './icons.js';

export function setupRecorder({ publish, onNewTake, lockCapture, review, onBusy }) {
  const $ = id => document.getElementById(id);
  const button = $('record-button');
  const recognize = $('recognize');
  const transcriptEditor = $('record-cuts');
  let phase = 'idle';
  let lastTake;
  let captureId = 0;
  let stream;
  let recorder;
  let timer;
  let worker;
  let recognitionId = 0;
  let originalTake;
  let effectWorker;
  let appliedStyle = 'Neutral';
  const effects = spaceControls($('record-space').querySelector('.space-controls'), ' for recording');
  let editedActive = false;
  function publishSource() {
    editedActive = false;
    publish(lastTake);
  }
  const cuts = setupRecordingCuts(edited => {
    editedActive = true;
    publish(edited);
    review();
  });
  const dryEffects = effects.settings();
  let appliedEffects = dryEffects;
  $('record-space').onchange = updateExpression;
  const expression = expressionControls($('record-expression'), updateExpression);

  function styleKey() {
    const { emotion, intensity } = expression.settings();
    return emotion === 'Neutral' || intensity === 0 ? 'Neutral' : emotion + '-' + intensity;
  }
  function updateExpression() {
    $('take-expression').hidden = !lastTake;
    $('record-expression').disabled = phase !== 'idle';
    $('record-space').disabled = phase !== 'idle';
    const controlsMatch = Object.entries(effects.settings()).every(([key, value]) => value === appliedEffects[key]);
    $('apply-expression').disabled = phase !== 'idle' || (styleKey() === appliedStyle && controlsMatch);
  }
  $('apply-expression').onclick = () => {
    if (!originalTake || phase !== 'idle') return;
    const key = styleKey();
    const { emotion, intensity } = expression.settings();
    const mix = effects.settings();
    const hasEffects = mix.echo || mix.reverb || mix.saturation !== 'off' || mix.pauseNoise !== 'off' || mix.filter !== 'off';
    const original = key === 'Neutral' && !hasEffects;
    function commit(audio, name) {
      lastTake = { ...lastTake, ...audio, name };
      appliedStyle = key;
      appliedEffects = mix;
      publishSource();
      state('idle');
      message(original ? 'Original recording restored.' : 'Audio effects applied. Play or export the adjusted recording.');
    }
    if (original) {
      commit({ blob: originalTake.blob, peaks: originalTake.peaks }, originalTake.name);
      return;
    }
    state('processing');
    message('Applying audio effects to the original recording…');
    function finish() {
      effectWorker?.terminate();
      effectWorker = undefined;
    }
    function failed(reason) {
      finish();
      state('idle');
      message('Could not apply expression. ' + reason, true);
    }
    try {
      effectWorker = new Worker(new URL('./record-expression.js', import.meta.url), { type: 'module' });
      effectWorker.onerror = event => failed(event.message || 'Audio processing failed.');
      effectWorker.onmessage = ({ data }) => {
        if (data.error) return failed(data.error);
        finish();
        commit(data, originalTake.name + '-' + (hasEffects ? 'effects' : key.toLowerCase()));
      };
      effectWorker.postMessage({ blob: originalTake.blob, emotion, intensity, ...mix });
    } catch (error) { failed(error.message); }
  };


  function message(text, error = false) {
    $('record-status').textContent = text;
    $('record-status').classList.toggle('error', error);
  }
  const prompt = $('prompt-script');
  const speed = $('prompt-speed');
  const workspace = $('prompt-workspace');
  const fullButton = $('prompt-fullscreen');
  let fontSize = 18;
  try { fontSize = Number(localStorage.getItem('sano-local-tts.prompt-size')) || 18; } catch {}
  function setSize(value) {
    fontSize = Math.max(12, Math.min(72, value));
    prompt.style.fontSize = fontSize + 'px';
    $('prompt-size-value').value = fontSize + ' px';
    $('prompt-smaller').disabled = fontSize <= 12;
    $('prompt-larger').disabled = fontSize >= 72;
  }
  for (const [id, delta] of [['prompt-smaller', -2], ['prompt-larger', 2]]) {
    $(id).onclick = () => {
      setSize(fontSize + delta);
      try { localStorage.setItem('sano-local-tts.prompt-size', String(fontSize)); } catch {}
    };
  }
  setSize(fontSize);
  function updateFullScreen() {
    const active = document.fullscreenElement === workspace || workspace.classList.contains('prompt-overlay');
    fullButton.textContent = active ? 'Exit full screen' : 'Full screen';
    fullButton.setAttribute('aria-pressed', String(active));
  }
  fullButton.onclick = async () => {
    if (document.fullscreenElement === workspace) await document.exitFullscreen();
    else if (workspace.classList.contains('prompt-overlay')) workspace.classList.remove('prompt-overlay');
    else {
      try { await workspace.requestFullscreen(); }
      catch { workspace.classList.add('prompt-overlay'); }
    }
    updateFullScreen();
  };
  document.addEventListener('fullscreenchange', updateFullScreen);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && workspace.classList.contains('prompt-overlay')) {
      workspace.classList.remove('prompt-overlay');
      updateFullScreen();
      fullButton.focus();
    }
  });
  let scrollFrame;
  function syncPromptScroll() {
    cancelAnimationFrame(scrollFrame);
    if (phase !== 'recording' || !$('prompt-auto').checked || !$('teleprompter').open || $('teleprompter').hidden) return;
    let lastTime = performance.now(), remainder = 0;
    function advance(now) {
      const distance = remainder + Math.min(now - lastTime, 100) * speed.valueAsNumber / 1000;
      lastTime = now;
      const pixels = Math.floor(distance);
      remainder = distance - pixels;
      if (pixels) prompt.scrollTop += pixels;
      scrollFrame = requestAnimationFrame(advance);
    }
    scrollFrame = requestAnimationFrame(advance);
  }
  $('prompt-auto').onchange = syncPromptScroll;
  $('teleprompter').ontoggle = syncPromptScroll;
  speed.oninput = () => { $('prompt-speed-value').value = speed.value + ' px/s'; };

  function state(next) {
    phase = next;
    if (next === 'recording' && $('prompt-auto').checked && prompt.scrollTop > 0 &&
        prompt.scrollTop + prompt.clientHeight >= prompt.scrollHeight - 1) prompt.scrollTop = 0;
    syncPromptScroll();
    $('cut-loading').hidden = next !== 'finding-timings';
    cuts.show(lastTake, next !== 'idle');
    onBusy(next !== 'idle');
    updateExpression();
    const recording = next === 'recording';
    const requesting = next === 'requesting';
    const transcribing = next === 'transcribing' || next === 'finding-timings';
    const busy = next !== 'idle';
    button.disabled = busy && !recording && !requesting;
    button.innerHTML = icon(recording ? 'stop' : 'mic') + (recording ? 'Stop recording' : requesting ? 'Cancel request' : 'Start recording');
    button.classList.toggle('recording', recording);
    $('open-audio').disabled = busy;
    recognize.hidden = !lastTake || (busy && !transcribing);
    if (transcribing) recognize.textContent = 'Cancel transcription';
    else recognize.textContent = (lastTake?.cues.length || lastTake?.captionsChecked) ? 'Edit audio' : 'Generate caption';
    $('view-transcript').hidden = busy || !lastTake?.cues.length;
    lockCapture(recording || requesting);
  }
  function releaseMicrophone() {
    clearInterval(timer);
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = undefined;
  }
  function cancelTranscription() {
    recognitionId++;
    worker?.terminate();
    worker = undefined;
    state('idle');
    message('Transcription cancelled. The WAV is available in the audio monitor.');
  }
  async function transcribe(wordTiming = false) {
    const id = ++recognitionId;
    state(wordTiming ? 'finding-timings' : 'transcribing');
    message(wordTiming ? 'Finding word and sound timings…' : 'Preparing audio for Whisper…');
    try {
      const context = new OfflineAudioContext(1, 1, 16000);
      // The exported WAV is mono. Decoding at Whisper's rate also resamples it.
      const decoded = await context.decodeAudioData(await originalTake.blob.arrayBuffer());
      if (id !== recognitionId) return;
      const samples = decoded.getChannelData(0).slice();
      worker ??= new Worker(new URL('./whisper.js', import.meta.url), { type: 'module' });
      worker.onerror = event => failed(event.message || 'Whisper could not start.');
      worker.onmessage = ({ data }) => {
        if (id !== recognitionId) return;
        if (data.type === 'status') return message(data.message);
        if (data.type === 'error') return failed(data.message);
        if (wordTiming) {
          lastTake.wordCuts = data.cues;
          lastTake.soundScan = data.soundScan === false ? false : 2;
          state('idle');
          if (data.cues.length && transcriptEditor.open && document.activeElement === transcriptEditor.querySelector('summary')) {
            $('cut-script').focus();
          }
          message(data.warning || (data.cues.length ? 'Word and sound timings ready. Edit the script to choose your cuts.' : 'No words or audible sounds detected.'));
          return;
        }
        lastTake.captionsChecked = true;
        lastTake.cues = data.cues;
        publishSource();
        state('idle');
        message(data.cues.length ? 'WAV and captions are ready. Review the transcript before exporting.' : 'No speech was recognised. The WAV is available to export.');
      };
      worker.postMessage({ samples, wordTiming, previous: wordTiming ? lastTake.wordCuts : undefined }, [samples.buffer]);
    } catch (error) {
      if (id === recognitionId) failed(error.message);
    }
    function failed(reason) {
      worker?.terminate();
      worker = undefined;
      state('idle');
      message('Transcription failed. The WAV is available to export. ' + reason, true);
    }
  }

  async function acceptAudio(blob, name) {
    state('decoding');
    message('Preparing the WAV file…');
    try {
      const rate = 48000;
      const mono = await decodeMono(blob, rate);
      lastTake = {
        name, duration: mono.length / rate, peaks: waveform([mono], mono.length),
        blob: wavBlob([mono], rate, mono.length), cues: []
      };
      transcriptEditor.hidden = true;
      transcriptEditor.open = false;
      originalTake = lastTake;
      appliedStyle = 'Neutral';
      appliedEffects = dryEffects;
      effects.restore(appliedEffects);
      expression.reset();
      $('record-time').textContent = clock(lastTake.duration);
      publishSource();
      onNewTake();
      await transcribe();
    } catch (error) {
      state('idle');
      message('Could not read the audio. ' + error.message, true);
    }
  }

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {
      message('Microphone recording requires an HTTPS or localhost browser with recording support. You can also open an audio file.', true);
      return;
    }
    const id = ++captureId;
    state('requesting');
    message('Waiting for microphone permission…');
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (id !== captureId) {
        input.getTracks().forEach(track => track.stop());
        return;
      }
      stream = input;
      const session = new MediaRecorder(input);
      recorder = session;
      const chunks = [];
      session.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      session.onerror = () => {
        captureId++;
        releaseMicrophone();
        state('idle');
        message('Recording was interrupted. Check your microphone and try again.', true);
      };
      session.onstop = () => {
        if (id !== captureId) return;
        releaseMicrophone();
        const name = 'open-local-recording-' + new Date().toISOString().replace(/[:.]/g, '-');
        void acceptAudio(new Blob(chunks, { type: session.mimeType }), name);
      };
      const device = input.getAudioTracks()[0];
      device.onended = () => { if (session.state === 'recording') session.stop(); };
      session.start(1000);
      const started = performance.now();
      $('record-time').textContent = '00:00';
      timer = setInterval(() => { $('record-time').textContent = clock((performance.now() - started) / 1000); }, 250);
      state('recording');
      message('Microphone on. Stop recording to prepare the WAV and captions.');
    } catch (error) {
      if (id !== captureId) return;
      releaseMicrophone();
      state('idle');
      const reason = error.name === 'NotAllowedError' ? 'Microphone access was denied. Allow it in your browser or open an audio file.' : 'Could not start the microphone. ' + error.message;
      message(reason, true);
    }
  }

  button.onclick = () => {
    if (phase === 'requesting') {
      captureId++;
      state('idle');
      return message('Microphone request cancelled.');
    }
    if (phase === 'recording') {
      state('stopping');
      recorder.stop();
      releaseMicrophone();
      return;
    }
    if (phase === 'idle') void start();
  };
  $('open-audio').onclick = () => $('record-file').click();
  $('record-file').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file && phase === 'idle') void acceptAudio(file, file.name.replace(/\.[^.]+$/, '') || 'recording');
  };
  recognize.onclick = () => {
    if (phase === 'transcribing' || phase === 'finding-timings') return cancelTranscription();
    if (phase !== 'idle' || !lastTake) return;
    if (!lastTake.cues.length && !lastTake.captionsChecked) return transcribe();
    openTranscriptEditor();
  };
  function openTranscriptEditor() {
    if (phase !== 'idle' || !lastTake) return;
    transcriptEditor.hidden = false;
    transcriptEditor.open = true;
    if (Array.isArray(lastTake.wordCuts) && lastTake.soundScan) {
      if (lastTake.wordCuts.length) $('cut-script').focus();
      else message('No words or audible sounds detected.');
      return;
    }
    transcriptEditor.querySelector('summary').focus();
    void transcribe(true);
  }
  $('view-transcript').onclick = review;
  window.addEventListener('pagehide', () => {
    effectWorker?.terminate();
    effectWorker = undefined;
    captureId++;
    if (recorder?.state === 'recording') recorder.stop();
    releaseMicrophone();
    recognitionId++;
    worker?.terminate();
    worker = undefined;
    state('idle');
  });

  return {
    stopSample: cuts.stopSample,
    openTranscriptEditor,
    snapshot() {
      return { editSource: editedActive ? lastTake : null, original: originalTake ?? null, appliedStyle, appliedEffects, expression: { ...expression.settings(), ...effects.settings() } };
    },
    restore(take, saved) {
      transcriptEditor.hidden = true;
      transcriptEditor.open = false;
      editedActive = Boolean(saved.editSource);
      lastTake = saved.editSource ?? take;
      originalTake = saved.original;
      appliedStyle = saved.appliedStyle;
      effects.restore(saved.appliedEffects ?? dryEffects);
      appliedEffects = effects.settings();
      effects.restore(saved.expression);
      expression.restore(saved.expression);
      $('record-time').textContent = clock(take?.duration ?? 0);
      state('idle');
      message(take ? 'Recording available in the audio monitor.' : 'Microphone off.');
    }
  };
}
