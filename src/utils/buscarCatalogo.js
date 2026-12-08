// Búsqueda de productos del catálogo: sin importar mayúsculas ni tildes, en cualquier parte del nombre, código o categoría,
// y con varias palabras en cualquier orden ("vinil brillo" encuentra "VINIL IMPRESO BRILLO").
export const normalizarTexto = (texto) => String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const buscarEnCatalogo = (productos, texto, limite = 20) => {
  const palabras = normalizarTexto(texto).split(/\s+/).filter(Boolean);
  if (!palabras.length) return [];
  const encontrados = [];
  (productos || []).forEach(producto => {
    const nombre = normalizarTexto(producto.nombre);
    const codigo = normalizarTexto(producto.codigo);
    const todo = `${nombre} ${codigo} ${normalizarTexto(producto.categoria)}`;
    if (!palabras.every(p => todo.includes(p))) return;
    let puntos = 0;
    palabras.forEach(p => {
      if (codigo === p) puntos += 100;
      if (nombre.includes(p)) puntos += 10;
      if (nombre.startsWith(p) || nombre.includes(` ${p}`)) puntos += 5;
    });
    encontrados.push({ producto, puntos });
  });
  return encontrados
    .sort((a, b) => b.puntos - a.puntos || String(a.producto.nombre || '').localeCompare(String(b.producto.nombre || '')))
    .slice(0, limite)
    .map(e => e.producto);
};
