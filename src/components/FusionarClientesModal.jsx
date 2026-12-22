import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Loader2, Merge, Search, X } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { esConsumidorFinal, esRucDeRelleno } from '@/utils/clientes';
import { normalizarTexto } from '@/utils/buscarCatalogo';

const Ficha = ({ titulo, cliente, ordenes, color }) => (
  <div className={`min-w-0 flex-1 rounded-lg border p-3 ${color}`}>
    <div className="text-[10px] font-bold uppercase text-slate-500">{titulo}</div>
    <div className="mt-1 break-words font-bold text-slate-900">{cliente.nombre}</div>
    <dl className="mt-1 space-y-0.5 text-xs text-slate-600">
      <div>Cédula/RUC: <b>{cliente.empresa || 'sin registrar'}</b></div>
      <div>Teléfono: {cliente.telefono || '—'}</div>
      <div>Correo: {cliente.email || '—'}</div>
      <div>Crédito: {cliente.permiteCredito ? `hasta $${Number(cliente.limiteCredito || 0).toFixed(2)}` : 'sin crédito'}</div>
      <div>Órdenes: <b>{ordenes}</b></div>
    </dl>
  </div>
);

// Ficha que conviene conservar: primero la que tiene cédula/RUC real, después la que tiene crédito.
const puntaje = (c) => (c.empresa && !esRucDeRelleno(c.empresa) ? 2 : 0) + (c.permiteCredito ? 1 : 0);

// Une dos fichas del mismo cliente: las órdenes y cotizaciones pasan a la que se conserva y la otra se elimina.
// Lo hace la base en un solo paso (función fusionar_clientes): si algo falla, no cambia nada.
const FusionarClientesModal = ({ cliente, clients = [], cuenta = {}, onClose, onListo }) => {
  const { toast } = useToast();
  const [busqueda, setBusqueda] = useState('');
  const [otro, setOtro] = useState(null);
  const [conservarOtro, setConservarOtro] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const candidatos = useMemo(() => {
    const demas = clients.filter(c => c.id !== cliente.id);
    const palabras = normalizarTexto(busqueda).split(/\s+/).filter(Boolean);
    if (palabras.length) return demas.filter(c => { const t = normalizarTexto(`${c.nombre} ${c.empresa || ''}`); return palabras.every(p => t.includes(p)); }).slice(0, 12);
    const nombre = normalizarTexto(cliente.nombre).trim();
    const ruc = String(cliente.empresa || '').trim();
    return demas.filter(c => normalizarTexto(c.nombre).trim() === nombre || (ruc && !esRucDeRelleno(ruc) && String(c.empresa || '').trim() === ruc)
      || (esRucDeRelleno(ruc) && esConsumidorFinal(c))).slice(0, 12);
  }, [clients, cliente, busqueda]);

  const conserva = conservarOtro ? otro : cliente;
  const elimina = conservarOtro ? cliente : otro;
  const aConsumidorFinal = !!conserva && esConsumidorFinal(conserva);

  const fusionar = async () => {
    setGuardando(true);
    try {
      const { data, error } = await supabase.rpc('fusionar_clientes', { p_conservar: conserva.id, p_quitar: elimina.id });
      if (error) throw error;
      toast({ title: 'Fichas unidas', description: `${data?.ordenes ?? 0} órdenes y ${data?.cotizaciones ?? 0} cotizaciones pasaron a "${conserva.nombre}".` });
      onListo();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se unieron las fichas', description: /fusionar_clientes/.test(e.message || '') && /find|exist/i.test(e.message) ? 'Falta activar esta función en el servidor.' : (e.message || 'Intenta de nuevo.') });
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 no-print">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between bg-slate-800 px-5 py-3 text-white">
          <h2 className="flex items-center gap-2 font-bold"><Merge className="h-5 w-5" /> Unir fichas duplicadas</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 hover:bg-slate-700"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {!otro ? (
            <>
              <p className="text-sm text-slate-600">Elige la otra ficha de <b>{cliente.nombre}</b> ({cliente.empresa || 'sin cédula/RUC'}).</p>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input autoFocus value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar por nombre o cédula/RUC…" className="h-9 w-full rounded-md border border-slate-300 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                {candidatos.map(c => (
                  <button key={c.id} type="button" onClick={() => { setOtro(c); setConservarOtro(esConsumidorFinal(c) || (!esConsumidorFinal(cliente) && puntaje(c) > puntaje(cliente))); }} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-blue-50">
                    <span className="min-w-0"><span className="block font-semibold text-slate-800">{c.nombre}</span><span className="text-xs text-slate-500">{c.empresa || 'sin cédula/RUC'}{c.permiteCredito ? ` · crédito $${Number(c.limiteCredito || 0).toFixed(2)}` : ''}</span></span>
                    <span className="whitespace-nowrap text-xs font-bold text-slate-500">{cuenta[c.id] || 0} órdenes</span>
                  </button>
                ))}
                {candidatos.length === 0 && <div className="px-3 py-3 text-sm text-slate-500">{busqueda ? 'No hay clientes con ese dato.' : 'No hay otra ficha con el mismo nombre o cédula/RUC. Búscala arriba.'}</div>}
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
                <Ficha titulo="Se conserva" cliente={conserva} ordenes={cuenta[conserva.id] || 0} color="border-green-300 bg-green-50" />
                <button type="button" onClick={() => setConservarOtro(v => !v)} title="Conservar la otra ficha" className="self-center rounded-full border border-slate-300 p-2 text-slate-600 hover:bg-slate-100"><ArrowLeftRight className="h-4 w-4" /></button>
                <Ficha titulo="Se elimina" cliente={elimina} ordenes={cuenta[elimina.id] || 0} color="border-red-200 bg-red-50" />
              </div>
              <p className="text-sm text-slate-600">
                {aConsumidorFinal
                  ? <>Sus órdenes pasan a <b>{conserva.nombre}</b> y el nombre <b>{elimina.nombre}</b> queda en el título de cada una.</>
                  : <>Sus órdenes y cotizaciones pasan a la ficha que se conserva. Los datos que le falten (teléfono, correo, dirección) y el crédito más alto se toman de la otra.</>}
              </p>
            </>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
          {otro && <Button variant="outline" onClick={() => setOtro(null)} disabled={guardando}>Elegir otra</Button>}
          <Button variant="outline" onClick={onClose} disabled={guardando}>Cancelar</Button>
          {otro && <Button onClick={fusionar} disabled={guardando} className="gap-2 bg-blue-600 text-white hover:bg-blue-700">{guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Merge className="h-4 w-4" />} Unir fichas</Button>}
        </div>
      </div>
    </div>
  );
};

export default FusionarClientesModal;
