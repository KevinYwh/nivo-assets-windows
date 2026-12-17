;(function (scope) {
  scope.NivoCapture = Object.freeze({ maintenance: true, message: "浏览器收藏功能维护中，暂未开放。" })
  scope.NivoShortcut = {
    normalize(value) {
      const ctrl = value?.ctrl === true, alt = value?.alt === true, shift = value?.shift === true
      // Older builds stored the implicit Ctrl-only default as if it was a preference.
      if ((!ctrl && !alt && !shift) || (value.version !== 2 && ctrl && !alt && !shift)) {
        return { version: 2, ctrl: false, alt: true, shift: false }
      }
      return { version: 2, ctrl, alt, shift }
    }
  }
})(globalThis)
