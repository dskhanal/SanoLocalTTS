import { spaceControls } from './space-controls.js';
import { decodeMono, wavBlob } from './audio.js';
import { defaultSoundMix, soundLoader, soundSamples } from './sound-samples.js';

export function setupSounds({ editor, removeMarkers, onChange, onBusy }) {
  const $ = id => document.getElementById(id);
  const choice = $('sound-choice');
  const player = $('sound-player');
  const message = $('sound-message');
  const effects = spaceControls($('sound-mix').querySelector('.space-controls'), ' for clip');
  let uploads = {}, mixes = {}, previewUrl, previewRevision = 0;
  function drawChoices(selected = 'intro') {
    const names = new Set([...Object.keys(soundSamples), ...Object.keys(uploads)]);
    choice.replaceChildren(...Array.from(names, name => new Option('[' + name + ']', name)), new Option('Add a new cue…', ''));
    choice.value = names.has(selected) ? selected : 'intro';
  }
  drawChoices();

  function stop() {
    previewRevision++;
    player.pause();
    player.removeAttribute('src');
    player.load();
    player.hidden = true;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
  }
  function refresh() {
    stop();
    message.textContent = '';
    const adding = !choice.value;
    $('sound-mix').hidden = adding;
    $('listen-sound').disabled = $('insert-sound').disabled = adding;
    $('remove-sound').hidden = !Object.hasOwn(uploads, choice.value) || Object.hasOwn(soundSamples, choice.value);
    $('reset-sound').hidden = !Object.hasOwn(soundSamples, choice.value) || !uploads[choice.value];
    if (adding) {
      $('sound-info').textContent = 'Upload a clip to create a cue named after the file.';
      return;
    }
    const clip = uploads[choice.value];
    const mix = mixes[choice.value] ?? defaultSoundMix;
    effects.restore(mix);
    $('sound-volume').value = mix.volume;
    $('sound-volume-out').value = mix.volume + '%';
    $('sound-fade-in').checked = mix.fadeIn;
    $('sound-fade-out').checked = mix.fadeOut;
    const duration = clip?.duration ?? soundSamples[choice.value].duration;
    $('sound-info').textContent = (clip?.name ?? 'Built-in sample') + ' · ' + Number(duration.toFixed(2)) + ' s';
  }
  choice.onchange = refresh;
  $('sound-mix').oninput = () => {
    stop();
    const volume = Number($('sound-volume').value);
    $('sound-volume-out').value = volume + '%';
    mixes = { ...mixes, [choice.value]: { volume, ...effects.settings(), fadeIn: $('sound-fade-in').checked, fadeOut: $('sound-fade-out').checked } };
  };
  $('listen-sound').onclick = async () => {
    stop();
    const revision = previewRevision;
    message.textContent = '';
    try {
      const samples = await soundLoader(uploads, mixes)(choice.value);
      if (revision !== previewRevision) return;
      previewUrl = URL.createObjectURL(wavBlob([samples], 24000, samples.length));
      player.src = previewUrl;
      player.hidden = false;
      await player.play();
    } catch (error) {
      if (revision === previewRevision) message.textContent = player.hidden ? error.message : 'Press play to hear the clip.';
    }
  };
  $('insert-sound').onclick = () => {
    const input = editor();
    if (!input) return;
    let marker = '[' + choice.value + ']';
    const cursor = input.selectionEnd;
    if (input.id === 'dialogue-text' && !input.value.slice(0, cursor).split('\n').pop().trim() &&
        input.value.slice(cursor).split('\n')[0].trim()) marker += '\n';
    if (input.maxLength >= 0 && input.value.length + marker.length > input.maxLength) {
      message.textContent = 'Make room in the script before inserting a cue.';
      return;
    }
    input.setRangeText(marker, cursor, cursor, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  };
  $('upload-sound').onclick = () => $('sound-file').click();
  $('sound-file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    let name = choice.value;
    if (!name) {
      const slug = file.name.replace(/\.[^.]+$/, '').normalize('NFKD').toLowerCase()
        .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 56).replace(/^-+|-+$/g, '');
      const base = 'sound-' + (slug || 'clip');
      name = base;
      for (let n = 2; Object.hasOwn(uploads, name); n++) name = base + '-' + n;
    }
    onBusy(true);
    message.textContent = 'Preparing audio…';
    try {
      const samples = await decodeMono(file, 24000);
      uploads = { ...uploads, [name]: { name: file.name, blob: wavBlob([samples], 24000, samples.length), duration: samples.length / 24000 } };
      drawChoices(name);
      refresh();
      onChange();
    } catch {
      message.textContent = 'Could not read this audio file. Try a WAV or MP3.';
    } finally { onBusy(false); }
  };
  $('reset-sound').onclick = () => {
    uploads = { ...uploads };
    delete uploads[choice.value];
    refresh();
    onChange();
  };
  $('remove-sound').onclick = () => {
    const name = choice.value;
    if (!Object.hasOwn(uploads, name) || Object.hasOwn(soundSamples, name)) return;
    uploads = { ...uploads };
    mixes = { ...mixes };
    delete uploads[name];
    delete mixes[name];
    removeMarkers(name);
    drawChoices();
    refresh();
    onChange();
    choice.focus();
    message.textContent = 'Removed [' + name + '] and its script markers from this page.';
  };
  refresh();
  return {
    stop, snapshot: () => uploads, mixSettings: () => mixes,
    restore(saved, savedMixes) { uploads = saved ?? {}; mixes = savedMixes ?? {}; drawChoices(choice.value); refresh(); }
  };
}
