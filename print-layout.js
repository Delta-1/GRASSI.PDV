/* Shared paper geometry for browser, PWA and native printing. */
(() => {
  const papers = Object.freeze({
    letter: { label: 'Carta (216 × 279 mm)', size: 'Letter portrait', width: 215.9, height: 279.4 },
    'letter-landscape': { label: 'Carta horizontal', size: 'Letter landscape', width: 279.4, height: 215.9 },
    a4: { label: 'A4 vertical', size: 'A4 portrait', width: 210, height: 297 },
    landscape: { label: 'A4 horizontal', size: 'A4 landscape', width: 297, height: 210 },
    legal: { label: 'Oficio / Legal (216 × 356 mm)', size: 'Legal portrait', width: 215.9, height: 355.6 },
    'legal-landscape': { label: 'Oficio / Legal horizontal', size: 'Legal landscape', width: 355.6, height: 215.9 },
    thermal80: { label: 'Térmico 80 mm', size: '80mm 297mm', width: 80, height: 297, margin: 4 },
    thermal58: { label: 'Térmico 58 mm', size: '58mm 297mm', width: 58, height: 297, margin: 3 },
    label: { label: 'Etiqueta', size: '70mm 38mm', width: 70, height: 38, margin: 2 }
  });
  const sheetFormats = ['letter', 'letter-landscape', 'a4', 'landscape', 'legal', 'legal-landscape'];
  const normalize = value => Object.hasOwn(papers, value) ? value : 'letter';
  function preference(scope) {
    try { return normalize(localStorage.getItem(`grassi.paper.${scope}`)); } catch { return 'letter'; }
  }
  function options(value) {
    return sheetFormats.map(id => `<option value="${id}" ${id === normalize(value) ? 'selected' : ''}>${papers[id].label}</option>`).join('');
  }
  function picker(scope) {
    return `<label class="print-paper-picker">Papel <select data-print-format="${scope}" aria-label="Tamaño del papel">${options(preference(scope))}</select><small>Use el mismo tamaño en la impresora. Escala 100 %.</small></label>`;
  }
  function setFormat(sheet, value) {
    sheet.classList.remove(...Object.keys(papers).map(id => `format-${id}`));
    sheet.classList.add(`format-${normalize(value)}`);
  }
  function activeSheet() {
    const selector = document.body.classList.contains('printing-cash-closing') ? '#cashClosingPrint .document-sheet'
      : document.body.classList.contains('printing-sale-document') ? '[data-sale-receipt-preview]:not([hidden]) .document-sheet'
      : '[data-document-preview] .document-sheet';
    return document.querySelector(selector);
  }
  function prepare() {
    const sheet = activeSheet();
    const id = sheet ? Object.keys(papers).find(id => sheet.classList.contains(`format-${id}`)) : preference('report');
    const paper = papers[normalize(id)];
    let style = document.getElementById('grassi-print-page');
    if (!style) { style = document.createElement('style'); style.id = 'grassi-print-page'; document.head.append(style); }
    style.textContent = `@page { size: ${paper.size}; margin: ${paper.margin ?? 8}mm; }`;
  }
  document.addEventListener('change', event => {
    const select = event.target.closest?.('[data-print-format]');
    if (!select) return;
    const value = normalize(select.value);
    try { localStorage.setItem(`grassi.paper.${select.dataset.printFormat}`, value); } catch {}
    const container = select.closest('.layer-card');
    container?.querySelectorAll('.document-sheet').forEach(sheet => setFormat(sheet, value));
  });
  window.addEventListener('beforeprint', prepare);
  window.addEventListener('afterprint', () => document.getElementById('grassi-print-page')?.remove());
  window.GrassiPrint = { papers, sheetFormats, preference, picker, prepare };
})();
