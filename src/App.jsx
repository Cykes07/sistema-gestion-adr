import React, { useState, useEffect, useRef } from 'react';
import { supabase } from './supabaseClient';
import { isUserInList } from '@/utils/userMatch';
import { cambioDeEstado } from '@/utils/historialEstados';
import { Menu, Settings, X, Loader2, PlusCircle, FileText } from 'lucide-react'; 
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/toaster';
import { useToast } from '@/components/ui/use-toast';

import UserManagement from '@/components/UserManagement'; 
import MyProfile from '@/components/MyProfile';
import RolesPermissions from '@/components/RolesPermissions'; 
import Login from '@/components/Login';
import AnulationConfig from '@/components/AnulationConfig';
import Sidebar from '@/components/Sidebar';
import Stats from '@/components/Stats';
import Notifications from '@/components/Notifications';
import DailyReport from '@/components/DailyReport';
import StatisticsCharts from '@/components/StatisticsCharts';
import ProgresoVentasMes from '@/components/ProgresoVentasMes';
import OrdersPanel from '@/components/OrdersPanel';
import OrderForm from '@/components/OrderForm';
import OrderDetailsModal from '@/components/OrderDetailsModal';
import WorkAreaList from '@/components/WorkAreaList';
import WorkAreaCalendar from '@/components/WorkAreaCalendar';
import { esVentaCorta, descontarVentaCorta } from '@/utils/inventarioOrden';
import { clienteDeCotizacion, esConsumidorFinal, tituloConPersona } from '@/utils/clientes';
import ClientsPanel from '@/components/ClientsPanel';
import ClientForm from '@/components/ClientForm';
import ProformasPanel from '@/components/ProformasPanel';
import ProformaForm from '@/components/ProformaForm';
import ProformaDetailsModal from '@/components/ProformaDetailsModal';
import ResumenFacturacion from '@/components/ResumenFacturacion';
import ReporteRetenciones from '@/components/ReporteRetenciones';
import { conFactura, enRango, nroFacturaDe, ordenValida, rangoDelMes, retencionDe } from '@/utils/conciliacion';
import InvoicesPanel from '@/components/InvoicesPanel';
import InvoiceForm from '@/components/InvoiceForm';
import InvoiceDetailsModal from '@/components/InvoiceDetailsModal';
import InventoryPanel from '@/components/InventoryPanel';
import CatalogPanel from '@/components/CatalogPanel';
import ValesCajaPanel from './components/ValesCajaPanel'; 
// 🔧 CAMBIO 10: 'Control Contable' (AccountingPanel) sale del menú y de las rutas
// al eliminarse el rol Contabilidad. El archivo se conserva por si guarda lógica
// reutilizable, pero ya no se importa.
// import AccountingPanel from '@/components/AccountingPanel';
import AbonosModal from '@/components/AbonosModal'; 
import GeneralLedgerPanel from './components/GeneralLedgerPanel';
import NotificationsPanel from './components/NotificationsPanel'; // 🔥 NUEVO PANEL DE NOTIFICACIONES
import ConfiguracionEmpresa from './components/ConfiguracionEmpresa';
import { cargarEmpresa, useEmpresa, moduloActivo, vistaDisponible } from '@/utils/empresa';

// 🔧 CAMBIO 10 (Fase 1+2): sin 'CONTABILIDAD'. 'VERIFICACIÓN' se inserta
// dinámicamente antes de 'FINALIZADA' SOLO si la orden tuvo algún pago
// no-efectivo (transferencia/depósito/cheque/tarjeta) en anticipo, algún abono
// o el saldo. Con todo en efectivo, va directo a FINALIZADA.
const esPagoNoEfectivo = (metodo) => {
    const m = String(metodo || '').toLowerCase();
    return m.includes('transfer') || m.includes('depósito') || m.includes('deposito') || m.includes('cheque') || m.includes('tarjeta');
};

const ordenNecesitaVerificacion = (order) => {
    if (!order) return false;
    const pAnticipo = order.formaPagoAnticipo || order.forma_pago_anticipo || '';
    if (Number(order.anticipo) > 0 && esPagoNoEfectivo(pAnticipo)) return true;
    if (Array.isArray(order.abonos)) {
        for (const a of order.abonos) {
            if (Number(a.monto) > 0 && esPagoNoEfectivo(a.metodoPago || a.metodo_pago)) return true;
        }
    }
    const pSaldo = order.formaPagoSaldo || order.financials?.formaPagoSaldo || '';
    const totalAbonos = (order.abonos || []).reduce((acc, a) => acc + (Number(a.monto) || 0), 0);
    const retencion = Number(order.retencion || order.financials?.retencion || 0);
    const saldoFinal = (Number(order.financials?.total) || 0) - (Number(order.anticipo) || 0) - retencion - totalAbonos;
    if (saldoFinal > 0.01 && esPagoNoEfectivo(pSaldo)) return true;
    return false;
};

// Misma clave para cada pago en TODOS los archivos que la usan (App.jsx,
// OrderDetailsModal.jsx, NotificationsPanel.jsx): 'anticipo', 'abono_<i>', 'saldo'.
const todosPagosVerificados = (order) => {
    const verificados = order?.pagos_verificados || {};
    const pAnticipo = order?.formaPagoAnticipo || order?.forma_pago_anticipo || '';
    if (Number(order?.anticipo) > 0 && esPagoNoEfectivo(pAnticipo) && !verificados.anticipo) return false;
    const abonos = Array.isArray(order?.abonos) ? order.abonos : [];
    for (let i = 0; i < abonos.length; i++) {
        const a = abonos[i];
        if (Number(a.monto) > 0 && esPagoNoEfectivo(a.metodoPago || a.metodo_pago) && !verificados[`abono_${i}`]) return false;
    }
    const pSaldo = order?.formaPagoSaldo || order?.financials?.formaPagoSaldo || '';
    const totalAbonos = abonos.reduce((acc, a) => acc + (Number(a.monto) || 0), 0);
    const retencion = Number(order?.retencion || order?.financials?.retencion || 0);
    const saldoFinal = (Number(order?.financials?.total) || 0) - (Number(order?.anticipo) || 0) - retencion - totalAbonos;
    if (saldoFinal > 0.01 && esPagoNoEfectivo(pSaldo) && !verificados.saldo) return false;
    return true;
};

// 🔧 CAMBIO 10.1: estado 'POR COBRAR'. Una orden con saldo pendiente (crédito vigente,
// crédito vencido = impaga, o sin cobrar) NO se puede finalizar: al cerrarla queda en
// 'POR COBRAR' hasta que el saldo llegue a 0. MISMA lógica en App.jsx y OrderDetailsModal.jsx.
const CLAVE_DIA_SESION = 'sesionDelDia';
// Solo en esta computadora: sin `scope`, Supabase cierra la sesión de ese usuario en TODAS las computadoras.
const cerrarSesionLocal = () => supabase.auth.signOut({ scope: 'local' }).catch(() => {});
const diaDeHoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const saldoPendienteOrden = (order) => {
    if (!order) return 0;
    let fin = order.financials || {};
    if (typeof fin === 'string') { try { fin = JSON.parse(fin); } catch (e) { fin = {}; } }
    const abonos = Array.isArray(order.abonos) ? order.abonos : [];
    const totalAbonos = abonos.reduce((acc, a) => acc + (Number(a.monto) || 0), 0);
    const retencion = Number(order.retencion || fin.retencion || 0);
    return (Number(fin.total) || 0) - (Number(order.anticipo) || 0) - retencion - totalAbonos;
};
const ordenPorCobrar = (order) => saldoPendienteOrden(order) > 0.01;

const getWorkflowForOrder = (order) => {
    const tipo = String(order?.tipoOrden || order?.tipo_trabajo || order?.tipoLetrero || '').toUpperCase();
    const isVC = tipo.includes('(VC)') || tipo === 'VC' || tipo === 'VENTA CORTA';
    const pasos = isVC ? ['VENTAS'] : ['VENTAS', 'PRODUCCION', 'VENTAS POR RETIRAR'];
    // 🔧 RED DE SEGURIDAD: si la orden está en un estado de trabajo que su tipo NO incluye
    // (ej. una venta corta en 'VENTAS POR RETIRAR', o un 'CONTABILIDAD' viejo), se agrega
    // ese estado al flujo para que SIEMPRE tenga un siguiente paso y nunca quede trabada.
    if (order?.status && !pasos.includes(order.status) && ['PRODUCCION', 'VENTAS POR RETIRAR', 'CONTABILIDAD'].includes(order.status)) pasos.push(order.status);
    if (order?.status === 'POR COBRAR' || ordenPorCobrar(order)) pasos.push('POR COBRAR');
    // 🔧 Si TODOS los pagos no-efectivo ya los verificó el Admin (ej. el anticipo se verificó mientras producían),
    // la orden ya NO pasa por VERIFICACIÓN: al cerrarla va directo a FINALIZADA. Si ya está en VERIFICACIÓN, el paso
    // se mantiene para que siempre tenga salida. MISMA lógica en App.jsx y OrderDetailsModal.jsx.
    if (order?.status === 'VERIFICACIÓN' || (ordenNecesitaVerificacion(order) && !todosPagosVerificados(order))) pasos.push('VERIFICACIÓN');
    pasos.push('FINALIZADA');
    return pasos;
};

