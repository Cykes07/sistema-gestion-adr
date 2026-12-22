import React, { useRef, useState, useMemo, useEffect } from 'react';
import { empresaActual, monedaActual, useModulo } from '@/utils/empresa'; // 🔧 Configuración de la Empresa
import { supabase } from '../supabaseClient';
import { format } from 'date-fns';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, Printer, CheckCircle, FileText, Image as ImageIcon, CreditCard, DollarSign, Calendar as CalendarIcon, 
  MapPin, Phone, User, Clock, Check, XCircle, ArrowLeft, ArrowRight, FileCheck, Info, Lock, AlertOctagon, Loader2, Search, Edit2, ArrowRightCircle, ArrowLeftCircle, Archive, Ban, Play, CheckCircle2, RotateCcw, Undo2, ExternalLink, PackageCheck, Receipt, Wallet
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { Checkbox } from '@/components/ui/checkbox';
import { getValidSellers, formatResponsableName, removeDuplicateUsers } from '@/lib/utils';
import { isUserInList } from '@/utils/userMatch';
import ClientExpedienteModal from './ClientExpedienteModal';
import { medidaDelProducto, quitarMedidaDelTexto, referenciaCatalogo } from '@/utils/preciosProducto';
import MedidaProducto from './MedidaProducto';
import { EtiquetaVariante } from './VarianteProducto';
import StockProducto, { useStockDeProductos } from './StockProducto';
import { ESTADOS_QUE_RESERVAN, componentesDe, lineaDesdeCatalogo, produccionIniciada } from '@/utils/inventarioOrden';
import DiferenciaPrecio from './DiferenciaPrecio';
import TarifasVolumen from './TarifasVolumen';
import ProductoCatalogoModal, { puedeEditarCatalogo } from './ProductoCatalogoModal';
import EmitirFacturaModal from './EmitirFacturaModal';
import { useFacturacion } from '@/utils/facturaElectronica';
import { historialDelCredito, fechaCorta } from '@/utils/historialCredito'; // 🔧 historial del crédito (23-oct)
import { nombreEtapa } from '@/utils/historialEstados';
import { retiroDeOrden, momentoDelAbono } from '@/utils/movimientosDia';

// 🔧 CAMBIO 10 (Fase 1+2): sin 'CONTABILIDAD'. 'VERIFICACIÓN' se inserta
// dinámicamente antes de 'FINALIZADA' SOLO si la orden tuvo algún pago
// no-efectivo. MISMA lógica y MISMAS claves de pago que en App.jsx y
// NotificationsPanel.jsx — si se toca aquí, tocar también allá.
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

// Sello chico "Verificado / Pendiente" de un pago no-efectivo: lo ven Ventas y Admin para saber, en tiempo real,
// si el Admin ya revisó ese pago en el banco. 'verificado' viene de ordenes.pagos_verificados[<clave>].
const ChipVerificacionPago = ({ order, pagoKey }) => {
    const verificado = !!(order?.pagos_verificados || {})[pagoKey];
    if (verificado) {
        return (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-green-100 text-green-700 border border-green-300 px-2 py-0.5 rounded-full" title="El Administrador ya verificó este pago en el banco">
                <CheckCircle2 className="h-3 w-3" /> Pago verificado
            </span>
        );
    }
    if (['FINALIZADA', 'ARCHIVADA', 'ANULADA'].includes(order?.status)) return null;
    return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-300 px-2 py-0.5 rounded-full" title="El Administrador todavía no revisa este pago en el banco">
            <Clock className="h-3 w-3" /> Verificación pendiente
        </span>
    );
};

// 🔧 CAMBIO 10.1: estado 'POR COBRAR'. Una orden con saldo pendiente (crédito vigente,
// crédito vencido = impaga, o sin cobrar) NO se puede finalizar: al cerrarla queda en
// 'POR COBRAR' hasta que el saldo llegue a 0. MISMA lógica en App.jsx y OrderDetailsModal.jsx.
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

const getPrintDesc = (prod) => {
    const text = prod.descripcion || prod.nombre || '';
    if (text.includes('[Nota:')) {
        return text.split('[Nota:')[0].trim();
    }
    return text.trim();
};

// 🔧 NUEVO: al elegir un producto del catálogo, el texto queda armado como
// "NOMBRE DEL PRODUCTO - descripción extra" (ver OrderForm.jsx). Esto separa
// las dos partes para poder imprimir el nombre arriba (grande) y la descripción
// extra abajo (chica y gris), en vez de todo junto en una sola línea larga.
const getPrintDescParts = (prod) => {
    const textoCompleto = medidaDelProducto(prod) ? quitarMedidaDelTexto(getPrintDesc(prod)) : getPrintDesc(prod);
    const idx = textoCompleto.indexOf(' - ');
    if (idx === -1) return { nombre: textoCompleto, detalle: '' };
    return {
        nombre: textoCompleto.slice(0, idx).trim(),
        detalle: textoCompleto.slice(idx + 3).trim()
    };
};

// La línea de la orden guarda una copia del producto; para llegar al catálogo se usa catalogo_id (órdenes nuevas)
// o el nombre (lo que va antes del " - ").
const nombreCatalogoDe = (prod) => String(getPrintDescParts(prod).nombre || '').trim();
const conTarifasDelCatalogo = (prod, cat) => ({
    ...prod,
    precioBaseOriginal: Number(cat.precio) || 0,
    precios_escalonados: cat.precios_escalonados || [],
    precioDistribuidorBase: Number(cat.precio_distribuidor) || 0,
    precios_distribuidor: cat.precios_distribuidor || [],
});

const InlineComprobante = ({ items = [], onClickImage }) => {
    if (!items || items.length === 0) return null;
    return (
        <div className="shrink-0 flex flex-wrap gap-2 border-l border-slate-200 pl-4 ml-2 items-center">
            {items.map((img, i) => (
                <div key={i} className="w-12 h-12 border border-slate-300 bg-slate-50 rounded-md overflow-hidden shadow-sm cursor-pointer hover:shadow-md transition-all" onClick={() => onClickImage && onClickImage(img.url)} title="Ver comprobante original">
                    <img src={img.url} className="w-full h-full object-cover hover:opacity-80 transition-opacity" alt="Comprobante" />
                </div>
            ))}
        </div>
    );
};

// Producción guarda cada producto sobre lo que hay AHORA en la base, no sobre lo que se cargó al abrir la orden.
const leerProductosOrden = async (ordenId) => {
    const { data, error } = await supabase.from('ordenes').select('productos').eq('id', ordenId).single();
    if (error) throw error;
    return Array.isArray(data?.productos) ? data.productos : [];
};

const mismaDescripcion = (a, b) => String(a || '').trim() === String(b || '').trim();

// Suma o resta stock solo si nadie lo cambió entre la lectura y la escritura; si lo cambiaron, vuelve a leer.
const moverStock = async (materialId, delta) => {
    for (let intento = 0; intento < 6; intento++) {
        const { data: fila, error } = await supabase.from('inventario').select('cantidad').eq('id', materialId).single();
        if (error) throw error;
        const nuevo = Math.round((Number(fila?.cantidad || 0) + delta) * 10000) / 10000;
        if (intento === 5) {
            const { error: errFinal } = await supabase.from('inventario').update({ cantidad: nuevo }).eq('id', materialId);
            if (errFinal) throw errFinal;
            return nuevo;
        }
        let q = supabase.from('inventario').update({ cantidad: nuevo }).eq('id', materialId);
        q = fila?.cantidad == null ? q.is('cantidad', null) : q.eq('cantidad', fila.cantidad);
        const { data: hecho, error: errUpd } = await q.select('id');
        if (errUpd) throw errUpd;
        if (hecho && hecho.length) return nuevo;
    }
};

