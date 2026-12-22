import React, { useEffect, useRef, useState } from 'react';
import { X, Search, Loader2, FileCheck, Mail, Plus, AlertTriangle, CheckCircle2, RefreshCw, FlaskConical, FileDown, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '../supabaseClient';
import { monedaActual } from '@/utils/empresa';
import { esRucDeRelleno } from '@/utils/clientes';
import { llamarFacturacion, correoValido, CORREO_DE_RELLENO } from '@/utils/facturaElectronica';

const dinero = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: monedaActual() }).format(Number(n) || 0);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const identificacionReal = (ruc) => (esRucDeRelleno(ruc) ? '' : String(ruc || '').trim());

// Datos del cliente que salen en la factura, tomados de su ficha (o de la orden si no tiene ficha).
const compradorInicial = (order, clients) => {
  const cliente = (clients || []).find(c => String(c.id) === String(order?.cliente_id));
  const correo = String(cliente?.email || '').trim();
  return {
    identificacion: identificacionReal(cliente?.empresa || order?.ruc),
    razonSocial: String(cliente?.nombre || order?.cliente || order?.cliente_nombre || '').trim(),
    direccion: String(cliente?.direccion || '').trim(),
    telefono: String(cliente?.telefono || order?.cliente_telefono || '').trim(),
    correos: correo && correo.toLowerCase() !== CORREO_DE_RELLENO ? [correo] : [],
  };
};

