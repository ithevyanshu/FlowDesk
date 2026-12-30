// A file of its own, loaded before the page is drawn: the server's Content-Security-Policy runs no script written into the page.
// Set the theme before first paint to avoid a flash of the wrong colours.
try {
  // The names are those in theme.ts.
  var light = ['light', 'sand', 'sage']
  var dark = ['dark', 'graphite', 'forest', 'plum', 'contrast']
  var chosen = localStorage.getItem('flowdesk.theme')
  var t = chosen
  // One someone made: its colours are kept beside its name.
  var own = t && t.indexOf('own:') === 0 && JSON.parse(localStorage.getItem('flowdesk.theme.own') || 'null')
  if (light.concat(dark).indexOf(t) < 0) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = dark.indexOf(t) < 0 ? 'light' : 'dark'
  document.documentElement.dataset.palette = t
  if (own && own.vars && chosen === 'own:' + own.id) {
    document.documentElement.dataset.theme = own.dark ? 'dark' : 'light'
    document.documentElement.dataset.palette = 'own'
    document.documentElement.dataset.own = Object.keys(own.vars).join(' ')
    for (var name in own.vars) document.documentElement.style.setProperty(name, own.vars[name])
  }
} catch (e) {}
