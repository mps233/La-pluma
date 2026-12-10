const fingerprint = (doc: Document, baseUrl: string) => {
  const assets = Array.from(doc.querySelectorAll('script[type="module"][src], link[rel="stylesheet"][href]')).flatMap(el => {
    const raw = el.getAttribute(el.tagName === 'SCRIPT' ? 'src' : 'href')
    if (!raw) return []
    try { return [new URL(raw, baseUrl).href] } catch { return [] }
  })
  return assets.length > 0 ? assets.sort().join('|') : null
}

export const createDocumentBuildCheck = (currentDocument: Document, appUrl: URL) => {
  const current = fingerprint(currentDocument, appUrl.href)
  return async (fetchDocument: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = window.fetch.bind(window)) => {
    if (!current) return false
    const url = new URL(appUrl)
    url.searchParams.set('la-pluma-update-check', String(Date.now()))
    const response = await fetchDocument(url, { cache: 'no-store', credentials: 'same-origin', priority: 'low', headers: { 'Cache-Control': 'no-cache' } })
    if (!response.ok) return false
    const latest = fingerprint(new DOMParser().parseFromString(await response.text(), 'text/html'), response.url || url.href)
    return latest !== null && latest !== current
  }
}