// 🔧 FIX (bug reportado): Supabase/PostgREST corta cada `select()` en 1000 filas
// por defecto — SIN avisar con ningún error, simplemente devuelve las primeras
// 1000 y calla. `clientes` y `ordenes` ya superan (o están por superar) esa
// cantidad, así que clientes/órdenes recién creados (o los que quedan
// "después" del corte) podían desaparecer silenciosamente de toda la app —
// aunque estuvieran perfectamente guardados en la base — mientras que una
// búsqueda puntual (ej. el chequeo de "cliente duplicado" en ClientForm.jsx,
// que sí los encontraba por nombre/RUC exacto) los seguía viendo. Esta función
// pagina con `.range()` hasta traer TODAS las filas, sin importar cuántas sean.
// Columnas de `ordenes` que usa la app. Si una pantalla lee una columna nueva de `orders`, hay que sumarla aquí.
const COL_ORDENES = 'id, order_number, cliente_id, cliente_nombre, tipo_trabajo, tipoOrden, fecha_entrega, vendedor, vendedor_ids, notas, prioridad, origenProformaInfo, productos, financials, anticipo, retencion, forma_pago_anticipo, nota_anticipo, credito_vence_anticipo, esDistribuidor, status, created_at, updated_at, recibido_por_anticipo, recibido_por_anticipo_id, recibido_por_saldo, recibido_por_saldo_id, abonos, motivoAnulacion, ruc, cliente_telefono, pagos_verificados, enviada_produccion_at, finalizada_at, historial_estados';
const CAMPOS_ORDEN = new Set(COL_ORDENES.split(',').map(c => c.trim()));

// Lo que llega por el canal en vivo, solo con las columnas de la app. Un dato largo sin cambios puede no venir
// completo en el aviso: si antes era una lista u objeto y ahora llega texto, se conserva el anterior.
const camposDelAviso = (registro, anterior = {}) => Object.fromEntries(
    Object.entries(registro || {}).filter(([k, v]) =>
        CAMPOS_ORDEN.has(k) && v !== undefined &&
        !(anterior[k] !== null && typeof anterior[k] === 'object' && typeof v === 'string'))
);

const fetchAllRows = async (table, selectCols = '*', orderBy = null) => {
    const PAGE_SIZE = 1000;
    let all = [];
    let from = 0;
    while (true) {
        let q = supabase.from(table).select(selectCols).range(from, from + PAGE_SIZE - 1);
        if (orderBy) q = q.order(orderBy.column, { ascending: orderBy.ascending !== false });
        const { data, error } = await q;
        if (error) throw error;
        if (!data || data.length === 0) break;
        all = all.concat(data);
        if (data.length < PAGE_SIZE) break; // ya llegamos a la última página
        from += PAGE_SIZE;
    }
    return all;
};

