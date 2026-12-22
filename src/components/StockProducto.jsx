import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Package } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { componentesDe, faltaVariante, reservadoPorMaterial, stockDeLinea } from '@/utils/inventarioOrden';

// Stock actual (de la base) de los materiales que usan los productos de la lista, y lo que otras órdenes ya reservaron.
// `version`: al cambiar, se vuelve a leer el stock (por ejemplo, cuando Producción finaliza un producto).
export const useStockDeProductos = (productos, orders, excluirId, version = '') => {
  const ids = useMemo(() => {
    const set = new Set();
    (productos || []).forEach(p => componentesDe(p).forEach(c => set.add(c.id)));
    return [...set].sort((a, b) => String(a).localeCompare(String(b)));
  }, [productos]);
  const clave = ids.join(',');
  const [stockPorId, setStockPorId] = useState({});

  useEffect(() => {
    if (!ids.length) return;
    let vigente = true;
    supabase.from('inventario').select('id, nombre, cantidad, unidad').in('id', ids).then(({ data }) => {
      if (!vigente || !data) return;
      const encontrados = Object.fromEntries(data.map(f => [f.id, f]));
      setStockPorId(prev => ({ ...prev, ...Object.fromEntries(ids.map(id => [id, encontrados[id] || false])) }));
    });
    return () => { vigente = false; };
  }, [clave, version]);

  const reservado = useMemo(() => reservadoPorMaterial(orders, excluirId), [orders, excluirId]);
  return { stockPorId, reservado, hayEnlazados: ids.length > 0 };
};

const ESTILO = {
  ok: { icono: CheckCircle2, color: 'text-green-600', texto: 'text-green-700' },
  insuficiente: { icono: AlertTriangle, color: 'text-amber-500', texto: 'text-amber-700' },
  agotado: { icono: XCircle, color: 'text-red-500', texto: 'text-red-600' },
  desconocido: { icono: AlertTriangle, color: 'text-slate-400', texto: 'text-slate-500' },
  activo: { icono: Package, color: 'text-amber-500', texto: 'text-slate-500' },
};

const numero = (n) => Number.isInteger(n) ? n : Number(n).toFixed(2);
const unidadCorta = (u) => {
  const t = (u || '').trim();
  if (!t || /^unidad/i.test(t)) return 'unds';
  return t.toLowerCase();
};

const textoDisponible = (c, enBodega = false) => {
  if (c.estado === 'desconocido') return 'No está en inventario';
  if (c.estado === 'activo' || enBodega) return `${numero(c.disponible)} ${unidadCorta(c.unidad)} en bodega`;
  if (c.estado === 'agotado') return 'Sin stock';
  return `${numero(c.disponible)} disp.`;
};

// `enBodega`: la línea ya no espera material (producto finalizado u orden entregada); solo informa lo que queda en bodega.
const StockProducto = ({ producto, stockPorId, reservado, enBodega = false, avisoVariante = 'Elige la variante para ver su stock' }) => {
  if (!enBodega && faltaVariante(producto)) return <div className="text-[10px] font-bold text-amber-700 text-center">{avisoVariante}</div>;
  const filas = stockDeLinea(producto, stockPorId, reservado).map(f => {
    if (!enBodega || f.estado === 'activo' || f.estado === 'desconocido') return f;
    const cantidad = Number(stockPorId[f.id]?.cantidad) || 0;
    return { ...f, disponible: cantidad, estado: cantidad > 0 ? 'ok' : 'agotado' };
  });
  if (!filas.length) return null;

  const descontables = filas.filter(f => f.estado !== 'activo');
  const peor = descontables.some(f => f.estado === 'agotado') ? 'agotado' : descontables.some(f => f.estado === 'insuficiente' || f.estado === 'desconocido') ? 'insuficiente' : 'ok';
  const cargando = filas.some(f => stockPorId[f.id] === undefined);
  if (cargando) return <div className="text-[10px] text-slate-400 italic text-center">Consultando stock…</div>;

  if (filas.length === 1 && filas[0].estado !== 'activo' && Number(componentesDe(producto)[0].cantidad) === 1) {
    const f = filas[0];
    const e = ESTILO[f.estado];
    const Icono = e.icono;
    const fondo = f.estado === 'ok' ? 'bg-green-50 border-green-200' : f.estado === 'agotado' ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200';
    return (
      <div className={`inline-flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-1.5 ${fondo}`} title={f.nombre}>
        <span className={`flex items-center gap-1.5 text-xs font-bold ${e.texto}`}>
          <Icono className={`h-4 w-4 ${e.color}`} />
          {!enBodega && (f.estado === 'ok' || f.estado === 'insuficiente') ? `${numero(f.disponible)} ${unidadCorta(f.unidad)} disp.` : textoDisponible(f, enBodega)}
        </span>
        {f.estado === 'insuficiente' && <span className="text-[10px] font-bold text-amber-700">Faltan {numero(f.necesita - f.disponible)}</span>}
      </div>
    );
  }

  const borde = peor === 'ok' ? 'border-slate-200' : peor === 'agotado' ? 'border-red-200' : 'border-amber-200';
  return (
    <div className={`w-full min-w-0 rounded-lg border bg-white shadow-sm overflow-hidden ${borde}`}>
      <div className="flex items-center gap-1 px-2 py-1 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-700">
        <Package className="h-3 w-3 shrink-0 text-blue-600" /> Componentes (Stock)
      </div>
      <div className="px-2 divide-y divide-slate-100">
        {filas.map(f => {
          const e = ESTILO[f.estado];
          const Icono = e.icono;
          return (
            <div key={f.id} className="py-1 text-[10px] leading-tight" title={f.estado === 'insuficiente' ? `Necesita ${numero(f.necesita)}, hay ${numero(f.disponible)}` : f.nombre}>
              <div className="text-slate-600 break-words">{f.estado === 'activo' ? f.nombre : `${numero(f.necesita)}x ${f.nombre}`}</div>
              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                <Icono className={`h-3 w-3 shrink-0 ${e.color}`} />
                {f.estado === 'activo' && <span className="text-[9px] font-bold uppercase text-amber-600">Activo</span>}
                <span className={`font-bold ${e.texto}`}>{textoDisponible(f, enBodega)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default StockProducto;
