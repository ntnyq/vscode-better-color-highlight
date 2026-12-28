// Static artwork is shared by all formats and never includes document text.
function icon(background: string, path: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="26"><rect width="32" height="26" rx="6" fill="${background}"/><path d="${path}" stroke="white" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none"/></svg>`

  return `data:image/svg+xml;base64,${btoa(svg)}`
}

export const actionIcons = {
  copy: icon(
    '#1763aa',
    'M14 9h7q2 0 2 2v8q0 2-2 2h-7q-2 0-2-2v-8q0-2 2-2zM9 16V7q0-2 2-2h7',
  ),
  replace: icon('#7043b5', 'M8 9h15l-4-4m4 4-4 4M24 17H9l4 4m-4-4 4-4'),
  decrease: icon('#1763aa', 'M9 13h14'),
  increase: icon('#7043b5', 'M9 13h14M16 6v14'),
}
