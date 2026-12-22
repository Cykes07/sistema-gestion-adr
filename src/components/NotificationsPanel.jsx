import React, { useState, useEffect, useMemo } from 'react';
import { monedaActual, useModulo } from '@/utils/empresa'; // 🔧 moneda de Configuración de la Empresa
import { Bell, UserPlus, Info, Receipt, FileText, ExternalLink, X, CheckCircle2, ArrowRight, Loader2, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, ShieldCheck, DollarSign, Landmark, Calendar, ShoppingCart, Scale } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '../supabaseClient';
import { isUserInList } from '@/utils/userMatch';
import { cn } from '@/lib/utils';
import { createPortal } from 'react-dom';
import StatusBadge from './StatusBadge';
import { cambioDeEstado } from '@/utils/historialEstados';
import { movimientosDeOrdenes, movimientosDeVales, sumarCaja, esMetodoEfectivo } from '@/utils/movimientosDia';

// 🔧 Devuelve las fotos de comprobante de UN pago de una orden, para verlas directo desde
// "Pagos por Verificar" sin abrir la orden. Clave: 'anticipo' | 'saldo' | 'abono_<i>'.
// Cada foto: { url, name }. Misma estructura que ordenes.comprobantes.
const comprobantesDePago = (cData, key) => {
    if (!cData) return [];
    let lista = [];
    if (key === 'anticipo') lista = cData.anticipo;
    else if (key === 'saldo') lista = cData.saldo;
    else if (String(key).startsWith('abono_')) lista = (cData.abonos || {})[String(key).slice(6)];
    return (Array.isArray(lista) ? lista : [])
        .map(p => (typeof p === 'string' ? { url: p, name: '' } : p))
        .filter(p => p && p.url);
};

// 🔧 CAMBIO 10: método de pago no-efectivo. MISMA lógica en App.jsx y OrderDetailsModal.jsx.
const esPagoNoEfectivo = (metodo) => {
    const m = String(metodo || '').toLowerCase();
    return m.includes('transfer') || m.includes('depósito') || m.includes('deposito') || m.includes('cheque') || m.includes('tarjeta');
};

// 🔧 PAGOS NO-EFECTIVO YA REGISTRADOS — la verificación del Admin es INDEPENDIENTE de la producción:
// el anticipo y cada abono cuentan desde que Ventas los registra; el saldo recién cuando la orden se
// cierra (VERIFICACIÓN/FINALIZADA), porque antes todavía no se ha cobrado. Claves: 'anticipo' |
// 'abono_<i>' | 'saldo'. MISMA lógica en NotificationsPanel.jsx, OrderDetailsModal.jsx y WorkAreaList.jsx.
const pagosNoEfectivoRegistrados = (order) => {
    const pagos = [];
    if (!order) return pagos;
    const pAnticipo = order.formaPagoAnticipo || order.forma_pago_anticipo || '';
    if (Number(order.anticipo) > 0 && esPagoNoEfectivo(pAnticipo)) {
        pagos.push({ key: 'anticipo', label: `Anticipo — ${pAnticipo}`, monto: Number(order.anticipo) });
    }
    const abonos = Array.isArray(order.abonos) ? order.abonos : [];
    abonos.forEach((a, i) => {
        const metodo = a.metodoPago || a.metodo_pago || '';
        if (Number(a.monto) > 0 && esPagoNoEfectivo(metodo)) {
            pagos.push({ key: `abono_${i}`, label: `Abono #${i + 1} — ${metodo}`, monto: Number(a.monto) });
        }
    });
    if (order.status === 'VERIFICACIÓN' || order.status === 'FINALIZADA') {
        const pSaldo = order.formaPagoSaldo || order.financials?.formaPagoSaldo || '';
        const totalAbonos = abonos.reduce((acc, a) => acc + (Number(a.monto) || 0), 0);
        const retencion = Number(order.retencion || order.financials?.retencion || 0);
        const saldoFinal = (Number(order.financials?.total) || 0) - (Number(order.anticipo) || 0) - retencion - totalAbonos;
        if (saldoFinal > 0.01 && esPagoNoEfectivo(pSaldo)) {
            pagos.push({ key: 'saldo', label: `Saldo — ${pSaldo}`, monto: saldoFinal });
        }
    }
    return pagos;
};

// Estados en los que ya no hay nada que verificar desde la bandeja.
const ESTADOS_SIN_VERIFICAR = ['FINALIZADA', 'ARCHIVADA', 'ANULADA'];
const construirPagosAVerificar = pagosNoEfectivoRegistrados;
const ordenTienePagoPorVerificar = (order) => {
    if (!order || ESTADOS_SIN_VERIFICAR.includes(order.status)) return false;
    const verificados = order.pagos_verificados || {};
    return pagosNoEfectivoRegistrados(order).some(p => !verificados[p.key]);
};

// Una orden en VERIFICACIÓN solo se finaliza con el clic del Admin en "Aprobar y Finalizar" (pedido del cliente, 14-nov):
// marcar el último check NO la finaliza, así puede corregir un clic equivocado antes de aprobar.
const saldoPendienteDe = (order) => {
    let fin = order?.financials || {};
    if (typeof fin === 'string') { try { fin = JSON.parse(fin); } catch (e) { fin = {}; } }
    const abonos = Array.isArray(order?.abonos) ? order.abonos : [];
    const totalAbonos = abonos.reduce((acc, a) => acc + (Number(a.monto) || 0), 0);
    const retencion = Number(order?.retencion || fin.retencion || 0);
    return (Number(fin.total) || 0) - (Number(order?.anticipo) || 0) - retencion - totalAbonos;
};

// 🔧 CAMBIO 9: el aviso de "jornadas sin auditar" y toda la maquinaria de
// "jornada pendiente de archivar" SOLO aplican desde esta fecha en adelante.
// Antes de septiembre 2026 hubo muchos cambios seguidos al sistema y los días
// viejos daban falsos positivos (ej. el 8 de junio salía como "pendiente"
// disque porque las cajas no estaban verificadas por Contabilidad, lo cual
// era falso). No extender hacia atrás sin revisar esto primero.
const FECHA_INICIO_AUDITORIA = '2026-09-01';

