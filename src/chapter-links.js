export function chapterLink(label, address) {
  try {
    const url = new URL(address);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return { label: String(label || '').trim() || url.hostname, url: url.href };
  } catch { return null; }
}

export function chapterLinks(list) {
  return Array.isArray(list) ? list.map(link => chapterLink(link?.label, link?.url)).filter(Boolean) : [];
}
