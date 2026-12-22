import { normalizarTexto } from './buscarCatalogo';
import { medidaDelTexto, precioSegunCatalogo, quitarMedidaDelTexto, redondearAMedio } from './preciosProducto';
import { componentesDe, lineaDesdeCatalogo } from './inventarioOrden';

const limpiar = (texto) => normalizarTexto(quitarMedidaDelTexto(texto)).replace(/\s+/g, ' ').trim();

// Producto del catálogo del que salió la línea: por el nombre (antes del " - ") y, si lo renombraron, por catalogo_id.
export const productoDelCatalogo = (linea, catalogo) => {
  const texto = limpiar(linea?.descripcion);
  if (!texto) return null;
  let mejor = null, largo = 0;
  (catalogo || []).forEach(c => {
    const nombre = limpiar(c.nombre);
    if (nombre.length > largo && (texto === nombre || texto.startsWith(`${nombre} - `))) { mejor = c; largo = nombre.length; }
  });
  return mejor || (linea.catalogo_id ? (catalogo || []).find(c => String(c.id) === String(linea.catalogo_id)) : null) || null;
};

const conDatosPorMetro = (linea, item, mayorista) => {
  const medida = medidaDelTexto(linea.descripcion);
  const nueva = {
    ...linea, es_por_metro: true, catalogo_id: item.id,
    base: medida ? medida.ancho : '', altura: medida ? medida.alto : '',
    precioBaseOriginal: Number(item.precio) || 0, precios_escalonados: item.precios_escalonados || [],
    precioDistribuidorBase: Number(item.precio_distribuidor) || 0, precios_distribuidor: item.precios_distribuidor || [],
    precio_minimo: Number(item.precio_minimo) || 0,
  };
  const minimo = nueva.precio_minimo > 0 ? nueva.precio_minimo : precioSegunCatalogo(1, nueva, mayorista);
  nueva.precioMinimoManual = minimo;
  const total = Number(linea.total) || 0;
  // Sin medidas todavía: el total cotizado se respeta cuando el vendedor las escriba.
  if (!medida) return { ...nueva, precioUnitario: '', ...(total > 0 ? { ajusteManual: 'total', conservarTotal: true } : {}) };

  const cantidad = Number(linea.cantidad) || 0;
  const area = (medida.ancho / 100) * (medida.alto / 100);
  const tarifa = precioSegunCatalogo(parseFloat((area * cantidad).toFixed(2)), nueva, mayorista);
  const unitario = Number(linea.precioUnitario ?? linea.precio) || 0;
  const cuadra = Math.abs(redondearAMedio(Math.max(area * unitario, minimo) * cantidad) - total) < 0.01;
  if (!cuadra) return { ...nueva, precioUnitario: tarifa, ajusteManual: 'total' };
  return { ...nueva, precioUnitario: unitario, ...(Math.abs(unitario - tarifa) >= 0.005 ? { ajusteManual: 'unitario' } : {}) };
};

// Completa una línea que nació sin los datos del catálogo (cotizaciones viejas u órdenes convertidas antes de guardar la medida).
// `soloConMedida`: orden ya guardada; solo recupera la medida que quedó escrita en la descripción y no toca nada más.
// `conVariantes`: además ofrece las variantes si el producto las tiene ahora (orden todavía en Ventas).
export const completarLineaDesdeCatalogo = (linea, catalogo, { mayorista = false, soloConMedida = false, conVariantes = false } = {}) => {
  if (!String(linea?.descripcion || '').trim()) return linea;
  const item = productoDelCatalogo(linea, catalogo);
  if (!item) return linea;
  let nueva = linea;
  if (item.es_por_metro && !linea.es_por_metro && (!soloConMedida || medidaDelTexto(linea.descripcion))) {
    nueva = conDatosPorMetro(linea, item, mayorista);
  }
  if (!Array.isArray(linea.variantes_opciones)) {
    const enlace = lineaDesdeCatalogo(item);
    if (soloConMedida) {
      if (conVariantes && enlace.variantes_opciones && !componentesDe(linea).length) nueva = { ...nueva, ...enlace };
    } else if (enlace.variantes_opciones || (!componentesDe(linea).length && enlace.componentes.length)) nueva = { ...nueva, ...enlace };
  }
  return nueva;
};

// Al escribir las medidas de una línea cotizada sin ellas: se calcula el $/m² de la tarifa pero el total cotizado no cambia.
export const conMedidaYTotalCotizado = (linea, mayorista = false) => {
  const area = ((parseFloat(linea.base) || 0) / 100) * ((parseFloat(linea.altura) || 0) / 100) * (parseFloat(linea.cantidad) || 0);
  return { ...linea, precioUnitario: area > 0 ? precioSegunCatalogo(parseFloat(area.toFixed(2)), linea, mayorista) : '', ajusteManual: 'total' };
};