function App() {
  const [user, setUser] = useState(null);
  const [allowedViews, setAllowedViews] = useState([]); 
  const [orders, setOrders] = useState([]);
  const [clients, setClients] = useState([]); 
  const [proformas, setProformas] = useState([]);
  const [invoices, setInvoices] = useState([]); 
  const [kanbanTasks, setKanbanTasks] = useState([]);
  const [staffUsers, setStaffUsers] = useState([]); 
  
  // 🔧 FIX: antes 'currentView' siempre arrancaba en 'inicio' (era un useState fijo),
  // así que CUALQUIER recarga de página (F5) te mandaba de vuelta a Inicio, sin importar
  // dónde estabas. Ahora se recuerda durante la sesión del navegador (sessionStorage),
  // y solo se reinicia a 'inicio' cuando hay un login real (ver handleLogin más abajo).
  const [currentView, setCurrentView] = useState(() => sessionStorage.getItem('currentView') || 'inicio');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showAvailabilityModal, setShowAvailabilityModal] = useState(false);
  
  const [showClientFormModal, setShowClientFormModal] = useState(false);
  const [editingClient, setEditingClient] = useState(null); 
  // 🔧 NUEVO: para abrir cliente/orden/proforma en una PESTAÑA NUEVA. Usamos <a href="#...">
  // reales (no solo onClick) para que el clic derecho -> "Abrir en pestaña nueva" del
  // propio navegador también funcione, no solo nuestro botón dedicado.
  const [pendingExpedienteClientId, setPendingExpedienteClientId] = useState(null);
  const buildClientTabUrl = (clienteId) => `#cliente=${clienteId}`;
  const buildOrderTabUrl = (ordenId) => `#orden=${ordenId}`;
  const buildProformaTabUrl = (proformaId) => `#proforma=${proformaId}`;
  const buildViewTabUrl = (viewId) => `#view=${viewId}`;
  // 🔧 NUEVO: si la pestaña se abrió con un enlace directo (#orden=, #proforma=,
  // #cliente=), evitamos que se vea un "destello" de la pantalla de Inicio antes de
  // que aparezca lo que realmente se pidió. Mientras esto sea true, se muestra una
  // pantalla en blanco de carga en vez del contenido normal de la app.
  const [pendingDeepLink, setPendingDeepLink] = useState(() => /^#(orden|proforma|cliente)=/.test(window.location.hash));

  // Respaldo: si por algún motivo el enlace nunca se resuelve (id inválido, dato
  // borrado, etc.), no dejamos a la persona atascada en una pantalla en blanco.
  useEffect(() => {
      if (!pendingDeepLink) return;
      const t = setTimeout(() => setPendingDeepLink(false), 6000);
      return () => clearTimeout(t);
  }, [pendingDeepLink]);
  const openClientProfileInNewTab = (clienteId) => {
      if (!clienteId) return;
      window.open(`${window.location.origin}${window.location.pathname}${buildClientTabUrl(clienteId)}`, '_blank');
  };

  const [archivedNotifications, setArchivedNotifications] = useState([]);
  const [realtimeEvents, setRealtimeEvents] = useState([]); 

  const [editingOrder, setEditingOrder] = useState(null); 
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [cloningOrder, setCloningOrder] = useState(null);
  const [viewOrder, setViewOrder] = useState(null);
  const [rangoConciliacion, setRangoConciliacion] = useState(() => rangoDelMes());
  const [vendedorVista, setVendedorVista] = useState(''); // 🔧 Inicio del Admin: vendedor elegido en "Comisiones — Ver" ('' = toda la empresa)
  // 🔧 Configuración de la Empresa (logo, datos, color, moneda): se lee al abrir la app (también en el login) y al entrar.
  const empresa = useEmpresa();
  useEffect(() => { cargarEmpresa(); }, [user?.id]);
  const [abonoOrder, setAbonoOrder] = useState(null);
  const [viewOrderSource, setViewOrderSource] = useState(null);

  const [showProformaForm, setShowProformaForm] = useState(false);
  const [editingProforma, setEditingProforma] = useState(null);
  const [viewProforma, setViewProforma] = useState(null);
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [initialInvoiceOrder, setInitialInvoiceOrder] = useState(null);
  const [viewInvoice, setViewInvoice] = useState(null);
  
  const [proformaToConvertId, setProformaToConvertId] = useState(null);

  const { toast } = useToast();
  const [canUserAnulate, setCanUserAnulate] = useState(false);
  const [canUserEdit, setCanUserEdit] = useState(false);
  // \ud83d\udd27 FIX (bug reportado): `fetchAllData` corre cada 5s \u2014 si avis\u00e1ramos con un
  // toast CADA VEZ que falla, y la falla persiste (ej. problema temporal de
  // cuota/conexi\u00f3n con Supabase), spamear\u00eda un toast cada 5 segundos. Este ref
  // guarda si ya se avis\u00f3, para avisar UNA sola vez por corte y volver a poder
  // avisar si pasa de nuevo m\u00e1s adelante (se resetea apenas una carga funciona).
  const fetchErrorWarnedRef = useRef(false);
  // Una sola carga completa a la vez: si piden otra mientras tanto, se repite una vez al terminar.
  const cargandoDatosRef = useRef(false);
  const recargarDespuesRef = useRef(false);
  const ultimaCargaRef = useRef(0);
  const mapaClientesRef = useRef(new Map());
  const ordersRef = useRef([]);
  ordersRef.current = orders;

  const normalizeText = (text) => {
    if (!text) return "";
    return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  };

  // RUC, cédula y teléfono de la ficha del cliente (la enlazada; si no, por nombre, sin tildes ni mayúsculas).
  const enriquecerOrden = (orden) => {
    const clienteEncontrado = (orden.cliente_id != null && mapaClientesRef.current.get(`id:${orden.cliente_id}`)) || mapaClientesRef.current.get(normalizeText(orden.cliente || orden.cliente_nombre));
    const rucEncontrado = clienteEncontrado ? (clienteEncontrado.empresa || clienteEncontrado.ruc || clienteEncontrado.cedula || clienteEncontrado.identificacion || '') : '';
    return { ...orden, ruc: String(rucEncontrado), cedula: String(rucEncontrado), telefono: clienteEncontrado ? (clienteEncontrado.telefono || '') : '' };
  };

  // Trae una sola orden completa (después de un aviso en vivo), en vez de volver a descargar todo.
  const refrescarOrden = async (id) => {
    const { data, error } = await supabase.from('ordenes').select(COL_ORDENES).eq('id', id).maybeSingle();
    if (error || !data) return;
    setOrders(prev => prev.map(o => o.id === id ? enriquecerOrden(data) : o));
  };

  // Si la base ya no reconoce la sesión, se vuelve al login: sin esto la pantalla seguía abierta, pero nada cargaba
  // ni se guardaba. Un corte de internet no cuenta: ahí la sesión se conserva.
  const salirSiSesionPerdida = async () => {
    const { data, error } = await supabase.auth.getSession();
    if (data?.session || (error && ![400, 401, 403].includes(error.status))) return false;
    const estabaDentro = !!localStorage.getItem('currentUser');
    setUser(null);
    setAllowedViews([]);
    localStorage.removeItem('currentUser');
    localStorage.removeItem(CLAVE_DIA_SESION);
    sessionStorage.removeItem('currentView');
    if (estabaDentro) toast({ title: 'Tu sesión se cerró', description: 'Vuelve a iniciar sesión para seguir trabajando.', variant: 'destructive' });
    return true;
  };

  const fetchAllData = async (userOverride = null) => {
    const currentUser = userOverride || user;
    if (!currentUser) return;
    if (cargandoDatosRef.current) { recargarDespuesRef.current = true; return; }
    cargandoDatosRef.current = true;
    try {

      // 🔧 FIX (bug reportado): antes era `select('*')` sin paginar — cortaba en
      // 1000 filas sin avisar. Ahora trae TODOS los clientes, sin importar cuántos
      // haya (ver `fetchAllRows` arriba).
      // Las cuatro consultas van al mismo tiempo, no una detrás de otra.
      const [clientesData, { data: profilesData }, ordenesData, proformasData] = await Promise.all([
          fetchAllRows('clientes', '*', { column: 'id', ascending: true }),
          supabase.from('profiles').select('id, full_name, role').order('full_name'),
          fetchAllRows('ordenes', COL_ORDENES, { column: 'created_at', ascending: false }),
          fetchAllRows('proformas', '*', { column: 'created_at', ascending: false }),
      ]);
      if (clientesData) setClients(clientesData);
      if (profilesData) {
          setStaffUsers(profilesData.map(p => ({ id: p.id, name: p.full_name, role: p.role })));
      }

      if (proformasData) setProformas(proformasData);

      if (ordenesData && clientesData) {
        // Antes se recorría toda la lista de clientes por cada orden (millones de comparaciones en cada carga).
        const mapaClientes = new Map();
        for (const c of clientesData) {
          const clave = normalizeText(c.nombre || c.full_name);
          if (!mapaClientes.has(clave)) mapaClientes.set(clave, c);
          mapaClientes.set(`id:${c.id}`, c);
        }
        mapaClientesRef.current = mapaClientes;
        setOrders(ordenesData.map(enriquecerOrden));
      } else if (ordenesData) {
        setOrders(ordenesData);
      }
      
      if (currentUser) {
          if (currentUser.role === 'Administrador') {
              setCanUserAnulate(true); setCanUserEdit(true);
          } else {
              const { data: roleData } = await supabase.from('role_permissions').select('can_anulate, can_edit').eq('role', currentUser.role).maybeSingle();
              setCanUserAnulate(!!roleData?.can_anulate); setCanUserEdit(!!roleData?.can_edit);
          }
      }
      fetchErrorWarnedRef.current = false; // se pudo cargar todo bien: listo para avisar de nuevo si algo vuelve a fallar
      ultimaCargaRef.current = Date.now();
    } catch (error) {
      console.error("Error cargando datos:", error);
      if (await salirSiSesionPerdida()) return;
      // 🔧 FIX (bug reportado): antes esto quedaba SOLO en la consola — el
      // usuario veía datos viejos/incompletos (ej. un cliente recién creado
      // "desaparecido") sin ningún aviso de que algo falló al cargar.
      if (!fetchErrorWarnedRef.current) {
          fetchErrorWarnedRef.current = true;
          toast({
              title: "⚠️ No se pudo actualizar la información",
              description: "Hubo un problema cargando los datos más recientes (clientes/órdenes). Puede ser algo temporal — si sigue pasando, revisa tu conexión o el estado de la cuenta de Supabase.",
              variant: "destructive",
              duration: 8000,
          });
      }
    } finally {
      cargandoDatosRef.current = false;
      if (recargarDespuesRef.current) {
        recargarDespuesRef.current = false;
        fetchAllData(currentUser);
      }
    }
  };

  useEffect(() => {
    let loadedUser = null;
    let savedUser = localStorage.getItem('currentUser');
    // La sesión dura solo el día en que se inició: al prender la PC al día siguiente pide usuario y contraseña.
    if (savedUser && localStorage.getItem(CLAVE_DIA_SESION) !== diaDeHoy()) {
        cerrarSesionLocal();
        localStorage.removeItem('currentUser');
        localStorage.removeItem(CLAVE_DIA_SESION);
        sessionStorage.removeItem('currentView');
        savedUser = null;
    }
    if (savedUser) {
        loadedUser = JSON.parse(savedUser);
        setUser(loadedUser);
        fetchUserPermissions(loadedUser.role);

        // 🔧 NUEVO: antes la app confiaba ciegamente en el rol guardado en el
        // navegador desde el momento del login — si algo cambiaba después (tu
        // perfil se editaba, o la sesión quedaba vieja), la app seguía actuando
        // con el rol antiguo hasta que cerrabas sesión y volvías a entrar. Ahora
        // se revisa el rol REAL contra la base de datos apenas carga la página,
        // y se autocorrige sola si hay una diferencia — sin necesidad de
        // cerrar sesión.
        supabase.from('profiles').select('id, full_name, role, activo').eq('id', loadedUser.id).single()
            .then(({ data: perfilReal, error }) => {
                if (error || !perfilReal) return;
                // 🔧 CAMBIO 10: si la cuenta fue desactivada, cerrar sesión aquí mismo.
                if (perfilReal.activo === false) {
                    supabase.auth.signOut();
                    localStorage.removeItem('currentUser');
                    sessionStorage.removeItem('currentView');
                    setUser(null);
                    setAllowedViews([]);
                    return;
                }
                const cambioAlgo = perfilReal.role !== loadedUser.role || perfilReal.full_name !== loadedUser.name;
                if (cambioAlgo) {
                    const usuarioActualizado = { ...loadedUser, name: perfilReal.full_name, role: perfilReal.role };
                    setUser(usuarioActualizado);
                    localStorage.setItem('currentUser', JSON.stringify(usuarioActualizado));
                    fetchUserPermissions(perfilReal.role);
                }
            });
    }
    fetchAllData(loadedUser);
    // 🔧 NUEVO: si la pestaña se abrió con #cliente=ID, #orden=ID o #proforma=ID
    // (desde "Abrir en pestaña nueva" o un clic derecho del navegador), navega
    // directo a esa pantalla/modal. Las órdenes y proformas necesitan que 'orders'/
    // 'proformas' ya estén cargadas, así que se resuelven en un efecto aparte más abajo.
    const hashCliente = window.location.hash.match(/^#cliente=(.+)$/);
    if (hashCliente) {
        setCurrentView('clientes-lista');
        setPendingExpedienteClientId(hashCliente[1]);
    }
    // 🔧 NUEVO: soporte para #view=<id> (clic derecho en la barra lateral -> pestaña nueva)
    const hashView = window.location.hash.match(/^#view=(.+)$/);
    if (hashView) {
        setCurrentView(hashView[1]);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    try {
      if(localStorage.getItem('archivedNotifications')) setArchivedNotifications(JSON.parse(localStorage.getItem('archivedNotifications')));
      if(localStorage.getItem('kanbanTasksDB')) setKanbanTasks(JSON.parse(localStorage.getItem('kanbanTasksDB')));
      if(localStorage.getItem('invoicesDB')) setInvoices(JSON.parse(localStorage.getItem('invoicesDB')));
      if(localStorage.getItem('realtimeEvents')) setRealtimeEvents(JSON.parse(localStorage.getItem('realtimeEvents')));
    } catch (e) { console.error(e); }
  }, []);

  useEffect(() => { localStorage.setItem('realtimeEvents', JSON.stringify(realtimeEvents)); }, [realtimeEvents]);

  // 🔧 NUEVO: guarda la pantalla actual para que sobreviva a un F5
  useEffect(() => { sessionStorage.setItem('currentView', currentView); }, [currentView]);
  useEffect(() => { if (!vistaDisponible(currentView, empresa)) setCurrentView('inicio'); }, [currentView, empresa]);

  // 🔧 NUEVO: resuelve #orden=ID / #proforma=ID una vez que 'orders'/'proformas' ya
  // cargaron (al abrir la app con esos datos aún no están disponibles en el primer render).
  useEffect(() => {
      const hashOrden = window.location.hash.match(/^#orden=(.+)$/);
      if (hashOrden && orders.length > 0) {
          const target = orders.find(o => String(o.id) === hashOrden[1]);
          if (target) { handleViewOrder(target, 'link'); window.history.replaceState(null, '', window.location.pathname); }
          setPendingDeepLink(false);
      }
      const hashProforma = window.location.hash.match(/^#proforma=(.+)$/);
      if (hashProforma && proformas.length > 0) {
          const targetP = proformas.find(p => String(p.id) === hashProforma[1]);
          if (targetP) { setViewProforma(targetP); window.history.replaceState(null, '', window.location.pathname); }
          setPendingDeepLink(false);
      }
      const hashCliente = window.location.hash.match(/^#cliente=/);
      if (hashCliente && clients.length > 0) {
          setPendingDeepLink(false);
      }
  }, [orders, proformas, clients]);

  useEffect(() => {
    if (!user) return;

    // Los cambios de órdenes llegan al instante por el canal de abajo. La carga completa (clientes, cotizaciones y
    // lo que el canal no haya avisado) es cada minuto y solo con la pestaña a la vista: antes era cada 5 s en todas
    // las computadoras y las lentas no alcanzaban a terminar una antes de la siguiente.
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') fetchAllData(user);
    }, 60000);
    const alVolver = () => {
      if (document.visibilityState === 'visible' && Date.now() - ultimaCargaRef.current > 15000) fetchAllData(user);
    };
    document.addEventListener('visibilitychange', alVolver);

    const channel = supabase
      .channel('realtime_ordenes_global')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ordenes' }, (payload) => {
        
        const { eventType, new: newRecord, old: oldRecord } = payload;

        if (eventType === 'UPDATE') {
            const numOrden = newRecord.order_number || newRecord.id;
            const isMineNow = isUserInList(newRecord?.vendedor_ids, newRecord?.vendedor, user);
            const anterior = ordersRef.current.find(o => o.id === newRecord.id) || oldRecord;
            const wasMine = isUserInList(anterior?.vendedor_ids, anterior?.vendedor, user);

            if (isMineNow && !wasMine) {
                const notif = {
                    id: Date.now(),
                    type: 'assignment',
                    title: 'Nueva Orden Asignada',
                    message: `Te han delegado la orden #${numOrden} como colaborador`,
                    orderId: newRecord.id,
                    isRead: false,
                    timestamp: new Date().toISOString()
                };
                setRealtimeEvents(prev => [notif, ...prev]);
                toast({ title: notif.title, description: notif.message, className: "bg-blue-100 border-blue-500 text-blue-900" });
            }

            // El aviso en vivo puede no traer el estado anterior: se compara con el que ya se tenía en pantalla.
            const estadoAnterior = ordersRef.current.find(o => o.id === newRecord.id)?.status ?? oldRecord.status;
            if (newRecord.status && estadoAnterior && newRecord.status !== estadoAnterior) {
                let relevant = false;
                if (isUserInList(newRecord?.vendedor_ids, newRecord?.vendedor, user)) relevant = true;
                if (user.role === 'Producción' && newRecord.status === 'PRODUCCION') relevant = true;
                // 🔧 CAMBIO 10 (Fase 2): Admin se entera al toque cuando una orden
                // llega a 'VERIFICACIÓN' (queda esperando sus checks).
                if (user.role === 'Administrador' && newRecord.status === 'VERIFICACIÓN') relevant = true;

                if (relevant) {
                    const notif = {
                        id: Date.now(),
                        type: 'status',
                        title: 'Cambio de Estado',
                        message: `Orden #${numOrden} pasó a ${newRecord.status}`,
                        orderId: newRecord.id,
                        isRead: false,
                        timestamp: new Date().toISOString()
                    };
                    setRealtimeEvents(prev => [notif, ...prev]);
                    toast({ title: notif.title, description: notif.message });
                }
            }
        }

        // 🔧 Admin se entera al toque de una orden nueva con pago no-efectivo (anticipo): ya se puede
        // verificar el comprobante en el banco mientras Producción trabaja (pestaña "Pagos por Verificar").
        if (eventType === 'INSERT' && user.role === 'Administrador') {
            const pAnt = newRecord.formaPagoAnticipo || newRecord.forma_pago_anticipo || '';
            const hayNoEfectivo = (Number(newRecord.anticipo) > 0 && esPagoNoEfectivo(pAnt)) ||
                (Array.isArray(newRecord.abonos) && newRecord.abonos.some(a => Number(a.monto) > 0 && esPagoNoEfectivo(a.metodoPago || a.metodo_pago)));
            if (hayNoEfectivo) {
                toast({ title: 'Nuevo pago por verificar', description: `La orden #${newRecord.order_number || newRecord.id} tiene un pago no efectivo. Revísalo en Notificaciones → Pagos por Verificar.`, className: 'bg-fuchsia-100 border-fuchsia-500 text-fuchsia-900' });
            }
        }

        setOrders(prevOrders => {
            if (eventType === 'INSERT') {
                if (prevOrders.some(o => o.id === newRecord.id)) return prevOrders;
                return [enriquecerOrden(camposDelAviso(newRecord)), ...prevOrders];
            }
            if (eventType === 'UPDATE') {
                return prevOrders.map(o => o.id === newRecord.id ? enriquecerOrden({ ...o, ...camposDelAviso(newRecord, o) }) : o);
            }
            if (eventType === 'DELETE') return prevOrders.filter(o => o.id !== oldRecord.id);
            return prevOrders;
        });
        if (eventType === 'UPDATE' && newRecord?.id != null) refrescarOrden(newRecord.id);
      })
      .subscribe((estado) => {
        // Si el canal se cortó (internet, PC suspendida) y vuelve, se trae todo por si se perdió algún aviso.
        if (estado === 'SUBSCRIBED' && ultimaCargaRef.current && Date.now() - ultimaCargaRef.current > 15000) fetchAllData(user);
      });

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', alVolver);
      supabase.removeChannel(channel);
    };
  }, [user, toast]); 

  const handleClearEvent = (id) => { setRealtimeEvents(prev => prev.filter(e => e.id !== id)); };

  const fetchUserPermissions = async (role) => {
    if (role === 'Administrador') return; 
    try { const { data } = await supabase.from('role_permissions').select('allowed_views').eq('role', role).single(); if (data) setAllowedViews(data.allowed_views || []); } catch (error) { console.error(error); }
  };

  const handleLogin = (userData) => { setUser(userData); localStorage.setItem('currentUser', JSON.stringify(userData)); localStorage.setItem(CLAVE_DIA_SESION, diaDeHoy()); setCurrentView('inicio'); sessionStorage.setItem('currentView', 'inicio'); fetchUserPermissions(userData.role); fetchAllData(userData); };
  const handleLogout = () => { setUser(null); setAllowedViews([]); localStorage.removeItem('currentUser'); localStorage.removeItem(CLAVE_DIA_SESION); sessionStorage.removeItem('currentView'); cerrarSesionLocal(); };

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((evento, session) => {
      if (!session && (evento === 'SIGNED_OUT' || evento === 'INITIAL_SESSION')) setTimeout(salirSiSesionPerdida, 0);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Si la PC quedó suspendida y se vuelve al sistema otro día, también se pide iniciar sesión.
  useEffect(() => {
    if (!user) return;
    const revisarDia = () => {
      if (document.visibilityState !== 'visible' || localStorage.getItem(CLAVE_DIA_SESION) === diaDeHoy()) return;
      handleLogout();
      toast({ title: 'Sesión cerrada', description: 'La sesión dura solo el día. Vuelve a iniciar sesión.' });
    };
    document.addEventListener('visibilitychange', revisarDia);
    return () => document.removeEventListener('visibilitychange', revisarDia);
  }, [user]);

  const handleOrderSuccess = async () => {
    if (proformaToConvertId) {
        try {
            await supabase.from('proformas').update({ status: 'APROBADA' }).eq('id', proformaToConvertId);
            toast({ title: "Proforma Aprobada", description: "Orden generada y estado actualizado." });
        } catch (error) { console.error(error); }
        setProformaToConvertId(null);
    }
    fetchAllData(); 
    setShowForm(false);
    setEditingOrder(null);
    setPaymentOrder(null);
    setCloningOrder(null);
  };

  const handleClientSuccess = () => { fetchAllData(); setShowClientFormModal(false); setEditingClient(null); };
  const getNextOrderNumber = () => { if (orders.length === 0) return 1; const nums = orders.map(o => parseInt(o.order_number || o.orderNumber || 0)); return Math.max(...nums) + 1; };
  const getNextProformaNumber = () => { if (proformas.length === 0) return 1; return Math.max(...proformas.map(p => parseInt(p.proformaNumber || p.numero || 0))) + 1; };
  const getNextInvoiceNumber = () => { if (invoices.length === 0) return 1; return Math.max(...invoices.map(i => parseInt(i.number || 0))) + 1; };

  const handleKanbanCreate = (t) => { setKanbanTasks(prev => [...prev, { id: Date.now().toString(), createdAt: new Date().toISOString(), ...t }]); toast({title: "Tarea creada"}); };
  const handleKanbanUpdate = (id, up) => setKanbanTasks(prev => prev.map(t => t.id === id ? { ...t, ...up } : t));
  const handleKanbanDelete = (id) => setKanbanTasks(prev => prev.filter(t => t.id !== id));
  
  const handleDeleteProforma = async (id) => { await supabase.from('proformas').delete().eq('id', id); fetchAllData(); toast({ title: "Eliminado", description: "Proforma eliminada correctamente" }); };
  const handleCreateInvoice = (d) => { setInvoices(p => [{ ...d, id: Date.now().toString(), createdAt: new Date().toISOString() }, ...p]); setShowInvoiceForm(false); setInitialInvoiceOrder(null); };
  const handleAnulateInvoice = (inv) => { setInvoices(p => p.map(i => i.id === inv.id ? { ...i, status: 'ANULADA' } : i)); if(viewInvoice?.id === inv.id) setViewInvoice(prev => ({...prev, status: 'ANULADA'})); };

  const handleConvertProformaToOrder = (proforma) => {
      let finData = proforma.financials || {};
      if (typeof finData === 'string') { try { finData = JSON.parse(finData); } catch(e) { finData = {}; } }

      const savedDescuentoMonto = finData.descuentoMonto || (finData.descuento ? finData.descuento * (proforma.iva > 0 ? (1 + (proforma.iva_percentage || 15)/100) : 1) : 0);

      // 🔧 FIX: la cotización no guarda el id del cliente, así que la orden nacía sin
      // `cliente_id` y no veía el crédito ni la ficha del cliente. Lo buscamos por
      // RUC (clientes.empresa) y, si no, por nombre exacto SOLO si es único.
      const clienteEncontrado = clienteDeCotizacion(clients, proforma.cliente_nombre, proforma.cliente_identificacion);
      const tituloProforma = proforma.titulo || proforma.tipo_trabajo || '';
      const aConsumidorFinal = !!clienteEncontrado && esConsumidorFinal(clienteEncontrado);
      const nombreCliente = aConsumidorFinal ? clienteEncontrado.nombre : proforma.cliente_nombre;

      const prefilledOrderData = {
          cliente_id: clienteEncontrado ? clienteEncontrado.id : null,
          cliente_nombre: nombreCliente, cliente: nombreCliente, ruc: aConsumidorFinal ? clienteEncontrado.empresa : proforma.cliente_identificacion,
          esMayorista: !!clienteEncontrado?.es_mayorista,
          // La línea pasa completa (medidas, tarifas, variante): una lista de campos a mano perdía los que se agregaban después.
          productos: (proforma.items || []).map(item => ({ ...item, precio: item.precioUnitario, componentes: item.componentes || [] })),
          financials: { subtotal: proforma.subtotal, iva: proforma.iva, total: proforma.total, ivaPercentage: proforma.iva_percentage || 15, saldo: proforma.total, diasEntrega: proforma.dias_entrega || finData.diasEntrega || 0, descuentoMonto: savedDescuentoMonto },
          descuentoMonto: savedDescuentoMonto,
          dias_entrega: proforma.dias_entrega || finData.diasEntrega || 0,
          tipoLetrero: aConsumidorFinal ? tituloConPersona(tituloProforma, proforma.cliente_nombre) : tituloProforma, origenProformaInfo: proforma.proformaNumber || proforma.numero || '', 
          // La orden es de quien toma la cotización (antes quedaba con el nombre del responsable de la cotización y el id de quien la tomaba).
          aplicarIva: proforma.iva > 0, notas: proforma.notas, vendedor: user.name, vendedor_ids: user?.id ? [user.id] : [],
          imagenes: proforma.imagenes || [],
      };
      
      setProformaToConvertId(proforma.id);
      setEditingOrder(prefilledOrderData);
      setViewProforma(null);
      setShowForm(true); 
      toast({ description: "Verifique la orden, agregue anticipo y guarde." });
  };
  
  const handleViewChange = (v) => { if (v === 'ordenes-nueva') { setCurrentView('ordenes-todas'); setShowForm(true); } else setCurrentView(v); };
  const handleArchiveNotification = (id) => { setArchivedNotifications(prev => [...prev, id]); };
  
  const handleViewOrder = (o, src) => { setViewOrder(o); setViewOrderSource(src); };

  const handleEditOrderRequest = (o) => {
      if (user.role !== 'Administrador' && !isUserInList(o?.vendedor_ids, o?.vendedor, user)) {
          toast({ title: "Acceso Denegado", description: "Solo puedes editar las órdenes donde estés asignado.", variant: "destructive" });
          return;
      }
      setEditingOrder(o);
  };

  const handleAbonoOrderRequest = (o) => {
      if (user.role !== 'Administrador' && !isUserInList(o?.vendedor_ids, o?.vendedor, user)) {
          toast({ title: "Acceso Denegado", description: "Solo puedes registrar abonos en tus propias órdenes.", variant: "destructive" });
          return;
      }
      setAbonoOrder(o);
  };

  const handlePaymentOrderRequest = (o) => {
      if (user.role !== 'Administrador' && !isUserInList(o?.vendedor_ids, o?.vendedor, user)) {
          toast({ title: "Acceso Denegado", description: "No tienes permisos para cobrar en esta orden.", variant: "destructive" });
          return;
      }
      setPaymentOrder(o);
  };

  const handleDeleteOrderRequest = async (id) => {
      const orderToDelete = orders.find(o => o.id === id);
      if (user.role !== 'Administrador' && !isUserInList(orderToDelete?.vendedor_ids, orderToDelete?.vendedor, user)) {
          toast({ title: "Acceso Denegado", description: "No puedes eliminar órdenes de otros vendedores.", variant: "destructive" });
          return;
      }
      await supabase.from('ordenes').delete().eq('id', id);
  };

  const handleAnulateOrderRequest = async (orderId) => { 
      const orderToAnulate = orders.find(o => o.id === orderId) || viewOrder;
      if (user.role !== 'Administrador' && !isUserInList(orderToAnulate?.vendedor_ids, orderToAnulate?.vendedor, user)) {
          toast({ title: "Acceso Denegado", description: "No puedes anular órdenes de otros vendedores.", variant: "destructive" });
          return;
      }
      try { 
          const { error } = await supabase.from('ordenes').update(cambioDeEstado(orderToAnulate, 'ANULADA', user)).eq('id', orderId); 
          if (error) throw error; 
          toast({ title: "Orden Anulada" }); 
          setViewOrder(null); 
      } catch (error) { 
          toast({ variant: "destructive", title: "Error" }); 
      } 
  };

  const handleAdvanceWorkflow = async (order) => {
    if (user.role !== 'Administrador' && user.role !== 'Producción' && !isUserInList(order?.vendedor_ids, order?.vendedor, user)) {
        toast({ title: "Acceso Denegado", description: "No tienes permisos para avanzar esta orden.", variant: "destructive" });
        return;
    }
    const flow = getWorkflowForOrder(order);
    const currentStatus = order.status;
    const idx = flow.indexOf(currentStatus);

    if (idx !== -1 && idx < flow.length - 1) {
        const nextStatus = flow[idx + 1];
        // 🔧 CAMBIO 10 (Fase 2): de 'VERIFICACIÓN' a 'FINALIZADA' solo Admin, y
        // solo si ya están marcados los checks de CADA pago no-efectivo (se
        // marcan desde el Centro de Notificaciones).
        // 🔧 CAMBIO 10.1: de 'POR COBRAR' solo se sale con el saldo en 0.
        if (currentStatus === 'POR COBRAR' && ordenPorCobrar(order)) {
            toast({ title: "Saldo pendiente", description: "Esta orden aún tiene saldo por cobrar. Registra el cobro antes de finalizarla.", variant: "destructive" });
            return;
        }
        const cierraLaOrden = currentStatus === 'VENTAS POR RETIRAR' || (currentStatus === 'VENTAS' && esVentaCorta(order));
        if (cierraLaOrden && conFactura(order) && !String(nroFacturaDe(order)).trim()) {
            toast({ title: "Falta el Nº de factura", description: "La orden tiene IVA: ingresa el número de factura antes de continuar.", variant: "destructive" });
            return;
        }
        if (currentStatus === 'VERIFICACIÓN') {
            if (user.role !== 'Administrador') {
                toast({ title: "Acceso Denegado", description: "Solo un Administrador puede aprobar la Verificación de Pago.", variant: "destructive" });
                return;
            }
            if (!todosPagosVerificados(order)) {
                toast({ title: "Verificación incompleta", description: "Faltan pagos por verificar en el Centro de Notificaciones.", variant: "destructive" });
                return;
            }
        }
        try {
            const cambios = cambioDeEstado(order, nextStatus, user);
            if (nextStatus === 'PRODUCCION') cambios.enviada_produccion_at = new Date().toISOString();
            if (nextStatus === 'FINALIZADA') cambios.finalizada_at = new Date().toISOString();
            if (currentStatus === 'VENTAS' && esVentaCorta(order) && moduloActivo('inventario', empresa)) {
                const { productos, descontados, negativos } = await descontarVentaCorta(order, user.name);
                if (descontados > 0) cambios.productos = productos;
                if (negativos.length) toast({ title: "Inventario en negativo", description: `Se vendió más de lo que figura en stock: ${negativos.join(', ')}. Revisa el inventario.`, variant: "warning" });
            }
            const { error } = await supabase.from('ordenes').update(cambios).eq('id', order.id);
            if(error) throw error;
            toast({ title: "Estado Actualizado", description: `Orden movida a ${nextStatus}` });
        } catch (error) { toast({ title: "Error", description: "No se pudo actualizar el estado.", variant: "destructive" }); }
    }
  };

  const handleRegressWorkflow = async (order) => {
    if (user.role !== 'Administrador') {
        toast({ title: "Acceso Denegado", description: "Solo el Administrador puede revertir estados.", variant: "destructive" });
        return;
    }
    const flow = getWorkflowForOrder(order);
    const currentStatus = order.status;
    const idx = flow.indexOf(currentStatus);
    
    if (idx > 0) {
        const prevStatus = flow[idx - 1];
        try {
            const { error } = await supabase.from('ordenes').update(cambioDeEstado(order, prevStatus, user)).eq('id', order.id);
            if(error) throw error;
            toast({ title: "Estado Revertido", description: `La orden regresó a ${prevStatus}` });
        } catch (error) { toast({ title: "Error", description: "No se pudo revertir el estado.", variant: "destructive" }); }
    }
  };

  const handleProductToggle = async (order, idx, newState) => {
      if (user.role !== 'Producción' && user.role !== 'Administrador') return;
      const currentProducts = order.productos || order.products || [];
      const updatedProducts = [...currentProducts];
      updatedProducts[idx] = { ...updatedProducts[idx], estado_prod: newState };
      if (viewOrder && viewOrder.id === order.id) { setViewOrder({ ...viewOrder, productos: updatedProducts }); }

      try {
          const { error } = await supabase.from('ordenes').update({ productos: updatedProducts }).eq('id', order.id);
          if (error) throw error;
      } catch (error) { toast({ title: "Error", description: "No se guardó el estado de producción", variant: "destructive" }); }
  };

  const handleArchiveOrder = async (order) => { await supabase.from('ordenes').update(cambioDeEstado(order, 'ARCHIVADA', user)).eq('id', order.id); setViewOrder(null); toast({ title: "Orden Archivada" }); };

  if (!user) return <><Login onLogin={handleLogin} /><Toaster /></>;
  if (pendingDeepLink) return (
      <div className="fixed inset-0 bg-white flex flex-col items-center justify-center gap-3 z-[999]">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          <span className="text-sm text-slate-400">Abriendo...</span>
      </div>
  );

  const renderContent = () => {
    if (currentView === 'admin-usuarios') return <UserManagement />;
    if (currentView === 'roles-permisos') return <RolesPermissions />;
    if (currentView === 'facturacion-panel') return <InvoicesPanel invoices={invoices} onViewInvoice={setViewInvoice} onAnulateInvoice={handleAnulateInvoice}/>;
    if (currentView === 'proformas') return <ProformasPanel proformas={proformas} clients={clients} user={user} onCreateNew={() => setShowProformaForm(true)} onViewProforma={setViewProforma} onEditProforma={setEditingProforma} onCloneProforma={setEditingProforma} onDeleteProforma={handleDeleteProforma} />;
    if (currentView === 'estadisticas-reporte') return <DailyReport orders={orders} user={user} onViewOrder={(o) => handleViewOrder(o, 'report')} onDataChanged={() => fetchAllData(user)} />;
    if (currentView === 'libro-diario-general') return <GeneralLedgerPanel orders={orders} user={user} />;
    if (currentView === 'mi-perfil') return <MyProfile user={user} />;
    if (currentView === 'clientes-lista') return ( <ClientsPanel clients={clients} orders={orders} user={user} onCreateNew={() => { setEditingClient(null); setShowClientFormModal(true); }} onEditClient={(client) => { setEditingClient(client); setShowClientFormModal(true); }} onViewOrder={(o) => handleViewOrder(o, 'clientes')} initialExpedienteClientId={pendingExpedienteClientId} onExpedienteOpened={() => setPendingExpedienteClientId(null)} onClientsChanged={() => fetchAllData()} /> );
    if (currentView === 'configuracion') return <AnulationConfig />;
    if (currentView === 'configuracion-empresa') return user.role === 'Administrador' ? <ConfiguracionEmpresa /> : null;
    if (currentView === 'vales') return <ValesCajaPanel user={user} orders={orders} />;
    // 🔧 CAMBIO 10: ruta 'contabilidad-cierre' eliminada (rol Contabilidad fuera).


    // 🔥 NUEVA VISTA: PANEL DE NOTIFICACIONES 🔥
    if (currentView === 'notificaciones') {
        return (
            <NotificationsPanel 
                user={user} 
                orders={orders} 
                staffUsers={staffUsers}
                realtimeEvents={realtimeEvents} 
                onClearEvent={handleClearEvent} 
                onViewOrder={(o) => handleViewOrder(o, 'notifications')} 
                onViewChange={handleViewChange}
            />
        );
    }

    const propiasDelUsuario = (lista) => user.role === 'Administrador' ? lista : lista.filter(o => isUserInList(o.vendedor_ids, o.vendedor, user));
    const rucDeOrden = (o) => o.ruc || (clients || []).find(c => c.id === o.cliente_id)?.empresa || '';

    if (currentView === 'ordenes-con-retencion') {
       return <ReporteRetenciones orders={propiasDelUsuario(orders.filter(o => ordenValida(o) && retencionDe(o) > 0))} rucDe={rucDeOrden} onViewOrder={(o) => handleViewOrder(o, null)} />;
    }

    if (currentView.startsWith('ordenes-')) {
       // 🔧 FIX: "Todas las órdenes" ahora sí incluye las archivadas (antes se
       // excluían siempre por defecto). Las demás vistas filtradas (crédito, etc.)
       // siguen sin mostrar archivadas. Con/Sin Factura sirven para conciliar con el
       // contador: incluyen archivadas, excluyen anuladas y se filtran por fecha.
       const esConciliacion = currentView === 'ordenes-sin-factura' || currentView === 'ordenes-con-factura';
       let filtered = currentView === 'ordenes-todas' ? [...orders] : esConciliacion ? orders.filter(ordenValida) : orders.filter(o => o.status !== 'ARCHIVADA');
       
       if (currentView === 'ordenes-activas') {
           filtered = filtered.filter(o => o.status !== 'ANULADA' && o.status !== 'FINALIZADA');
       }

       if (currentView === 'ordenes-sin-factura') filtered = filtered.filter(o => !o.financials?.iva);
       if (currentView === 'ordenes-con-factura') filtered = filtered.filter(o => o.financials?.iva > 0);
       if (esConciliacion) filtered = filtered.filter(o => enRango(o, rangoConciliacion));
       if (currentView === 'ordenes-archivadas') filtered = orders.filter(o => o.status === 'ARCHIVADA');

       // 🔧 FIX: antes "Crédito" solo miraba si el método de pago DECÍA "Crédito", sin
       // importar si ya estaba pagado, vencido, o con saldo pendiente de verdad — por eso
       // se mezclaba con las impagas. Ahora usa la misma lógica real de Stats.jsx: solo
       // cuenta como "Crédito" si tiene saldo pendiente Y no está vencido; si está vencido
       // o no es crédito formal, es "Impaga" — nunca las dos cosas a la vez.
       const getEstadoCredito = (o) => {
           const total = Number(o.financials?.total) || 0;
           const anticipo = Number(o.anticipo) || 0;
           const retencion = Number(o.retencion || o.financials?.retencion) || 0;
           const totalAbonado = (o.abonos || []).reduce((acc, a) => acc + Number(a.monto), 0);
           const saldoFinalReal = total - anticipo - retencion - totalAbonado;
           const pSaldo = String(o.formaPagoSaldo || o.financials?.formaPagoSaldo || '').toLowerCase();
           const pAnticipo = String(o.formaPagoAnticipo || o.forma_pago_anticipo || '').toLowerCase();
           const isCredito = pSaldo.includes('crédit') || pSaldo.includes('credit') || pAnticipo.includes('crédit') || pAnticipo.includes('credit');
           const today = new Date().toISOString().split('T')[0];
           const fechaVence = o.financials?.creditoVenceSaldo || o.creditoVenceSaldo || o.credito_vence_saldo || o.creditoVenceAnticipo || o.credito_vence_anticipo || o.financials?.creditoVenceAnticipo || '';
           const isVencido = isCredito && fechaVence && fechaVence < today;
           if (saldoFinalReal > 0.01 && (!isCredito || isVencido)) return 'impaga';
           if (saldoFinalReal > 0.01 && isCredito && !isVencido) return 'credito';
           return 'ok';
       };

       if (currentView === 'ordenes-credito') {
           filtered = filtered.filter(o => getEstadoCredito(o) === 'credito');
       }
       if (currentView === 'ordenes-impagas') {
           filtered = filtered.filter(o => getEstadoCredito(o) === 'impaga');
       }

       return (
          <div className="space-y-6 animate-in fade-in">
            {(user.role === 'Administrador' || user.role === 'Vendedor') && <Stats orders={orders} user={user} />}
            {esConciliacion && user.role !== 'Producción' && (
                <ResumenFacturacion ordenes={propiasDelUsuario(filtered)} conFactura={currentView === 'ordenes-con-factura'} rango={rangoConciliacion} onCambiarRango={setRangoConciliacion} rucDe={rucDeOrden} />
            )}
            <OrdersPanel 
                orders={filtered}  
                user={user} 
                staffUsers={staffUsers}
                onUpdateStatus={() => {}} 
                onDeleteOrder={handleDeleteOrderRequest} 
                onEditOrder={handleEditOrderRequest} 
                onCloneOrder={setCloningOrder} 
                onPaymentOrder={handlePaymentOrderRequest} 
                onCreateOrder={() => setShowForm(true)} 
                onViewOrder={(o) => handleViewOrder(o, null)} 
                currentView={currentView} 
                onAbonoOrder={handleAbonoOrderRequest} 
            />
          </div>
       );
    }

    switch (currentView) {
      case 'inicio': {
        // 🔧 Si el Admin eligió un vendedor en "Comisiones — Ver", la tarjeta de ventas, las 6 tarjetas y la tabla de órdenes
        // se ven exactamente como el portal de ese vendedor (solo sus órdenes). Las acciones (abrir orden, cobrar) siguen siendo del Admin.
        const vendedorSel = user.role === 'Administrador' && vendedorVista ? (staffUsers || []).find(u => u.id === vendedorVista) : null;
        const usuarioVista = vendedorSel ? { id: vendedorSel.id, name: vendedorSel.name, role: 'Vendedor' } : user;
        return (
          <div className="space-y-6 animate-in fade-in">
            <div className="bg-white p-8 rounded-xl shadow-sm border border-slate-200 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-800 mb-2">¡Hola, {user.name}! 👋</h2>
                <p className="text-slate-500 mb-4">Panel de Control General</p>
                {/* 🔧 FIX: estos botones son de Ventas/Admin (crear orden/cotización,
                    tema de comisiones) — no deben verse en el portal de Producción. */}
                {user.role !== 'Producción' && (
                    <div className="flex flex-wrap gap-3">
                        <Button onClick={() => setShowForm(true)} className="bg-green-600 hover:bg-green-700 text-white gap-2">
                            <PlusCircle className="h-4 w-4" /> Crear Nueva Orden de Venta
                        </Button>
                        <Button onClick={() => setShowProformaForm(true)} className="bg-blue-600 hover:bg-blue-700 text-white gap-2">
                            <FileText className="h-4 w-4" /> Nueva Cotización
                        </Button>
                    </div>
                )}
              </div>
              {user.role === 'Administrador' && (<Button variant="outline" onClick={() => setCurrentView('configuracion')} className="gap-2"><Settings className="h-4 w-4" /> Configurar Permisos</Button>)}
            </div>

            {/* 🔧 FIX: la tarjeta de Ventas Finalizadas (tema de comisiones) tampoco
                debe verse en el portal de Producción. */}
            {user.role !== 'Producción' && moduloActivo('comisiones', empresa) && (
                <ProgresoVentasMes orders={orders} user={usuarioVista} vistaDe={vendedorSel ? vendedorSel.name : undefined} />
            )}

            <Stats orders={orders} user={user} vendedorSeleccionado={vendedorVista} onCambiarVendedor={setVendedorVista} onIrA={handleViewChange} />
            <div className="mt-8"><WorkAreaList key={vendedorSel ? `vista-${vendedorSel.id}` : 'global'} orders={orders} user={usuarioVista} staffUsers={staffUsers} kanbanTasks={kanbanTasks} onKanbanUpdate={handleKanbanUpdate} onKanbanCreate={handleKanbanCreate} onKanbanDelete={handleKanbanDelete} onViewOrder={(o) => handleViewOrder(o, 'tasks')} initialMode='list' onAbonoOrder={handleAbonoOrderRequest} /></div>
          </div>
        );
      }
      case 'clientes-nuevo': return <ClientForm user={user} onSuccess={handleClientSuccess} onCancel={() => setCurrentView('clientes-lista')}/>;
      case 'trabajo-listado': return <div className="space-y-4"><h2 className="text-xl font-bold">Listado de Trabajo</h2><WorkAreaList orders={orders} user={user} staffUsers={staffUsers} kanbanTasks={kanbanTasks} onKanbanUpdate={handleKanbanUpdate} onKanbanCreate={handleKanbanCreate} onKanbanDelete={handleKanbanDelete} onViewOrder={(o) => handleViewOrder(o, 'tasks')} initialMode='list' onAbonoOrder={handleAbonoOrderRequest} /></div>;
      case 'trabajo-mistareas': return <div className="space-y-4"><h2 className="text-xl font-bold">Tablero Kanban</h2><WorkAreaList orders={orders} user={user} staffUsers={staffUsers} kanbanTasks={kanbanTasks} onKanbanUpdate={handleKanbanUpdate} onKanbanCreate={handleKanbanCreate} onKanbanDelete={handleKanbanDelete} onViewOrder={(o) => handleViewOrder(o, 'tasks')} initialMode='board' onAbonoOrder={handleAbonoOrderRequest} /></div>;
      case 'trabajo-disponibilidad': return <div className="h-[calc(100vh-140px)]"><WorkAreaCalendar orders={orders} onViewOrder={(o) => handleViewOrder(o, 'tasks')} /></div>;
      case 'inventario-ver': return <InventoryPanel user={user} mode="view" />;
      case 'inventario-gestionar': return <InventoryPanel user={user} mode="manage" />; 
      case 'estadisticas-graficos': return <StatisticsCharts orders={orders} user={user} />;
      case 'inventario-catalogo': return <CatalogPanel user={user} />;
      default: return <div className="p-10 text-center text-slate-500">Seleccione una opción del menú lateral.</div>;
    }
  };

  return (
    <>
      <div className="min-h-screen bg-slate-50 flex">
        <div className="hidden md:block w-64 flex-shrink-0"><Sidebar user={user} onLogout={handleLogout} currentView={currentView} onViewChange={handleViewChange} allowedViews={allowedViews} /></div>
        <div className="md:hidden fixed top-0 left-0 right-0 z-30 bg-slate-900 text-white p-4 flex justify-between items-center shadow-md print:hidden"><span className="font-bold truncate mr-3">{empresa.nombre}</span><div className="flex items-center gap-3"><Notifications user={user} orders={orders} archivedIds={archivedNotifications} onArchive={handleArchiveNotification} onViewOrder={(o) => handleViewOrder(o, 'tasks')} realtimeEvents={realtimeEvents} onClearEvent={handleClearEvent} onViewChange={(view) => { handleViewChange(view); setIsMobileMenuOpen(false); }} /><button onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}><Menu className="h-6 w-6" /></button></div></div>
        {isMobileMenuOpen && (<div className="md:hidden fixed inset-0 z-40 bg-black/50" onClick={() => setIsMobileMenuOpen(false)}><div className="w-64 h-full shadow-2xl" style={{ backgroundColor: 'rgb(var(--tema-menu))' }} onClick={e => e.stopPropagation()}><Sidebar user={user} onLogout={handleLogout} currentView={currentView} onViewChange={(view) => { handleViewChange(view); setIsMobileMenuOpen(false); }} allowedViews={allowedViews} /></div></div>)}
        <div className="flex-1 w-full md:w-[calc(100%-16rem)] min-h-screen transition-all duration-300 flex flex-col"><div className="hidden md:flex bg-white border-b border-slate-200 h-16 px-8 items-center justify-end sticky top-0 z-20 shadow-sm print:hidden"><div className="flex items-center gap-4"><Notifications user={user} orders={orders} archivedIds={archivedNotifications} onArchive={handleArchiveNotification} onViewOrder={(o) => handleViewOrder(o, 'tasks')} realtimeEvents={realtimeEvents} onClearEvent={handleClearEvent} onViewChange={handleViewChange} /><div className="h-8 w-[1px] bg-slate-200"></div><span className="text-sm font-semibold text-slate-700">{user.name}</span></div></div><div className="container mx-auto px-4 py-8 md:p-8 mt-12 md:mt-0 flex-1 print:p-0 print:max-w-none print:mt-0">{renderContent()}</div></div>
      </div>

      {(showForm || cloningOrder || editingOrder) && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"> 
          <div className="w-full max-w-5xl max-h-[95vh] overflow-y-auto">
            <OrderForm currentUser={user} clients={clients} staffUsers={staffUsers} orders={orders} onSuccess={handleOrderSuccess} onCancel={() => { setShowForm(false); setCloningOrder(null); setEditingOrder(null); setProformaToConvertId(null); }} initialData={editingOrder || cloningOrder} nextOrderNumber={getNextOrderNumber()} onCheckAvailability={(fecha) => setShowAvailabilityModal(fecha || true)} onCreateClient={() => { setEditingClient(null); setShowClientFormModal(true); }} />
          </div>
        </div>
      )}

      {paymentOrder && (<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"><div className="w-full max-w-5xl max-h-[95vh] overflow-y-auto"><OrderForm currentUser={user} clients={clients} staffUsers={staffUsers} orders={orders} initialData={paymentOrder} onSuccess={handleOrderSuccess} onCancel={() => setPaymentOrder(null)} mode="payment_only"/></div></div>)}
      
      {showClientFormModal && (<div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[70] p-4 no-print"><ClientForm user={user} clienteAEditar={editingClient} onSuccess={() => { fetchAllData(); setShowClientFormModal(false); setEditingClient(null); }} onCancel={() => { setShowClientFormModal(false); setEditingClient(null); }} /></div>)}
      
      {(showProformaForm || editingProforma) && (<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"><div className="w-full max-w-5xl max-h-[95vh] overflow-y-auto"><ProformaForm user={user} clients={clients} staffUsers={staffUsers} orders={orders} initialData={editingProforma} onSuccess={() => { setShowProformaForm(false); setEditingProforma(null); fetchAllData(); }} onCancel={() => { setShowProformaForm(false); setEditingProforma(null); }} nextProformaNumber={getNextProformaNumber()} onCreateClient={() => { setEditingClient(null); setShowClientFormModal(true); }} /></div></div>)}

      {showInvoiceForm && (<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4"><div className="w-full max-w-5xl max-h-[95vh] overflow-y-auto h-full"><InvoiceForm user={user} initialOrder={initialInvoiceOrder} nextInvoiceNumber={getNextInvoiceNumber()} onSubmit={handleCreateInvoice} onCancel={() => { setShowInvoiceForm(false); setInitialInvoiceOrder(null); }} /></div></div>)}
      
      {viewProforma && (<ProformaDetailsModal proforma={viewProforma} clients={clients} onClose={() => setViewProforma(null)} onEdit={(p) => { setViewProforma(null); setEditingProforma(p); }} onConvert={(p) => handleConvertProformaToOrder(p)} onUpdateProforma={async (updates) => { try { await supabase.from('proformas').update(updates).eq('id', viewProforma.id); fetchAllData(); toast({ title: "Proforma Actualizada" }); } catch (error) { console.error(error); } }} user={user} staffUsers={staffUsers} />)}
      
      {viewInvoice && (<InvoiceDetailsModal invoice={viewInvoice} onClose={() => setViewInvoice(null)} onAnulate={handleAnulateInvoice} onViewOrder={(id) => { const o = orders.find(x => x.id === id || x.orderNumber == id || x.order_number == id); if(o) { setViewInvoice(null); handleViewOrder(o); } }} />)}
      
      {showAvailabilityModal && (<div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[70] p-4"><div className="w-full max-w-5xl bg-white h-[85vh] rounded-xl shadow-2xl flex flex-col"><div className="p-4 border-b flex justify-between items-center bg-slate-50 rounded-t-xl"><h3 className="font-bold text-lg">Disponibilidad</h3><Button variant="ghost" size="icon" onClick={() => setShowAvailabilityModal(false)}><X className="h-5 w-5" /></Button></div><div className="flex-1 overflow-hidden p-4"><WorkAreaCalendar orders={orders} fechaInicial={typeof showAvailabilityModal === 'string' ? showAvailabilityModal : undefined} onViewOrder={(o) => { setShowAvailabilityModal(false); handleViewOrder(o, 'tasks'); }} /></div></div></div>)}
      
      <OrderDetailsModal 
        order={viewOrder} 
        user={user} 
        staffUsers={staffUsers} 
        clients={clients}
        onEditClient={(client) => { setEditingClient(client); setShowClientFormModal(true); }}
        orders={orders}
        onSwitchOrder={(o) => { setViewOrder(o); }}
        onOpenClientProfileNewTab={openClientProfileInNewTab}
        onClose={() => setViewOrder(null)} 
        onProductToggle={handleProductToggle} 
        isTaskView={viewOrderSource === 'tasks'} 
        onAdvanceWorkflow={handleAdvanceWorkflow} 
        onRegressWorkflow={handleRegressWorkflow}
        onArchiveOrder={handleArchiveOrder} 
        onUpdateOrder={() => { handleEditOrderRequest(viewOrder); setViewOrder(null); }} 
        onGenerateInvoice={(o) => { setInitialInvoiceOrder(o); setViewOrder(null); setShowInvoiceForm(true); }} 
        onAnulateOrder={handleAnulateOrderRequest} 
        canAnulate={user.role === 'Administrador' || (canUserAnulate && isUserInList(viewOrder?.vendedor_ids, viewOrder?.vendedor, user))} 
        canEdit={
          user.role === 'Administrador' ||
          (canUserEdit && isUserInList(viewOrder?.vendedor_ids, viewOrder?.vendedor, user))
        } 
        onAbonoOrder={handleAbonoOrderRequest} 
      />

      <div className="relative z-[9999]">
          {abonoOrder && (<AbonosModal order={abonoOrder} user={user} onClose={() => setAbonoOrder(null)} onSuccess={() => { setAbonoOrder(null); fetchAllData(); }} />)}
      </div>

      <Toaster />
    </>
  );
}

export default App;