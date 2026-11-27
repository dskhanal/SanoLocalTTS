// Detect sustained low-level intervals offline so the gain can reopen before
// speech begins. Short gaps between syllables keep their original samples.
export function reducePauseNoise(samples, rate, mode) {
  const hop = Math.max(1, Math.round(rate * 0.01));
  const levels = new Float32Array(Math.ceil(samples.length / hop));
  if (levels.length < 16) return samples;
  for (let block = 0; block < levels.length; block++) {
    const start = block * hop;
    const end = Math.min(start + hop, samples.length);
    let power = 0;
    for (let i = start; i < end; i++) power += samples[i] * samples[i];
    levels[block] = Math.sqrt(power / (end - start));
  }

  // Exclude digital silence when estimating the room floor. Limit the
  // threshold relative to speech so a loud room cannot close it on most words.
  const audible = levels.filter(level => level > 0.00001).sort();
  if (!audible.length) return samples;
  const floor = audible[Math.floor(audible.length * 0.15)];
  const speech = Math.max(audible[Math.floor(audible.length * 0.95)], audible.at(-1) * 0.35);
  const close = Math.min(speech * 0.14, Math.max(speech * 0.035, floor * 3));
  const open = close * 1.5;
  let output;
  for (let block = 0; block < levels.length;) {
    if (levels[block] >= close) { block++; continue; }
    const first = block++;
    while (block < levels.length && levels[block] < open) block++;
    if (block - first < 16) continue;
    const start = first === 0 ? 0 : (first + 9) * hop;
    const end = block === levels.length ? samples.length : (block - 3) * hop;
    if (end <= start) continue;
    output ??= samples.slice();
    let gain = 1;
    for (let pos = start; pos < end; pos += hop) {
      const level = levels[Math.floor(pos / hop)];
      // 3:1 downward expansion below the opening threshold, limited to -24 dB.
      const target = mode === 'gate' ? 0 : Math.max(0.0631, Math.min(1, (level / open) ** 2));
      if (pos === 0) gain = target;
      const next = Math.min(pos + hop, end);
      for (let i = pos; i < next; i++) {
        const smooth = gain + (target - gain) * (i - pos + 1) / (next - pos);
        const blend = Math.min(1, first === 0 ? 1 : (i - start + 1) / (4 * hop),
          block === levels.length ? 1 : (end - i) / (2 * hop));
        output[i] = samples[i] * (1 + (smooth - 1) * blend);
      }
      gain = target;
    }
  }
  return output ?? samples;
}
