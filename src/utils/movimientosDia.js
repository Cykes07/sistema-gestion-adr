// Hora y estilo de los movimientos de caja de un día (Libro Diario General y Reporte Diario del vendedor).

export const diaLocalDe = (v) => {
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Un momento solo sirve como hora del movimiento si cae el mismo día que se está mirando.
export const momentoDelDia = (v, dia) => (v && diaLocalDe(v) === dia ? new Date(v).toISOString() : null);

// Abonos: la fecha la elige el vendedor (hora fija 12:00), pero el `id` es Date.now() del momento en que se registró en
// AbonosModal: esa es la hora real, si el abono se registró el mismo día de su fecha.
export const momentoDelAbono = (abono) => {
  const id = Number(abono?.id);
  if (!Number.isFinite(id) || id < 1577836800000 || id > Date.now() + 86400000) return null;
  return momentoDelDia(id, diaLocalDe(abono.fecha));
};

// Quién tiene el dinero de una orden: el último que cobró (anticipo, abonos, saldo); si no hay registro, el vendedor.
export const quienCobroLaOrden = (orden, abonos = orden?.abonos) => {
  const pagos = [];
  if (Number(orden?.anticipo) > 0 && (orden.recibido_por_anticipo || orden.recibido_por_anticipo_id)) pagos.push({ nombre: orden.recibido_por_anticipo, id: orden.recibido_por_anticipo_id });
  (abonos || []).forEach(a => { if (Number(a?.monto) > 0 && (a.cobrador || a.cobrador_id)) pagos.push({ nombre: a.cobrador, id: a.cobrador_id }); });
  if (orden?.recibido_por_saldo || orden?.recibido_por_saldo_id) pagos.push({ nombre: orden.recibido_por_saldo, id: orden.recibido_por_saldo_id });
  if (pagos.length) return pagos[pagos.length - 1];
  const idVendedor = Array.isArray(orden?.vendedor_ids) ? orden.vendedor_ids[0] : null;
  return orden?.vendedor || idVendedor ? { nombre: orden?.vendedor, id: idVendedor } : null;
};

// De qué caja sale/entra un abono. Las devoluciones automáticas viejas quedaban a nombre de quien editó la orden (a veces el
// Admin) y no salían en la caja de quien devolvió el dinero; esas se cuentan en la caja de quien cobró la orden.
// Las nuevas ya nacen con esa persona (caja_confirmada) y si se reasignan se respeta lo elegido.
export const responsableDeAbono = (orden, abono) => {
  const devolucionVieja = Number(abono?.monto) < 0 && !abono?.caja_confirmada && /devoluci/i.test(String(abono?.nota || ''));
  if (devolucionVieja) {
    const quien = quienCobroLaOrden(orden);
    if (quien) return quien;
  }
  return { nombre: abono?.cobrador, id: abono?.cobrador_id };
};

export const horaCorta = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');

// Primero los que tienen hora (de la más temprana a la más tarde); los sin hora al final, en el orden en que llegaron.
export const ordenarPorMomento = (lista) => lista
  .map((tx, i) => ({ tx, i }))
  .sort((a, b) => (a.tx.momento && b.tx.momento ? a.tx.momento.localeCompare(b.tx.momento) : a.tx.momento ? -1 : b.tx.momento ? 1 : 0) || a.i - b.i)
  .map(({ tx }) => tx);

const esEfectivo = (metodo) => String(metodo || 'efectivo').toLowerCase().includes('efectivo');

export const claseMetodo = (metodo) => (esEfectivo(metodo)
  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
  : 'bg-purple-50 text-purple-700 border border-purple-200');

export const claseNota = (nota) => {
  const n = String(nota || '').toUpperCase();
  if (n.includes('ANULADO') || n.includes('DEBE')) return 'bg-red-50 text-red-700 border border-red-200';
  if (n.includes('PDTE') || n.includes('CRÉDITO') || n.includes('CREDITO')) return 'bg-orange-50 text-orange-700 border border-orange-200';
  if (n.includes('ABONO')) return 'bg-emerald-50/60 text-emerald-600 border border-emerald-100';
  if (n.includes('DEVOLUCI')) return 'bg-red-50 text-red-700 border border-red-200';
  if (n.includes('EGRESO')) return 'bg-slate-100 text-slate-600 border border-slate-200';
  if (n) return 'bg-green-100 text-green-800 border border-green-200';
  return 'text-slate-400';
};

// ── Movimientos de caja de las órdenes ─────────────────────────────────────────────────────────────────────────────────
// Única regla para la Línea de Tiempo de la orden, el Libro Diario General, el Reporte Diario del vendedor y el Resumen de
// Cierre Diario: si cambia algo aquí, cambia en las cuatro pantallas a la vez.

export const esMetodoEfectivo = esEfectivo;
const esCreditoTexto = (v) => /cr[eé]dit/i.test(String(v || ''));
const METODOS_DE_PAGO = /efectivo|transfer|dep[oó]sito|cheque|tarjeta/i;

export const financialsDe = (orden) => {
  const f = orden?.financials;
  if (typeof f === 'string') { try { return JSON.parse(f) || {}; } catch (e) { return {}; } }
  return f || {};
};

export const saldoDeOrden = (orden) => {
  const fin = financialsDe(orden);
  const abonos = (Array.isArray(orden?.abonos) ? orden.abonos : []).reduce((s, a) => s + (Number(a?.monto) || 0), 0);
  const retencion = Number(orden?.retencion) || Number(fin.retencion) || 0;
  return (Number(fin.total) || 0) - (Number(orden?.anticipo) || 0) - retencion - abonos;
};

const ESTADOS_ENTREGADA = ['POR COBRAR', 'VERIFICACIÓN', 'FINALIZADA', 'ENTREGADO', 'ARCHIVADA'];
const ESTADOS_CERRADA = ['FINALIZADA', 'ENTREGADO', 'ARCHIVADA'];

// El retiro (entrega al cliente) es el momento en que la orden sale de Por Retirar hacia el cierre (en la Venta Corta, de
// Ingresada). Pagada o con saldo, es el mismo retiro; el saldo que queda se informa aparte. Antes se tomaba la fecha de la
// última edición de la orden, y salían "retiros" de órdenes que seguían en Por Retirar.
export const retiroDeOrden = (orden) => {
  if (!orden || !ESTADOS_ENTREGADA.includes(orden.status)) return null;
  const historial = Array.isArray(orden.historial_estados) ? orden.historial_estados : [];
  const salida = [...historial].reverse().find(h => h?.fecha && ['VENTAS POR RETIRAR', 'VENTAS'].includes(h.de) && ['POR COBRAR', 'VERIFICACIÓN', 'FINALIZADA'].includes(h.a));
  const fecha = salida?.fecha || orden.finalizada_at || orden.updated_at || orden.updatedAt || null;
  if (!fecha) return null;
  const fin = financialsDe(orden);
  const saldo = saldoDeOrden(orden);
  const formaSaldo = String(orden.formaPagoSaldo || fin.formaPagoSaldo || '');
  const esCredito = saldo > 0.01 && esCreditoTexto(formaSaldo);
  // Órdenes de antes de los abonos: el saldo se cobraba al retirar sin registrar un abono.
  const cobrado = ESTADOS_CERRADA.includes(orden.status) && !esCredito && saldo > 0.01 ? saldo : 0;
  return {
    fecha,
    aproximada: !salida && !orden.finalizada_at,
    usuario: salida?.usuario || null,
    saldoPendiente: !cobrado && saldo > 0.01 ? saldo : 0,
    esCredito,
    cobrado,
    metodoCobro: cobrado ? (METODOS_DE_PAGO.test(formaSaldo) ? formaSaldo : 'Efectivo') : null,
    venceCredito: orden.creditoVenceSaldo || fin.creditoVenceSaldo || null,
  };
};

const primerVendedor = (orden) => ({ nombre: orden?.vendedor || null, id: Array.isArray(orden?.vendedor_ids) ? orden.vendedor_ids[0] || null : null });
const quienCobroAnticipo = (orden) => (orden.recibido_por_anticipo || orden.recibido_por_anticipo_id
  ? { nombre: orden.recibido_por_anticipo || orden.vendedor, id: orden.recibido_por_anticipo_id || null }
  : primerVendedor(orden));
const quienRetiro = (orden) => (orden.recibido_por_saldo || orden.recibido_por_saldo_id
  ? { nombre: orden.recibido_por_saldo || orden.vendedor, id: orden.recibido_por_saldo_id || null }
  : primerVendedor(orden));

// Todos los movimientos de todas las órdenes, cada uno con su día (`dia`, AAAA-MM-DD). Para un día: filtrar por `dia`.
export const movimientosDeOrdenes = (orders = []) => {
  const txs = [];
  (orders || []).forEach(o => {
    if (!o) return;
    const base = {
      order: o,
      orden: String(o.orderNumber || o.order_number || o.id || '').padStart(7, '0'),
      cliente: o.cliente || o.cliente_nombre || 'Cliente General',
      titulo: o.tipoLetrero || o.tipo_trabajo || 'Sin Título',
    };
    const historial = Array.isArray(o.historial_estados) ? o.historial_estados : [];
    const fin = financialsDe(o);
    const anticipo = Number(o.anticipo) || 0;
    const metodoAnticipo = o.formaPagoAnticipo || o.forma_pago_anticipo || 'Efectivo';
    const anticipoACredito = esCreditoTexto(metodoAnticipo);
    const fechaCreacion = o.created_at || o.createdAt;

    if (fechaCreacion && anticipo > 0) {
      const quien = quienCobroAnticipo(o);
      const dia = diaLocalDe(fechaCreacion);
      const quedaSaldo = (Number(fin.total) || 0) - anticipo - (Number(o.retencion) || Number(fin.retencion) || 0) > 0.01;
      txs.push({
        ...base, id: `ant-${o.id}`, tipo: 'VENTA', dia, momento: momentoDelDia(fechaCreacion, dia),
        vendedor: quien.nombre || 'Sistema', vendedorId: quien.id, metodo: metodoAnticipo,
        ingreso: anticipoACredito ? 0 : anticipo, egreso: 0,
        nota: anticipoACredito ? 'A CRÉDITO' : quedaSaldo ? 'SALDO PDTE' : 'PAGADO',
      });
    }

    (Array.isArray(o.abonos) ? o.abonos : []).forEach((abono, idx) => {
      const dia = diaLocalDe(abono?.fecha);
      if (!dia) return;
      const quien = responsableDeAbono(o, abono);
      const monto = Number(abono.monto) || 0;
      const esDevolucion = monto < 0;
      txs.push({
        ...base, id: `abo-${o.id}-${idx}`, tipo: esDevolucion ? 'DEVOLUCIÓN' : 'ABONO', dia, momento: momentoDelAbono(abono),
        notaHora: 'El abono se registró otro día; no tiene hora de este día.',
        vendedor: quien.nombre || 'Sistema', vendedorId: quien.id || null,
        metodo: abono.metodoPago || abono.metodo_pago || abono.forma_pago || abono.formaPago || 'Efectivo',
        ingreso: esDevolucion ? 0 : monto, egreso: esDevolucion ? -monto : 0,
        nota: esDevolucion ? 'DEVOLUCIÓN' : 'ABONO REGISTRADO', abonoId: abono.id, abonoIndex: idx,
      });
    });

    const retiro = retiroDeOrden(o);
    if (retiro) {
      const quien = quienRetiro(o);
      const dia = diaLocalDe(retiro.fecha);
      txs.push({
        ...base, id: `sal-${o.id}`, tipo: 'RETIRO', dia, momento: momentoDelDia(retiro.fecha, dia), horaAproximada: retiro.aproximada,
        vendedor: quien.nombre || 'Sistema', vendedorId: quien.id,
        metodo: retiro.cobrado ? retiro.metodoCobro : retiro.esCredito ? 'Crédito' : 'Sin cobro',
        ingreso: retiro.cobrado, egreso: 0,
        nota: retiro.cobrado ? 'COBRADO AL RETIRAR' : retiro.saldoPendiente ? (retiro.esCredito ? 'A CRÉDITO' : 'SALDO PDTE') : 'ENTREGADO',
        retiro,
      });
    }

    if (o.status === 'ANULADA' && anticipo > 0 && !anticipoACredito) {
      const anulacion = [...historial].reverse().find(h => h?.a === 'ANULADA' && h.fecha);
      const fecha = anulacion?.fecha || o.updated_at || o.updatedAt;
      const dia = diaLocalDe(fecha);
      if (dia) {
        const quien = quienCobroAnticipo(o);
        txs.push({
          ...base, id: `anu-${o.id}`, tipo: 'ANULACIÓN', dia, momento: momentoDelDia(fecha, dia), horaAproximada: !anulacion,
          vendedor: quien.nombre || 'Sistema', vendedorId: quien.id, metodo: metodoAnticipo,
          ingreso: 0, egreso: anticipo, nota: 'ANULADO',
        });
      }
    }
  });
  return txs;
};

// Vales de caja aprobados (salida de efectivo de la caja de quien lo emitió).
export const movimientosDeVales = (vales = []) => (vales || [])
  .filter(v => v && v.status === 'APROBADO' && v.fecha)
  .map(v => {
    const dia = String(v.fecha).split('T')[0];
    return {
      id: `val-${v.id}`, tipo: 'VALE DE CAJA', dia, vale: v, cliente: 'USO INTERNO', titulo: v.concepto,
      orden: `VC-${String(v.id).padStart(5, '0')}`, vendedor: v.vendedor || 'Sistema', vendedorId: v.vendedor_id || null,
      metodo: 'Efectivo', ingreso: 0, egreso: Number(v.monto) || 0, nota: 'EGRESO INTERNO',
      momento: momentoDelDia(v.created_at, dia), notaHora: 'El vale se registró otro día; no tiene hora de este día.',
    };
  });

// Efectivo que entra y sale de una caja, y lo que entró por otros medios (transferencia, depósito, tarjeta, cheque).
export const sumarCaja = (txs = []) => txs.reduce((acc, tx) => {
  if (esEfectivo(tx.metodo)) { acc.efectivo += Number(tx.ingreso) || 0; acc.egresos += Number(tx.egreso) || 0; }
  else acc.otrosMedios += (Number(tx.ingreso) || 0) - (Number(tx.egreso) || 0);
  return acc;
}, { efectivo: 0, egresos: 0, otrosMedios: 0 });
