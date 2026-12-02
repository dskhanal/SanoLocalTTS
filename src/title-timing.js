// Generated titles have an explicit boundary. Older tracks and microphone
// recordings can also supply one through an exact opening caption match.
export function scriptStart(track, pageTitle) {
  if (!track) return 0;
  if (track.scriptStart > 0 && track.scriptStart < track.duration) return track.scriptStart;
  const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
  const title = words(pageTitle || '');
  if (!title) return 0;
  let heard = '';
  for (const [i, cue] of track.cues.entries()) {
    heard = [heard, words(cue.text)].filter(Boolean).join(' ');
    if (heard === title) return track.cues[i + 1]?.start ?? 0;
    if (!title.startsWith(heard + ' ')) break;
  }
  return 0;
}