const descargarArchivo = ({ nombre, tipo, contenido }) => {
  const bytes = Uint8Array.from(atob(contenido), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const numeroDeOrden = (o) => String(o.order_number || o.id).padStart(7, '0');

const Campo = ({ etiqueta, children }) => (
  <label className="block space-y-1">
    <span className="text-xs font-bold text-slate-500 uppercase">{etiqueta}</span>
    {children}
  </label>
);
const estiloInput = "w-full h-10 border border-slate-300 rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100";

// Ventana de confirmación antes de emitir la factura electrónica: el vendedor revisa y corrige los datos del cliente y los correos.
// Con `facturaExistente` ({ id, numero }) abre la factura ya autorizada de la orden: descargar el PDF / XML y enviarla por correo.
// Con `prueba` (Configuración de la Empresa, solo Administrador) hace una factura de prueba sin orden: siempre va al ambiente de pruebas
// del SRI. Puede copiar los datos de una orden, que no cambia.
const EmitirFacturaModal = ({ order = null, clients, estado, onClose, onEmitida, facturaExistente = null, prueba = false }) => {
  const inicial = useRef(compradorInicial(order, clients)).current;
  const [comprador, setComprador] = useState({ identificacion: inicial.identificacion, razonSocial: inicial.razonSocial, direccion: inicial.direccion, telefono: inicial.telefono });
  const [consumidorFinal, setConsumidorFinal] = useState(!inicial.identificacion);
  const [correos, setCorreos] = useState(inicial.correos);
  const [correoNuevo, setCorreoNuevo] = useState('');
  const [vista, setVista] = useState(null);
  const [cargandoVista, setCargandoVista] = useState(false);
  const [problema, setProblema] = useState(null);
  const [emitiendo, setEmitiendo] = useState(false);
  const [resultado, setResultado] = useState(facturaExistente?.id ? { factura_id: facturaExistente.id, numero: facturaExistente.numero, estado: 'CARGANDO' } : null);
  const [descargando, setDescargando] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [envio, setEnvio] = useState(null);
  const [producto, setProducto] = useState({ descripcion: 'PRODUCTO DE PRUEBA', cantidad: 1, precio: 10 });
  const [numeroBuscado, setNumeroBuscado] = useState('');
  const [buscandoOrden, setBuscandoOrden] = useState(false);
  const [ordenCopiada, setOrdenCopiada] = useState(null);
  const enPruebas = prueba || estado?.ambiente !== 'PRODUCCIÓN';
  const conCorreo = !!estado?.correo;

  useEffect(() => {
    if (!facturaExistente?.id) return undefined;
    let vivo = true;
    llamarFacturacion({ accion: 'consultar', factura_id: facturaExistente.id })
      .then(r => {
        if (!vivo) return;
        setResultado(r);
        if (r.correos?.length) setCorreos(r.correos);
        if (r.correoEstado) setEnvio({ enviado: r.correoEstado === 'ENVIADO', destinos: r.correos, fecha: r.correoEnviadoAt, error: r.correoEstado === 'ERROR' ? r.correoDetalle : null });
      })
      .catch(e => { if (vivo) { setResultado(null); setProblema({ mensaje: e.message }); } });
    return () => { vivo = false; };
  }, [facturaExistente?.id]);

  const datosEnvio = () => ({
    ...(!prueba ? { orden_id: order.id } : ordenCopiada ? { orden_id: ordenCopiada.id } : { producto }),
    comprador: consumidorFinal ? { tipoIdentificacion: '07' } : { ...comprador, identificacion: comprador.identificacion.trim() },
    correos,
  });

  // Vista previa calculada por el mismo servicio que emite: lo que se ve es lo que sale en la factura.
  useEffect(() => {
    if (facturaExistente?.id || resultado) return undefined;
    let vivo = true;
    const t = setTimeout(async () => {
      setCargandoVista(true);
      try {
        const v = await llamarFacturacion({ accion: prueba ? 'previsualizar_prueba' : 'previsualizar', ...datosEnvio() });
        if (vivo) { setVista(v); setProblema(null); }
      } catch (e) {
        if (vivo) { setVista(null); setProblema({ mensaje: e.message, errores: e.errores }); }
      } finally {
        if (vivo) setCargandoVista(false);
      }
    }, 600);
    return () => { vivo = false; clearTimeout(t); };
  }, [comprador, consumidorFinal, correos.join(','), !!resultado, producto, ordenCopiada]);

  const copiarOrden = async () => {
    const n = numeroBuscado.replace(/\D/g, '').replace(/^0+/, '');
    if (!n) return;
    setBuscandoOrden(true);
    setProblema(null);
    try {
      const { data, error } = await supabase.from('ordenes').select('id, order_number, cliente_id, cliente_nombre, cliente_telefono, ruc').in('order_number', [n, n.padStart(7, '0')]).limit(1);
      if (error) throw error;
      const orden = data?.[0];
      if (!orden) { setProblema({ mensaje: `No encontré la orden ${n}` }); return; }
      const { data: cliente } = orden.cliente_id ? await supabase.from('clientes').select('*').eq('id', orden.cliente_id).maybeSingle() : { data: null };
      const { correos: _delCliente, ...datos } = compradorInicial(orden, cliente ? [cliente] : []);
      setComprador(datos);
      setConsumidorFinal(!datos.identificacion);
      setOrdenCopiada(orden);
    } catch (e) {
      setProblema({ mensaje: 'No se pudo buscar la orden. Intenta de nuevo.' });
    } finally {
      setBuscandoOrden(false);
    }
  };

  const otraPrueba = () => { setResultado(null); setEnvio(null); setProblema(null); };

  const agregarCorreo = () => {
    const c = correoNuevo.trim().toLowerCase();
    if (!correoValido(c)) { setProblema({ mensaje: `"${correoNuevo}" no es un correo válido` }); return; }
    if (!correos.includes(c)) setCorreos([...correos, c]);
    setCorreoNuevo('');
  };

  const emitir = async () => {
    setEmitiendo(true);
    setProblema(null);
    try {
      const r = await llamarFacturacion({ accion: prueba ? 'emitir_prueba' : 'emitir', ...datosEnvio() });
      setResultado(r);
      if (r.correo) setEnvio({ ...r.correo, fecha: r.correo.enviado ? new Date().toISOString() : null });
      if (r.estado === 'AUTORIZADO') onEmitida?.(r);
    } catch (e) {
      setProblema({ mensaje: e.message, errores: e.errores });
      if (e.facturaId) setResultado({ factura_id: e.facturaId, estado: 'EN PROCESO', mensajes: [] });
    } finally {
      setEmitiendo(false);
    }
  };

  const consultar = async () => {
    setEmitiendo(true);
    setProblema(null);
    try {
      const r = await llamarFacturacion({ accion: 'consultar', factura_id: resultado.factura_id });
      setResultado(r);
      if (r.correo) setEnvio({ ...r.correo, fecha: r.correo.enviado ? new Date().toISOString() : null });
      if (r.estado === 'AUTORIZADO') onEmitida?.(r);
    } catch (e) {
      setProblema({ mensaje: e.message, errores: e.errores });
    } finally {
      setEmitiendo(false);
    }
  };

  const descargar = async (tipo) => {
    setDescargando(tipo);
    setProblema(null);
    try {
      descargarArchivo(await llamarFacturacion({ accion: 'descargar', factura_id: resultado.factura_id, tipo }));
    } catch (e) {
      setProblema({ mensaje: e.message });
    } finally {
      setDescargando(null);
    }
  };

  const enviarCorreo = async () => {
    setEnviando(true);
    setProblema(null);
    try {
      const r = await llamarFacturacion({ accion: 'enviar_correo', factura_id: resultado.factura_id, correos });
      setEnvio({ ...r, fecha: new Date().toISOString() });
    } catch (e) {
      setEnvio({ enviado: false, error: e.message });
    } finally {
      setEnviando(false);
    }
  };

  const editorCorreos = (
    <>
      <div className="flex flex-wrap gap-2">
        {correos.map(c => (
          <span key={c} className="inline-flex items-center gap-1 bg-blue-50 border border-blue-200 text-blue-800 rounded-full pl-3 pr-1 py-1 text-sm">
            {c}
            <button onClick={() => setCorreos(correos.filter(x => x !== c))} className="p-0.5 rounded-full hover:bg-blue-100" aria-label={`Quitar ${c}`}><X className="h-3.5 w-3.5" /></button>
          </span>
        ))}
        {!correos.length && <span className="text-sm text-amber-700">{prueba ? 'Escribe tu correo y presiona Agregar.' : 'Sin correo: la factura no se le envía al cliente.'}</span>}
      </div>
      <div className="flex gap-2">
        <input className={estiloInput} type="email" placeholder="otro@correo.com" value={correoNuevo} onChange={e => setCorreoNuevo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregarCorreo(); } }} />
        <Button type="button" variant="outline" onClick={agregarCorreo} disabled={!correoNuevo.trim()} className="gap-1 shrink-0"><Plus className="h-4 w-4" /> Agregar</Button>
      </div>
    </>
  );

  const totales = vista?.totales;
  const iva = (totales?.impuestos || []).reduce((s, i) => s + (Number(i.valor) || 0), 0);
  const listoParaEmitir = !!vista && !cargandoVista && !emitiendo;

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4 print:hidden" onClick={() => !emitiendo && !enviando && onClose()}>
      <div className="bg-white w-full max-w-3xl max-h-[95vh] flex flex-col rounded-xl shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="bg-slate-800 text-white px-5 py-4 flex items-center justify-between shrink-0">
          <h3 className="font-bold text-lg flex items-center gap-2"><FileCheck className="h-5 w-5 text-emerald-400" /> {prueba ? 'Probar la factura electrónica' : `${facturaExistente?.id ? `Factura electrónica ${facturaExistente.numero || ''}` : 'Emitir factura electrónica'} · Orden #${numeroDeOrden(order)}`}</h3>
          <button onClick={onClose} disabled={emitiendo} className="p-1 rounded hover:bg-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>

        {enPruebas && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-5 py-2 flex items-center gap-2 shrink-0">
            <FlaskConical className="h-4 w-4 shrink-0" /> {prueba
              ? <span><b>Es una PRUEBA:</b> no tiene validez, no gasta la numeración real y no cambia ninguna orden.</span>
              : <span><b>Modo PRUEBAS:</b> la factura va al ambiente de pruebas del SRI, no tiene validez y no se anota en la orden.</span>}
          </div>
        )}

        <div className="p-5 overflow-y-auto space-y-5">
          {resultado?.estado === 'CARGANDO' ? (
            <p className="text-slate-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Cargando la factura…</p>
          ) : resultado ? (
            <>
            <div className={`rounded-lg border p-4 ${resultado.estado === 'AUTORIZADO' ? 'bg-emerald-50 border-emerald-300' : ['EN PROCESO', 'NO ENVIADA'].includes(resultado.estado) ? 'bg-amber-50 border-amber-300' : 'bg-red-50 border-red-300'}`}>
              {resultado.estado === 'AUTORIZADO' ? (
                <div className="space-y-1">
                  <p className="font-bold text-emerald-800 flex items-center gap-2 text-lg"><CheckCircle2 className="h-5 w-5" /> Factura {resultado.numero} autorizada por el SRI</p>
                  <p className="text-sm text-emerald-900">Autorización: <span className="font-mono break-all">{resultado.numeroAutorizacion}</span></p>
                  {!facturaExistente?.id && <p className="text-sm text-emerald-900">{prueba ? 'Era una prueba: no cambió ninguna orden.' : enPruebas ? 'Era una prueba: la orden no cambia.' : 'El número de factura ya quedó escrito en la orden.'}</p>}
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button onClick={() => descargar('pdf')} disabled={!!descargando} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2">
                      {descargando === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} Descargar PDF
                    </Button>
                    <Button variant="outline" onClick={() => descargar('xml')} disabled={!!descargando} className="bg-white gap-2">
                      {descargando === 'xml' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} Descargar XML
                    </Button>
                  </div>
                </div>
              ) : ['EN PROCESO', 'NO ENVIADA'].includes(resultado.estado) ? (
                <div className="space-y-2">
                  <p className="font-bold text-amber-800">{resultado.estado === 'NO ENVIADA' ? 'No hubo conexión con el SRI.' : 'El SRI todavía no responde.'} La factura {resultado.numero || ''} quedó guardada.</p>
                  <p className="text-sm text-amber-900">Espera un momento y presiona "Consultar de nuevo". {prueba ? '' : 'No emitas otra factura para esta orden.'}</p>
                  <Button onClick={consultar} disabled={emitiendo} className="bg-amber-600 hover:bg-amber-700 text-white gap-2">
                    {emitiendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Consultar de nuevo
                  </Button>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="font-bold text-red-800">El SRI no autorizó la factura ({resultado.estado}).</p>
                  {(resultado.mensajes || []).map((m, i) => <p key={i} className="text-sm text-red-900">• {m.mensaje}{m.informacionAdicional ? ` — ${m.informacionAdicional}` : ''}</p>)}
                </div>
              )}
            </div>

            {resultado.estado === 'AUTORIZADO' && (
              <div className="space-y-2">
                <h4 className="font-bold text-slate-700 flex items-center gap-2"><Mail className="h-4 w-4" /> Envío por correo</h4>
                {envio?.enviado && (
                  <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2 flex gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                    Enviada a {(envio.destinos || []).join(', ')}{envio.fecha ? ` el ${fechaHora(envio.fecha)}` : ''}</p>
                )}
                {envio && !envio.enviado && envio.error && envio.error !== 'Sin correos' && (
                  <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-2 flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    No se pudo enviar el correo: {envio.error}. La factura sí está autorizada; puedes intentarlo de nuevo.</p>
                )}
                {conCorreo ? (
                  <>
                    {editorCorreos}
                    <Button onClick={enviarCorreo} disabled={enviando || !correos.length} className="bg-blue-600 hover:bg-blue-700 text-white gap-2">
                      {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {envio?.enviado ? 'Enviar de nuevo' : 'Enviar por correo'}{enPruebas ? ' (prueba)' : ''}
                    </Button>
                    {enPruebas && <p className="text-xs text-slate-500">En modo pruebas el correo dice "PRUEBA" en el asunto. Envíalo a tu propio correo, no al cliente.</p>}
                  </>
                ) : (
                  <p className="text-sm text-slate-500">El envío por correo todavía no está activado: descarga el PDF y envíalo tú.</p>
                )}
              </div>
            )}
            </>
          ) : facturaExistente?.id ? null : (
            <>
              {prueba && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-slate-700">Qué se factura en la prueba</h4>
                    <div className="flex gap-2">
                      <input className={`${estiloInput} h-9 w-44`} placeholder="Nº de orden (opcional)" value={numeroBuscado} onChange={e => setNumeroBuscado(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); copiarOrden(); } }} />
                      <Button type="button" variant="outline" onClick={copiarOrden} disabled={buscandoOrden || !numeroBuscado.trim()} className="h-9 gap-1 shrink-0">{buscandoOrden ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Copiar datos</Button>
                    </div>
                  </div>
                  {ordenCopiada ? (
                    <p className="text-sm text-blue-900 bg-blue-50 border border-blue-200 rounded-md px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <span>Con los datos de la <b>orden #{numeroDeOrden(ordenCopiada)}</b>{ordenCopiada.cliente_nombre ? ` (${ordenCopiada.cliente_nombre})` : ''}. La orden no cambia.</span>
                      <button type="button" onClick={() => setOrdenCopiada(null)} className="font-bold underline">Escribir un producto</button>
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_90px_140px] gap-3">
                      <Campo etiqueta="Producto"><input className={estiloInput} value={producto.descripcion} onChange={e => setProducto({ ...producto, descripcion: e.target.value })} /></Campo>
                      <Campo etiqueta="Cantidad"><input className={estiloInput} type="number" min="1" step="any" value={producto.cantidad} onChange={e => setProducto({ ...producto, cantidad: e.target.value })} onWheel={e => e.currentTarget.blur()} /></Campo>
                      <Campo etiqueta="Precio sin IVA"><input className={estiloInput} type="number" min="0" step="any" value={producto.precio} onChange={e => setProducto({ ...producto, precio: e.target.value })} onWheel={e => e.currentTarget.blur()} /></Campo>
                    </div>
                  )}
                </div>
              )}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-700">Datos del cliente en la factura</h4>
                  <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={consumidorFinal} onChange={e => setConsumidorFinal(e.target.checked)} className="h-4 w-4" />
                    Consumidor final (hasta $50)
                  </label>
                </div>
                {!consumidorFinal && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Campo etiqueta="RUC / Cédula / Pasaporte">
                      <input className={estiloInput} value={comprador.identificacion} onChange={e => setComprador({ ...comprador, identificacion: e.target.value })} />
                    </Campo>
                    <Campo etiqueta="Razón social / Nombre">
                      <input className={estiloInput} value={comprador.razonSocial} onChange={e => setComprador({ ...comprador, razonSocial: e.target.value })} />
                    </Campo>
                    <Campo etiqueta="Dirección">
                      <input className={estiloInput} value={comprador.direccion} onChange={e => setComprador({ ...comprador, direccion: e.target.value })} />
                    </Campo>
                    <Campo etiqueta="Teléfono">
                      <input className={estiloInput} value={comprador.telefono} onChange={e => setComprador({ ...comprador, telefono: e.target.value })} />
                    </Campo>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-700 flex items-center gap-2"><Mail className="h-4 w-4" /> Correos a los que se envía la factura</h4>
                {editorCorreos}
                <p className="text-xs text-slate-400">
                  {!conCorreo ? 'Los correos quedan guardados con la factura (el envío por correo todavía no está activado).'
                    : enPruebas ? 'En modo pruebas no se envía sola: al terminar puedes enviarla a tu correo con "Enviar por correo".'
                      : 'Al autorizarse, la factura (PDF y XML) se envía sola a estos correos.'}
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-700 flex items-center gap-2">Así saldrá la factura {cargandoVista && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}</h4>
                {vista && (
                  <div className="border border-slate-200 rounded-lg overflow-hidden text-sm">
                    <table className="w-full">
                      <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                        <tr><th className="text-left px-3 py-2">Descripción</th><th className="text-right px-3 py-2">Cant.</th><th className="text-right px-3 py-2">P. Unit. (sin IVA)</th><th className="text-right px-3 py-2">Desc.</th><th className="text-right px-3 py-2">Subtotal</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {vista.items.map((it, i) => (
                          <tr key={i}>
                            <td className="px-3 py-2">{it.descripcion}</td>
                            <td className="px-3 py-2 text-right">{it.cantidad}</td>
                            <td className="px-3 py-2 text-right">{Number(it.precioUnitario).toFixed(2)}</td>
                            <td className="px-3 py-2 text-right">{it.descuento ? Number(it.descuento).toFixed(2) : '—'}</td>
                            <td className="px-3 py-2 text-right">{dinero(r2(it.cantidad * it.precioUnitario - (it.descuento || 0)))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="bg-slate-50 px-3 py-2 space-y-0.5 text-right">
                      <p>Subtotal sin IVA: <b>{dinero(totales.totalSinImpuestos)}</b>{Number(totales.totalDescuento) > 0 && <span className="text-slate-500"> (descuento {dinero(totales.totalDescuento)})</span>}</p>
                      <p>IVA: <b>{dinero(iva)}</b></p>
                      <p className="text-base">Total factura: <b>{dinero(totales.importeTotal)}</b></p>
                      <p className="text-xs text-slate-500">Forma de pago: {vista.formaPago === '01' ? 'Efectivo (sin sistema financiero)' : 'Transferencia / tarjeta / otros con sistema financiero'}</p>
                    </div>
                  </div>
                )}
                {vista && (!prueba || ordenCopiada) && Math.abs(vista.diferencia) >= 0.01 && (
                  <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    Por el redondeo obligatorio del IVA, la factura sale por {dinero(totales.importeTotal)} y la orden es de {dinero(vista.totalOrden)} ({vista.diferencia > 0 ? '+' : ''}{dinero(vista.diferencia)}).</p>
                )}
              </div>
            </>
          )}

          {problema && (
            <div className="bg-red-50 border border-red-200 text-red-800 rounded-md px-3 py-2 text-sm space-y-1">
              <p className="font-bold flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> {problema.mensaje}</p>
              {(problema.errores || []).map((e, i) => <p key={i}>• {e}</p>)}
            </div>
          )}
        </div>

        <div className="bg-slate-100 border-t border-slate-200 px-5 py-3 flex justify-end gap-3 shrink-0">
          <Button variant="outline" onClick={onClose} disabled={emitiendo || enviando} className="bg-white">{resultado ? 'Cerrar' : 'Cancelar'}</Button>
          {prueba && resultado && !['EN PROCESO', 'NO ENVIADA'].includes(resultado.estado) && (
            <Button onClick={otraPrueba} disabled={enviando} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2"><FlaskConical className="h-4 w-4" /> Hacer otra prueba</Button>
          )}
          {!resultado && !facturaExistente?.id && (
            <Button onClick={emitir} disabled={!listoParaEmitir} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2 min-w-[200px]">
              {emitiendo ? <><Loader2 className="h-4 w-4 animate-spin" /> Enviando al SRI…</> : <><FileCheck className="h-4 w-4" /> {prueba ? 'Emitir factura de prueba' : 'Confirmar y emitir'}</>}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

export default EmitirFacturaModal;
