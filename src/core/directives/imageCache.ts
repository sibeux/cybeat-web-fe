import type { DirectiveBinding, ObjectDirective } from 'vue'

function normalizeImageUrl(url: string): string {
  if (!url) return ''
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('/')) {
    return url
  }

  // Fix trailing slash issue for API endpoints to prevent CORS 301 redirects
  if (url.includes('/api/')) {
    return url.replace(/([^/])\?/, '$1/?')
  }

  return url
}

function applyImageSrc(el: HTMLImageElement, rawUrl: string | undefined) {
  const normalizedUrl = rawUrl ? normalizeImageUrl(rawUrl) : ''
  if (!normalizedUrl) {
    if (el.getAttribute('src')) {
      el.removeAttribute('src')
    }
    return
  }

  if (!el.getAttribute('loading')) {
    el.loading = 'lazy'
  }

  if (el.getAttribute('src') !== normalizedUrl) {
    el.src = normalizedUrl
  }
}

export const imageCacheDirective: ObjectDirective<HTMLImageElement, string> = {
  mounted(el: HTMLImageElement, binding: DirectiveBinding<string>) {
    applyImageSrc(el, binding.value)
  },

  updated(el: HTMLImageElement, binding: DirectiveBinding<string>) {
    if (binding.value !== binding.oldValue) {
      applyImageSrc(el, binding.value)
    }
  },
}
