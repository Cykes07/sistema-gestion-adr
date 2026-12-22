import React from 'react';
import { Layers } from 'lucide-react';
import { claveVariante, faltaVariante, produccionIniciada } from '@/utils/inventarioOrden';

// Etiqueta "VARIANTE: AZUL" del detalle de la orden, Producción y la cotización.
export const EtiquetaVariante = ({ producto, className = '' }) => (producto?.variante ? (
  <div className={`mt-1 inline-flex items-center gap-1 rounded bg-slate-700 px-2 py-0.5 text-[11px] font-bold uppercase text-white ${className}`}>
    <Layers className="h-3 w-3" /> Variante: {producto.variante}
  </div>
) : null);

// Botones para elegir la variante exacta en la orden o la cotización.
const SelectorVariante = ({ producto, onElegir, soloLectura = false }) => {
  const opciones = producto?.variantes_opciones || [];
  if (!opciones.length) return null;
  const bloqueado = soloLectura || produccionIniciada(producto);
  if (bloqueado) return <EtiquetaVariante producto={producto} />;
  const falta = faltaVariante(producto);
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-1.5 rounded-md border p-2 ${falta ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
      <span className="mr-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Layers className="h-3.5 w-3.5" /> Variante:</span>
      {opciones.map(v => {
        const elegida = claveVariante(v.nombre) === claveVariante(producto.variante);
        return (
          <button
            key={v.nombre} type="button" aria-pressed={elegida} onClick={() => onElegir(v.nombre)}
            title={(v.componentes || []).map(c => `${c.cantidad} × ${c.nombre}`).join(' · ')}
            className={`rounded border px-2 py-0.5 text-xs font-bold uppercase ${elegida ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-slate-500'}`}
          >
            {v.nombre}
          </button>
        );
      })}
      {falta && <span className="text-[10px] font-bold text-amber-700">Elige una</span>}
    </div>
  );
};

export default SelectorVariante;
