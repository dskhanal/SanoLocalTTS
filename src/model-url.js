// Built modules live in assets/, one level below the studio's models folder.
// Resolve relative deployments from the module URL, including inside workers.
const base = import.meta.env.BASE_URL;
const directory = base === './' || base === '' ? '../models/' : base + 'models/';
export const modelRoot = new URL(directory, import.meta.url);
