import qrcode from 'qrcode-generator'

/** A QR code, drawn here: what's in it never leaves the page. Black on white whatever the theme, so cameras read it. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  const size = code.getModuleCount()
  let path = ''
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
  return (
    <svg className="qr-code" viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path className="qr-back" d={`M-4 -4h${size + 8}v${size + 8}h-${size + 8}z`} />
      <path d={path} />
    </svg>
  )
}
