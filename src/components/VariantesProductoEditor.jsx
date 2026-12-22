import React, { useEffect, useRef, useState } from 'react';
import { Layers, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import { supabase } from '../supabaseClient';

const SelectorMaterial = ({ fila, onElegir }) => {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const caja = useRef(null);

  useEffect(() => {
    if (!abierto) return undefined;
    let vigente = true;
    setBuscando(true);
    const espera = setTimeout(async () => {
      let consulta = supabase.from('inventario').select('id, nombre, cantidad, unidad, bodega');
      if (texto.trim()) consulta = consulta.ilike('nombre', `%${texto.trim()}%`);
      const { data } = await consulta.order('nombre').limit(15);
      if (!vigente) return;
      setResultados(data || []);
      setBuscando(false);
    }, 300);
    return () => { vigente = false; clearTimeout(espera); };
  }, [abierto, texto]);

  useEffect(() => {
    if (!abierto) return undefined;
    const cerrar = (e) => { if (!caja.current?.contains(e.target)) setAbierto(false); };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, [abierto]);

  if (!abierto) {
    return (
      <button
        type="button" onClick={() => { setTexto(''); setAbierto(true); }} title={fila.nombre || undefined}
        className={`flex h-9 w-full items-center gap-2 rounded border bg-white px-2 text-left text-sm hover:border-blue-400 ${fila.id == null ? 'border-amber-300 text-slate-400' : 'border-slate-300 font-semibold text-slate-800'}`}
      >
        <span className="min-w-0 flex-1 truncate">{fila.id == null ? 'Elegir componente…' : fila.nombre}</span>
        <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>
    );
  }
  return (
    <div ref={caja} className="relative">
      <input
        autoFocus type="text" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar en el inventario…"
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setAbierto(false); } }}
        className="h-9 w-full rounded border border-blue-400 px-2 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      {buscando && <Loader2 className="absolute right-2 top-2.5 h-4 w-4 animate-spin text-slate-400" />}
      <div className="absolute z-30 mt-1 max-h-56 w-full min-w-[16rem] overflow-y-auto rounded-md border border-slate-200 bg-white shadow-xl">
        {resultados.map(r => (
          <button
            key={r.id} type="button" onClick={() => { onElegir(r); setAbierto(false); }}
            className="flex w-full items-center justify-between gap-2 border-b border-slate-50 px-3 py-2 text-left text-sm hover:bg-blue-50"
          >
            <span className="min-w-0">
              <span className="block font-semibold text-slate-800">{r.nombre}</span>
              {r.bodega && <span className="block text-[10px] text-slate-400">{r.bodega}</span>}
            </span>
            <span className="whitespace-nowrap text-xs font-bold text-slate-500">{Number(r.cantidad) || 0} {r.unidad || ''}</span>
          </button>
        ))}
        {!buscando && resultados.length === 0 && <div className="px-3 py-2 text-xs text-slate-500">No hay materiales con ese nombre.</div>}
      </div>
    </div>
  );
};

const filaVacia = () => ({ variante: '', id: null, nombre: '', unidad: '', cantidad: 1 });