const ProductProductionRow = ({ product, index, order, user, onProductUpdate, conMedidas = false, mayorista = false, catalogo = null, onEditarCatalogo = null, stock = null, versionStock = 0, onStockMovido = () => {} }) => {
    const { toast } = useToast();
    // Otra computadora (o un segundo clic) ya cambió este producto: se muestra como está y no se toca el inventario.
    const avisarCambio = (motivo) => toast({
        title: 'Este producto ya cambió',
        description: motivo === 'estado'
            ? 'Ya había cambiado de estado (por ejemplo, ya estaba finalizado). Se muestra como está ahora y NO se movió el inventario.'
            : 'Los productos de la orden cambiaron. Se muestra como está ahora; vuelve a intentarlo.',
        variant: 'destructive',
    });
    const isProduction = user?.role === 'Producción' || user?.role === 'Administrador';
    // 🔧 NUEVO: Producción puede revertir sus propios productos finalizados mientras la orden siga
    // en 'PRODUCCION' — antes necesitaban esperar a que el Admin lo hiciera, y Producción reportó
    // que esto pasaba muy seguido (faltaba un material que se agotó a último momento).
    const canRevert = user?.role === 'Administrador' || (user?.role === 'Producción' && order?.status === 'PRODUCCION');
    const showFinancials = user?.role !== 'Producción';
    // Con el módulo Inventario apagado, Producción finaliza sin elegir materiales (modo servicio / orden libre).
    const conInventario = useModulo('inventario');
    const status = product.estado_prod || 'PENDIENTE';
    const [loading, setLoading] = useState(false);
    
    const [isSearching, setIsSearching] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [suggestions, setSuggestions] = useState([]);
    
    // 🔧 NUEVO: mientras el producto está "En Proceso", lo que Producción va marcando se guarda SOLO
    // (borrador, sin descontar inventario todavía) — así nunca se pierde y pueden seguir agregando
    // materiales sin presión de finalizar antes de tiempo por miedo a olvidarlo. El descuento real del
    // inventario sigue pasando solo al pulsar "Finalizar Producto", igual que antes.
    const [usedMaterials, setUsedMaterials] = useState(product.materiales_borrador || product.materiales || []);
    const [noMaterials, setNoMaterials] = useState(product.sin_materiales_borrador ?? product.sin_materiales ?? false);
    const [guardandoBorrador, setGuardandoBorrador] = useState(false);
    const borradorTimeout = useRef(null);

    // Stock que queda en bodega de cada material de esta fila (para controlar compras de un vistazo).
    const [stockBodega, setStockBodega] = useState({});
    const idsMateriales = (status === 'FINALIZADO' ? (product.materiales || []) : usedMaterials).map(m => m.id).filter(id => id != null);
    const claveMateriales = `${status}|${[...idsMateriales].sort().join(',')}`;
    useEffect(() => {
        if (!idsMateriales.length || status === 'PENDIENTE') return;
        let vigente = true;
        supabase.from('inventario').select('id, cantidad, unidad').in('id', idsMateriales).then(({ data }) => {
            if (vigente && data) setStockBodega(Object.fromEntries(data.map(f => [f.id, f])));
        });
        return () => { vigente = false; };
    }, [claveMateriales, versionStock]);
    const textoStock = (id) => {
        const f = stockBodega[id];
        if (!f) return null;
        const cant = Number(f.cantidad) || 0;
        return { cant, texto: `${Number.isInteger(cant) ? cant : cant.toFixed(2)} ${f.unidad || 'unds'}`, agotado: cant <= 0 };
    };

    // Guarda el borrador en la orden (productos jsonb) sin tocar el inventario ni el estado del producto.
    // Los cambios de cantidad se agrupan un poco (debounce) para no escribir en cada tecla.
    const guardarBorrador = (materiales, sinMateriales, inmediato = false) => {
        if (borradorTimeout.current) clearTimeout(borradorTimeout.current);
        const ejecutar = async () => {
            setGuardandoBorrador(true);
            try {
                const r = await onProductUpdate(index, { materiales_borrador: materiales, sin_materiales_borrador: sinMateriales }, { estadoEsperado: 'EN_PROCESO', descripcion: product.descripcion });
                if (!r.ok && r.motivo !== 'error') avisarCambio(r.motivo);
            } finally {
                setGuardandoBorrador(false);
            }
        };
        if (inmediato) { ejecutar(); return; }
        borradorTimeout.current = setTimeout(ejecutar, 600);
    };
    useEffect(() => () => { if (borradorTimeout.current) clearTimeout(borradorTimeout.current); }, []);

    const handleSearch = async (val) => {
       setSearchTerm(val);
       if (val.trim().length < 2) { setSuggestions([]); setIsSearching(false); return; }
       setIsSearching(true);
       const { data } = await supabase.from('inventario').select('*').ilike('nombre', `%${val}%`).limit(20);
       setSuggestions(data || []);
    };

    const addMaterial = (mat) => {
       if (usedMaterials.find(m => m.id === mat.id)) return;
       const nuevos = [...usedMaterials, { ...mat, cant_usada: 1 }];
       setUsedMaterials(nuevos);
       setSearchTerm('');
       setSuggestions([]);
       setIsSearching(false);
       setNoMaterials(false);
       guardarBorrador(nuevos, false, true);
    };

    const updateMaterialQty = (id, qty) => {
       const nuevos = usedMaterials.map(m => m.id === id ? { ...m, cant_usada: qty } : m);
       setUsedMaterials(nuevos);
       guardarBorrador(nuevos, noMaterials);
    };

    const removeMaterial = (id) => {
       const nuevos = usedMaterials.filter(m => m.id !== id);
       setUsedMaterials(nuevos);
       guardarBorrador(nuevos, noMaterials, true);
    };

    const handleStart = async () => {
        setLoading(true);
        const r = await onProductUpdate(index, { estado_prod: 'EN_PROCESO' }, { estadoEsperado: status, descripcion: product.descripcion });
        if (!r.ok && r.motivo !== 'error') avisarCambio(r.motivo);
        setLoading(false);
    };

    const handleRevert = async () => {
        if (!canRevert) return;
        if (!window.confirm("¿Revertir este producto a 'En Proceso'? Si se había descontado material del inventario, este se devolverá automáticamente al stock para corregir el error.")) return;

        setLoading(true);
        try {
            // Primero se cambia el producto (solo si sigue FINALIZADO en la base) y después se devuelve el stock:
            // así dos clics o dos computadoras no devuelven el material dos veces.
            const r = await onProductUpdate(index, { estado_prod: 'EN_PROCESO' }, { estadoEsperado: 'FINALIZADO', descripcion: product.descripcion });
            if (!r.ok) { if (r.motivo !== 'error') avisarCambio(r.motivo); return; }

            const enBase = r.anterior || product;
            const orderRef = String(order.orderNumber || order.order_number || order.id).padStart(7, '0');
            if (!enBase.sin_materiales && Array.isArray(enBase.materiales)) {
                for (const mat of enBase.materiales) {
                    const qtyToRestore = Number(mat.cant_usada);
                    if (!(qtyToRestore > 0)) continue;
                    const newQty = await moverStock(mat.id, qtyToRestore);
                    await supabase.from('historial_inventario').insert([{
                        material_id: mat.id,
                        material_nombre: mat.nombre,
                        cantidad_cambio: qtyToRestore,
                        cantidad_resultante: newQty,
                        tipo: 'INGRESO',
                        motivo: `Reversión de Producción - Orden #${orderRef}`,
                        usuario: user?.name || 'Administrador'
                    }]);
                }
            }
            toast({ title: "Producto Revertido", description: "El producto ha vuelto a En Proceso y el inventario ha sido restaurado." });
            onStockMovido();
        } catch (error) {
            console.error(error);
            toast({ title: "Error", description: "El producto volvió a En Proceso, pero hubo un problema al devolver el inventario. Revisa el historial del material.", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const handleFinish = async () => {
        const sinMat = noMaterials || !conInventario;
        if (!sinMat && usedMaterials.length === 0) {
            toast({ title: "Faltan Materiales", description: "Debe agregar materiales de inventario o marcar 'No usar inventario'.", variant: "destructive" });
            return;
        }

        if (!sinMat) {
             const invalidQty = usedMaterials.some(m => !m.cant_usada || Number(m.cant_usada) <= 0);
             if (invalidQty) {
                 toast({ title: "Cantidades Inválidas", description: "Verifique las cantidades de los materiales.", variant: "destructive" });
                 return;
             }
        }

        setLoading(true);
        const orderRef = String(order.orderNumber || order.order_number || order.id).padStart(7, '0');
        const aDescontar = sinMat ? [] : usedMaterials.filter(m => Number(m.cant_usada) > 0);
        const descontados = [];
        let finalizado = false;

        try {
            for (const mat of aDescontar) {
                const { data: fila, error: fetchErr } = await supabase.from('inventario').select('cantidad').eq('id', mat.id).single();
                if (fetchErr) throw fetchErr;
                const stockActual = Number(fila?.cantidad || 0);
                if (stockActual < Number(mat.cant_usada)) {
                    toast({
                        title: "Stock Insuficiente",
                        description: `No hay suficiente "${mat.nombre}". Disponible: ${stockActual}, Requerido: ${Number(mat.cant_usada)}.`,
                        variant: "destructive"
                    });
                    return;
                }
            }

            // Primero se marca FINALIZADO (solo si en la base sigue En Proceso) y recién ahí se descuenta: si el producto
            // ya estaba finalizado (otro clic, otra computadora o la pantalla sin actualizar), no se descuenta de nuevo.
            const r = await onProductUpdate(index, { estado_prod: 'FINALIZADO', materiales: sinMat ? [] : usedMaterials, sin_materiales: sinMat, materiales_borrador: undefined, sin_materiales_borrador: undefined }, { estadoEsperado: 'EN_PROCESO', descripcion: product.descripcion });
            if (!r.ok) { if (r.motivo !== 'error') avisarCambio(r.motivo); return; }
            finalizado = true;

            for (const mat of aDescontar) {
                const qty = Number(mat.cant_usada);
                const newQty = await moverStock(mat.id, -qty);
                descontados.push({ mat, qty });
                const { error: histErr } = await supabase.from('historial_inventario').insert([{
                    material_id: mat.id,
                    material_nombre: mat.nombre,
                    cantidad_cambio: -qty,
                    cantidad_resultante: newQty,
                    tipo: 'EGRESO',
                    motivo: `Consumo en Producción - Orden #${orderRef}`,
                    usuario: user?.name || 'Sistema'
                }]);
                if (histErr) console.error("Error guardando historial (pero se descontó el stock correctamente):", histErr);
            }
            toast({ title: "Producto Finalizado", description: sinMat ? "Se ha registrado la producción." : "Se ha registrado la producción y descontado el inventario." });
        } catch (error) {
            console.error(error);
            if (finalizado) {
                // Falló a mitad del descuento: se devuelve lo descontado y el producto vuelve a En Proceso con sus materiales.
                try {
                    for (const d of descontados) {
                        const q = await moverStock(d.mat.id, d.qty);
                        await supabase.from('historial_inventario').insert([{
                            material_id: d.mat.id, material_nombre: d.mat.nombre, cantidad_cambio: d.qty, cantidad_resultante: q,
                            tipo: 'INGRESO', motivo: `Reversión de Producción - Orden #${orderRef}`, usuario: user?.name || 'Sistema'
                        }]);
                    }
                    await onProductUpdate(index, { estado_prod: 'EN_PROCESO', materiales_borrador: usedMaterials, sin_materiales_borrador: sinMat }, { estadoEsperado: 'FINALIZADO', descripcion: product.descripcion });
                } catch (e2) { console.error(e2); }
            }
            toast({ title: "Error de Guardado", description: `No se finalizó el producto: ${error.message || 'problema de conexión'}. Intenta de nuevo.`, variant: "destructive" });
        } finally {
            setLoading(false);
            if (finalizado) onStockMovido();
        }
    };

    const formatCurrency = (amount) => new Intl.NumberFormat('en-US', { style: 'currency', currency: monedaActual() }).format(amount || 0);

    return (
        <tr className="hover:bg-slate-50 border-b border-slate-200">
             <td className="px-4 py-4 text-center text-slate-500 font-medium align-top">{index + 1}</td>
             <td className="px-4 py-4 uppercase align-top whitespace-pre-wrap">
                {(() => {
                    const { nombre, detalle } = getPrintDescParts(product);
                    return (
                        <>
                            <div className="font-bold text-slate-900 flex items-start gap-1.5">
                                <span>{nombre}</span>
                                {onEditarCatalogo && catalogo && (
                                    <button type="button" onClick={() => onEditarCatalogo(catalogo)} title="Editar este producto en el catálogo" aria-label="Editar producto del catálogo"
                                        className="shrink-0 -mt-0.5 p-1 rounded text-purple-500 hover:text-purple-700 hover:bg-purple-50">
                                        <Edit2 className="h-3.5 w-3.5" />
                                    </button>
                                )}
                            </div>
                            {detalle && <div className="font-normal normal-case text-xs text-slate-500 mt-1">{detalle}</div>}
                            <EtiquetaVariante producto={product} />
                            {/* 🔧 NUEVO: la Nota Técnica (observaciones internas) nunca se
                                mostraba en esta vista — solo salía descripción. */}
                            {/* 🔧 Nota Técnica: dirigida a Ventas/Admin, NO a Producción */}
                            {product.observaciones && showFinancials && (
                                <div className="mt-1.5 bg-slate-50 border border-slate-200 rounded p-2 text-[11px] text-slate-600 normal-case font-normal">
                                    <span className="font-bold text-slate-400 block text-[9px] uppercase">Nota Técnica:</span>
                                    <p className="whitespace-pre-wrap">{product.observaciones}</p>
                                </div>
                            )}
                        </>
                    );
                })()}
             </td>
             {stock && (
                 <td className="px-2 py-4 align-top max-w-[11rem]">
                     {componentesDe(stock.linea).length || stock.linea.variantes_opciones?.length ? (
                         <StockProducto producto={stock.linea} stockPorId={stock.stockPorId} reservado={stock.reservado} enBodega={stock.enBodega} avisoVariante="Sin variante elegida" />
                     ) : catalogo ? <div className="text-[10px] text-slate-400 text-center" title="En el Catálogo, este producto no tiene componentes de inventario enlazados.">Sin componentes</div> : null}
                 </td>
             )}
             {(() => {
                 const medida = medidaDelProducto(product);
                 const cantidad = Number(product.cantidad) || 0;
                 const total = Number(product.total) || ((Number(product.precio || product.precioUnitario) || 0) * cantidad);
                 const referencia = referenciaCatalogo(product, mayorista);
                 return (
                     <>
                         {conMedidas && (
                             <td className="px-4 py-4 text-center align-top whitespace-nowrap">
                                 {medida && <MedidaProducto producto={product} />}
                             </td>
                         )}
                         {conMedidas && showFinancials && (
                             <td className="px-4 py-4 text-right text-slate-600 align-top">
                                 {product.es_por_metro && referencia && <div className="mb-1"><DiferenciaPrecio diferencia={(Number(product.precioUnitario || product.precio) || 0) - referencia.unidad} /></div>}
                                 {product.es_por_metro ? formatCurrency(product.precioUnitario || product.precio) : ''}
                             </td>
                         )}
                         <td className="px-4 py-4 text-center text-slate-600 font-bold align-top">
                             {product.cantidad}
                             {showFinancials && <TarifasVolumen item={catalogo ? conTarifasDelCatalogo(product, catalogo) : product} mayorista={mayorista} />}
                         </td>
                         {showFinancials && <td className="px-4 py-4 text-right font-bold text-slate-800 align-top">{formatCurrency(cantidad > 0 ? total / cantidad : total)}</td>}
                         {showFinancials && (
                             <td className="px-4 py-4 text-right font-bold text-slate-900 align-top">
                                 {referencia && <div className="mb-1"><DiferenciaPrecio diferencia={total - referencia.total} /></div>}
                                 {formatCurrency(total)}
                             </td>
                         )}
                     </>
                 );
             })()}
             
             <td className="px-4 py-3 align-top min-w-[280px] bg-slate-50/50 border-l border-slate-200">
                  {status === 'PENDIENTE' && (
                       isProduction ? (
                           <Button size="sm" onClick={handleStart} disabled={loading} className="bg-blue-600 hover:bg-blue-700 text-white w-full shadow-sm">
                               {loading ? <Loader2 className="w-4 h-4 animate-spin"/> : <Play className="w-4 h-4 mr-2"/>} Comenzar Producción
                           </Button>
                       ) : (
                           <span className="text-slate-500 font-bold text-xs uppercase bg-slate-200 px-3 py-1 rounded-full shadow-inner inline-flex items-center gap-1">Pendiente</span>
                       )
                  )}

                  {status === 'EN_PROCESO' && (
                       <div className="space-y-3 bg-blue-50/80 p-3 rounded-lg border border-blue-200 shadow-sm animate-in fade-in zoom-in-95">
                           <div className="text-xs font-black text-blue-800 uppercase tracking-wider flex items-center gap-2 mb-2">
                               <Loader2 className="w-4 h-4 animate-spin text-blue-600"/> En Proceso
                           </div>
                           {isProduction ? (
                               <div className="space-y-3">
                                   {conInventario && <>
                                   <div className="relative">
                                       <Search className="w-4 h-4 absolute left-2.5 top-2 text-slate-400"/>
                                       <input 
                                          type="text" placeholder="Buscar material usado..." 
                                          className="w-full text-xs pl-8 pr-2 py-1.5 border border-blue-300 rounded focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none shadow-inner bg-white"
                                          value={searchTerm} onChange={e => handleSearch(e.target.value)} disabled={noMaterials}
                                       />
                                       {suggestions.length > 0 && (
                                           <div className="absolute z-20 w-full bg-white border border-slate-300 shadow-xl max-h-[300px] overflow-y-auto mt-1 rounded-md text-xs">
                                               {suggestions.map(s => {
                                                   const isOutOfStock = Number(s.cantidad) <= 0;
                                                   return (
                                                       <div 
                                                           key={s.id} 
                                                           className={`p-2 border-b border-slate-100 flex justify-between items-center transition-colors ${isOutOfStock ? 'opacity-70 cursor-not-allowed bg-red-50' : 'hover:bg-blue-50 cursor-pointer'}`} 
                                                           onClick={() => {
                                                               if (isOutOfStock) {
                                                                   toast({ title: "Sin Stock", description: "No puedes seleccionar un material sin inventario.", variant: "destructive" });
                                                                   return;
                                                               }
                                                               addMaterial(s);
                                                           }}
                                                       >
                                                           <span className={`font-bold ${isOutOfStock ? 'text-red-700 line-through' : 'text-slate-700'}`}>{s.nombre}</span>
                                                           <span className={`text-[10px] font-mono px-1 rounded border ${isOutOfStock ? 'bg-red-100 text-red-700 border-red-200' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                                                               Stock: {s.cantidad} {s.unidad}
                                                           </span>
                                                       </div>
                                                   );
                                               })}
                                           </div>
                                       )}
                                   </div>

                                   {product.materiales_auto && usedMaterials.length > 0 && (
                                       <div className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-100 rounded px-2 py-1">
                                           Materiales cargados desde el catálogo. Ajusta las cantidades si usaste otras.
                                       </div>
                                   )}
                                   {usedMaterials.length > 0 && (
                                       <div className="text-[10px] text-slate-400 flex items-center gap-1 -mb-1">
                                           {guardandoBorrador ? <><Loader2 className="w-3 h-3 animate-spin"/> Guardando...</> : <><CheckCircle2 className="w-3 h-3 text-green-500"/> Guardado — puedes seguir agregando más adelante</>}
                                       </div>
                                   )}
                                   {usedMaterials.length > 0 && (
                                       <div className="space-y-2 bg-white p-2 rounded border border-blue-100 shadow-inner max-h-[250px] overflow-y-auto">
                                           {usedMaterials.map(m => (
                                               <div key={m.id} className="flex items-center gap-2 text-xs">
                                                   <span className="flex-1 min-w-0 font-medium text-slate-700" title={m.nombre}>
                                                       <span className="block truncate">{m.nombre}</span>
                                                       {textoStock(m.id) && <span className={`block text-[9px] font-bold ${textoStock(m.id).agotado ? 'text-red-600' : 'text-slate-400'}`}>En bodega: {textoStock(m.id).texto}</span>}
                                                   </span>
                                                   <input type="number" min="0.01" step="any" onWheel={e => e.currentTarget.blur()} title="Cantidad usada. Puedes escribir decimales si hace falta (ej. 0.5)." className="w-16 border border-slate-300 rounded px-1 py-1 outline-none focus:border-blue-500 font-mono text-center bg-slate-50" value={m.cant_usada} onChange={e => updateMaterialQty(m.id, e.target.value)} />
                                                   <span className="text-[10px] text-slate-500 w-10 truncate">{m.unidad}</span>
                                                   <button onClick={() => removeMaterial(m.id)} className="text-red-400 hover:text-red-600 bg-red-50 hover:bg-red-100 p-1 rounded transition-colors"><X className="w-3 h-3"/></button>
                                               </div>
                                           ))}
                                       </div>
                                   )}

                                   <label className="flex items-center gap-2 text-xs cursor-pointer select-none bg-white border border-slate-200 p-2 rounded hover:bg-slate-50 transition-colors">
                                       <input type="checkbox" checked={noMaterials} onChange={e => { const marcado = e.target.checked; setNoMaterials(marcado); const nuevos = marcado ? [] : usedMaterials; if (marcado) setUsedMaterials([]); guardarBorrador(nuevos, marcado, true); }} className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500"/>
                                       <span className="text-slate-700 font-medium">No utiliza inventario</span>
                                   </label>
                                   </>}

                                   <Button size="sm" onClick={handleFinish} disabled={loading || (conInventario && !noMaterials && usedMaterials.length === 0)} className="w-full bg-green-600 hover:bg-green-700 text-white shadow font-bold">
                                       {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2"/> : <CheckCircle2 className="w-4 h-4 mr-2"/>} Finalizar Producto
                                   </Button>
                               </div>
                           ) : (<span className="text-xs text-blue-600 font-medium italic">El taller está trabajando en esto...</span>)}
                       </div>
                  )}

                  {status === 'FINALIZADO' && (
                       <div className="bg-green-50/80 p-3 rounded-lg border border-green-200 shadow-sm animate-in fade-in">
                           <div className="flex justify-between items-start mb-2">
                               <div className="text-xs font-black text-green-700 uppercase tracking-wider flex items-center gap-1"><CheckCircle2 className="w-4 h-4"/> Finalizado</div>
                               
                               {canRevert && (
                                   <Button 
                                       size="sm" 
                                       variant="outline" 
                                       onClick={handleRevert} 
                                       disabled={loading} 
                                       className="h-6 text-[10px] px-2 py-0 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 hover:border-red-300 transition-colors"
                                       title="Deshacer finalización y devolver materiales al inventario"
                                   >
                                       {loading ? <Loader2 className="w-3 h-3 animate-spin"/> : <RotateCcw className="w-3 h-3 mr-1"/>} Revertir
                                   </Button>
                               )}
                           </div>
                           
                           {(conInventario || !product.sin_materiales) && (
                           <div className="bg-white rounded border border-green-100 p-2">
                               {product.sin_materiales ? (
                                   <div className="text-[10px] text-slate-500 italic flex items-center gap-1"><Ban className="w-3 h-3"/> No se usó inventario</div>
                               ) : (
                                   <div className="text-[10px] space-y-1">
                                       <div className="font-bold text-slate-400 mb-1 uppercase tracking-wider border-b pb-1">Materiales Consumidos</div>
                                       {(product.materiales || []).map(m => {
                                           const stock = textoStock(m.id);
                                           return (
                                               <div key={m.id}>
                                                   <div className="flex justify-between items-center text-slate-600"><span className="truncate pr-2">• {m.nombre}</span><span className="font-mono font-bold text-slate-800 bg-slate-100 border border-slate-200 px-1 rounded">{m.cant_usada} <span className="text-[9px] font-normal">{m.unidad}</span></span></div>
                                                   {stock && <div className={`pl-2.5 text-[9px] font-bold ${stock.agotado ? 'text-red-600' : 'text-emerald-700'}`}>Stock restante: {stock.texto}</div>}
                                               </div>
                                           );
                                       })}
                                   </div>
                               )}
                           </div>
                           )}
                       </div>
                  )}
             </td>
        </tr>
    );
};

const OrderDetailsModal = ({ order, user, staffUsers = [], clients = [], orders = [], onEditClient, onSwitchOrder, onOpenClientProfileNewTab, onClose, onProductToggle, isTaskView, onAdvanceWorkflow, onRegressWorkflow, onArchiveOrder, onUpdateOrder, onGenerateInvoice, canEdit, onAbonoOrder }) => {
  const [previewImage, setPreviewImage] = useState(null);
  const empresa = empresaActual(); // 🔧 logo y datos de la empresa para la impresión
  // 🔧 NUEVO: popup del expediente del cliente (historial + editar), sin salir de la orden
  const [showClientExpediente, setShowClientExpediente] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  // Nº de factura escrito desde el aviso del botón de avance. Guarda de qué orden es, para no mostrarlo en otra.
  const [facturaEscrita, setFacturaEscrita] = useState({ id: null, valor: '' });
  const [facturaGuardada, setFacturaGuardada] = useState({ id: null, valor: '' });
  const [guardandoFactura, setGuardandoFactura] = useState(false);
  const { toast } = useToast();
  const [localProducts, setLocalProducts] = useState([]);
  // 🔧 FIX "materiales prellenados de otra OP": se recuerda de qué orden son los productos locales; si todavía son
  // de la orden anterior, se usan los de la orden actual. Y cada fila lleva la orden en su key, así se arma de cero.
  const [localProductsOrderId, setLocalProductsOrderId] = useState(null);
  const productosOrden = (order && localProductsOrderId === order.id) ? localProducts : (order?.productos || []);
  // Sube cuando los productos se vuelven a leer de la base: las filas se arman de nuevo con lo que hay ahora.
  const [versionFilas, setVersionFilas] = useState(0);
  const ordenAbiertaRef = useRef(null);
  ordenAbiertaRef.current = order?.id ?? null;
  const hayMedidas = productosOrden.some(p => p?.es_por_metro);
  const clienteMayorista = !!(clients || []).find(c => String(c.id) === String(order?.cliente_id))?.es_mayorista;
  const [localVendedor, setLocalVendedor] = useState('');
  
  const [localImages, setLocalImages] = useState([]); 
  const [loadingImages, setLoadingImages] = useState(false); 
  const [isAdvancing, setIsAdvancing] = useState(false);

  const [comprobantesData, setComprobantesData] = useState({ anticipo: [], saldo: [], abonos: {}, retencion: [], verificacion_anticipo: [], verificacion_abonos: {} });
  const [loadingComprobantes, setLoadingComprobantes] = useState(false);
  
  const printRef = useRef();

  const showFinancials = user?.role !== 'Producción'; 
  const isAdmin = user?.role === 'Administrador';
  const isVendedor = user?.role === 'Vendedor';
  // Factura electrónica del SRI: solo aparece donde está activa (hoy ADR); en las demás empresas `facturacion` queda en null.
  const facturacion = useFacturacion(isAdmin || isVendedor);
  const [facturaModalOrden, setFacturaModalOrden] = useState(null);
  const isProduccion = user?.role === 'Producción';
  
  const canEditProductionStatus = isAdmin || isProduccion;
  const isCancelled = order?.status === 'ANULADA';
  const isArchived = order?.status === 'ARCHIVADA';

  const canActuallyEdit = canEdit || isAdmin;

  // Productos del catálogo de esta orden: para el botón "Editar producto" y las tarifas actuales en el desglose.
  const puedeEditarProductos = puedeEditarCatalogo(user);
  const [catalogoOrden, setCatalogoOrden] = useState({ ordenId: null, porId: {}, porNombre: {} });
  const [productoCatalogoEditando, setProductoCatalogoEditando] = useState(null);
  const cargarCatalogoOrden = async (ord) => {
      if (!ord?.id) return;
      const lineas = (ord.productos || []).filter(p => p?.descripcion);
      const ids = [...new Set(lineas.map(p => p.catalogo_id).filter(Boolean))];
      const nombres = [...new Set(lineas.flatMap(p => { const n = nombreCatalogoDe(p); return n ? [n, n.toUpperCase()] : []; }))];
      const porId = {}, porNombre = {};
      try {
          const consultas = [];
          if (ids.length) consultas.push(supabase.from('catalogo_productos').select('*').in('id', ids));
          if (nombres.length) consultas.push(supabase.from('catalogo_productos').select('*').in('nombre', nombres));
          const respuestas = await Promise.all(consultas);
          respuestas.forEach(r => (r.data || []).forEach(c => {
              porId[c.id] = c;
              const clave = String(c.nombre || '').trim().toUpperCase();
              if (!porNombre[clave]) porNombre[clave] = c;
          }));
      } catch (e) { /* sin catálogo: el desglose se ve como antes */ }
      setCatalogoOrden({ ordenId: ord.id, porId, porNombre });
  };
  useEffect(() => {
      if (order?.id && (showFinancials || puedeEditarProductos)) cargarCatalogoOrden(order);
  }, [order?.id]);
  const catalogoDeLinea = (prod) => {
      if (!order || catalogoOrden.ordenId !== order.id) return null;
      // Primero por nombre (si el vendedor reescribió la línea, el id viejo ya no corresponde); el id cubre productos renombrados.
      return catalogoOrden.porNombre[nombreCatalogoDe(prod).toUpperCase()] || (prod?.catalogo_id && catalogoOrden.porId[prod.catalogo_id]) || null;
  };

  // Stock de cada producto en el desglose. Las órdenes viejas no guardaban los componentes: se toman del catálogo.
  const conInventario = useModulo('inventario');
  const [versionStock, setVersionStock] = useState(0);
  const lineasConStock = useMemo(() => (order ? productosOrden : []).map(p => (
      componentesDe(p).length || p?.variantes_opciones || !catalogoDeLinea(p) ? (p || {}) : { ...p, ...lineaDesdeCatalogo(catalogoDeLinea(p)) }
  )), [order?.id, productosOrden, catalogoOrden]);
  const { stockPorId, reservado } = useStockDeProductos(conInventario ? lineasConStock : [], order && conInventario ? orders : [], order?.id, `${versionStock}|${order?.id}|${order?.status}|${productosOrden.map(p => p?.estado_prod || '').join()}`);
  const ordenReserva = ESTADOS_QUE_RESERVAN.includes(order?.status);

  useEffect(() => {
    let vigente = true;
    if (order) {
      setLocalProducts(order.productos || []);
      setLocalProductsOrderId(order.id);
      setLocalVendedor(order.vendedor || '');
      setIsAdvancing(false); 
      setPreviewImage(null);
      document.body.style.overflow = 'hidden';

      const fetchImages = async () => {
          setLoadingImages(true);
          try {
              // Los productos también se leen de la base al abrir: la lista general puede estar unos segundos atrasada.
              const { data } = await supabase.from('ordenes').select('imagenes, productos').eq('id', order.id).single();
              if (data && Array.isArray(data.imagenes) && data.imagenes.length > 0) setLocalImages(data.imagenes);
              else setLocalImages([]);
              if (vigente && Array.isArray(data?.productos) && JSON.stringify(data.productos) !== JSON.stringify(order.productos || [])) {
                  setLocalProducts(data.productos);
                  setVersionFilas(v => v + 1);
              }
          } catch (err) { setLocalImages([]); } 
          finally { setLoadingImages(false); }
      };

      const fetchComprobantes = async () => {
          if (!showFinancials) return;
          setLoadingComprobantes(true);
          try {
              const { data } = await supabase.from('ordenes').select('comprobantes').eq('id', order.id).single();
              if (data && data.comprobantes) {
                  if (Array.isArray(data.comprobantes)) {
                      setComprobantesData({ anticipo: data.comprobantes, saldo: [], abonos: {}, retencion: [], verificacion_anticipo: [], verificacion_abonos: {} });
                  } else {
                      setComprobantesData({
                          anticipo: data.comprobantes.anticipo || [],
                          saldo: data.comprobantes.saldo || [],
                          abonos: data.comprobantes.abonos || {},
                          retencion: data.comprobantes.retencion || [],
                          verificacion_anticipo: data.comprobantes.verificacion_anticipo || [],
                          verificacion_abonos: data.comprobantes.verificacion_abonos || {}
                      });
                  }
              } else {
                  setComprobantesData({ anticipo: [], saldo: [], abonos: {}, retencion: [], verificacion_anticipo: [], verificacion_abonos: {} });
              }
          } catch (err) { setComprobantesData({ anticipo: [], saldo: [], abonos: {}, retencion: [], verificacion_anticipo: [], verificacion_abonos: {} }); } 
          finally { setLoadingComprobantes(false); }
      };

      fetchImages(); 
      fetchComprobantes();
    }
    
    return () => { vigente = false; document.body.style.overflow = 'unset'; };
  }, [order, showFinancials]);

  const validSellers = useMemo(() => removeDuplicateUsers(getValidSellers(staffUsers)), [staffUsers]);
  const allProductsFinished = useMemo(() => {
      if (!productosOrden || productosOrden.length === 0) return true;
      return productosOrden.every(p => p.estado_prod === 'FINALIZADO');
  }, [productosOrden]);

  const rawFinancials = order?.financials || {};
  let parsedFinancials = rawFinancials;
  if (typeof rawFinancials === 'string') {
      try { parsedFinancials = JSON.parse(rawFinancials); } catch (e) { parsedFinancials = {}; }
  }

  const fin = {
      subtotal: Number(parsedFinancials.subtotal || 0),
      baseImponible: Number(parsedFinancials.baseImponible || parsedFinancials.subtotal || 0),
      iva: Number(parsedFinancials.iva || 0),
      total: Number(parsedFinancials.total || order?.financials?.total || 0),
      descuentoVal: Number(parsedFinancials.descuentoMonto || parsedFinancials.descuentoVal || parsedFinancials.descuento || 0),
      ivaPercentage: Number(parsedFinancials.ivaPercentage || 15),
      preciosIncluyenIva: parsedFinancials.preciosIncluyenIva
  };

  const nroFacturaDisplay = (facturaGuardada.id === order?.id && facturaGuardada.valor) || String(order?.nro_factura || order?.numero_factura || parsedFinancials.nroFactura || order?.numeroFactura || order?.facturaNumber || order?.invoiceNumber || '').trim() || 'PENDIENTE';

  const anticipoVal = Number(order?.anticipo || 0);
  const retencion = Number(order?.retencion || parsedFinancials.retencion || 0);
  
  const abonosArray = Array.isArray(order?.abonos) ? order.abonos : [];
  const totalAbonos = abonosArray.reduce((acc, a) => acc + Number(a.monto), 0);
  
  const saldoCalculado = Math.max(fin.total - anticipoVal - retencion - totalAbonos, 0);

  const pSaldo = String(order?.formaPagoSaldo || parsedFinancials.formaPagoSaldo || '').toLowerCase();
  const pAnticipo = String(order?.formaPagoAnticipo || order?.forma_pago_anticipo || '').toLowerCase();
  
  const isCredito = pSaldo.includes('crédit') || pSaldo.includes('credit') || 
                    pAnticipo.includes('crédit') || pAnticipo.includes('credit');

  const isVCStatus = order?.tipoOrden && order.tipoOrden.includes('(VC)');
  // 🔧 CAMBIO 10: antes esto bloqueaba el paso "a Contabilidad" mientras hubiera
  // saldo sin cobrar. Ahora bloquea el paso a FINALIZADA/VERIFICACIÓN: Ventas
  // debe cobrar el saldo (o dejarlo a crédito) antes de cerrar la orden.
  const isGoingToCierre = order?.status === 'VENTAS POR RETIRAR' || (order?.status === 'VENTAS' && isVCStatus);

  // Centavo de tolerancia: 27.60 - 20 - 7.60 da 0.0000000000000018 y no 0.
  const lockCobroSaldo = isGoingToCierre && !isCredito && saldoCalculado > 0.01 && !isAdmin;

  // 🔧 CAMBIO 10.1: en 'POR COBRAR' no se puede finalizar (ni el Admin) mientras quede saldo.
  const lockPorCobrar = order?.status === 'POR COBRAR' && saldoCalculado > 0.01;

  // Con IVA (incluido o sumado) no se cierra la orden sin el Nº de factura. Sin IVA sí puede pasar.
  const lockFactura = isGoingToCierre && fin.iva > 0.001 && nroFacturaDisplay === 'PENDIENTE';
  const facturaElectronica = parsedFinancials.facturaElectronica || null;
  const facturaEnPruebas = facturacion?.ambiente !== 'PRODUCCIÓN';
  const puedeFacturarSRI = !!facturacion && (isAdmin || isVendedor) && fin.iva > 0.001 && nroFacturaDisplay === 'PENDIENTE'
      && !['ANULADA', 'ARCHIVADA'].includes(order?.status);
  const abrirFacturaElectronica = () => setFacturaModalOrden(order.id);
  const alEmitirFactura = (r) => {
      if (r.estado === 'AUTORIZADO' && !facturaEnPruebas) setFacturaGuardada({ id: order.id, valor: r.numero });
  };
  const textoFactura = facturaEscrita.id === order?.id ? facturaEscrita.valor : '';
  const guardarFactura = async () => {
      const valor = textoFactura.trim();
      if (!valor) return;
      setGuardandoFactura(true);
      try {
          const { data: actual, error: errorActual } = await supabase.from('ordenes').select('financials').eq('id', order.id).single();
          if (errorActual) throw errorActual;
          const finActual = (typeof actual?.financials === 'string' ? JSON.parse(actual.financials) : actual?.financials) || parsedFinancials;
          if (finActual.facturaElectronica?.id) {
              const numero = finActual.facturaElectronica.numero || finActual.nroFactura;
              setFacturaGuardada({ id: order.id, valor: numero });
              toast({ title: "La orden ya tiene factura electrónica", description: `Factura ${numero}, autorizada por el SRI. No se cambió.` });
              return;
          }
          const { error } = await supabase.from('ordenes').update({ financials: { ...finActual, nroFactura: valor } }).eq('id', order.id);
          if (error) throw error;
          setFacturaGuardada({ id: order.id, valor });
          toast({ title: "Nº de factura guardado", description: `Factura ${valor}. Ya puedes continuar.` });
      } catch (err) {
          toast({ title: "No se guardó el Nº de factura", description: err.message, variant: "destructive" });
      } finally {
          setGuardandoFactura(false);
      }
  };

  const historialCredito = parsedFinancials.historialFechasCredito || [];
  // 🔧 Respaldo de la venta a crédito: desde cuándo, hasta qué fecha, si pasó a Impagas y cuándo se pagó. Queda visible
  // aunque Ventas cambie la forma de pago al cobrar o la orden ya esté archivada. Lógica en utils/historialCredito.js.
  const historialDeCredito = historialDelCredito(order);

  // 🔧 CAMBIO 10 (Fase 2): en 'VERIFICACIÓN' solo Admin puede avanzar (a
  // FINALIZADA) — ya cubierto por el `if (isAdmin) return true;` de arriba, así
  // que para cualquier otro rol el `default: return false` es correcto.
  const canAdvance = useMemo(() => {
      if (!order) return false;
      if (isAdmin) return true;
      switch (order.status) {
          case 'VENTAS': return user?.role === 'Vendedor';
          case 'PRODUCCION': return user?.role === 'Producción';
          case 'VENTAS POR RETIRAR': return user?.role === 'Vendedor';
          case 'POR COBRAR': return user?.role === 'Vendedor';
          case 'CONTABILIDAD': return user?.role === 'Vendedor';
          default: return false;
      }
  }, [order, user, isAdmin]);

  // 🔧 CAMBIO 10 (Fase 2): pagos no-efectivo de esta orden que todavía le
  // faltan el check del Admin (para el botón "Aprobar y Finalizar").
  const pagosPendientesDeVerificar = order?.status === 'VERIFICACIÓN' && !todosPagosVerificados(order);

  if (!order) return null; 

  const handlePrint = () => { 
      setTimeout(() => { window.print(); }, 100); 
  };

  // 🔧 REFACTOR: el <select> ahora envía el ID del vendedor (estable), no el nombre.
  // Guardamos AMBOS: 'vendedor' (nombre, para mostrar/imprimir) y 'vendedor_ids' (para
  // que los filtros de "mis órdenes" sigan funcionando aunque luego cambien el nombre.
  const handleResponsableChange = async (e) => {
    const nuevoVendedorId = e.target.value;
    const seller = validSellers.find(u => u.id === nuevoVendedorId);
    const nuevoVendedorNombre = seller ? seller.name : '';
    setLocalVendedor(nuevoVendedorNombre);
    try {
        const { error } = await supabase.from('ordenes').update({
            vendedor: nuevoVendedorNombre,
            vendedor_ids: seller ? [seller.id] : [],
        }).eq('id', order.id);
        if (error) throw error;
        toast({ title: "Responsable Actualizado" });
    } catch (err) {
        setLocalVendedor(order.vendedor); 
        toast({ title: "Error al actualizar", variant: "destructive" });
    }
  };

  // Guarda el cambio de UN producto sobre la lista que hay ahora en la base (no pisa lo que otra computadora cambió
  // en los demás). Con `estadoEsperado`, solo guarda si el producto sigue en ese estado: la base lo comprueba en el
  // mismo momento de guardar. Devuelve { ok, motivo, anterior }.
  const handleProductUpdateLocal = async (idx, cambios, { estadoEsperado = null, descripcion } = {}) => {
      const ordenId = order.id;
      const mostrarDeLaBase = (lista) => {
          if (ordenAbiertaRef.current !== ordenId) return;
          setLocalProducts(lista);
          setVersionFilas(v => v + 1);
      };
      try {
          const frescos = await leerProductosOrden(ordenId);
          const anterior = frescos[idx];
          if (!anterior || (descripcion !== undefined && !mismaDescripcion(anterior.descripcion, descripcion))) {
              mostrarDeLaBase(frescos);
              return { ok: false, motivo: 'cambio' };
          }
          if (estadoEsperado && (anterior.estado_prod || 'PENDIENTE') !== estadoEsperado) {
              mostrarDeLaBase(frescos);
              return { ok: false, motivo: 'estado' };
          }
          const nuevos = [...frescos];
          nuevos[idx] = { ...anterior, ...cambios };
          const guardar = () => supabase.from('ordenes').update({ productos: nuevos }).eq('id', ordenId);
          let resp;
          if (estadoEsperado) {
              const ruta = `productos->${idx}->>estado_prod`;
              resp = await (anterior.estado_prod ? guardar().eq(ruta, anterior.estado_prod) : guardar().is(ruta, null)).select('id');
              if (resp.error) resp = await guardar().select('id');
          } else {
              resp = await guardar().select('id');
          }
          if (resp.error) throw resp.error;
          if (!resp.data || resp.data.length === 0) {
              mostrarDeLaBase(await leerProductosOrden(ordenId));
              return { ok: false, motivo: 'estado' };
          }
          if (ordenAbiertaRef.current === ordenId) setLocalProducts(nuevos);
          return { ok: true, anterior };
      } catch (err) {
          console.error(err);
          toast({ title: "Error", description: "No se guardó el estado de producción. Revisa la conexión e intenta de nuevo.", variant: "destructive" });
          return { ok: false, motivo: 'error' };
      }
  };

  const formatCurrency = (amount) => new Intl.NumberFormat('en-US', { style: 'currency', currency: monedaActual() }).format(amount || 0);

  // 🔧 AJUSTE: después de migrar la columna fecha_entrega de "solo fecha" a
  // "fecha y hora" en la base de datos, todas las órdenes viejas quedaron con
  // 00:00 (medianoche) como hora — porque nunca tuvieron una hora real y Postgres
  // rellena con medianoche por defecto al convertir el tipo. Como nadie entrega
  // pedidos a medianoche, tratamos 00:00 como "sin hora real" y mostramos 08:00
  // en su lugar (hora de apertura típica), en vez de una medianoche confusa.
  const formatDateFull = (dateString) => {
    if (!dateString) return '';
    try {
      const str = String(dateString);
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(str);
      const d = new Date(isDateOnly ? `${str}T12:00:00` : str);
      if (isNaN(d.getTime())) return '';
      const fecha = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (isDateOnly) return fecha; // no había hora real que mostrar
      const horas = d.getHours();
      const minutos = d.getMinutes();
      if (horas === 0 && minutos === 0) return `${fecha} 08:00`; // medianoche = sin hora real registrada
      return `${fecha} ${String(horas).padStart(2, '0')}:${String(minutos).padStart(2, '0')}`;
    } catch (e) { return ''; }
  };

  // Se mantiene por si algún otro lugar del código todavía la usa para forzar "solo fecha".
  const formatDateOnly = (dateString) => {
    if (!dateString) return '';
    try {
      const soloFecha = String(dateString).split('T')[0];
      const d = new Date(`${soloFecha}T12:00:00`);
      if (isNaN(d.getTime())) return '';
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    } catch (e) { return ''; }
  };

  // Línea de tiempo general: dinero (creación, anticipo, abonos, saldo/crédito) y cambios de etapa
  // (ordenes.historial_estados), todo con fecha y hora y en orden cronológico.
  const getOrderTimeline = () => {
      const eventos = [];
      const historial = Array.isArray(order.historial_estados) ? order.historial_estados : [];
      const etapaRegistrada = (estado) => historial.some(h => h?.a === estado);

      historial.forEach(h => {
          if (!h?.fecha || !h.a) return;
          const tono = h.a === 'ANULADA' ? ['text-red-600', 'bg-red-50', 'border-red-200', Ban]
              : h.a === 'FINALIZADA' || h.a === 'ARCHIVADA' ? ['text-green-700', 'bg-green-50', 'border-green-200', CheckCircle2]
              : ['text-indigo-600', 'bg-indigo-50', 'border-indigo-200', ArrowRightCircle];
          eventos.push({
              icono: tono[3], color: tono[0], bg: tono[1], borde: tono[2],
              titulo: h.de ? `${nombreEtapa(h.de)} → ${nombreEtapa(h.a)}` : `Pasó a ${nombreEtapa(h.a)}`, fecha: h.fecha,
              detalle: [h.usuario ? `Por ${h.usuario}` : null, h.a === 'ANULADA' ? order.motivoAnulacion : null].filter(Boolean).join(' — ') || null
          });
      });
      if (order.enviada_produccion_at && !etapaRegistrada('PRODUCCION')) {
          eventos.push({ icono: ArrowRightCircle, color: 'text-indigo-600', bg: 'bg-indigo-50', borde: 'border-indigo-200', titulo: 'Pasó a Producción', fecha: order.enviada_produccion_at, detalle: null });
      }
      if (order.finalizada_at && !etapaRegistrada('FINALIZADA')) {
          eventos.push({ icono: CheckCircle2, color: 'text-green-700', bg: 'bg-green-50', borde: 'border-green-200', titulo: 'Finalizada', fecha: order.finalizada_at, detalle: null });
      }

      // 1. Creación
      const fechaCreacion = order.created_at || order.createdAt;
      if (fechaCreacion) {
          eventos.push({
              icono: FileText, color: 'text-blue-600', bg: 'bg-blue-50', borde: 'border-blue-200',
              titulo: 'Orden Creada', fecha: fechaCreacion,
              detalle: order.vendedor ? `Por ${order.vendedor}` : null
          });
      }

      // 2. Anticipo
      if (Number(order.anticipo) > 0) {
          eventos.push({
              icono: DollarSign, color: 'text-emerald-600', bg: 'bg-emerald-50', borde: 'border-emerald-200',
              titulo: `Anticipo: $${Number(order.anticipo).toFixed(2)}`, fecha: order.recibido_por_anticipo ? fechaCreacion : fechaCreacion,
              detalle: [order.recibido_por_anticipo, order.formaPagoAnticipo || order.forma_pago_anticipo].filter(Boolean).join(' — ') || null
          });
      }

      // 3. Cada Abono
      (order.abonos || []).forEach((abono, idx) => {
          if (!abono.fecha) return;
          eventos.push({
              icono: Receipt, color: 'text-teal-600', bg: 'bg-teal-50', borde: 'border-teal-200',
              titulo: `Abono #${idx + 1}: $${Number(abono.monto).toFixed(2)}`, fecha: momentoDelAbono(abono) || abono.fecha, sinHora: !momentoDelAbono(abono),
              detalle: [abono.cobrador, abono.metodoPago].filter(Boolean).join(' — ') || null
          });
      });

      // 4. Retiro: solo cuando la orden salió de Por Retirar (o de Ingresada, en la Venta Corta), pagada o con saldo.
      // Misma regla que el Libro Diario y la caja del vendedor (utils/movimientosDia.js).
      const retiro = retiroDeOrden(order);
      if (retiro) {
          const saldoTexto = retiro.cobrado ? `Saldo cobrado al retirar: $${retiro.cobrado.toFixed(2)} (${retiro.metodoCobro})`
              : retiro.saldoPendiente ? (retiro.esCredito
                  ? `A crédito: $${retiro.saldoPendiente.toFixed(2)} pendiente${retiro.venceCredito ? ` (vence ${retiro.venceCredito})` : ''}`
                  : `Saldo pendiente: $${retiro.saldoPendiente.toFixed(2)}`)
              : 'Pagada en su totalidad';
          const conSaldo = retiro.saldoPendiente > 0;
          eventos.push({
              icono: conSaldo ? CreditCard : PackageCheck,
              color: conSaldo ? 'text-amber-600' : 'text-orange-600', bg: conSaldo ? 'bg-amber-50' : 'bg-orange-50', borde: conSaldo ? 'border-amber-200' : 'border-orange-200',
              titulo: 'Retiro — Entregada al cliente', fecha: retiro.fecha,
              detalle: [saldoTexto, retiro.usuario ? `Por ${retiro.usuario}` : null, retiro.aproximada ? 'hora aproximada' : null].filter(Boolean).join(' — ')
          });
      }

      // 5. Anulación (órdenes anuladas antes de guardar el historial de etapas)
      if (order.status === 'ANULADA' && !etapaRegistrada('ANULADA')) {
          const fechaAnulacion = order.updated_at || order.updatedAt;
          if (fechaAnulacion) {
              eventos.push({
                  icono: Ban, color: 'text-red-600', bg: 'bg-red-50', borde: 'border-red-200',
                  titulo: 'Orden Anulada', fecha: fechaAnulacion,
                  detalle: order.motivoAnulacion || null
              });
          }
      }

      // Ordenar cronológicamente (más antiguo primero)
      return eventos
          .filter(e => e.fecha)
          .sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  };

  const calculateDaysDiff = (dateString) => {
    if (!dateString) return '';
    const diffDays = Math.ceil((new Date(dateString) - new Date()) / (1000 * 60 * 60 * 24)); 
    if (isNaN(diffDays)) return '';
    return diffDays > 0 ? `(+${diffDays} días)` : `(${diffDays} días)`;
  };

  const formatOrderId = (id) => (order.orderNumber || order.order_number || id).toString().padStart(7, '0');
  
  const isFinalizada = order.status === 'FINALIZADA';

  // 🔧 NUEVO: color de la fecha/hora de entrega según el caso — antes siempre
  // salía en rojo. Ahora: gris si ya se finalizó (ya no importa si "llegó a
  // tiempo" o no), rojo si está atrasada, verde si sigue a tiempo.
  const getFechaEntregaColor = () => {
      if (isFinalizada || order.status === 'ARCHIVADA') return { texto: 'text-slate-500', chip: 'text-slate-400' };
      const fecha = order.fechaEntrega || order.fecha_entrega;
      if (!fecha) return { texto: 'text-slate-500', chip: 'text-slate-400' };
      const diffDays = Math.ceil((new Date(fecha) - new Date()) / (1000 * 60 * 60 * 24));
      if (isNaN(diffDays)) return { texto: 'text-slate-500', chip: 'text-slate-400' };
      return diffDays < 0 ? { texto: 'text-red-600', chip: 'text-red-500' } : { texto: 'text-green-600', chip: 'text-green-600' };
  };
  const canArchive = isAdmin && isFinalizada;
  
  const getWorkflowButtonConfig = () => {
     const workflow = getWorkflowForOrder(order);
     const currentIndex = workflow.indexOf(order.status);

     const prevStatus = currentIndex > 0 ? workflow[currentIndex - 1] : null;

     if (currentIndex === -1 || currentIndex >= workflow.length - 1) return { text: 'Continuar flujo', helper: '', prevStatus };

     const nextStatus = workflow[currentIndex + 1];
     let text = `Pasar a ${nextStatus}`;

     // 🔧 CAMBIO 10: Ventas cierra la orden directo (ya no pasa por Contabilidad).
     // El destino (FINALIZADA o VERIFICACIÓN) lo decide getWorkflowForOrder según
     // si hubo algún pago no-efectivo.
     switch (order.status) {
         case 'VENTAS':
             text = nextStatus === 'PRODUCCION' ? "Pasar a Producción" : nextStatus === 'POR COBRAR' ? "Entregar y dejar Por Cobrar" : nextStatus === 'VERIFICACIÓN' ? "Enviar a Verificación de Pago" : "Finalizar orden";
             break;
         case 'PRODUCCION': text = `Pasar a Por Retirar – ${localVendedor || 'Sin asignar'}`; break;
         case 'VENTAS POR RETIRAR':
             text = nextStatus === 'POR COBRAR' ? "Entregar y dejar Por Cobrar" : nextStatus === 'VERIFICACIÓN' ? "Enviar a Verificación de Pago" : "Finalizar orden";
             break;
         case 'POR COBRAR':
             text = nextStatus === 'VERIFICACIÓN' ? "Enviar a Verificación de Pago" : "Finalizar orden";
             break;
         case 'VERIFICACIÓN':
             text = "Aprobar y Finalizar";
             break;
         default: break;
     }
     return { text, helper: `Siguiente paso: ${nextStatus}`, nextStatus, prevStatus };
  };
  
  const workflowConfig = getWorkflowButtonConfig();
  const showWorkflowButton = !isCancelled && !isArchived && (workflowConfig.nextStatus || (isAdmin && workflowConfig.prevStatus));

  const getOrderStatusColor = (status) => {
    switch (status) {
      case 'VENTAS': return 'bg-yellow-100 text-yellow-800 border-yellow-300';
      case 'PRODUCCION': return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'VENTAS POR RETIRAR': return 'bg-purple-100 text-purple-800 border-purple-300';
      case 'VERIFICACIÓN': return 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300';
      case 'POR COBRAR': return 'bg-amber-100 text-amber-800 border-amber-300';
      case 'CONTABILIDAD': return 'bg-indigo-100 text-indigo-800 border-indigo-300'; // legado (órdenes viejas)
      case 'FINALIZADA': return 'bg-green-100 text-green-800 border-green-300';
      case 'ENTREGADO': return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      case 'ANULADA': return 'bg-red-100 text-red-800 border-red-300';
      case 'ARCHIVADA': return 'bg-slate-200 text-slate-800 border-slate-300';
      default: return 'bg-slate-100 text-slate-800 border-slate-300';
    }
  };

  const observacionesPublicas = parsedFinancials.observaciones || order.observaciones || '';

  return (
    <>
        <div className="fixed inset-0 z-50 bg-white overflow-y-auto animate-in fade-in duration-200 flex flex-col print:hidden">
            {isCancelled && (
              <div className="fixed inset-0 z-0 flex items-center justify-center pointer-events-none overflow-hidden">
                <div className="text-red-500/10 font-bold text-[15vw] rotate-[-30deg] border-[12px] border-red-500/10 px-20 py-10 uppercase whitespace-nowrap select-none">
                  ANULADA
                </div>
              </div>
            )}

            <div className="bg-white border-b border-gray-200 px-6 py-4 flex flex-col md:flex-row justify-between items-center gap-4 shrink-0 relative z-10 sticky top-0 shadow-sm">
                <div className="flex items-baseline gap-3 min-w-0 max-w-full">
                    <span className="font-bold text-slate-900 text-2xl whitespace-nowrap">Orden: <span className="font-mono">{formatOrderId(order.id)}</span></span>
                    {(order.tipoLetrero || order.tipo_trabajo) && <span className="text-sm font-medium text-slate-500 uppercase truncate">{order.tipoLetrero || order.tipo_trabajo}</span>}
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-end">
                    {canActuallyEdit && <Button size="sm" variant="outline" className="border-blue-300 text-blue-700 hover:bg-blue-50 gap-2" onClick={() => onUpdateOrder && onUpdateOrder()}><Edit2 className="h-4 w-4" /> Editar Orden</Button>}
                    
                    <Button size="sm" variant="ghost" className="text-amber-700 hover:bg-amber-100 bg-amber-50 gap-2 font-bold border border-amber-200" onClick={handlePrint}>
                        <Printer className="h-4 w-4" /> Imprimir Orden
                    </Button>
                    <Button size="sm" variant="outline" className="border-gray-300 text-gray-700 hover:bg-gray-50 gap-2 ml-1" onClick={onClose}><X className="h-4 w-4" /> Cerrar</Button>
                </div>
            </div>

            <div className="flex-1 p-6 md:p-10 max-w-[1600px] mx-auto w-full relative z-0 flex flex-col">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 mb-8">
                    <div className="space-y-3 text-sm">
                        <div className="grid grid-cols-[140px_1fr] gap-2"><span className="font-bold text-right text-slate-600">Titulo:</span><span className="uppercase font-medium text-slate-900">{order.tipoLetrero || order.tipo_trabajo}</span></div>
                        <div className="grid grid-cols-[140px_1fr] gap-2 items-center">
                            <span className="font-bold text-right text-slate-600">Autor:</span>
                            {isAdmin ? (<div className="flex items-center gap-2"><select className="border border-slate-300 rounded px-2 py-1 text-xs bg-white focus:ring-2 focus:ring-blue-500 outline-none" value={validSellers.find(u => u.name === localVendedor)?.id || ''} onChange={handleResponsableChange}><option value="">Seleccionar...</option>{validSellers.map(u => (<option key={u.id} value={u.id}>{formatResponsableName(u)}</option>))}</select><Edit2 className="h-3 w-3 text-slate-400" /></div>) : (<span className="text-slate-900">{localVendedor || 'Sistema'}</span>)}
                        </div>
                        <div className="grid grid-cols-[140px_1fr] gap-2"><span className="font-bold text-right text-slate-600">Fecha:</span><span className="text-slate-900">{formatDateFull(order.createdAt || order.created_at)}</span></div>
                        <div className="grid grid-cols-[140px_1fr] gap-2"><span className="font-bold text-right text-slate-600">Fecha entrega:</span><span className={`${getFechaEntregaColor().texto} font-bold`}>{formatDateFull(order.fechaEntrega || order.fecha_entrega)} <span className={`text-xs ml-1 font-normal ${getFechaEntregaColor().chip}`}>{calculateDaysDiff(order.fechaEntrega || order.fecha_entrega)}</span></span></div>
                         <div className="grid grid-cols-[140px_1fr] gap-2"><span className="font-bold text-right text-slate-600">Fecha Finaliz:</span><span className="text-slate-900">{isFinalizada ? formatDateFull(order.finalizada_at || order.updatedAt || order.updated_at) : order.status === 'ARCHIVADA' ? formatDateFull(order.finalizada_at) : ''}</span></div>
                        
                        <div className="grid grid-cols-[140px_1fr] gap-2 mt-4">
                            <span className="font-bold text-right text-slate-600">Cliente:</span>
                            <div className="flex flex-col">
                                <div className="flex items-center gap-1.5">
                                    {/* 🔧 NUEVO: es un <a> real con href (no solo un botón con onClick) para
                                        que el clic derecho del navegador -> "Abrir en pestaña nueva" funcione.
                                        El clic normal sigue abriendo el popup local, como siempre. */}
                                    <a
                                        href={`#cliente=${order.clienteId || order.cliente_id || ''}`}
                                        onClick={(e) => { e.preventDefault(); setShowClientExpediente(true); }}
                                        className="text-blue-600 font-bold uppercase tracking-wide hover:text-blue-800 hover:underline text-left transition-colors cursor-pointer"
                                        title="Clic para ver el historial de órdenes y editar los datos de este cliente (clic derecho para pestaña nueva)"
                                    >
                                        {order.cliente || order.cliente_nombre}
                                    </a>
                                    {/* Icono aparte, por si prefieren un botón explícito para pestaña nueva */}
                                    {onOpenClientProfileNewTab && (
                                        <button
                                            onClick={() => onOpenClientProfileNewTab(order.clienteId || order.cliente_id)}
                                            className="text-slate-400 hover:text-blue-600 transition-colors"
                                            title="Abrir ficha del cliente en una pestaña nueva"
                                        >
                                            <ExternalLink className="h-3.5 w-3.5" />
                                        </button>
                                    )}
                                </div>
                                {(order.ruc || order.cedula || order.cliente_identificacion) && (<span className="text-xs text-slate-500 font-mono mt-0.5">ID/RUC: {order.ruc || order.cedula || order.cliente_identificacion}</span>)}
                            </div>
                        </div>

                        <div className="grid grid-cols-[140px_1fr] gap-2 mt-1">
                            <span className="font-bold text-right text-slate-600">N° Factura:</span>
                            <div className="flex items-center">
                                {nroFacturaDisplay !== 'PENDIENTE' ? (
                                    <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200 flex items-center gap-1 shadow-sm"
                                        title={facturaElectronica ? `Factura electrónica autorizada por el SRI${facturaElectronica.numeroAutorizacion ? ` · Autorización ${facturaElectronica.numeroAutorizacion}` : ''}` : undefined}>
                                        <FileText className="h-3 w-3" /> {nroFacturaDisplay}
                                        {facturaElectronica && (facturacion && facturaElectronica.id && (isAdmin || isVendedor)
                                            ? <button type="button" onClick={abrirFacturaElectronica} className="ml-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded px-1 underline-offset-2 hover:underline" title="Descargar el PDF / XML o enviarla por correo">ELECTRÓNICA ✓ · PDF</button>
                                            : <span className="ml-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1">ELECTRÓNICA ✓</span>)}
                                    </span>
                                ) : (
                                    <span className="text-xs font-medium text-slate-400 italic flex items-center gap-1">
                                        No asignada
                                    </span>
                                )}
                                {puedeFacturarSRI && (
                                    <button type="button" onClick={abrirFacturaElectronica} className="ml-2 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded px-2 py-0.5 flex items-center gap-1">
                                        <FileCheck className="h-3 w-3" /> Emitir factura electrónica{facturaEnPruebas ? ' (prueba)' : ''}
                                    </button>
                                )}
                            </div>
                        </div>
                        
                        {(order.origenProformaInfo || order.origenProformaId) && (
                            <div className="grid grid-cols-[140px_1fr] gap-2 mt-1">
                                <span className="font-bold text-right text-slate-600">Origen:</span>
                                <span className="text-xs font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200 self-start">Proforma #{order.origenProformaInfo || order.origenProformaId}</span>
                            </div>
                        )}

                        {/* 🔧 NUEVO: Línea de tiempo del dinero/producto — creación, anticipo,
                            abonos, saldo/retiro/crédito, y anulación si aplica. Con fecha y hora. */}
                        {!isProduccion && (
                        <div className="mt-3 border-t border-slate-100 pt-3">
                            <button
                                type="button"
                                onClick={() => setShowTimeline(v => !v)}
                                className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-700 transition-colors"
                            >
                                <Clock className="h-3.5 w-3.5" />
                                Línea de Tiempo General
                                {showTimeline ? <ArrowLeftCircle className="h-3 w-3 rotate-90" /> : <ArrowRightCircle className="h-3 w-3 rotate-90" />}
                            </button>
                            {showTimeline && (
                                <div className="mt-3 space-y-0 print:hidden">
                                    {getOrderTimeline().map((ev, idx, arr) => {
                                        const Icono = ev.icono;
                                        return (
                                            <div key={idx} className="flex gap-3">
                                                <div className="flex flex-col items-center">
                                                    <div className={`h-7 w-7 rounded-full ${ev.bg} border ${ev.borde} flex items-center justify-center shrink-0`}>
                                                        <Icono className={`h-3.5 w-3.5 ${ev.color}`} />
                                                    </div>
                                                    {idx < arr.length - 1 && <div className="w-px flex-1 bg-slate-200 my-1"></div>}
                                                </div>
                                                <div className="pb-4 pt-0.5">
                                                    <div className={`text-xs font-bold ${ev.color}`}>{ev.titulo}</div>
                                                    <div className="text-[11px] text-slate-500 font-mono">{ev.sinHora ? formatDateOnly(ev.fecha) : formatDateFull(ev.fecha)}</div>
                                                    {ev.detalle && <div className="text-[11px] text-slate-400">{ev.detalle}</div>}
                                                </div>
                                            </div>
                                        );
                                    })}
                                    {getOrderTimeline().length === 0 && (
                                        <p className="text-xs text-slate-400 italic">Sin movimientos registrados todavía.</p>
                                    )}
                                </div>
                            )}
                        </div>
                        )}
                    </div>

                    <div className="space-y-4">
                        <div className="flex items-center gap-2 mt-1 mb-4">
                            <span className={`text-xs font-bold px-3 py-1 rounded-full border uppercase tracking-wider ${getOrderStatusColor(order.status)}`}>
                                {order.status}
                            </span>
                        </div>

                        <div className="space-y-1">
                            <span className="font-bold text-slate-600 text-sm">Observaciones:</span>
                            <div className="border border-green-200 rounded-md p-3 min-h-[60px] bg-white text-sm text-slate-700 w-full shadow-sm whitespace-pre-wrap">{observacionesPublicas || <span className="text-slate-400 italic font-normal">Ninguna observación registrada.</span>}</div>
                        </div>
                        <div className="space-y-1">
                            <span className="font-bold text-slate-600 text-sm">Motivo Anulada:</span>
                            <div className="border border-red-200 rounded-md p-3 min-h-[40px] bg-white text-sm text-red-600 font-medium w-full shadow-sm">{isCancelled ? (order.motivoAnulacion || "Orden Anulada") : <span className="text-slate-400 italic font-normal">-</span>}</div>
                        </div>
                    </div>
                </div>

                <div className="mb-6">
                     <h3 className="font-bold text-slate-700 mb-2 flex items-center gap-2">Desglose de Producción<span className="text-xs font-normal text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200 shadow-sm">{order.tipoOrden || 'VPVC'}</span></h3>
                     <div className="border border-slate-300 rounded-lg overflow-hidden shadow-sm">
                        <table className="w-full text-sm">
                            <thead className="bg-[#1e293b] text-white">
                                <tr>
                                    <th className="px-4 py-3 text-center font-bold w-12">#</th>
                                    <th className="px-4 py-3 text-left font-bold">Item a Producir</th>
                                    {conInventario && <th className="px-2 py-3 text-center font-bold w-44">Stock</th>}
                                    {hayMedidas && <th className="px-4 py-3 text-center font-bold w-32">Medida</th>}
                                    {hayMedidas && showFinancials && <th className="px-4 py-3 text-right font-bold w-28">P. Base ($/m²)</th>}
                                    <th className={`px-4 py-3 text-center font-bold ${showFinancials ? 'w-32' : 'w-16'}`}>Cant.</th>
                                    {showFinancials && <th className="px-4 py-3 text-right font-bold w-28">P. Unitario</th>}
                                    {showFinancials && <th className="px-4 py-3 text-right font-bold w-28">Total</th>}
                                    <th className="px-4 py-3 text-left font-bold w-[300px]">Estado / Inventario</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 bg-white">
                                {productosOrden.map((prod, idx) => (
                                    <ProductProductionRow key={`${order.id}-${versionFilas}-${idx}`} product={prod} index={idx} order={order} user={user} onProductUpdate={handleProductUpdateLocal} conMedidas={hayMedidas} mayorista={clienteMayorista}
                                        catalogo={catalogoDeLinea(prod)} onEditarCatalogo={puedeEditarProductos ? setProductoCatalogoEditando : null}
                                        versionStock={versionStock} onStockMovido={() => setVersionStock(v => v + 1)}
                                        stock={conInventario ? { linea: lineasConStock[idx] || {}, stockPorId, reservado, enBodega: !ordenReserva || (produccionIniciada(prod) && prod.estado_prod !== 'EN_PROCESO') } : null} />
                                ))}
                                {(!productosOrden || productosOrden.length === 0) && (<tr><td colSpan={(showFinancials ? 6 : 4) + (conInventario ? 1 : 0) + (hayMedidas ? (showFinancials ? 2 : 1) : 0)} className="px-4 py-8 text-center text-slate-400 italic">No hay productos registrados</td></tr>)}
                            </tbody>
                        </table>
                    </div>
                </div>

                {showFinancials && (
                    <div className="mb-6 flex justify-end">
                        <div className="w-full max-w-sm bg-white border border-slate-300 rounded-sm shadow-sm overflow-hidden">
                            <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 text-sm">
                                <div className="px-4 py-2 text-right bg-slate-50 font-semibold text-slate-600">SubTotal</div>
                                <div className="px-4 py-2 text-right font-medium text-slate-900">{formatCurrency(fin.subtotal)}</div>
                            </div>
                            {Number(fin.descuentoVal) > 0 && (
                                <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 text-sm">
                                    <div className="px-4 py-2 text-right bg-slate-50 font-semibold text-slate-600">Dscto Total</div>
                                    <div className="px-4 py-2 text-right text-red-500">-{formatCurrency(fin.descuentoVal)}</div>
                                </div>
                            )}
                            
                            <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 text-sm">
                                <div className="px-4 py-2 text-right bg-slate-50 font-semibold text-slate-600">Base Imponible</div>
                                <div className="px-4 py-2 text-right font-medium text-slate-900">{formatCurrency(fin.baseImponible)}</div>
                            </div>
                            
                            <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 text-sm">
                                <div className="px-4 py-2 text-right bg-slate-50 font-semibold text-slate-600">
                                    IVA ({parseFloat(Number(fin.ivaPercentage || 15).toFixed(2))}%)
                                    {fin.preciosIncluyenIva && <span className="block text-[9px] font-normal text-slate-400 leading-tight mt-0.5">Extraído del precio final</span>}
                                </div>
                                <div className="px-4 py-2 text-right font-medium text-slate-900">{formatCurrency(fin.iva)}</div>
                            </div>
                            
                            <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 bg-slate-100 text-base">
                                <div className="px-4 py-2 text-right font-bold text-slate-800">TOTAL FACTURA</div>
                                <div className="px-4 py-2 text-right font-bold text-slate-800">{formatCurrency(fin.total)}</div>
                            </div>
                            
                            {retencion > 0 && (
                                <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 bg-orange-50 text-sm">
                                    <div className="px-4 py-2 text-right font-bold text-orange-800">Retención ({parseFloat(Number(parsedFinancials.retentionPercent || 0).toFixed(2))}%)</div>
                                    <div className="px-4 py-2 text-right font-bold text-orange-800">-{formatCurrency(retencion)}</div>
                                </div>
                            )}

                            <div className="grid grid-cols-2 divide-x divide-slate-200 bg-blue-50 text-base">
                                <div className="px-4 py-3 text-right font-bold text-blue-900">TOTAL A PAGAR</div>
                                <div className="px-4 py-3 text-right font-bold text-blue-900">{formatCurrency(fin.total - retencion)}</div>
                            </div>
                        </div>
                    </div>
                )}

                {showFinancials && (
                    <div className="mb-6 bg-slate-50/50 p-4 border border-slate-200 rounded-lg">
                        <div className="flex justify-between items-center mb-4 border-b border-slate-200 pb-2">
                            <h3 className="font-bold text-slate-700">Pagos y Comprobantes</h3>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            
                            <div className="flex flex-col gap-2">
                                <div className="bg-white border border-blue-200 rounded p-4 shadow-sm flex items-center justify-between gap-4">
                                    <div className="flex-1 w-full">
                                        <div className="flex justify-between items-center mb-2 border-b border-blue-100 pb-2">
                                            <span className="text-blue-800 font-bold text-sm">Anticipo Original</span>
                                            <span className="text-lg font-bold text-slate-800">{Number(order.anticipo || 0).toFixed(2)}</span>
                                        </div>
                                        <div className="space-y-1 text-xs text-slate-600">
                                             <div className="flex justify-between"><span>Forma Pago:</span> <span className="font-medium text-slate-900">{order.formaPagoAnticipo || order.forma_pago_anticipo || '-'}</span></div>
                                             {user?.role !== 'Producción' && pagosNoEfectivoRegistrados(order).some(p => p.key === 'anticipo') && (
                                                <div className="flex justify-end pt-1"><ChipVerificacionPago order={order} pagoKey="anticipo" /></div>
                                             )}
                                             {(pAnticipo.includes('crédit') || pAnticipo.includes('credit')) && (
                                                <div className="flex justify-between items-center border-t border-slate-100 pt-1 mt-1">
                                                    <span>Vence el:</span> 
                                                    <div className="text-right">
                                                        <span className="font-bold text-orange-600">{order.creditoVenceAnticipo || order.credito_vence_anticipo || '-'}</span>
                                                        {historialCredito.filter(h => h.tipo === 'Anticipo').length > 0 && (
                                                            <div className="text-[9px] text-red-600 font-medium bg-red-50 border border-red-100 px-1 rounded mt-0.5" title="Muestra las fechas pasadas que no se cumplieron">
                                                                {historialCredito.filter(h => h.tipo === 'Anticipo').length} prórroga(s) registradas
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                             )}
                                             {(order.notaAnticipo || order.nota_anticipo) && <div className="mt-1 p-1 bg-yellow-50 text-yellow-800 rounded border border-yellow-100">{order.notaAnticipo || order.nota_anticipo}</div>}
                                        </div>
                                    </div>
                                    <InlineComprobante items={comprobantesData.anticipo || []} onClickImage={setPreviewImage} />
                                </div>
                                
                                {comprobantesData.verificacion_anticipo?.length > 0 && (
                                    <div className="bg-emerald-50/80 border border-emerald-300 rounded p-3 shadow-sm flex items-center justify-between gap-4 md:ml-12 ml-6 border-l-4 border-l-emerald-500">
                                        <div className="flex items-center gap-2">
                                            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                                            <div>
                                                <span className="text-emerald-800 font-bold text-xs uppercase block">Verificación de Banco</span>
                                                <span className="text-emerald-600 text-[10px]">Verificado por Admin</span>
                                            </div>
                                        </div>
                                        <InlineComprobante items={comprobantesData.verificacion_anticipo} onClickImage={setPreviewImage} />
                                    </div>
                                )}
                            </div>
                            
                            <div className="bg-white border border-blue-200 rounded p-4 shadow-sm flex items-center justify-between gap-4">
                                <div className="flex-1 w-full">
                                    <div className="flex justify-between items-center mb-2 border-b border-blue-100 pb-2">
                                        <span className="text-blue-800 font-bold text-sm">Saldo Pendiente (Real)</span>
                                        <span className={`text-lg font-bold ${saldoCalculado > 0.01 ? 'text-red-600' : 'text-green-600'}`}>{formatCurrency(saldoCalculado)}</span>
                                    </div>
                                    <div className="space-y-1 text-xs text-slate-600 mb-2">
                                         <div className="flex justify-between"><span>Forma Pago:</span> <span className="font-bold text-slate-900 uppercase">{order.formaPagoSaldo || parsedFinancials.formaPagoSaldo || '-'}</span></div>
                                         {user?.role !== 'Producción' && pagosNoEfectivoRegistrados(order).some(p => p.key === 'saldo') && (
                                            <div className="flex justify-end pt-1"><ChipVerificacionPago order={order} pagoKey="saldo" /></div>
                                         )}
                                         {(pSaldo.includes('crédit') || pSaldo.includes('credit')) && (
                                            <div className="flex justify-between items-center border-t border-slate-100 pt-1 mt-1">
                                                <span>Vence el:</span> 
                                                <div className="text-right">
                                                    <span className="font-bold text-orange-600">{order.creditoVenceSaldo || parsedFinancials.creditoVenceSaldo || '-'}</span>
                                                    {historialCredito.filter(h => h.tipo === 'Saldo').length > 0 && (
                                                        <div className="text-[9px] text-red-600 font-medium bg-red-50 border border-red-100 px-1 rounded mt-0.5" title="Muestra las fechas pasadas que no se cumplieron">
                                                            {historialCredito.filter(h => h.tipo === 'Saldo').length} prórroga(s) registradas
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                         )}
                                         {(order.notaSaldo || parsedFinancials.notaSaldo) && <div className="mt-1 p-1 bg-yellow-50 text-yellow-800 rounded border border-yellow-100">{order.notaSaldo || parsedFinancials.notaSaldo}</div>}
                                    </div>
                                </div>
                            </div>

                            {retencion > 0 && comprobantesData.retencion && comprobantesData.retencion.length > 0 && (
                                <div className="bg-white border border-orange-300 rounded p-4 shadow-sm flex items-center justify-between gap-4">
                                    <div className="flex-1 w-full">
                                        <div className="flex justify-between items-center mb-2 border-b border-orange-100 pb-2">
                                            <span className="text-orange-800 font-bold text-sm">Retención Registrada</span>
                                            <span className="text-lg font-bold text-orange-800">{formatCurrency(retencion)}</span>
                                        </div>
                                        <p className="text-[10px] text-orange-600 font-medium">Documento de verificación de pago</p>
                                    </div>
                                    <InlineComprobante items={comprobantesData.retencion} onClickImage={setPreviewImage} />
                                </div>
                            )}

                        </div>

                        {historialDeCredito && (
                            <div className="mt-6 bg-white border border-amber-200 rounded p-4 shadow-sm">
                                <div className="flex flex-wrap justify-between items-center gap-2 mb-3 border-b border-amber-100 pb-2">
                                    <span className="text-amber-800 font-bold text-sm flex items-center gap-1.5"><CreditCard className="h-4 w-4" /> Historial del crédito</span>
                                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                                        historialDeCredito.estado.tipo === 'pagado_a_tiempo' ? 'bg-green-50 text-green-700 border-green-200'
                                        : historialDeCredito.estado.tipo === 'pagado_tarde' ? 'bg-orange-50 text-orange-700 border-orange-200'
                                        : historialDeCredito.estado.tipo === 'impaga' ? 'bg-red-50 text-red-700 border-red-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'}`}>{historialDeCredito.estado.texto}</span>
                                </div>
                                <ol className="space-y-2">
                                    {historialDeCredito.eventos.map((ev, idx) => (
                                        <li key={idx} className="flex gap-3 text-xs">
                                            <span className="font-mono text-slate-500 w-20 shrink-0">{fechaCorta(ev.fecha)}</span>
                                            <div>
                                                <div className={`font-bold ${ev.tipo === 'impaga' ? 'text-red-600' : ev.tipo === 'pagado' ? 'text-green-700' : ev.tipo === 'abono' ? 'text-teal-700' : ev.tipo === 'prorroga' ? 'text-slate-700' : 'text-amber-700'}`}>{ev.titulo}</div>
                                                {ev.detalle && <div className="text-slate-500">{ev.detalle}</div>}
                                            </div>
                                        </li>
                                    ))}
                                </ol>
                            </div>
                        )}

                        {order.abonos && order.abonos.length > 0 && (
                            <div className="mt-6 border-t border-slate-300 pt-4 animate-in fade-in slide-in-from-top-4 duration-500">
                                <h4 className="font-bold text-red-700 text-xs mb-3 uppercase border-b border-red-200 pb-1">Abonos y Devoluciones Extras</h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {order.abonos.map((a, i) => {
                                        const isDevolucion = a.monto < 0;
                                        return (
                                            <div key={i} className="flex flex-col gap-2">
                                                <div className={`border rounded p-4 shadow-sm flex items-center justify-between gap-4 ${isDevolucion ? 'bg-orange-50 border-orange-300' : 'bg-red-50/50 border-red-200'}`}>
                                                    <div className="flex-1 w-full">
                                                        <div className="flex justify-between items-start mb-1">
                                                            <div>
                                                                <div className="text-[10px] text-slate-500 font-bold">{a.fecha ? a.fecha.split('T')[0] : ''}</div>
                                                                <div className={`text-xs font-bold uppercase ${isDevolucion ? 'text-orange-700' : 'text-red-700'}`}>{a.metodoPago || a.metodo_pago}</div>
                                                            </div>
                                                            <div className={`font-black text-lg ${isDevolucion ? 'text-orange-600' : 'text-red-600'}`}>
                                                                {isDevolucion ? formatCurrency(a.monto) : `+${formatCurrency(a.monto)}`}
                                                            </div>
                                                        </div>
                                                        {a.nota && <div className="text-[10px] text-slate-600 italic bg-white/50 p-1 rounded inline-block">{a.nota}</div>}
                                                        {user?.role !== 'Producción' && !isDevolucion && pagosNoEfectivoRegistrados(order).some(p => p.key === `abono_${i}`) && (
                                                            <div className="mt-1"><ChipVerificacionPago order={order} pagoKey={`abono_${i}`} /></div>
                                                        )}
                                                    </div>
                                                    <InlineComprobante items={(comprobantesData.abonos || {})[i] || []} onClickImage={setPreviewImage} />
                                                </div>

                                                {(comprobantesData.verificacion_abonos || {})[i]?.length > 0 && (
                                                    <div className="bg-emerald-50/80 border border-emerald-300 rounded p-3 shadow-sm flex items-center justify-between gap-4 md:ml-12 ml-6 border-l-4 border-l-emerald-500">
                                                        <div className="flex items-center gap-2">
                                                            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                                                            <div>
                                                                <span className="text-emerald-800 font-bold text-xs uppercase block">Verificación de Banco</span>
                                                                <span className="text-emerald-600 text-[10px]">Verificado por Admin</span>
                                                            </div>
                                                        </div>
                                                        <InlineComprobante items={(comprobantesData.verificacion_abonos || {})[i]} onClickImage={setPreviewImage} />
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                )}
                
                {order.notas && (
                    <div className="mb-6">
                        <h3 className="font-bold text-slate-700 mb-2 flex items-center gap-2">Notas Internas (Solo Sistema)</h3>
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 shadow-sm">
                            <p className="text-sm text-amber-800 whitespace-pre-wrap font-medium leading-relaxed">{order.notas}</p>
                        </div>
                    </div>
                )}

                <hr className="border-gray-200 mb-8" />

                <div className="pb-8 mb-auto">
                    <h3 className="font-bold text-slate-700 mb-3">Arte / Diseño</h3>
                    {loadingImages ? (
                        <div className="flex justify-center items-center p-8 border-2 border-dashed border-slate-300 rounded-lg bg-slate-50">
                            <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
                            <span className="ml-2 text-slate-500 font-medium">Cargando artes de la base de datos...</span>
                        </div>
                    ) : (
                        <div className="border-2 border-dashed border-slate-300 rounded-lg p-6 min-h-[200px] flex flex-wrap gap-4 items-center justify-center bg-slate-50">
                            {localImages.length > 0 ? (
                                localImages.map((img, index) => (
                                    <div key={index} className="relative group cursor-pointer" onClick={() => setPreviewImage(img.url)}>
                                        <img src={img.url} alt={img.name || `Arte ${index + 1}`} className="h-40 w-40 object-cover shadow-md rounded border border-slate-300 transition-transform hover:scale-105" />
                                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity rounded flex items-center justify-center"><Search className="text-white h-6 w-6" /></div>
                                    </div>
                                ))
                            ) : (<div className="flex flex-col items-center text-slate-400"><ImageIcon className="h-12 w-12 mb-2 opacity-50" /><span className="italic">Sin imágenes de referencia adjuntas en la orden.</span></div>)}
                        </div>
                    )}
                </div>

                {showWorkflowButton && (
                    <div className="mt-8 pt-6 border-t border-slate-200 sticky bottom-0 bg-white/95 backdrop-blur py-4 -mx-6 px-6 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)] flex justify-between items-center">
                         
                         <div>
                             {isAdmin && workflowConfig.prevStatus && (
                                 <Button 
                                   size="lg" disabled={isAdvancing}
                                   variant="outline"
                                   className="border-orange-300 text-orange-700 hover:bg-orange-50 font-bold text-lg px-6 py-6 shadow-sm flex items-center gap-2 transition-all"
                                   onClick={async () => { 
                                       setIsAdvancing(true); 
                                       try { 
                                           onClose(); 
                                           await onRegressWorkflow(order); 
                                       } catch(e) {
                                           setIsAdvancing(false);
                                       } 
                                   }}
                                 >
                                   <ArrowLeftCircle className="h-6 w-6" />
                                   Revertir a {workflowConfig.prevStatus}
                                 </Button>
                             )}
                         </div>

                         <div className="flex flex-col items-end gap-1">
                            {workflowConfig.nextStatus && (
                                <>
                                    {!canAdvance ? (
                                         <Button size="lg" className="bg-slate-300 cursor-not-allowed text-slate-500 font-bold text-lg px-8 py-6 shadow-sm flex items-center gap-3" title="Tu rol no tiene permisos para avanzar esta orden">{workflowConfig.text}<Ban className="h-6 w-6 opacity-50" /></Button>
                                    ) : lockCobroSaldo ? (
                                         <Button size="lg" className="bg-amber-500 cursor-not-allowed text-white font-bold text-lg px-8 py-6 shadow-sm flex items-center gap-3" title="Debes cobrar el saldo pendiente (o dejarlo a crédito) antes de finalizar la orden">{workflowConfig.text}<Ban className="h-6 w-6 opacity-50" /></Button>
                                    ) : lockPorCobrar ? (
                                         <Button size="lg" className="bg-amber-500 cursor-not-allowed text-white font-bold text-lg px-8 py-6 shadow-sm flex items-center gap-3" title="Esta orden aún tiene saldo por cobrar. Registra el cobro (Abono) para poder finalizarla.">{workflowConfig.text}<Ban className="h-6 w-6 opacity-50" /></Button>
                                    ) : lockFactura ? (
                                         <div className="flex flex-col items-end gap-2">
                                             {puedeFacturarSRI && (
                                                 <Button size="sm" onClick={abrirFacturaElectronica} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2">
                                                     <FileCheck className="h-4 w-4" /> Emitir factura electrónica{facturaEnPruebas ? ' (prueba)' : ''}
                                                 </Button>
                                             )}
                                             {puedeFacturarSRI && <span className="text-[11px] text-slate-500">o escribe el número de una factura hecha en la página del SRI:</span>}
                                             <div className="flex items-center gap-2 bg-amber-50 border border-amber-300 rounded-lg p-2">
                                                 <FileText className="h-4 w-4 text-amber-600 shrink-0" />
                                                 <input
                                                   className="border border-amber-300 rounded px-2 py-1.5 text-sm w-48 uppercase focus:outline-none focus:ring-2 focus:ring-amber-400"
                                                   placeholder="Nº de factura (001-001-…)"
                                                   value={textoFactura}
                                                   onChange={(e) => setFacturaEscrita({ id: order.id, valor: e.target.value })}
                                                   onKeyDown={(e) => { if (e.key === 'Enter') guardarFactura(); }}
                                                 />
                                                 <Button size="sm" disabled={!textoFactura.trim() || guardandoFactura} onClick={guardarFactura} className="bg-amber-600 hover:bg-amber-700 text-white">
                                                     {guardandoFactura ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar'}
                                                 </Button>
                                             </div>
                                             <Button size="lg" className="bg-amber-500 cursor-not-allowed text-white font-bold text-lg px-8 py-6 shadow-sm flex items-center gap-3" title="La orden tiene IVA: ingresa el Nº de factura para continuar">{workflowConfig.text}<Ban className="h-6 w-6 opacity-50" /></Button>
                                         </div>
                                    ) : order.status === 'PRODUCCION' && !allProductsFinished ? (
                                         <Button size="lg" className="bg-slate-400 cursor-not-allowed text-white font-bold text-lg px-8 py-6 shadow-sm flex items-center gap-3" title="Debes finalizar todos los productos primero">{workflowConfig.text}<Ban className="h-6 w-6 opacity-50" /></Button>
                                    ) : order.status === 'VERIFICACIÓN' && pagosPendientesDeVerificar ? (
                                         <Button size="lg" className="bg-fuchsia-300 cursor-not-allowed text-fuchsia-900 font-bold text-lg px-8 py-6 shadow-sm flex items-center gap-3" title="Faltan pagos por verificar — márcalos en el Centro de Notificaciones">{workflowConfig.text}<Ban className="h-6 w-6 opacity-50" /></Button>
                                    ) : (
                                         <Button
                                           size="lg" disabled={isAdvancing}
                                           className="bg-green-600 hover:bg-green-700 text-white font-bold text-lg px-8 py-6 shadow-lg transition-all hover:scale-105 flex items-center gap-3 disabled:opacity-75 disabled:hover:scale-100 disabled:cursor-wait"
                                           onClick={async () => {
                                               // 🔧 CAMBIO 10: al salir de VENTAS/VENTAS POR RETIRAR (hacia FINALIZADA
                                               // directo o hacia VERIFICACIÓN) se exige comprobante del vendedor +
                                               // retención. La verificación bancaria que hacía Contabilidad se quitó
                                               // de aquí — ahora es el Admin quien la marca (Fase 2, Centro de
                                               // Notificaciones) antes de que la orden pase de VERIFICACIÓN a FINALIZADA.
                                               if (workflowConfig.nextStatus === 'FINALIZADA' || workflowConfig.nextStatus === 'VERIFICACIÓN') {
                                                   const pAnticipoTemp = (order.formaPagoAnticipo || order.forma_pago_anticipo || '').toLowerCase();
                                                   const pSaldoTemp = (order.formaPagoSaldo || fin.formaPagoSaldo || '').toLowerCase();

                                                   const checkTransfer = (method) => method.includes('transfer') || method.includes('depósito') || method.includes('deposito') || method.includes('cheque') || method.includes('tarjeta');

                                                   let isTransfer = checkTransfer(pAnticipoTemp) || checkTransfer(pSaldoTemp);
                                                   if (!isTransfer && order.abonos) {
                                                       isTransfer = order.abonos.some(a => checkTransfer(a.metodoPago || a.metodo_pago));
                                                   }

                                                   if (isTransfer && (!comprobantesData.anticipo || comprobantesData.anticipo.length === 0) && (!comprobantesData.saldo || comprobantesData.saldo.length === 0) && Object.keys(comprobantesData.abonos || {}).length === 0) {
                                                       toast({title: "Comprobante del Vendedor Requerido", description: "El vendedor no subió fotos de transferencias, depósitos, cheques o tarjetas. Es necesario adjuntarlos.", variant: "destructive"});
                                                       setIsAdvancing(false);
                                                       return;
                                                   }

                                                   if (retencion > 0 && (!comprobantesData.retencion || comprobantesData.retencion.length === 0)) {
                                                       toast({title: "Falta Retención", description: "Debe adjuntar la foto o comprobante de la retención antes de finalizar la orden.", variant: "destructive"});
                                                       setIsAdvancing(false);
                                                       return;
                                                   }
                                               }

                                               // 🔧 CAMBIO 10 (Fase 2): de VERIFICACIÓN a FINALIZADA — defensa extra por
                                               // si el botón se habilitó con datos viejos.
                                               if (order.status === 'VERIFICACIÓN' && workflowConfig.nextStatus === 'FINALIZADA' && !todosPagosVerificados(order)) {
                                                   toast({title: "Verificación incompleta", description: "Faltan pagos por verificar en el Centro de Notificaciones.", variant: "destructive"});
                                                   setIsAdvancing(false);
                                                   return;
                                               }

                                               onClose();
                                               await onAdvanceWorkflow(facturaGuardada.id === order.id ? { ...order, financials: { ...parsedFinancials, nroFactura: facturaGuardada.valor } } : order);
                                           }}
                                         >
                                           {workflowConfig.text}
                                           <ArrowRightCircle className="h-6 w-6" />
                                         </Button>
                                    )}
                                    <span className="text-xs text-slate-500 font-medium px-2">
                                        {!canAdvance ? '⚠️ Tu rol no permite avanzar esta etapa' : lockCobroSaldo ? '⚠️ Debes registrar el cobro del saldo (o dejarlo a crédito) antes de finalizar' : lockPorCobrar ? `⚠️ Saldo por cobrar: ${formatCurrency(saldoCalculado)} — registra el cobro para poder finalizar` : lockFactura ? '⚠️ La orden tiene IVA: ingresa el Nº de factura para continuar' : (order.status === 'PRODUCCION' && !allProductsFinished ? '⚠️ Debes finalizar todos los productos en la tabla superior' : (order.status === 'VERIFICACIÓN' && pagosPendientesDeVerificar ? '⚠️ Esperando que el Admin verifique los pagos (Centro de Notificaciones)' : workflowConfig.helper))}
                                    </span>
                                </>
                            )}
                         </div>
                    </div>
                )}
                
                {canArchive && (
                   <div className="mt-8 pt-6 border-t border-slate-200 sticky bottom-0 bg-white/95 backdrop-blur py-4 -mx-6 px-6 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)] flex justify-end">
                      <Button size="lg" className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-lg px-8 py-6 shadow-lg transition-all hover:scale-105 flex items-center gap-3" onClick={() => { onArchiveOrder(order); onClose(); }}>ARCHIVAR Orden<Archive className="h-6 w-6" /></Button>
                   </div>
                )}
            </div>

            <AnimatePresence>
                {previewImage && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95 p-4" onClick={(e) => { e.stopPropagation(); setPreviewImage(null); }}>
                    <button className="absolute top-4 right-4 text-white hover:text-gray-300 p-2 bg-white/10 rounded-full transition-colors"><X className="h-8 w-8" /></button>
                    <img src={previewImage} alt="Referencia Full" className="max-w-full max-h-[95vh] rounded shadow-2xl" />
                  </motion.div>
                )}
            </AnimatePresence>

            {/* 🔧 NUEVO: popup del expediente del cliente, sin salir de la orden */}
            {showClientExpediente && (() => {
                const clienteId = order.clienteId || order.cliente_id;
                const clienteObj = clients?.find(c => c.id === clienteId);
                if (!clienteObj) {
                    // Si no se encuentra la ficha completa, al menos avisamos en vez de fallar en silencio
                    return (
                        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[80] p-4" onClick={() => setShowClientExpediente(false)}>
                            <div className="bg-white rounded-xl p-6 max-w-sm text-center" onClick={e => e.stopPropagation()}>
                                <p className="font-bold text-slate-700 mb-3">No se pudo ubicar la ficha completa de este cliente.</p>
                                <Button onClick={() => setShowClientExpediente(false)}>Cerrar</Button>
                            </div>
                        </div>
                    );
                }
                return (
                    <ClientExpedienteModal
                        cliente={clienteObj}
                        orders={orders}
                        onClose={() => setShowClientExpediente(false)}
                        onEditClient={onEditClient ? (c) => { setShowClientExpediente(false); onEditClient(c); } : null}
                        onViewOrder={onSwitchOrder ? (o) => { setShowClientExpediente(false); onSwitchOrder(o); } : null}
                        canViewOrderDetails={true}
                    />
                );
            })()}
        </div>

        {facturaModalOrden === order.id && facturacion && (
            <EmitirFacturaModal
                key={order.id}
                order={order}
                clients={clients}
                estado={facturacion}
                onClose={() => setFacturaModalOrden(null)}
                onEmitida={alEmitirFactura}
                facturaExistente={facturaElectronica?.id ? facturaElectronica : null}
            />
        )}

        {productoCatalogoEditando && (
            <ProductoCatalogoModal
                key={productoCatalogoEditando.id}
                item={productoCatalogoEditando}
                capa="z-[80]"
                onClose={() => setProductoCatalogoEditando(null)}
                onSaved={() => { setProductoCatalogoEditando(null); cargarCatalogoOrden(order); }}
            />
        )}

        {/* 🔥 CONTENEDOR INVISIBLE DE IMPRESIÓN 🔥 */}
        <div id="modal-print-container" className="hidden print:block absolute top-0 left-0 w-full bg-white z-[10000] text-black" style={{ minHeight: '100vh', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
            <style>{`
                @media print {
                    body * { visibility: hidden; }
                    #modal-print-container, #modal-print-container * { visibility: visible; }
                    #modal-print-container { position: absolute; left: 0; top: 0; width: 100%; margin: 0; padding: 0; }
                }
            `}</style>

            <div className="w-full max-w-[850px] mx-auto p-4 md:p-6 font-sans text-black">
                
                <div className="flex justify-between items-start border-b-2 border-black pb-3 mb-4">
                    <div className="w-1/2">
                         <img src={empresa.logo} alt={empresa.nombre} className="w-40 h-auto object-contain mb-2" />
                         <div className="text-[10px] text-slate-700 leading-tight font-medium">
                             <p className="font-bold text-black text-xs mb-0.5">RUC: {empresa.ruc}</p>
                             {empresa.direccion && <p>📍 {empresa.direccion}</p>}
                             {empresa.telefono && <p>📞 Tel: {empresa.telefono}</p>}
                             {empresa.redes && <p>🌐 Redes: {empresa.redes}</p>}
                         </div>
                    </div>
                    <div className="text-right w-1/2">
                         <h1 className="text-xl font-black tracking-widest text-slate-900 mb-1 uppercase">Orden de Producción</h1>
                         <div className="text-lg font-bold text-slate-800">N° ORDEN: {formatOrderId(order.id)}</div>
                         <div className="text-[11px] font-bold text-slate-700 mt-1">FECHA INGRESO: {formatDateFull(order.createdAt || order.created_at)}</div>
                    </div>
                </div>

                <div className="border-2 border-black rounded-lg p-3 mb-6 bg-gray-50">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                         <div><span className="font-bold">CLIENTE:</span> <span className="uppercase text-base font-black">{order.cliente || order.cliente_nombre}</span></div>
                         <div><span className="font-bold">RUC/C.I.:</span> <span className="uppercase">{order.ruc || order.cedula || order.cliente_identificacion || 'CONSUMIDOR FINAL'}</span></div>

                         <div><span className="font-bold">CELULAR:</span> <span className="uppercase">{order.cliente_telefono || 'N/A'}</span></div>
                         <div><span className="font-bold">TÍTULO/PROYECTO:</span> <span className="uppercase text-xs">{order.tipoLetrero || order.tipo_trabajo}</span></div>
                         <div><span className="font-bold">FECHA ENTREGA:</span> <span className="font-bold uppercase">{(order.fechaEntrega || order.fecha_entrega) ? formatDateFull(order.fechaEntrega || order.fecha_entrega) : 'Por Definir'}</span></div>
                         
                         <div><span className="font-bold">VENDEDOR:</span> <span className="uppercase">{order.vendedor || 'SISTEMA'}</span></div>
                         <div><span className="font-bold">N° FACTURA:</span> <span className="uppercase">{nroFacturaDisplay}</span></div>

                         <div className="col-span-2"><span className="font-bold">VIENE DE PROFORMA:</span> <span className="uppercase">{order.origenProformaInfo || order.origenProformaId ? `#${order.origenProformaInfo || order.origenProformaId}` : 'NO'}</span></div>
                    </div>
                </div>

                <div className="mb-8">
                    <table className="w-full border-collapse border-2 border-black text-sm mb-0">
                        <thead>
                            <tr className="bg-gray-200 border-b-2 border-black text-[11px]">
                                <th className="border-r-2 border-black p-2 w-12 text-center uppercase">CANT.</th>
                                <th className="border-r-2 border-black p-2 text-left uppercase">DESCRIPCIÓN</th>
                                <th className="border-r-2 border-black p-2 text-right w-24 uppercase">V. UNITARIO</th>
                                <th className="p-2 text-right w-24 uppercase">V. TOTAL</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(order.productos || []).map((prod, idx) => (
                                <tr key={idx} className="border-b border-black">
                                    <td className="border-r-2 border-black p-2 text-center font-bold text-base align-middle">{prod.cantidad}</td>
                                    <td className="border-r-2 border-black p-2 uppercase font-medium whitespace-pre-wrap text-xs align-top">
                                        {(() => {
                                            const { nombre, detalle } = getPrintDescParts(prod);
                                            return (
                                                <>
                                                    <div className="font-bold">{nombre}</div>
                                                    {detalle && <div className="font-normal normal-case text-[10px] text-gray-500 mt-0.5">{detalle}</div>}
                                                    {medidaDelProducto(prod) && <div className="font-bold normal-case text-[11px] mt-0.5">MEDIDA: {medidaDelProducto(prod).texto}</div>}
                                                    {prod.variante && <div className="font-bold text-[11px] mt-0.5">VARIANTE: {prod.variante}</div>}
                                                </>
                                            );
                                        })()}
                                    </td>
                                    <td className="border-r-2 border-black p-2 font-medium align-middle text-right">
                                        {/* 🔧 FIX: antes mostraba el precio interno (por m² en productos que
                                            se cobran así), lo que confundía al cliente porque Cantidad ×
                                            Unitario no coincidía con el Total. Ahora se calcula al revés:
                                            Total ÷ Cantidad, para que los números siempre cuadren tal como
                                            el cliente los espera ver, sin exponer el cálculo interno por m². */}
                                        {formatCurrency((prod.total || (prod.cantidad * (prod.precio || prod.precioUnitario))) / (prod.cantidad || 1))}
                                    </td>
                                    <td className="p-2 font-bold align-middle text-right">
                                        {formatCurrency(prod.total || (prod.cantidad * (prod.precio || prod.precioUnitario)))}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {observacionesPublicas && (
                    <div className="border-2 border-black rounded-lg p-3 mb-6 bg-white" style={{ pageBreakInside: 'avoid' }}>
                        <div className="font-bold text-[11px] mb-1 uppercase tracking-wider">Observaciones y Condiciones del Proyecto:</div>
                        <div className="text-xs whitespace-pre-line text-slate-800 font-medium">
                            {observacionesPublicas}
                        </div>
                    </div>
                )}

                <div className="flex border-2 border-black text-xs bg-white mb-8" style={{ pageBreakInside: 'avoid' }}>
                    
                    <div className="flex-1 border-r-2 border-black p-4 flex flex-col justify-center gap-3">
                        {/* 🔥 MUESTRA FORMA DE PAGO EN ANTICIPO 🔥 */}
                        <div className="flex justify-between items-center border-b border-dashed border-gray-400 pb-1">
                            <div className="flex flex-col">
                                <span className="font-bold text-sm text-slate-700">ANTICIPO INICIAL:</span>
                                <span className="text-[10px] text-slate-600 uppercase font-medium">PAGO: {order.formaPagoAnticipo || order.forma_pago_anticipo || 'Efectivo'}</span>
                            </div>
                            <span className="font-bold text-sm text-slate-800">{formatCurrency(anticipoVal)}</span>
                        </div>
                        
                        {/* 🔥 MUESTRA FORMA DE PAGO EN ABONOS 🔥 */}
                        {order.abonos && order.abonos.map((a, i) => (
                            <div key={i} className={`flex justify-between items-center border-b border-dashed pb-1 ${a.monto < 0 ? 'border-orange-300 text-orange-700' : 'border-red-300 text-red-700'}`}>
                                <div className="flex flex-col">
                                    <span className="font-bold">{a.monto < 0 ? 'DEVOLUCIÓN' : 'ABONO'} {i+1} ({a.fecha ? formatDateFull(a.fecha).split(' ')[0] : ''}):</span>
                                    <span className="text-[10px] uppercase font-medium">PAGO: {a.metodoPago || a.metodo_pago || '-'}</span>
                                </div>
                                <span className="font-bold">{formatCurrency(a.monto)}</span>
                            </div>
                        ))}

                        <div className="flex justify-between items-center pt-2">
                            <span className="font-black text-base text-red-600">SALDO PENDIENTE:</span>
                            <span className="font-black text-base text-red-600">{formatCurrency(saldoCalculado)}</span>
                        </div>
                    </div>

                    <div className="w-[40%] flex flex-col">
                        <div className="flex justify-between items-center p-1.5 border-b border-black bg-gray-50">
                            <span className="font-bold">SUBTOTAL</span>
                            <span className="font-medium">{formatCurrency(fin.subtotal)}</span>
                        </div>
                        {Number(fin.descuentoVal) > 0 && (
                            <div className="flex justify-between items-center p-1.5 border-b border-black bg-gray-50">
                                <span className="font-bold">DESCUENTO</span>
                                <span className="font-medium">-{formatCurrency(fin.descuentoVal)}</span>
                            </div>
                        )}
                        
                        <div className="flex justify-between items-center p-1.5 border-b border-black bg-gray-50">
                            <span className="font-bold">BASE IMPONIBLE</span>
                            <span className="font-medium">{formatCurrency(fin.baseImponible)}</span>
                        </div>
                        
                        <div className="flex justify-between items-center p-1.5 border-b border-black bg-gray-50">
                            <span className="font-bold">IVA ({parseFloat(Number(fin.ivaPercentage || 15).toFixed(2))}%)</span>
                            <span className="font-medium">{formatCurrency(fin.iva)}</span>
                        </div>
                        
                        <div className="flex justify-between items-center p-1.5 border-b border-black bg-gray-200">
                            <span className="font-black text-sm">TOTAL FACTURA</span>
                            <span className="font-black text-sm">{formatCurrency(fin.total)}</span>
                        </div>
                        
                        {retencion > 0 && (
                            <div className="flex justify-between items-center p-1.5 border-b border-black bg-orange-50">
                                <span className="font-bold text-orange-800">RETENCIÓN ({parseFloat(Number(parsedFinancials.retentionPercent || 0).toFixed(2))}%)</span>
                                <span className="font-bold text-orange-800">-{formatCurrency(retencion)}</span>
                            </div>
                        )}
                        <div className="flex justify-between items-center p-2 bg-blue-100 h-full border-t border-black">
                            <span className="font-black text-sm">TOTAL A PAGAR</span>
                            <span className="font-black text-sm">{formatCurrency(fin.total - retencion)}</span>
                        </div>
                    </div>
                </div>

                {localImages.length > 0 && (
                    <div className="border-2 border-black rounded-lg p-3" style={{ pageBreakInside: 'avoid' }}>
                        <div className="font-bold text-xs mb-3 uppercase">Artes y Diseños Adjuntos:</div>
                        <div className="flex flex-wrap gap-2 items-start justify-center">
                           {localImages.map((img, index) => (
                               <img 
                                 key={index}
                                 src={img.url} 
                                 alt={img.name || `Arte ${index + 1}`} 
                                 className="max-w-[48%] max-h-[220px] object-contain border border-gray-300 rounded shadow-sm"
                               />
                           ))}
                        </div>
                    </div>
                )}

                {empresa.pieDocumentos && (
                    <div className="mt-6 pt-2 border-t border-gray-300 text-[10px] text-gray-600 whitespace-pre-line" style={{ pageBreakInside: 'avoid' }}>{empresa.pieDocumentos}</div>
                )}
            </div>
        </div>
    </>
  );
};

export default OrderDetailsModal;