// 🔧 NUEVO: calendario propio (un <input type="date"> normal no permite marcar
// días con datos adentro del calendario nativo del navegador). Este sí lo hace:
// pinta un puntito en los días que tienen información, y deja moverse a
// CUALQUIER día — tenga datos o no — con un solo clic.
const MiniCalendario = ({ fecha, onChange, tieneDatos, colorPunto = 'bg-indigo-500', colorBoton = 'indigo' }) => {
    const [abierto, setAbierto] = useState(false);
    const [posicion, setPosicion] = useState({ top: 0, left: 0 });
    const [mesVisible, setMesVisible] = useState(() => { const d = new Date(fecha + 'T12:00:00'); d.setDate(1); return d; });
    const botonRef = React.useRef(null);

    const fechaLegible = new Date(fecha + 'T12:00:00').toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });

    // 🔧 FIX: antes el calendario usaba "absolute" dentro de la tarjeta, y como
    // las tarjetas están apiladas una debajo de otra (mismo nivel), la que
    // sigue abajo lo tapaba a medias. Ahora se calcula la posición real en la
    // pantalla (con "fixed") para que siempre aparezca completo, encima de todo.
    const abrirCalendario = () => {
        if (botonRef.current) {
            const rect = botonRef.current.getBoundingClientRect();
            const anchoCalendario = 256;
            let left = rect.right - anchoCalendario;
            if (left < 8) left = 8;
            setPosicion({ top: rect.bottom + 4, left });
        }
        setAbierto(v => !v);
    };

    const cambiarMes = (delta) => {
        const nuevo = new Date(mesVisible);
        nuevo.setMonth(nuevo.getMonth() + delta);
        setMesVisible(nuevo);
    };

    const diasDelMes = useMemo(() => {
        const anio = mesVisible.getFullYear();
        const mes = mesVisible.getMonth();
        const primerDiaSemana = new Date(anio, mes, 1).getDay(); // 0=domingo
        const totalDias = new Date(anio, mes + 1, 0).getDate();
        const celdas = [];
        for (let i = 0; i < primerDiaSemana; i++) celdas.push(null);
        for (let dia = 1; dia <= totalDias; dia++) {
            const mm = String(mes + 1).padStart(2, '0');
            const dd = String(dia).padStart(2, '0');
            celdas.push(`${anio}-${mm}-${dd}`);
        }
        return celdas;
    }, [mesVisible]);

    const colorClases = {
        indigo: 'border-indigo-300 hover:bg-indigo-50',
        red: 'border-red-300 hover:bg-red-50',
    };

    return (
        <div className="relative">
            <button
                ref={botonRef}
                onClick={abrirCalendario}
                className={cn("flex items-center gap-1.5 text-xs border rounded px-2 py-1 bg-white", colorClases[colorBoton] || colorClases.indigo)}
            >
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                {fechaLegible}
            </button>

            {abierto && (
                <>
                    <div className="fixed inset-0 z-[9998]" onClick={() => setAbierto(false)}></div>
                    <div
                        className="fixed bg-white border border-slate-200 rounded-lg shadow-2xl z-[9999] p-3 w-64"
                        style={{ top: `${posicion.top}px`, left: `${posicion.left}px` }}
                    >
                        <div className="flex items-center justify-between mb-2">
                            <button onClick={() => cambiarMes(-1)} className="p-1 hover:bg-slate-100 rounded"><ChevronLeft className="h-4 w-4" /></button>
                            <span className="text-xs font-bold text-slate-700 capitalize">{mesVisible.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}</span>
                            <button onClick={() => cambiarMes(1)} className="p-1 hover:bg-slate-100 rounded"><ChevronRight className="h-4 w-4" /></button>
                        </div>
                        <div className="grid grid-cols-7 gap-1 text-center text-[9px] font-bold text-slate-400 mb-1">
                            {['D','L','M','M','J','V','S'].map((d, i) => <div key={i}>{d}</div>)}
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                            {diasDelMes.map((diaStr, idx) => {
                                if (!diaStr) return <div key={idx}></div>;
                                const esSeleccionado = diaStr === fecha;
                                const tieneInfo = tieneDatos(diaStr);
                                const numeroDia = parseInt(diaStr.split('-')[2], 10);
                                return (
                                    <button
                                        key={idx}
                                        onClick={() => { onChange(diaStr); setAbierto(false); }}
                                        className={cn(
                                            "relative h-7 w-7 rounded-full text-[10px] font-medium flex items-center justify-center transition-colors",
                                            esSeleccionado ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"
                                        )}
                                    >
                                        {numeroDia}
                                        {tieneInfo && !esSeleccionado && <span className={cn("absolute bottom-0.5 h-1 w-1 rounded-full", colorPunto)}></span>}
                                    </button>
                                );
                            })}
                        </div>
                        <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-100 text-[9px] text-slate-400">
                            <span className={cn("h-1.5 w-1.5 rounded-full", colorPunto)}></span> Con datos guardados
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};

const NotificationsPanel = ({ 
  user, 
  orders = [], 
  staffUsers = [],
  realtimeEvents = [], 
  onClearEvent,        
  onViewOrder,
  onViewChange       
}) => {
  const [pendingVales, setPendingVales] = useState([]);
  const [loading, setLoading] = useState(true);
  const isAdmin = user?.role === 'Administrador';

  // 🔧 CAMBIO: se unifica en una sola fecha (con flechas para moverse día a día,
  // más el calendario), en vez de 3 fechas independientes — coincide con el
  // diseño de "jornada del día" que se revisa y se cierra completa de una vez.
  const hoyStr = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const [fechaMaestra, setFechaMaestra] = useState(hoyStr);
  const [dailyClosings, setDailyClosings] = useState([]);
  const [accountingReports, setAccountingReports] = useState([]);
  // Estado (CERRADO / ARCHIVADA) de TODAS las jornadas desde la fecha de inicio de auditoría. Liviano: sin la foto.
  // Antes el aviso miraba solo los últimos 60 cierres, y los días más viejos (ej. 1-sept) salían como "sin auditar".
  const [estadosJornada, setEstadosJornada] = useState({});
  const [estadosCargados, setEstadosCargados] = useState(false);
  const [todosLosVales, setTodosLosVales] = useState([]);
  const [loadingResumen, setLoadingResumen] = useState(true);
  // 🔧 NUEVO: compras recientes registradas en Inventario (Admin ve un
  // registro de cada compra, con quién la hizo, qué material, y la
  // factura/proveedor si él mismo la ingresó).
  const [comprasRecientes, setComprasRecientes] = useState([]);
  // 🔧 NUEVO: cuadres de inventario (auditorías) recientes — para que Admin
  // se entere apenas alguien ejecuta un cuadre, en vez de que quede "en el aire".
  const [cuadresRecientes, setCuadresRecientes] = useState([]);
  const [preciosInventario, setPreciosInventario] = useState({}); // { material_id: precio }
  const [fichaInventario, setFichaInventario] = useState({}); // { material_id: { unidad, tieneCosto } } (para la tarjeta de recepción)
  const [marcandoRevisado, setMarcandoRevisado] = useState(null); // id del grupo que se está guardando
  const [cerrandoDia, setCerrandoDia] = useState(false);
  const [subiendoComprobante, setSubiendoComprobante] = useState(false);
  // 🔧 CAMBIO 9: verificación MANUAL del depósito bancario del día. Admin revisa
  // la cuenta por fuera y marca este check; se guarda al instante (no espera al
  // botón de archivar). Se bloquea una vez que el día queda archivado/cerrado.
  const [depositoVerificado, setDepositoVerificado] = useState(false);
  const [guardandoDeposito, setGuardandoDeposito] = useState(false);
  // 🔧 CAMBIO 9: id del vale que se está marcando como auditado (spinner local).
  const [auditandoVale, setAuditandoVale] = useState(null);
  // 🔧 CAMBIO 9: id del grupo de auditoría cuyo detalle de descuadre está abierto.
  const [auditoriaExpandida, setAuditoriaExpandida] = useState(null);
  // 🔧 NUEVO: pestaña activa del panel derecho ('trabajo' | 'inventario') — antes
  // eran dos tarjetas apiladas y la de abajo se perdía.
  const conInventario = useModulo('inventario');
  const [bandejaTab, setBandejaTab] = useState(() => {
      const guardada = sessionStorage.getItem('bandejaNotificaciones');
      return isAdmin && (guardada === 'inventario' || guardada === 'verificacion') ? guardada : 'trabajo';
  });
  useEffect(() => { sessionStorage.setItem('bandejaNotificaciones', bandejaTab); }, [bandejaTab]);
  const tabActiva = bandejaTab === 'inventario' && !conInventario ? 'trabajo' : bandejaTab;
  // 🔧 CAMBIO 10 (Fase 2): checks de "PAGO POR VERIFICAR" que ya se guardaron en
  // esta sesión, para reflejarlos al instante sin esperar a que 'orders' (prop)
  // se vuelva a cargar. Igual para las órdenes que ya se finalizaron desde acá.
  const [pagosVerifOverride, setPagosVerifOverride] = useState({}); // { [orderId]: pagos_verificados }
  const [guardandoPago, setGuardandoPago] = useState(null); // `${orderId}:${key}` que se está guardando
  const [finalizandoOrden, setFinalizandoOrden] = useState(null); // id de la orden que se está finalizando
  const [ordenesFinalizadasLocal, setOrdenesFinalizadasLocal] = useState([]); // ids ya finalizados desde aquí
  const [ocultadasLocal, setOcultadasLocal] = useState([]); // ids que el Admin quitó de la lista con la ✕ (ya verificadas, en pasos anteriores)
  const [ordenesTocadas, setOrdenesTocadas] = useState([]); // ids con algún check marcado/desmarcado en esta sesión (siguen visibles aunque queden todos verificados)
  const [comprobantesVerif, setComprobantesVerif] = useState({}); // { [orderId]: comprobantes | null | 'error' }
  const [comprobantePreview, setComprobantePreview] = useState(null); // url de la foto abierta en grande
  const [fotoCierre, setFotoCierre] = useState(null); // 🔧 papeleta del cierre diario abierta en grande (cualquier día, también archivados)
  const comprobantesPedidos = React.useRef(new Set()); // ids ya pedidos (evita repetir la consulta cada 5s)

  // 🔧 FIX: esta función se había perdido en una edición anterior — es la que
  // hace que las flechitas de navegar día a día realmente funcionen.
  const cambiarDia = (delta) => {
      const d = new Date(fechaMaestra + 'T12:00:00');
      d.setDate(d.getDate() + delta);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      setFechaMaestra(`${d.getFullYear()}-${mm}-${dd}`);
  };

  // 🔧 NUEVO: detecta jornadas anteriores que tuvieron actividad (algún cierre
  // de caja de vendedor) pero nunca se marcaron como "CERRADO" en cierres_contables
  // — para avisar que hay que auditarlas en orden, antes de seguir avanzando.
  const jornadasSinAuditar = useMemo(() => {
      if (!estadosCargados) return [];
      const diasConActividad = new Set(dailyClosings.map(c => c.date ? String(c.date).split('T')[0].trim() : null).filter(Boolean));
      return Array.from(diasConActividad)
          .filter(fecha => fecha < hoyStr) // solo días pasados, no hoy
          .filter(fecha => fecha >= FECHA_INICIO_AUDITORIA) // 🔧 CAMBIO 9: no mirar días previos a sept-2026
          .filter(fecha => {
              // 🔧 FIX: una jornada cuenta como "auditada" tanto si está 'CERRADO'
              // (flujo viejo de Contabilidad) como 'ARCHIVADA' (flujo nuevo). Antes
              // solo miraba 'CERRADO', así que un día recién archivado seguía
              // apareciendo en el aviso "jornadas sin auditar".
              const estado = estadosJornada[fecha];
              return estado !== 'CERRADO' && estado !== 'ARCHIVADA';
          })
          .sort((a, b) => new Date(a) - new Date(b)); // más antigua primero
  }, [dailyClosings, estadosJornada, estadosCargados, hoyStr]);

  const reporteDelDiaActual = accountingReports.find(r => r.fecha === fechaMaestra);
  const comprobanteDelDia = reporteDelDiaActual?.comprobante_general || null;
  // "ARCHIVADA" = jornada archivada desde aquí con TODOS los checks. "CERRADO" =
  // estado viejo que ponía el panel de Contabilidad (ya en retiro).
  // 🔧 AJUSTE: el Admin SIEMPRE puede editar los checks y (re)archivar, aunque el
  // día figure como cerrado/archivado — es Admin. Antes había un `diaEstaCerrado`
  // que bloqueaba todos los botones; se eliminó. Solo queda `diaEstaArchivado`
  // para saber si mostrar "Archivar" o "Reabrir".
  const diaEstaArchivado = reporteDelDiaActual?.estado === 'ARCHIVADA';

  useEffect(() => {
      if (!isAdmin || loadingResumen || !fechaMaestra || accountingReports.some(r => r.fecha === fechaMaestra)) return;
      let vigente = true;
      supabase.from('cierres_contables').select('*').eq('fecha', fechaMaestra).maybeSingle().then(({ data }) => {
          if (vigente && data) setAccountingReports(prev => (prev.some(r => r.fecha === data.fecha) ? prev : [...prev, data]));
      });
      return () => { vigente = false; };
  }, [isAdmin, loadingResumen, fechaMaestra]);

  // 🔧 CAMBIO 9: al cambiar de día, sincroniza el check de depósito con lo guardado.
  useEffect(() => {
      setDepositoVerificado(reporteDelDiaActual?.deposito_verificado === true);
  }, [fechaMaestra, reporteDelDiaActual?.deposito_verificado]);

  // 🔧 PERF: archivar/reabrir/marcar el depósito se sentía LENTO porque después
  // de cada guardado se volvían a bajar ~60 filas de `cierres_contables` con
  // `select('*')` — y esas filas traen `comprobante_general` (la foto de la
  // papeleta en base64) y `detalles_vendedores`, o sea varios MB. En vez de eso,
  // actualizamos en memoria SOLO la fila del día que acabamos de escribir.
  const aplicarCambioReporteLocal = (patch, fecha = fechaMaestra) => {
      if ('estado' in patch) setEstadosJornada(prev => ({ ...prev, [fecha]: patch.estado }));
      setAccountingReports(prev => {
          const idx = prev.findIndex(r => r.fecha === fecha);
          if (idx === -1) return [{ fecha, ...patch }, ...prev];
          const copia = [...prev];
          copia[idx] = { ...copia[idx], ...patch };
          return copia;
      });
  };

  // Sube la papeleta de depósito del día y la guarda de inmediato en ESE día (antes quedaba solo en memoria hasta
  // archivar, y se veía la misma foto al pasar a otros días).
  const handleUploadComprobante = (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { alert('La imagen pesa más de 5 MB. Use una foto más liviana.'); return; }
      const fecha = fechaMaestra;
      const reader = new FileReader();
      reader.onloadend = async () => {
          setSubiendoComprobante(true);
          try {
              const { error } = await supabase.from('cierres_contables').upsert(
                  { fecha, comprobante_general: reader.result, updated_at: new Date().toISOString() },
                  { onConflict: 'fecha' }
              );
              if (error) throw error;
              aplicarCambioReporteLocal({ comprobante_general: reader.result }, fecha);
          } catch (error) {
              alert('No se pudo guardar el comprobante: ' + error.message);
          } finally {
              setSubiendoComprobante(false);
          }
      };
      reader.readAsDataURL(file);
  };

  // 🔧 CAMBIO 9: marca/desmarca "Depósito Bancario Verificado" del día y lo
  // guarda de inmediato en cierres_contables (upsert por fecha). No espera al
  // botón de archivar. El Admin puede hacerlo aunque el día ya esté
  // cerrado/archivado (es Admin).
  const toggleDepositoVerificado = async () => {
      if (!isAdmin || guardandoDeposito) return;
      const nuevoValor = !depositoVerificado;
      setDepositoVerificado(nuevoValor); // feedback inmediato
      setGuardandoDeposito(true);
      try {
          const { error } = await supabase.from('cierres_contables').upsert(
              { fecha: fechaMaestra, deposito_verificado: nuevoValor, updated_at: new Date().toISOString() },
              { onConflict: 'fecha' }
          );
          if (error) throw error;
          aplicarCambioReporteLocal({ deposito_verificado: nuevoValor });
      } catch (error) {
          setDepositoVerificado(!nuevoValor); // revertir si falló
          alert('No se pudo guardar la verificación del depósito: ' + error.message);
      } finally {
          setGuardandoDeposito(false);
      }
  };

  // 🔧 CAMBIO 9: marca un vale del día como auditado (revisado por Admin). Se
  // guarda en la columna nueva vales_caja.auditado (ver agregar_auditado_vales.sql).
  const toggleValeAuditado = async (vale) => {
      if (!isAdmin || auditandoVale) return;
      const nuevoValor = !vale.auditado;
      setAuditandoVale(vale.id);
      try {
          const { error } = await supabase.from('vales_caja').update({ auditado: nuevoValor }).eq('id', vale.id);
          if (error) throw error;
          setTodosLosVales(prev => prev.map(v => v.id === vale.id ? { ...v, auditado: nuevoValor } : v));
      } catch (error) {
          alert('No se pudo marcar el vale: ' + error.message);
      } finally {
          setAuditandoVale(null);
      }
  };

  // 🔧 NUEVO: "Finalizar y Archivar Jornada de Hoy" — misma validación y misma
  // tabla que el botón "Cerrar Día" de AccountingPanel.jsx, para no tener dos
  // lugares con lógicas distintas de cuándo se puede cerrar un día.
  const handleFinalizarJornada = async () => {
      const resumen = getResumenContableDelDia(fechaMaestra);
      // 🔧 CAMBIO 10 (traído adelante): ya NO se exige "cajas de vendedores
      // verificadas una por una" — eso lo hacía Contabilidad (rol eliminado).
      // Queda: comprobante/papeleta (si hubo efectivo) + check de depósito + vales.
      const comprobanteYaGuardado = comprobanteDelDia;
      if (!comprobanteYaGuardado && resumen.totals.cash > 0) {
          return alert('Debes subir el comprobante de depósito general de efectivo antes de finalizar.');
      }
      // 🔧 CAMBIO 9: además de las cajas y el comprobante, exige el check manual
      // de depósito bancario y que TODOS los vales del día estén auditados.
      if (!depositoVerificado) {
          return alert('Debes marcar el check "Depósito Bancario Verificado" antes de archivar la jornada.');
      }
      const valesDelDiaAux = valesPorDia[fechaMaestra] || [];
      const valesSinAuditarAux = valesDelDiaAux.filter(v => !v.auditado).length;
      if (valesSinAuditarAux > 0) {
          return alert(`No se puede archivar: faltan ${valesSinAuditarAux} vale(s) del día por auditar.`);
      }
      setCerrandoDia(true);
      try {
          const payload = {
              fecha: fechaMaestra,
              responsable: user.name,
              responsable_id: user.id,
              total_efectivo_esperado: resumen.totals.cash,
              total_transferencias_esperado: resumen.totals.transfers,
              detalles_vendedores: reporteDelDiaActual?.detalles_vendedores || [],
              comprobante_general: comprobanteDelDia,
              deposito_verificado: true,
              estado: 'ARCHIVADA',
              updated_at: new Date().toISOString()
          };
          const { error } = await supabase.from('cierres_contables').upsert(payload, { onConflict: 'fecha' });
          if (error) throw error;
          aplicarCambioReporteLocal(payload);
      } catch (error) {
          alert('Error al finalizar la jornada: ' + error.message);
      } finally {
          setCerrandoDia(false);
      }
  };

  // 🔧 AJUSTE: reabrir una jornada ya archivada / cerrada. Solo Admin. Deja el
  // día editable de nuevo (los checks se conservan) para corregir algo y volver
  // a archivarlo.
  const handleReabrirJornada = async () => {
      if (!isAdmin) return;
      if (!window.confirm('¿Reabrir esta jornada? Podrás corregir los checks y volver a archivarla.')) return;
      setCerrandoDia(true);
      try {
          const { error } = await supabase.from('cierres_contables').upsert(
              { fecha: fechaMaestra, estado: null, updated_at: new Date().toISOString() },
              { onConflict: 'fecha' }
          );
          if (error) throw error;
          aplicarCambioReporteLocal({ estado: null });
      } catch (error) {
          alert('No se pudo reabrir la jornada: ' + error.message);
      } finally {
          setCerrandoDia(false);
      }
  };

  const toLocalDateStr = (isoString) => {
    if (!isoString) return '';
    try {
        const date = new Date(isoString);
        const offsetMs = date.getTimezoneOffset() * 60 * 1000;
        return new Date(date.getTime() - offsetMs).toISOString().split('T')[0];
    } catch(e) {
        return String(isoString).split('T')[0];
    }
  };

  // Trae los cierres de caja, cierres contables, y TODOS los vales (no solo
  // pendientes) de los últimos ~60 días, para armar el resumen por día.
  useEffect(() => {
    if (!isAdmin) { setLoadingResumen(false); return; }
    const fetchResumenData = async () => {
      setLoadingResumen(true);
      try {
        const { data: closingsData } = await supabase.from('daily_closings').select('*').order('date', { ascending: false }).limit(300);
        setDailyClosings(closingsData || []);

        const { data: accData } = await supabase.from('cierres_contables').select('*').order('fecha', { ascending: false }).limit(60);
        setAccountingReports(accData || []);

        const { data: estadosData, error: errEstados } = await supabase.from('cierres_contables').select('fecha, estado').gte('fecha', FECHA_INICIO_AUDITORIA).order('fecha', { ascending: true }).limit(2000);
        if (!errEstados) {
            setEstadosJornada(Object.fromEntries((estadosData || []).map(r => [r.fecha, r.estado])));
            setEstadosCargados(true);
        }

        const { data: valesData } = await supabase.from('vales_caja').select('*').order('fecha', { ascending: false }).limit(300);
        setTodosLosVales(valesData || []);

        const { data: comprasData } = await supabase.from('historial_inventario').select('*').eq('tipo', 'INGRESO').order('created_at', { ascending: false }).limit(100);
        setComprasRecientes(comprasData || []);

        const { data: cuadresData } = await supabase.from('historial_inventario').select('*').like('motivo', 'Cuadre de Inventario:%').order('created_at', { ascending: false }).limit(50);
        setCuadresRecientes(cuadresData || []);

        const { data: inventarioData } = await supabase.from('inventario').select('id, valor_perdida, valor_compra, unidad, proveedores_lista');
        const mapaPrecios = {};
        const mapaFicha = {};
        (inventarioData || []).forEach(m => {
            mapaPrecios[m.id] = Number(m.valor_perdida || m.valor_compra) || 0;
            const tieneProveedores = Array.isArray(m.proveedores_lista) && m.proveedores_lista.length > 0;
            mapaFicha[m.id] = { unidad: m.unidad || '', tieneCosto: tieneProveedores || Number(m.valor_compra) > 0 };
        });
        setPreciosInventario(mapaPrecios);
        setFichaInventario(mapaFicha);
      } catch (error) {
        console.error("Error cargando resumen diario:", error);
      } finally {
        setLoadingResumen(false);
      }
    };
    fetchResumenData();
  }, [isAdmin]);

  // Buscar Vales Pendientes (Solo Admin)
  useEffect(() => {
    const fetchPendingVales = async () => {
      if (!isAdmin) {
          setLoading(false);
          return;
      }
      try {
        const { data, error } = await supabase
          .from('vales_caja')
          .select('*')
          .eq('status', 'PENDIENTE')
          .order('fecha', { ascending: false });
        
        if (!error && data) {
            setPendingVales(data);
        }
      } catch (error) {
        console.error("Error cargando vales", error);
      } finally {
        setLoading(false);
      }
    };

    fetchPendingVales();
  }, [isAdmin]);

  // Filtrar Órdenes Pendientes según Rol (Igual que la campanita)
  const getWorkItems = () => {
    if (!user || !orders) return [];

    return orders.filter(order => {
      if (order.status === 'ANULADA' || order.status === 'ARCHIVADA') return false;

      if (user.role === 'Administrador') return order.status === 'FINALIZADA';
      
      if (user.role === 'Vendedor') {
        const isMyOrder = isUserInList(order.vendedor_ids, order.vendedor, user);
        const isRelevantStatus = order.status === 'VENTAS' || order.status === 'VENTAS POR RETIRAR';
        return isMyOrder && isRelevantStatus;
      }

      if (user.role === 'Contabilidad') return order.status === 'CONTABILIDAD';
      if (user.role === 'Producción') return order.status === 'PRODUCCION';

      return false;
    });
  };

  const workItems = getWorkItems();
  // Admin: finalizadas por archivar, de la más antigua a la más reciente. Las finalizadas antes de guardar la hora van primero.
  const momentoFinalizada = (o) => (o.finalizada_at ? new Date(o.finalizada_at).getTime() : 0);
  const bandejaTrabajo = isAdmin
      ? [...workItems].sort((a, b) => momentoFinalizada(a) - momentoFinalizada(b) || Number(a.order_number || a.id) - Number(b.order_number || b.id))
      : workItems;
  // 🔧 CAMBIO 10 (Fase 2): + órdenes en VERIFICACIÓN esperando checks del Admin.
  const totalCount = realtimeEvents.length + workItems.length + pendingVales.length + (isAdmin ? (orders || []).filter(o => !ordenesFinalizadasLocal.includes(o.id) && (o.status === 'VERIFICACIÓN' || ordenTienePagoPorVerificar(o))).length : 0);

  // Vales agrupados por fecha (para buscar rápido los del día elegido)
  const valesPorDia = useMemo(() => {
      const grupos = {};
      todosLosVales.forEach(v => {
          if (!v.fecha) return;
          if (!grupos[v.fecha]) grupos[v.fecha] = [];
          grupos[v.fecha].push(v);
      });
      return grupos;
  }, [todosLosVales]);

  // 🔧 NUEVO: para pintar los puntos en el calendario — un día "tiene datos
  // contables" si hay un cierre de caja guardado ese día; "tiene vales" si
  // hay al menos un vale registrado ese día.
  const diasConDatosContables = useMemo(() => new Set(dailyClosings.map(c => c.date ? String(c.date).split('T')[0].trim() : null).filter(Boolean)), [dailyClosings]);
  const diasConVales = useMemo(() => new Set(Object.keys(valesPorDia)), [valesPorDia]);
  const diasConAlgunDato = useMemo(() => new Set([...diasConDatosContables, ...diasConVales]), [diasConDatosContables, diasConVales]);

  // 🔧 NUEVO: agrupa filas de historial_inventario en "sesiones" (mismo
  // usuario + mismo minuto), para mostrar un cuadre o una compra con varios
  // materiales como UNA sola tarea, tal como se ve en el diseño del cliente.
  const agruparPorSesion = (filas) => {
      const grupos = {};
      filas.forEach(f => {
          const minuto = (f.created_at || '').slice(0, 16); // "2026-09-02T14:30"
          const clave = `${f.usuario || 'Sistema'}|${minuto}`;
          if (!grupos[clave]) grupos[clave] = { id: clave, usuario: f.usuario, fecha: f.created_at, filas: [] };
          grupos[clave].filas.push(f);
      });
      return Object.values(grupos).sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  };

  // Tareas de AUDITORÍA: sesiones de cuadre con al menos una pérdida, sin revisar
  const tareasAuditoria = useMemo(() => {
      const pendientes = cuadresRecientes.filter(c => !c.revisado);
      return agruparPorSesion(pendientes).filter(g => g.filas.some(f => f.cantidad_cambio < 0));
  }, [cuadresRecientes]);

  // Tareas de RECEPCIÓN: sesiones de compra hechas por alguien que NO es
  // Admin (porque a ellos les escondimos el campo de Factura/Proveedor),
  // todavía sin costear.
  const tareasRecepcion = useMemo(() => {
      // Las reversiones de Producción son material que vuelve del taller, no una compra: quedan solo en el historial.
      const pendientes = comprasRecientes.filter(c => !c.revisado && !(c.motivo || '').includes('Fac/Ref:') && !(c.motivo || '').startsWith('Reversión de Producción'));
      return agruparPorSesion(pendientes);
  }, [comprasRecientes]);

  // 🔧 NUEVO: una sola lista con auditorías + recepciones, ordenada de más
  // reciente a más antigua (cada tarjeta conserva su estilo/rojo o verde).
  const tareasInventario = useMemo(() => {
      const audit = tareasAuditoria.map(g => ({ ...g, _tipo: 'auditoria' }));
      const recep = tareasRecepcion.map(g => ({ ...g, _tipo: 'recepcion' }));
      return [...audit, ...recep].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  }, [tareasAuditoria, tareasRecepcion]);

  // 🔧 NUEVO: "07/09/2026 - 15:30" y "(Hace 2h)" para las tarjetas de inventario.
  const fechaHoraCorta = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} - ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const tiempoTranscurrido = (iso) => {
      if (!iso) return '';
      const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
      if (isNaN(diffMin)) return '';
      if (diffMin < 1) return 'recién';
      if (diffMin < 60) return `Hace ${diffMin}m`;
      const h = Math.floor(diffMin / 60);
      if (h < 24) return `Hace ${h}h`;
      const dias = Math.floor(h / 24);
      if (dias < 30) return `Hace ${dias}d`;
      const meses = Math.floor(dias / 30);
      return `Hace ${meses} mes${meses > 1 ? 'es' : ''}`;
  };

  // Marca todas las filas de una sesión (cuadre o compra) como revisadas
  const marcarSesionRevisada = async (grupo, tipo) => {
      setMarcandoRevisado(grupo.id);
      try {
          const ids = grupo.filas.map(f => f.id);
          const { error: errRev } = await supabase.from('historial_inventario').update({ revisado: true }).in('id', ids);
          if (errRev) throw errRev;
          if (tipo === 'auditoria') setCuadresRecientes(prev => prev.map(c => ids.includes(c.id) ? { ...c, revisado: true } : c));
          else setComprasRecientes(prev => prev.map(c => ids.includes(c.id) ? { ...c, revisado: true } : c));
      } catch (error) {
          console.error('Error al marcar como revisado:', error);
          alert('No se pudo marcar como revisado: ' + (error?.message || 'error desconocido'));
      } finally {
          setMarcandoRevisado(null);
      }
  };

  // Resumen de Cierre Diario de UN día, caja por caja, con los mismos movimientos del Libro Diario General y del Reporte
  // Diario del vendedor (utils/movimientosDia.js). Caja inicio, total en caja, depósito y saldo para mañana se calculan
  // igual que en el Reporte Diario: así los tres cuadran.
  const movimientosOrdenes = useMemo(() => movimientosDeOrdenes(orders), [orders]);
  const movimientosVales = useMemo(() => movimientosDeVales(todosLosVales), [todosLosVales]);

  const getResumenContableDelDia = (fecha) => {
      const fechaDe = (c) => (c?.date ? String(c.date).split('T')[0].trim() : '');
      const closingsDelDia = dailyClosings.filter(c => fechaDe(c) === fecha);
      const reporteDelDia = accountingReports.find(r => r.fecha === fecha) || { estado: 'PENDIENTE', detalles_vendedores: [] };
      const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

      const cajas = new Map();
      const cajaDe = (clave, nombre, id) => {
          if (!cajas.has(clave)) cajas.set(clave, { nombre, id, txs: [] });
          return cajas.get(clave);
      };
      closingsDelDia.forEach(c => {
          const usr = staffUsers.find(su => String(su.id) === String(c.user_id));
          cajaDe(String(c.user_id), usr?.name || `Usuario #${String(c.user_id).substring(0, 5)}`, c.user_id);
      });
      const cajaDelMovimiento = (tx) => {
          const usr = tx.vendedorId
              ? staffUsers.find(su => String(su.id) === String(tx.vendedorId))
              : staffUsers.find(su => normalizar(su.name) === normalizar(tx.vendedor));
          if (usr) return cajaDe(String(usr.id), usr.name, usr.id);
          if (tx.vendedorId) return cajaDe(String(tx.vendedorId), tx.vendedor, tx.vendedorId);
          return cajaDe(`sin-id:${normalizar(tx.vendedor)}`, tx.vendedor, null);
      };
      const deLaCaja = (caja, tx) => (caja.id && tx.vendedorId ? String(tx.vendedorId) === String(caja.id) : normalizar(tx.vendedor) === normalizar(caja.nombre));

      [...movimientosOrdenes, ...movimientosVales].forEach(tx => { if (tx.dia === fecha) cajaDelMovimiento(tx).txs.push(tx); });

      // Caja inicio: la guardada en el cierre de ese día (días pasados); hoy, el saldo del último cierre más el efectivo de los
      // días que quedaron sin cierre (igual que el Reporte Diario del vendedor).
      const cajaInicio = (caja, closing) => {
          if (closing && fecha !== hoyStr) return Number(closing.opening_cash) || 0;
          if (!caja.id) return 0;
          const anterior = dailyClosings
              .filter(c => String(c.user_id) === String(caja.id) && fechaDe(c) && fechaDe(c) < fecha)
              .sort((a, b) => fechaDe(b).localeCompare(fechaDe(a)))[0];
          const desde = anterior ? fechaDe(anterior) : '2000-01-01';
          const flotante = [...movimientosOrdenes, ...movimientosVales]
              .filter(tx => tx.dia > desde && tx.dia < fecha && esMetodoEfectivo(tx.metodo) && deLaCaja(caja, tx))
              .reduce((acc, tx) => acc + (Number(tx.ingreso) || 0) - (Number(tx.egreso) || 0), 0);
          return (anterior ? Number(anterior.final_balance) || 0 : 0) + flotante;
      };

      const sellersData = Array.from(cajas.values()).map(caja => {
          const closing = caja.id ? closingsDelDia.find(c => String(c.user_id) === String(caja.id)) : null;
          const manuales = (Array.isArray(closing?.manual_transactions) ? closing.manual_transactions : [])
              .map(t => ({ metodo: t.paymentMethod || 'Efectivo', ingreso: Number(t.income) || 0, egreso: Number(t.expense) || 0 }));
          const suma = sumarCaja([...caja.txs, ...manuales]);
          const inicio = cajaInicio(caja, closing);
          const enCaja = inicio + suma.efectivo - suma.egresos;
          const deposito = Number(closing?.amount_to_accounting) || 0;
          const savedDetails = reporteDelDia?.detalles_vendedores || [];
          const verification = savedDetails.find(d => caja.id && d.vendedor_id ? String(d.vendedor_id) === String(caja.id) : normalizar(d.vendedor) === normalizar(caja.nombre)) || { status: 'PENDIENTE' };
          return {
              name: caja.nombre, inicio, efectivo: suma.efectivo, egresos: suma.egresos, transferencias: suma.otrosMedios,
              enCaja, deposito, saldoManana: enCaja - deposito, cerroCaja: !!closing, verification,
              hasData: caja.txs.length > 0 || !!closing,
          };
      }).filter(s => s.hasData).sort((a, b) => String(a.name).localeCompare(String(b.name)));

      const totals = sellersData.reduce((acc, curr) => {
          acc.efectivo += curr.efectivo;
          acc.transfers += curr.transferencias;
          acc.cash += curr.deposito;
          if (curr.verification.status === 'VERIFICADO') acc.verifiedCount += 1;
          return acc;
      }, { efectivo: 0, transfers: 0, cash: 0, verifiedCount: 0, totalSellers: sellersData.length });

      return { sellersData, totals, estado: reporteDelDia.estado };
  };

  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
      if (!isAdmin) return;
      const refrescar = async () => {
          if (document.visibilityState !== 'visible') return;
          setAhora(new Date());
          const [{ data: closingsData, error: e1 }, { data: valesData, error: e2 }] = await Promise.all([
              supabase.from('daily_closings').select('*').order('date', { ascending: false }).limit(300),
              supabase.from('vales_caja').select('*').order('fecha', { ascending: false }).limit(300),
          ]);
          if (!e1 && closingsData) setDailyClosings(closingsData);
          if (!e2 && valesData) setTodosLosVales(valesData);
      };
      const id = setInterval(refrescar, 60000);
      return () => clearInterval(id);
  }, [isAdmin]);

  const formatDate = (dateString) => {
    if (!dateString) return '-';
    try {
      return new Date(dateString).toLocaleDateString('es-ES', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute:'2-digit' });
    } catch (e) { return '-'; }
  };

  const formatCurrency = (amount) => new Intl.NumberFormat('en-US', { style: 'currency', currency: monedaActual() }).format(amount || 0);

  // 🔧 "Pagos por Verificar": aparecen apenas Ventas registra un pago no-efectivo (anticipo/abono), sin esperar
  // a que la orden termine de producirse. Helpers a nivel de módulo (construirPagosAVerificar). El Admin marca un
  // check por CADA pago; el saldo se agrega cuando la orden se cierra (pasa a VERIFICACIÓN).

  // Órdenes con pagos no-efectivo por verificar (en CUALQUIER paso: Ingresadas, Producción, Por Retirar...) más las
  // que ya están en VERIFICACIÓN, con el override local de checks aplicado y las finalizadas desde aquí ocultas.
  // Más reciente primero.
  const ordenesEnVerificacion = useMemo(() => {
      return (orders || [])
          .filter(o => !ordenesFinalizadasLocal.includes(o.id) && !ocultadasLocal.includes(o.id))
          .map(o => ({ ...o, pagos_verificados: pagosVerifOverride[o.id] ?? o.pagos_verificados ?? {} }))
          .filter(o => o.status === 'VERIFICACIÓN' || ordenTienePagoPorVerificar(o) || (ordenesTocadas.includes(o.id) && !ESTADOS_SIN_VERIFICAR.includes(o.status) && construirPagosAVerificar(o).length > 0))
          .sort((a, b) => new Date(b.updated_at || b.updatedAt || b.created_at || 0) - new Date(a.updated_at || a.updatedAt || a.created_at || 0));
  }, [orders, pagosVerifOverride, ordenesFinalizadasLocal, ordenesTocadas, ocultadasLocal]);

  // Trae las fotos de comprobante SOLO de las órdenes de esta bandeja (son pocas), una vez por orden.
  // 'orders' no trae la columna comprobantes (es pesada), por eso se pide aparte.
  useEffect(() => {
      if (!isAdmin || bandejaTab !== 'verificacion') return;
      const faltantes = ordenesEnVerificacion.map(o => o.id).filter(id => !comprobantesPedidos.current.has(id));
      if (faltantes.length === 0) return;
      faltantes.forEach(id => comprobantesPedidos.current.add(id));
      (async () => {
          const nuevo = {};
          try {
              const { data, error } = await supabase.from('ordenes').select('id, comprobantes').in('id', faltantes);
              if (error) throw error;
              faltantes.forEach(id => { nuevo[id] = null; });
              (data || []).forEach(r => {
                  let cData = r.comprobantes;
                  if (typeof cData === 'string') { try { cData = JSON.parse(cData); } catch (e) { cData = null; } }
                  if (Array.isArray(cData)) cData = { anticipo: cData };
                  nuevo[r.id] = cData || null;
              });
          } catch (e) {
              faltantes.forEach(id => { nuevo[id] = 'error'; });
          }
          setComprobantesVerif(prev => ({ ...prev, ...nuevo }));
      })();
  }, [isAdmin, bandejaTab, ordenesEnVerificacion]);

  // Marca/desmarca un pago puntual de una orden y lo guarda al instante.
  const toggleVerificacionPago = async (order, key) => {
      const claveGuardando = `${order.id}:${key}`;
      if (guardandoPago === claveGuardando) return;
      const actuales = order.pagos_verificados || {};
      const nuevoValor = !actuales[key];
      const actualizado = { ...actuales, [key]: nuevoValor };
      setGuardandoPago(claveGuardando);
      setPagosVerifOverride(prev => ({ ...prev, [order.id]: actualizado })); // feedback inmediato
      setOrdenesTocadas(prev => (prev.includes(order.id) ? prev : [...prev, order.id]));
      try {
          const { error } = await supabase.from('ordenes').update({ pagos_verificados: actualizado }).eq('id', order.id);
          if (error) throw error;
      } catch (error) {
          setPagosVerifOverride(prev => ({ ...prev, [order.id]: actuales })); // revertir si falló
          alert('No se pudo guardar la verificación del pago: ' + error.message);
      } finally {
          setGuardandoPago(null);
      }
  };

  // Aprueba y finaliza una orden en VERIFICACIÓN — solo con el clic del Admin y con todos los checks marcados.
  const finalizarOrdenVerificada = async (order) => {
      const pagos = construirPagosAVerificar(order);
      const faltan = pagos.filter(p => !(order.pagos_verificados || {})[p.key]);
      if (faltan.length > 0) {
          alert(`Faltan ${faltan.length} pago(s) por verificar en esta orden.`);
          return;
      }
      if (saldoPendienteDe(order) > 0.01) {
          alert('Esta orden todavía tiene saldo por cobrar.');
          return;
      }
      setFinalizandoOrden(order.id);
      try {
          // .eq('status', 'VERIFICACIÓN'): si otra persona ya la movió, no se pisa nada
          const { error } = await supabase.from('ordenes').update({ ...cambioDeEstado(order, 'FINALIZADA', user), finalizada_at: new Date().toISOString() }).eq('id', order.id).eq('status', 'VERIFICACIÓN');
          if (error) throw error;
          setOrdenesFinalizadasLocal(prev => [...prev, order.id]);
      } catch (error) {
          alert('No se pudo finalizar la orden: ' + error.message);
      } finally {
          setFinalizandoOrden(null);
      }
  };

  // 🔧 CAMBIO 9: ¿están TODOS los checks del día? Recién ahí se habilita el botón
  // "Archivar Jornada" de arriba. Mientras falte algo, la jornada sale como
  // PENDIENTE y el botón queda gris con un tooltip de qué falta.
  const resumenDelDia = useMemo(() => getResumenContableDelDia(fechaMaestra),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [fechaMaestra, dailyClosings, accountingReports, staffUsers, movimientosOrdenes, movimientosVales, hoyStr]);

  const construirEstadoArchivo = () => {
      if (!isAdmin) return { listo: false, faltantes: [] };
      if (diaEstaArchivado) return { listo: false, faltantes: [] }; // ya archivada (se muestra botón "Reabrir")
      if (fechaMaestra < FECHA_INICIO_AUDITORIA) return { listo: false, faltantes: ['Esta fecha es anterior a septiembre 2026 (no se audita).'] };
      const resumen = resumenDelDia;
      const faltantes = [];
      // 🔧 CAMBIO 10 (traído adelante): sin requisito de "cajas por vendedor".
      const comprobanteOk = comprobanteDelDia;
      if (resumen.totals.cash > 0 && !comprobanteOk) faltantes.push('Falta subir el comprobante de depósito del efectivo.');
      if (!depositoVerificado) faltantes.push('Falta marcar el check "Depósito Bancario Verificado".');
      const valesDelDia = valesPorDia[fechaMaestra] || [];
      const valesSinAuditar = valesDelDia.filter(v => !v.auditado).length;
      if (valesSinAuditar > 0) faltantes.push(`${valesSinAuditar} vale(s) del día sin auditar.`);
      return { listo: faltantes.length === 0, faltantes };
  };
  const estadoArchivo = construirEstadoArchivo();

  return (
    <div className="space-y-6 animate-in fade-in">
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 flex flex-col md:flex-row justify-between items-center gap-4">
            <div>
                <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                    <Bell className="h-6 w-6 text-blue-600" /> Centro de Notificaciones y Tareas
                </h2>
                <p className="text-slate-500">
                    Tienes <strong className="text-blue-600">{totalCount}</strong> asuntos pendientes que requieren tu atención.
                </p>
            </div>
        </div>

        {/* 🔧 NUEVO: aviso si hay jornadas anteriores sin auditar — hay que revisar
            y cerrar los días en orden, para no perder el hilo del control de caja. */}
        {isAdmin && jornadasSinAuditar.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-amber-800 text-sm font-medium">
                    <Info className="h-5 w-5 shrink-0"/>
                    <span>
                        <strong>Atención:</strong> Tienes {jornadasSinAuditar.length} jornada{jornadasSinAuditar.length > 1 ? 's' : ''} anterior{jornadasSinAuditar.length > 1 ? 'es' : ''} sin auditar ({jornadasSinAuditar[0]}). Debes revisar y cerrar los días en orden cronológico.
                    </span>
                </div>
                <Button size="sm" onClick={() => setFechaMaestra(jornadasSinAuditar[0])} className="bg-amber-500 hover:bg-amber-600 text-white shrink-0">
                    Ir a Auditar {jornadasSinAuditar[0]}
                </Button>
            </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            
            {/* COLUMNA IZQUIERDA: ALERTAS Y VALES */}
            <div className="xl:col-span-1 space-y-6">
                
            {/* 🔧 NUEVO: navegación de la jornada (flechas + calendario), estado del
                día, y el botón de finalizar/archivar — todo sobre UNA sola fecha. */}
            {isAdmin && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-3 flex items-center gap-2 flex-wrap">
                    <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-1 py-1">
                        <button onClick={() => cambiarDia(-1)} className="p-1.5 hover:bg-slate-200 rounded"><ChevronLeft className="h-4 w-4 text-slate-500"/></button>
                        <MiniCalendario fecha={fechaMaestra} onChange={setFechaMaestra} tieneDatos={(d) => diasConAlgunDato.has(d)} colorPunto="bg-purple-500" colorBoton="indigo" />
                        <button onClick={() => cambiarDia(1)} disabled={fechaMaestra >= hoyStr} className="p-1.5 hover:bg-slate-200 rounded disabled:opacity-30 disabled:hover:bg-transparent"><ChevronRight className="h-4 w-4 text-slate-500"/></button>
                    </div>
                    <span className={cn("text-xs font-bold px-3 py-2 rounded-lg uppercase", diaEstaArchivado ? "bg-green-100 text-green-700" : fechaMaestra === hoyStr ? "bg-blue-100 text-blue-700" : "bg-yellow-100 text-yellow-700")}>
                        {diaEstaArchivado ? 'Jornada Archivada' : fechaMaestra === hoyStr ? 'Hoy - En Curso' : 'Pendiente'}
                    </span>
                    {diaEstaArchivado ? (
                        <Button
                            onClick={handleReabrirJornada}
                            disabled={cerrandoDia}
                            variant="outline"
                            className="gap-2 border-amber-300 text-amber-700 hover:bg-amber-50"
                        >
                            {cerrandoDia ? <Loader2 className="h-4 w-4 animate-spin"/> : <ChevronLeft className="h-4 w-4"/>}
                            Reabrir Jornada
                        </Button>
                    ) : (
                        <div className="flex flex-col items-start gap-1">
                            <Button
                                onClick={handleFinalizarJornada}
                                disabled={cerrandoDia || !estadoArchivo.listo}
                                title={estadoArchivo.listo ? 'Archivar esta jornada' : 'Faltan pasos para archivar:\n• ' + estadoArchivo.faltantes.join('\n• ')}
                                className="bg-indigo-600 hover:bg-indigo-700 text-white gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {cerrandoDia ? <Loader2 className="h-4 w-4 animate-spin"/> : <CheckCircle2 className="h-4 w-4"/>}
                                Archivar Jornada
                            </Button>
                            {!estadoArchivo.listo && estadoArchivo.faltantes.length > 0 && (
                                <span className="text-[10px] text-slate-400 max-w-[260px] text-left leading-tight">
                                    Faltan {estadoArchivo.faltantes.length} paso(s): {estadoArchivo.faltantes[0]}
                                </span>
                            )}
                        </div>
                    )}
                </div>
            )}
                {/* CONTROL Y CIERRE CONTABLE (solo Admin) — antes era "Alertas Recientes" */}
                {isAdmin ? (
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                        <div className="bg-slate-50 p-4 border-b border-slate-200 flex justify-between items-center gap-2">
                            <div>
                                <h3 className="font-bold text-slate-700 flex items-center gap-2">
                                    <ShieldCheck className="h-4 w-4 text-indigo-500"/> Resumen de Cierre Diario
                                </h3>
                                <p className="text-[10px] text-slate-400 mt-0.5">
                                    Fecha: {new Date(fechaMaestra + 'T12:00:00').toLocaleDateString('es-ES')}
                                    {fechaMaestra === hoyStr && !diaEstaArchivado && <> · <span className="font-bold text-blue-600">{ahora.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false })} (Tiempo real)</span></>}
                                </p>
                            </div>
                            <span className={cn("text-[10px] font-bold px-2 py-1 rounded-full uppercase", diaEstaArchivado ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-700")}>
                                {diaEstaArchivado ? 'Archivada' : 'Pendiente'}
                            </span>
                        </div>
                        <div className="p-4">
                            {loadingResumen ? (
                                <div className="p-8 text-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin mx-auto"/></div>
                            ) : (() => {
                                const resumen = resumenDelDia;
                                const comprobanteActual = comprobanteDelDia;
                                const dato = (etiqueta, valor, clase = 'text-slate-700') => (
                                    <div className="min-w-0">
                                        <p className="text-[9px] font-bold uppercase text-slate-400 truncate">{etiqueta}</p>
                                        <p className={cn("text-[11px] font-bold tabular-nums", clase)}>{formatCurrency(valor)}</p>
                                    </div>
                                );
                                return (
                                    <div className="text-xs space-y-3">
                                        <p className="flex items-start gap-1.5 text-[10px] leading-snug text-blue-700 bg-blue-50 border border-blue-100 rounded p-2">
                                            <Info className="h-3.5 w-3.5 shrink-0 mt-px"/>
                                            {diaEstaArchivado
                                                ? 'Jornada archivada: estos son los montos finales del día.'
                                                : 'Se actualiza con cada venta, abono y vale. En la noche cada vendedor cierra su caja y registra su depósito; ahí se confirma el monto a depositar.'}
                                        </p>
                                        <div className="grid grid-cols-3 gap-2">
                                            <div className="bg-green-50 border border-green-200 rounded p-2 min-w-0">
                                                <div className="flex items-center gap-1 text-green-700 text-[9px] font-bold uppercase"><DollarSign className="h-3 w-3"/> Efectivo</div>
                                                <p className="text-sm font-black text-green-700 tabular-nums">{formatCurrency(resumen.totals.efectivo)}</p>
                                            </div>
                                            <div className="bg-slate-50 border border-slate-200 rounded p-2 min-w-0">
                                                <div className="flex items-center gap-1 text-slate-600 text-[9px] font-bold uppercase"><Landmark className="h-3 w-3"/> Transf.</div>
                                                <p className="text-sm font-black text-slate-800 tabular-nums">{formatCurrency(resumen.totals.transfers)}</p>
                                            </div>
                                            <div className="bg-blue-50 border border-blue-200 rounded p-2 min-w-0" title="Ventas nuevas + abonos del día, en efectivo y otros medios">
                                                <div className="text-blue-700 text-[9px] font-bold uppercase truncate">Ingresos hoy</div>
                                                <p className="text-sm font-black text-blue-700 tabular-nums">{formatCurrency(resumen.totals.efectivo + resumen.totals.transfers)}</p>
                                                <p className="text-[9px] text-blue-500 leading-none">ventas + abonos</p>
                                            </div>
                                        </div>

                                        {/* Comprobante general de depósito */}
                                        <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded p-2">
                                            <span className={cn("flex items-center gap-1.5 font-medium", comprobanteActual ? "text-green-700" : "text-slate-400")}>
                                                {comprobanteActual ? <CheckCircle2 className="h-3.5 w-3.5"/> : <Info className="h-3.5 w-3.5"/>}
                                                {comprobanteActual ? 'Comprobante Adjunto' : 'Sin comprobante'}
                                            </span>
                                            {comprobanteActual ? (
                                                <>
                                                    {/* 🔧 Antes era solo una miniatura sin clic: no se podía ver la papeleta de días anteriores. */}
                                                    <span className="flex items-center gap-2">
                                                        <label className="text-[10px] text-slate-500 font-bold cursor-pointer hover:underline" title="Reemplazar la foto de este día">
                                                            {subiendoComprobante ? <Loader2 className="h-3 w-3 animate-spin"/> : 'Cambiar'} <input type="file" accept="image/*" className="hidden" disabled={subiendoComprobante} onChange={handleUploadComprobante}/>
                                                        </label>
                                                        <button type="button" onClick={() => setFotoCierre(comprobanteActual)} title="Ver comprobante en grande" className="rounded border border-slate-300 overflow-hidden hover:ring-2 hover:ring-indigo-400 transition">
                                                            <img src={comprobanteActual} className="h-8 w-8 object-cover" alt="comprobante"/>
                                                        </button>
                                                    </span>
                                                    {fotoCierre && createPortal(
                                                        <div className="fixed inset-0 z-[200] bg-black/85 flex items-center justify-center p-4" onClick={() => setFotoCierre(null)}>
                                                            <button type="button" className="absolute top-4 right-4 text-white p-2 bg-white/10 hover:bg-white/20 rounded-full" onClick={() => setFotoCierre(null)} title="Cerrar"><X className="h-7 w-7" /></button>
                                                            <img src={fotoCierre} alt="Comprobante de depósito" className="max-w-full max-h-[92vh] rounded shadow-2xl" onClick={(e) => e.stopPropagation()} />
                                                        </div>,
                                                        document.body
                                                    )}
                                                </>
                                            ) : (
                                                <label className="text-[10px] text-indigo-600 font-bold cursor-pointer hover:underline">
                                                    {subiendoComprobante ? <Loader2 className="h-3 w-3 animate-spin inline"/> : 'Subir'} <input type="file" accept="image/*" className="hidden" disabled={subiendoComprobante} onChange={handleUploadComprobante}/>
                                                </label>
                                            )}
                                        </div>

                                        {/* 🔧 CAMBIO 9: check manual de depósito bancario — lo marca Admin
                                            tras verificar el ingreso en la cuenta. Se guarda al instante. */}
                                        <button
                                            type="button"
                                            onClick={toggleDepositoVerificado}
                                            disabled={guardandoDeposito}
                                            className={cn(
                                                "w-full flex items-center justify-between rounded p-2 border transition-colors text-left",
                                                depositoVerificado ? "bg-green-50 border-green-300" : "bg-white border-slate-200 hover:bg-slate-50",
                                                guardandoDeposito && "opacity-60 cursor-not-allowed"
                                            )}
                                        >
                                            <span className={cn("flex items-center gap-1.5 font-medium", depositoVerificado ? "text-green-700" : "text-slate-500")}>
                                                {guardandoDeposito ? <Loader2 className="h-3.5 w-3.5 animate-spin"/> : <Landmark className="h-3.5 w-3.5"/>}
                                                Depósito Bancario Verificado
                                            </span>
                                            <span className={cn("h-4 w-4 rounded border flex items-center justify-center shrink-0", depositoVerificado ? "bg-green-600 border-green-600" : "border-slate-300")}>
                                                {depositoVerificado && <CheckCircle2 className="h-3 w-3 text-white"/>}
                                            </span>
                                        </button>

                                        <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded p-2">
                                            <div className="min-w-0">
                                                <p className="font-bold text-slate-700">Monto a depositar</p>
                                                <p className="text-[10px] text-slate-400 leading-tight">
                                                    {diaEstaArchivado ? 'Total de los depósitos de las cajas.' : 'Suma de los depósitos que registró cada vendedor al cerrar su caja.'}
                                                </p>
                                            </div>
                                            <span className="shrink-0 text-sm font-black text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 tabular-nums">{formatCurrency(resumen.totals.cash)}</span>
                                        </div>

                                        {resumen.sellersData.length > 0 ? (
                                            <div className="bg-white border border-slate-200 rounded divide-y divide-slate-100">
                                                {resumen.sellersData.map((s, i) => (
                                                    <div key={i} className="px-2 py-2">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span className="font-bold text-slate-700 uppercase truncate">{s.name}</span>
                                                            <span className="shrink-0 text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-0.5 tabular-nums" title="Saldo para mañana = total en caja − depósito">
                                                                Mañana {formatCurrency(s.saldoManana)}
                                                            </span>
                                                        </div>
                                                        <div className="grid grid-cols-3 gap-x-2 gap-y-1 mt-1">
                                                            {dato('Caja inicio', s.inicio)}
                                                            {dato('Efectivo hoy', s.efectivo, 'text-green-700')}
                                                            {dato('Transf. hoy', s.transferencias, 'text-slate-700')}
                                                            {dato('Egresos', s.egresos, s.egresos > 0 ? 'text-red-600' : 'text-slate-400')}
                                                            {dato('Total en caja', s.enCaja, 'text-slate-900')}
                                                            {s.cerroCaja ? dato('Depósito', s.deposito) : (
                                                                <div className="min-w-0" title="El vendedor todavía no cierra su caja de este día">
                                                                    <p className="text-[9px] font-bold uppercase text-slate-400">Depósito</p>
                                                                    <p className="text-[11px] font-bold text-slate-400">Sin cierre</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-slate-400 italic text-center py-2">Sin movimientos para esta fecha.</p>
                                        )}
                                        {/* 🔧 CAMBIO 10: se quitó el botón "Ir a Control Contable"
                                            (pantalla eliminada junto con el rol Contabilidad). */}
                                    </div>
                                );
                            })()}
                        </div>
                    </div>
                ) : (
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                    <div className="bg-slate-50 p-4 border-b border-slate-200 flex justify-between items-center">
                        <h3 className="font-bold text-slate-700 flex items-center gap-2">
                            <Info className="h-4 w-4 text-blue-500"/> Alertas Recientes
                        </h3>
                        <span className="bg-blue-100 text-blue-800 text-xs font-bold px-2 py-0.5 rounded-full">{realtimeEvents.length}</span>
                    </div>
                    <div className="divide-y divide-slate-100 max-h-[400px] overflow-y-auto">
                        {realtimeEvents.length > 0 ? realtimeEvents.map(event => (
                            <div key={event.id} className="p-4 hover:bg-slate-50 transition-colors flex items-start gap-3 relative group">
                                <div className="mt-0.5">
                                    {event.type === 'assignment' ? <UserPlus className="h-5 w-5 text-blue-600"/> : <Info className="h-5 w-5 text-purple-600"/>}
                                </div>
                                <div className="flex-1 min-w-0 pr-6">
                                    <p className="text-sm font-bold text-slate-800">{event.title}</p>
                                    <p className="text-xs text-slate-600 mt-1">{event.message}</p>
                                </div>
                                <button onClick={() => onClearEvent(event.id)} className="absolute top-4 right-4 text-slate-300 hover:text-slate-600 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        )) : (
                            <div className="p-8 text-center text-slate-400 text-sm italic">No hay alertas nuevas.</div>
                        )}
                    </div>
                </div>
                )}

                {/* VALES DE CAJA (Admin: todos los del día elegido — antes solo mostraba los pendientes) */}
                {isAdmin ? (() => {
                    const valesDelDia = valesPorDia[fechaMaestra] || [];
                    const totalEgresos = valesDelDia.reduce((acc, v) => acc + Number(v.monto || 0), 0);
                    return (
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                        <div className="bg-red-50 p-4 border-b border-red-100">
                            <div className="flex justify-between items-center gap-2 mb-1">
                                <h3 className="font-bold text-red-800 flex items-center gap-2">
                                    <Receipt className="h-4 w-4"/> Vales Emitidos {fechaMaestra === hoyStr ? 'Hoy' : ''}
                                </h3>
                                <span className="text-sm font-black text-red-600">-${totalEgresos.toFixed(2)}</span>
                            </div>
                            <p className="text-[10px] text-slate-400">
                                Fecha: {new Date(fechaMaestra + 'T12:00:00').toLocaleDateString('es-ES')} · Total Egresos
                                {valesDelDia.length > 0 && (
                                    <> · <span className={cn("font-bold", valesDelDia.every(v => v.auditado) ? "text-green-600" : "text-amber-600")}>
                                        {valesDelDia.filter(v => v.auditado).length}/{valesDelDia.length} auditados
                                    </span></>
                                )}
                            </p>
                        </div>
                        <div className="p-4 space-y-2 max-h-[500px] overflow-y-auto">
                            {loadingResumen ? (
                                <div className="p-8 text-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin mx-auto"/></div>
                            ) : (
                                <>
                                    {valesDelDia.length > 0 ? (
                                        valesDelDia.map(vale => (
                                            <div key={vale.id} className="flex justify-between items-start gap-2 py-2 border-b border-slate-100 last:border-0">
                                                <div className="min-w-0">
                                                    <p className="text-xs font-bold text-slate-800">VC-{String(vale.id).padStart(5, '0')} · {vale.vendedor}</p>
                                                    <p className="text-[10px] text-slate-500 truncate">{vale.concepto}</p>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <span className="text-xs font-black text-red-600">-{formatCurrency(vale.monto)}</span>
                                                    {/* 🔧 CAMBIO 9: check de auditoría por vale */}
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleValeAuditado(vale)}
                                                        disabled={auditandoVale === vale.id}
                                                        className={cn(
                                                            "text-[10px] font-bold px-2 py-1 rounded border flex items-center gap-1 transition-colors",
                                                            vale.auditado ? "bg-green-100 border-green-300 text-green-700" : "bg-white border-slate-300 text-slate-500 hover:bg-slate-50",
                                                            auditandoVale === vale.id && "opacity-60 cursor-not-allowed"
                                                        )}
                                                    >
                                                        {auditandoVale === vale.id ? <Loader2 className="h-3 w-3 animate-spin"/> : <CheckCircle2 className="h-3 w-3"/>}
                                                        {vale.auditado ? 'Auditado' : 'Auditar'}
                                                    </button>
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="py-6 text-center text-slate-400 text-sm italic">Sin vales registrados esta fecha.</div>
                                    )}
                                    <Button size="sm" variant="outline" className="w-full text-xs h-7 border-red-200 text-red-700 hover:bg-red-50" onClick={() => onViewChange('vales')}>
                                        Ver todos los vales <ArrowRight className="h-3 w-3 ml-1" />
                                    </Button>
                                </>
                            )}
                        </div>
                    </div>
                    );
                })() : null}

            </div>

            {/* COLUMNA DERECHA: pestañas — Bandeja de Trabajo / Tareas de Inventario
                🔧 NUEVO: antes eran dos tarjetas apiladas y la de abajo se perdía
                (además la página quedaba en blanco más abajo). Ahora es UN panel
                con dos pestañas y scroll interno. */}
            <div className="xl:col-span-2">
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                    <div className="bg-slate-50 border-b border-slate-200 flex items-stretch overflow-x-auto">
                        <button
                            onClick={() => setBandejaTab('trabajo')}
                            className={cn(
                                "px-4 py-3 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap",
                                tabActiva === 'trabajo' ? "border-indigo-500 text-indigo-600 bg-white" : "border-transparent text-slate-500 hover:text-slate-700"
                            )}
                        >
                            <FileText className="h-4 w-4"/> Bandeja de Trabajo ({user?.role})
                            <span className="bg-indigo-100 text-indigo-800 text-[10px] font-bold px-2 py-0.5 rounded-full">{workItems.length}</span>
                        </button>
                        {isAdmin && conInventario && (
                            <button
                                onClick={() => setBandejaTab('inventario')}
                                className={cn(
                                    "px-4 py-3 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap",
                                    bandejaTab === 'inventario' ? "border-indigo-500 text-indigo-600 bg-white" : "border-transparent text-slate-500 hover:text-slate-700"
                                )}
                            >
                                <FileText className="h-4 w-4"/> Tareas de Inventario
                                <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full", tareasInventario.length > 0 ? "bg-red-100 text-red-700" : "bg-slate-200 text-slate-500")}>{tareasInventario.length}</span>
                            </button>
                        )}
                        {/* 🔧 CAMBIO 10 (Fase 2): pestaña nueva — órdenes con pago no-efectivo
                            esperando que Admin marque el check de cada pago. */}
                        {isAdmin && (
                            <button
                                onClick={() => setBandejaTab('verificacion')}
                                className={cn(
                                    "px-4 py-3 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap",
                                    bandejaTab === 'verificacion' ? "border-indigo-500 text-indigo-600 bg-white" : "border-transparent text-slate-500 hover:text-slate-700"
                                )}
                            >
                                <ShieldCheck className="h-4 w-4"/> Pagos por Verificar
                                <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full", ordenesEnVerificacion.length > 0 ? "bg-fuchsia-100 text-fuchsia-700" : "bg-slate-200 text-slate-500")}>{ordenesEnVerificacion.length}</span>
                            </button>
                        )}
                    </div>

                    {isAdmin && tabActiva === 'verificacion' ? (
                        <>
                        <div className="divide-y divide-slate-100 max-h-[75vh] overflow-y-auto">
                            {ordenesEnVerificacion.length === 0 ? (
                                <div className="p-12 text-center text-slate-400">
                                    <CheckCircle2 className="h-10 w-10 text-green-400 mx-auto mb-2" />
                                    <p className="text-sm">No hay pagos pendientes de verificar.</p>
                                </div>
                            ) : ordenesEnVerificacion.map(order => {
                                const pagos = construirPagosAVerificar(order);
                                const verificados = order.pagos_verificados || {};
                                const faltan = pagos.filter(p => !verificados[p.key]).length;
                                const todoListo = faltan === 0;
                                return (
                                    <div key={order.id} className="p-4 bg-fuchsia-50/40">
                                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-2">
                                            <div>
                                                <p className="text-sm font-bold text-fuchsia-900">
                                                    Orden #{String(order.orderNumber || order.order_number || order.id).padStart(7, '0')} — {order.cliente || order.cliente_nombre}
                                                </p>
                                                <p className="text-[10px] text-slate-400 mt-0.5">{order.tipoLetrero || order.tipo_trabajo}</p>
                                                <div className="flex items-center gap-2 flex-wrap mt-1.5">
                                                    <span className="text-[10px] font-bold uppercase text-slate-400">Paso actual:</span>
                                                    <StatusBadge status={order.status} />
                                                    <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", todoListo ? "bg-green-100 text-green-700 border-green-200" : "bg-amber-100 text-amber-700 border-amber-200")}>
                                                        {pagos.length - faltan}/{pagos.length} verificado{pagos.length - faltan === 1 ? '' : 's'}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <Button size="sm" variant="outline" className="text-xs h-8 border-fuchsia-300 text-fuchsia-700 hover:bg-fuchsia-100" onClick={() => onViewOrder(order)}>
                                                    Ver Orden <ExternalLink className="h-3 w-3 ml-1"/>
                                                </Button>
                                                {todoListo && order.status !== 'VERIFICACIÓN' && (
                                                    <Button size="sm" variant="outline" title="Ya está todo verificado: quitar de la lista" className="text-xs h-8 px-2 border-slate-300 text-slate-500 hover:bg-red-50 hover:text-red-600 hover:border-red-300" onClick={() => setOcultadasLocal(prev => [...prev, order.id])}>
                                                        <X className="h-4 w-4"/>
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                        <div className="bg-white border border-fuchsia-200 rounded-lg overflow-hidden">
                                            {pagos.map(pago => {
                                                const clave = `${order.id}:${pago.key}`;
                                                const marcado = !!verificados[pago.key];
                                                const cData = comprobantesVerif[order.id];
                                                const fotos = comprobantesDePago(cData && cData !== 'error' ? cData : null, pago.key);
                                                return (
                                                    <div key={pago.key} className={cn("flex items-stretch border-t border-fuchsia-100 first:border-t-0 transition-colors", marcado ? "bg-green-50" : "hover:bg-slate-50")}>
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleVerificacionPago(order, pago.key)}
                                                            disabled={guardandoPago === clave}
                                                            className={cn("flex-1 flex items-center justify-between gap-2 px-3 py-2 text-left", guardandoPago === clave && "opacity-60 cursor-not-allowed")}
                                                        >
                                                            <span className={cn("text-xs font-medium", marcado ? "text-green-700" : "text-slate-600")}>{pago.label}</span>
                                                            <span className="flex items-center gap-2 shrink-0">
                                                                <span className="text-xs font-bold text-slate-700">{formatCurrency(pago.monto)}</span>
                                                                <span className={cn("h-4 w-4 rounded border flex items-center justify-center", marcado ? "bg-green-600 border-green-600" : "border-slate-300")}>
                                                                    {guardandoPago === clave ? <Loader2 className="h-3 w-3 animate-spin text-slate-400"/> : marcado && <CheckCircle2 className="h-3 w-3 text-white"/>}
                                                                </span>
                                                            </span>
                                                        </button>
                                                        <div className="flex items-center gap-1.5 pl-2 pr-2 shrink-0 border-l border-fuchsia-100">
                                                            {cData === undefined ? (
                                                                <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-300"/>
                                                            ) : fotos.length > 0 ? (
                                                                fotos.map((f, idx) => (
                                                                    <button key={idx} type="button" onClick={() => setComprobantePreview(f.url)} title={`Ver comprobante${f.name ? ' — ' + f.name : ''}`} className="h-10 w-10 rounded border border-fuchsia-200 overflow-hidden bg-white hover:ring-2 hover:ring-fuchsia-400 transition">
                                                                        <img src={f.url} alt="Comprobante" className="h-full w-full object-cover" loading="lazy" />
                                                                    </button>
                                                                ))
                                                            ) : (
                                                                <span className="text-[10px] font-bold text-red-500 whitespace-nowrap" title={cData === 'error' ? 'No se pudo cargar el comprobante' : 'El vendedor no adjuntó comprobante de este pago'}>{cData === 'error' ? 'No cargó' : 'Sin comprobante'}</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                        {order.status !== 'VERIFICACIÓN' ? (
                                            <p className="text-[10px] text-slate-500 mt-2 text-right">
                                                La orden sigue en <strong>{order.status}</strong>: revisa y marca los pagos ya. {todoListo ? 'Ya está todo verificado: quítala de la lista con la ✕.' : 'Cuando Ventas la cierre, si el saldo es no efectivo aparecerá aquí para verificarlo.'}
                                            </p>
                                        ) : (
                                        <div className="flex justify-end mt-2">
                                            <Button
                                                size="sm"
                                                disabled={!todoListo || finalizandoOrden === order.id}
                                                title={todoListo ? 'Aprobar y finalizar la orden' : `Faltan ${faltan} pago(s) por verificar`}
                                                className="text-xs h-8 bg-fuchsia-600 hover:bg-fuchsia-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                                                onClick={() => finalizarOrdenVerificada(order)}
                                            >
                                                {finalizandoOrden === order.id ? <Loader2 className="h-3 w-3 animate-spin mr-1"/> : <CheckCircle2 className="h-3 w-3 mr-1"/>}
                                                Aprobar y Finalizar
                                            </Button>
                                        </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        {comprobantePreview && createPortal(
                            <div className="fixed inset-0 z-[200] bg-black/85 flex items-center justify-center p-4" onClick={() => setComprobantePreview(null)}>
                                <button type="button" className="absolute top-4 right-4 text-white p-2 bg-white/10 hover:bg-white/20 rounded-full" onClick={() => setComprobantePreview(null)} title="Cerrar"><X className="h-7 w-7" /></button>
                                <img src={comprobantePreview} alt="Comprobante de pago" className="max-w-full max-h-[92vh] rounded shadow-2xl" onClick={(e) => e.stopPropagation()} />
                            </div>,
                            document.body
                        )}
                        </>
                    ) : isAdmin && tabActiva === 'inventario' ? (
                        <div className="divide-y divide-slate-100 max-h-[75vh] overflow-y-auto">
                            {tareasInventario.length === 0 ? (
                                <div className="p-12 text-center text-slate-400">
                                    <CheckCircle2 className="h-10 w-10 text-green-400 mx-auto mb-2" />
                                    <p className="text-sm">No hay tareas de inventario pendientes.</p>
                                </div>
                            ) : tareasInventario.map(grupo => {
                                const sello = (
                                    <p className="text-[10px] font-medium text-slate-400 mt-0.5">
                                        {fechaHoraCorta(grupo.fecha)} <span className="text-slate-500">({tiempoTranscurrido(grupo.fecha)})</span>
                                    </p>
                                );
                                if (grupo._tipo === 'auditoria') {
                                    const perdidaTotal = grupo.filas.reduce((acc, f) => {
                                        if (f.cantidad_cambio >= 0) return acc;
                                        return acc + (Math.abs(f.cantidad_cambio) * (preciosInventario[f.material_id] || 0));
                                    }, 0);
                                    const detalles = grupo.filas.map(f => `${f.material_nombre} (${f.cantidad_cambio > 0 ? '+' : ''}${f.cantidad_cambio})`).join(', ');
                                    const estaExpandida = auditoriaExpandida === grupo.id;
                                    const irARevisarDescuadre = () => {
                                        try {
                                            sessionStorage.setItem('descuadreARevisar', JSON.stringify({
                                                usuario: grupo.usuario || 'Sistema',
                                                fecha: grupo.fecha,
                                                perdidaTotal,
                                                filas: grupo.filas.map(f => ({
                                                    material_nombre: f.material_nombre,
                                                    cantidad_cambio: f.cantidad_cambio,
                                                    cantidad_resultante: f.cantidad_resultante,
                                                    motivo: f.motivo,
                                                    perdida: f.cantidad_cambio < 0 ? Math.abs(f.cantidad_cambio) * (preciosInventario[f.material_id] || 0) : 0,
                                                })),
                                            }));
                                        } catch (e) { /* sessionStorage no disponible: seguimos igual */ }
                                        onViewChange('inventario-gestionar');
                                    };
                                    return (
                                        <div key={grupo.id} className="p-4 bg-red-50/50">
                                            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
                                                <div className="flex items-start gap-3">
                                                    <Info className="h-5 w-5 text-red-500 shrink-0 mt-0.5"/>
                                                    <div>
                                                        <p className="text-sm font-bold text-red-800">AUDITORÍA: DESCUADRE CON PÉRDIDA REGISTRADO POR {(grupo.usuario || '').toUpperCase()}</p>
                                                        {sello}
                                                        <p className="text-xs text-slate-600 mt-0.5">
                                                            {perdidaTotal > 0 && <>Pérdida monetaria: <span className="font-bold">{formatCurrency(perdidaTotal)}</span>. </>}
                                                            Detalles: {detalles}.
                                                        </p>
                                                        <button onClick={() => setAuditoriaExpandida(estaExpandida ? null : grupo.id)} className="text-[11px] font-bold text-red-600 hover:underline mt-1">
                                                            {estaExpandida ? 'Ocultar detalle ▲' : 'Ver detalle del descuadre ▼'}
                                                        </button>
                                                    </div>
                                                </div>
                                                <div className="flex gap-2 shrink-0 self-end md:self-center">
                                                    <Button size="sm" variant="outline" className="text-xs h-8 border-red-300 text-red-700 hover:bg-red-100" onClick={irARevisarDescuadre}>
                                                        Revisar Descuadre
                                                    </Button>
                                                    <Button size="sm" className="text-xs h-8 bg-red-600 hover:bg-red-700 text-white" disabled={marcandoRevisado === grupo.id} onClick={() => marcarSesionRevisada(grupo, 'auditoria')}>
                                                        {marcandoRevisado === grupo.id ? <Loader2 className="h-3 w-3 animate-spin mr-1"/> : <CheckCircle2 className="h-3 w-3 mr-1"/>} Marcar como revisado
                                                    </Button>
                                                </div>
                                            </div>
                                            {estaExpandida && (
                                                <div className="mt-3 bg-white border border-red-200 rounded-lg overflow-hidden">
                                                    <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 px-3 py-1.5 bg-red-50 text-[9px] font-bold text-red-400 uppercase">
                                                        <span>Material</span><span className="text-right">Diferencia</span><span className="text-right">Quedó en</span><span className="text-right">Pérdida</span>
                                                    </div>
                                                    {grupo.filas.map((f, fi) => (
                                                        <div key={fi} className="px-3 py-2 border-t border-red-100">
                                                            <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 items-center text-[11px]">
                                                                <span className="font-medium text-slate-700">{f.material_nombre}</span>
                                                                <span className={cn("text-right font-bold", f.cantidad_cambio < 0 ? "text-red-600" : "text-green-600")}>{f.cantidad_cambio > 0 ? '+' : ''}{f.cantidad_cambio}</span>
                                                                <span className="text-right text-slate-500">{f.cantidad_resultante}</span>
                                                                <span className="text-right text-red-600 font-medium">{f.cantidad_cambio < 0 ? formatCurrency(Math.abs(f.cantidad_cambio) * (preciosInventario[f.material_id] || 0)) : '—'}</span>
                                                            </div>
                                                            {f.motivo && <p className="text-[10px] text-slate-400 mt-1">Motivo: {String(f.motivo).replace('Cuadre de Inventario: ', '')}</p>}
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                }
                                // RECEPCIÓN
                                // Esta tarjeta nace al registrar un INGRESO de stock: informa qué entró y cuánto. El costeo es una
                                // acción secundaria (solo importa para materiales nuevos o sin costo base). "Costear" abre la
                                // EDICIÓN del material y NO marca la tarea como revisada; eso lo hace "Marcar como revisado".
                                const materialesRecepcion = [];
                                grupo.filas.forEach(f => {
                                    const clave = f.material_id != null ? String(f.material_id) : String(f.material_nombre);
                                    const cant = Number(f.cantidad_cambio) || 0;
                                    const existente = materialesRecepcion.find(m => m.clave === clave);
                                    if (existente) { existente.cantidad += cant; return; }
                                    materialesRecepcion.push({ clave, id: f.material_id, nombre: f.material_nombre, cantidad: cant, resultante: f.cantidad_resultante });
                                });
                                const nombreUnidad = (u) => {
                                    const mapa = { unidades: 'uds', metros: 'm', litros: 'L' };
                                    const k = String(u || '').trim().toLowerCase();
                                    return mapa[k] || k;
                                };
                                const materialesConFicha = materialesRecepcion.map(m => {
                                    const ficha = (m.id != null && fichaInventario[m.id]) || null;
                                    return { ...m, unidad: nombreUnidad(ficha?.unidad), sinCosto: ficha ? !ficha.tieneCosto : false };
                                });
                                const sinCosto = materialesConFicha.filter(m => m.sinCosto);
                                const irACostear = (m) => {
                                    try { sessionStorage.setItem('materialAEditar', JSON.stringify({ id: m.id, nombre: m.nombre })); } catch (e) { /* sessionStorage no disponible: seguimos igual */ }
                                    onViewChange('inventario-gestionar');
                                };
                                return (
                                    <div key={grupo.id} className="p-4 bg-emerald-50/50 flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
                                        <div className="flex items-start gap-3 min-w-0">
                                            <Info className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5"/>
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-emerald-800">RECEPCIÓN DE MATERIALES: INGRESO DE STOCK</p>
                                                {sello}
                                                <p className="text-xs text-slate-600 mt-0.5">Ingresado por {grupo.usuario || 'Producción'} — {materialesConFicha.length} material{materialesConFicha.length === 1 ? '' : 'es'}:</p>
                                                <div className="flex flex-wrap gap-1.5 mt-1.5">
                                                    {materialesConFicha.map(m => (
                                                        <button key={m.clave} type="button" onClick={() => irACostear(m)}
                                                            title={`Abrir este material para editarlo${m.resultante != null ? ' — stock actual: ' + m.resultante : ''}${m.sinCosto ? ' — SIN COSTO BASE' : ''}`}
                                                            className={cn("text-[11px] font-semibold pl-1 pr-2.5 py-1 rounded-full border bg-white transition-colors flex items-center gap-1.5 hover:bg-emerald-100",
                                                                m.sinCosto ? "border-amber-400 text-amber-900" : "border-emerald-300 text-emerald-800")}>
                                                            <span className="bg-emerald-600 text-white font-black text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap">{m.cantidad > 0 ? '+' : ''}{m.cantidad}{m.unidad ? ' ' + m.unidad : ''}</span>
                                                            <span>{m.nombre}</span>
                                                            {m.sinCosto && <span className="text-[9px] font-bold text-amber-700 bg-amber-100 px-1 rounded">sin costo</span>}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex gap-2 shrink-0 self-end md:self-center">
                                            <Button size="sm" variant="outline"
                                                title="Opcional: para materiales nuevos o que aún no tienen costo base"
                                                className={cn("text-xs h-8", sinCosto.length > 0 ? "border-amber-400 text-amber-800 hover:bg-amber-50" : "border-slate-300 text-slate-500 hover:bg-slate-50")}
                                                onClick={() => irACostear(sinCosto[0] || materialesConFicha[0])}>
                                                {sinCosto.length > 0 ? `Costear ${sinCosto.length} sin costo` : 'Costear y Asignar Proveedor'}
                                            </Button>
                                            <Button size="sm" className="text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white" disabled={marcandoRevisado === grupo.id} onClick={() => marcarSesionRevisada(grupo, 'recepcion')}>
                                                {marcandoRevisado === grupo.id ? <Loader2 className="h-3 w-3 animate-spin mr-1"/> : <CheckCircle2 className="h-3 w-3 mr-1"/>} Marcar como revisado
                                            </Button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="overflow-x-auto max-h-[75vh] overflow-y-auto">
                            <table className="w-full text-sm text-left">
                                <thead className="bg-slate-100 text-slate-600 text-xs uppercase font-bold border-b border-slate-200 sticky top-0">
                                    <tr>
                                        <th className="px-4 py-3">Orden</th>
                                        <th className="px-4 py-3">Cliente</th>
                                        <th className="px-4 py-3">Detalle / Proyecto</th>
                                        <th className="px-4 py-3 text-center">{isAdmin ? 'Hora de Finalizada' : 'Estado'}</th>
                                        <th className="px-4 py-3 text-center">Acción</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {bandejaTrabajo.length > 0 ? bandejaTrabajo.map(order => (
                                        <tr key={order.id} className="hover:bg-indigo-50/30 transition-colors group">
                                            <td className="px-4 py-3 font-mono font-bold text-slate-500 whitespace-nowrap">
                                                #{String(order.orderNumber || order.order_number || order.id).padStart(7, '0')}
                                            </td>
                                            <td className="px-4 py-3 font-bold text-slate-800 max-w-[200px] truncate" title={order.cliente || order.cliente_nombre}>
                                                {order.cliente || order.cliente_nombre}
                                            </td>
                                            <td className="px-4 py-3 text-slate-600 max-w-[250px] truncate" title={order.tipoLetrero || order.tipo_trabajo}>
                                                {order.tipoLetrero || order.tipo_trabajo}
                                            </td>
                                            <td className="px-4 py-3 text-center whitespace-nowrap">
                                                {isAdmin ? (
                                                    order.finalizada_at ? (
                                                        <span className="text-xs font-medium text-slate-700">
                                                            {fechaHoraCorta(order.finalizada_at)} <span className="text-slate-400">({tiempoTranscurrido(order.finalizada_at)})</span>
                                                        </span>
                                                    ) : <span className="text-xs text-slate-300" title="Se finalizó antes de que el sistema guardara esta hora">Sin hora registrada</span>
                                                ) : (
                                                    <span className="text-[10px] font-bold px-2 py-1 rounded border bg-slate-100 text-slate-700 border-slate-300">
                                                        {order.status}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 text-center">
                                                <Button size="sm" onClick={() => onViewOrder(order)} className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs h-8">
                                                    <ExternalLink className="h-3 w-3 mr-1" /> Abrir
                                                </Button>
                                            </td>
                                        </tr>
                                    )) : (
                                        <tr>
                                            <td colSpan="5" className="px-4 py-16 text-center text-slate-400">
                                                <div className="flex flex-col items-center gap-2">
                                                    <CheckCircle2 className="h-10 w-10 text-green-400" />
                                                    <span className="text-lg font-medium text-slate-600">¡Bandeja Limpia!</span>
                                                    <span className="text-sm">No tienes órdenes pendientes en tu departamento.</span>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>

        </div>
    </div>
  );
};

export default NotificationsPanel;