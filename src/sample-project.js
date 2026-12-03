import { openProject } from './project-file.js';

export async function loadSampleProject(validateSettings) {
  const response = await fetch(new URL('samples/ice-cube-challenge-audio.json', document.baseURI));
  if (!response.ok) throw new Error('Could not load the sample audiobook. Please try again.');
  return openProject(response, validateSettings);
}
