export const RUC_CONSUMIDOR_FINAL = '9999999999999';
export const NOMBRE_CONSUMIDOR_FINAL = 'CONSUMIDOR FINAL';

const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Identificaciones de relleno (0999999999999, 099999999999, 9999999999…): no identifican a nadie.
export const esRucDeRelleno = (ruc) => /^0*9{9,}$/.test(String(ruc ?? '').replace(/\s/g, ''));
export const esConsumidorFinal = (cliente) => normalizar(cliente?.nombre) === 'consumidor final';
export const parecidoAConsumidorFinal = (nombre) => normalizar(nombre).startsWith('consumidor final');

// Título de una orden de Consumidor Final con el nombre de la persona (antes del "(VC)"); no lo repite si ya está.
export const tituloConPersona = (titulo, persona) => {
  const t = String(titulo || '').trim();
  const p = String(persona || '').trim().replace(/^consumidor final[\s\-:.]*/i, '');
  if (!p || normalizar(t).includes(normalizar(p))) return t;
  const ventaCorta = /\s*\(VC\)\s*$/i.test(t);
  return `${t.replace(/\s*\(VC\)\s*$/i, '')} ${p}${ventaCorta ? ' (VC)' : ''}`.trim();
};

// Una orden es del cliente de su ficha; las viejas sin ficha enlazada se buscan por RUC real o por nombre.
export const ordenEsDeCliente = (orden, cliente) => {
  if (orden.cliente_id != null) return String(orden.cliente_id) === String(cliente.id);
  const ruc = String(cliente.empresa || '').trim();
  if (ruc && !esRucDeRelleno(ruc) && String(orden.ruc || '').trim() === ruc) return true;
  return !!cliente.nombre && normalizar(orden.cliente || orden.cliente_nombre) === normalizar(cliente.nombre);
};

export const contarOrdenesPorCliente = (clientes, ordenes) => {
  const cuenta = {}, porRuc = {}, porNombre = {};
  (clientes || []).forEach(c => {
    const ruc = String(c.empresa || '').trim();
    if (ruc && !esRucDeRelleno(ruc)) (porRuc[ruc] = porRuc[ruc] || []).push(c.id);
    if (c.nombre) (porNombre[normalizar(c.nombre)] = porNombre[normalizar(c.nombre)] || []).push(c.id);
  });
  (ordenes || []).forEach(o => {
    const ids = o.cliente_id != null ? [o.cliente_id]
      : new Set([...(porRuc[String(o.ruc || '').trim()] || []), ...(porNombre[normalizar(o.cliente || o.cliente_nombre)] || [])]);
    ids.forEach(id => { cuenta[id] = (cuenta[id] || 0) + 1; });
  });
  return cuenta;
};

// Cliente de una cotización (que solo guarda nombre y RUC). Con RUC de relleno se busca por nombre y, si no está, es Consumidor Final.
export const clienteDeCotizacion = (clientes, nombre, ruc) => {
  const lista = clientes || [];
  const r = String(ruc || '').trim();
  if (r && !esRucDeRelleno(r)) {
    const porRuc = lista.find(c => String(c.empresa || '').trim() === r);
    if (porRuc) return porRuc;
  }
  const porNombre = lista.filter(c => normalizar(c.nombre) === normalizar(nombre));
  if (porNombre.length === 1) return porNombre[0];
  if (porNombre.length === 0 && esRucDeRelleno(r)) return lista.find(esConsumidorFinal) || null;
  return null;
};