const VariantesProductoEditor = ({ filas = [], onChange }) => {
  const cambiar = (i, cambios) => onChange(filas.map((f, k) => (k === i ? { ...f, ...cambios } : f)));
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        Cada variante se selecciona al crear la orden y descuenta automáticamente su propio componente de inventario al vender.
        Si una variante usa varios materiales, añade otra fila con el mismo nombre.
      </p>
      {filas.length > 0 && (
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="text-[10px] font-bold uppercase text-slate-500">
              <th className="w-32 px-1 pb-1 text-left">Variante</th>
              <th className="w-20 px-1 pb-1 text-center">Cant.</th>
              <th className="px-1 pb-1 text-left">Componente de inventario</th>
              <th className="w-28 px-1 pb-1 text-center">Material activo</th>
              <th className="w-16 px-1 pb-1 text-center">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={i} className="border-t border-slate-100 align-middle">
                <td className="px-1 py-1.5">
                  <input
                    type="text" value={f.variante} maxLength={40} placeholder="Ej. AZUL" aria-label="Nombre de la variante"
                    onChange={e => cambiar(i, { variante: e.target.value.toUpperCase() })}
                    className={`h-9 w-full rounded border px-2 text-center text-xs font-bold uppercase text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 ${f.variante.trim() ? 'border-slate-300 bg-slate-100' : 'border-amber-300 bg-white'}`}
                  />
                </td>
                <td className="px-1 py-1.5">
                  <input
                    type="number" min="0" step="any" value={f.cantidad} aria-label="Cantidad por unidad vendida"
                    onChange={e => cambiar(i, { cantidad: e.target.value })} onWheel={e => e.currentTarget.blur()}
                    className="h-9 w-full rounded border border-slate-300 bg-white text-center text-sm font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </td>
                <td className="px-1 py-1.5">
                  <SelectorMaterial fila={f} onElegir={m => cambiar(i, { id: m.id, nombre: m.nombre, unidad: m.unidad || '' })} />
                </td>
                <td className="px-1 py-1.5 text-center">
                  <label className="inline-flex cursor-pointer flex-col items-center gap-0.5" title="No descontar de inventario por orden de venta">
                    <input type="checkbox" checked={!!f.activo} onChange={e => cambiar(i, { activo: e.target.checked })} className="h-4 w-4 accent-amber-600" />
                    <span className="text-[9px] leading-tight text-slate-400">no descontar por venta</span>
                  </label>
                </td>
                <td className="px-1 py-1.5 text-center">
                  <button type="button" onClick={() => onChange(filas.filter((_, k) => k !== i))} title="Quitar esta fila" aria-label="Quitar esta fila" className="rounded p-1.5 text-red-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button type="button" onClick={() => onChange([...filas, filaVacia()])} className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 text-sm font-bold text-slate-600 hover:border-slate-400 hover:bg-slate-50">
        <Plus className="h-4 w-4" /> Añadir variante
      </button>
    </div>
  );
};

export const TituloVariantes = () => <h4 className="flex items-center gap-2 font-bold text-slate-700"><Layers className="h-4 w-4 text-blue-600" /> Variantes del Producto</h4>;

// Al encender el interruptor, cada componente pasa a ser una variante: el nombre sugerido es lo que lo diferencia
// de los demás (CORDONES AZUL / CORDONES NEGRO → AZUL / NEGRO).
export const componentesAVariantes = (componentes) => {
  const palabras = componentes.map(c => String(c.nombre || '').toUpperCase().split(/\s+/).filter(Boolean));
  return componentes.map((c, i) => ({
    ...c,
    variante: c.variante || (componentes.length > 1 ? palabras[i].filter(p => !palabras.every(l => l.includes(p))).join(' ').slice(0, 40) : ''),
  }));
};

export const variantesAComponentes = (filas) => {
  const vistos = new Set();
  return filas.filter(f => f.id != null && !vistos.has(String(f.id)) && vistos.add(String(f.id))).map(({ variante, ...c }) => c);
};

// Mensaje de lo que falta antes de guardar, o null si está completo.
export const problemaEnVariantes = (filas) => {
  if (!filas.length) return 'Añade al menos una variante o apaga "Este producto tiene variantes".';
  if (filas.some(f => !String(f.variante || '').trim())) return 'Escribe el nombre de cada variante.';
  const sinMaterial = filas.find(f => f.id == null);
  if (sinMaterial) return `Elige el componente de inventario de la variante ${sinMaterial.variante}.`;
  const sinCantidad = filas.find(f => !(Number(f.cantidad) > 0));
  if (sinCantidad) return `La cantidad de la variante ${sinCantidad.variante} debe ser mayor a 0.`;
  const claves = filas.map(f => `${f.variante.trim()}|${f.id}`);
  const repetida = filas.find((f, i) => claves.indexOf(claves[i]) !== i);
  return repetida ? `La variante ${repetida.variante} tiene dos veces el mismo material.` : null;
};

export default VariantesProductoEditor;
