import React, { useMemo, useState, useEffect } from 'react';
import { monedaActual, useModulo } from '@/utils/empresa'; // 🔧 moneda de Configuración de la Empresa
import { BarChart3, TrendingUp, Calendar, Filter, Download, FileSpreadsheet, Users, DollarSign } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '../supabaseClient';
import { ROLES_DE_VENTA } from '@/lib/utils';
import { isUserInList } from '@/utils/userMatch';
// Reglas de comisión (qué cuenta como "finalizada", ciclo extra del crédito): archivo compartido con la tarjeta del Inicio.
import { finalizadaPropiaEnRango, creditoDelMesAnteriorEnRango, montoComision } from '@/utils/comisiones';


const StatisticsCharts = ({
  orders = [],
  user
}) => {
  const isAdmin = user?.role === 'Administrador';
  const conComisiones = useModulo('comisiones');

  // 🔧 NUEVO: margen de días (para que una venta de fin de mes tenga tiempo de
  // cerrarse) configurable por el Admin, guardado en configuracion_global para
  // que aplique igual sin importar quién esté viendo la pantalla.
  const [margenDias, setMargenDias] = useState(4);
  const [guardandoMargen, setGuardandoMargen] = useState(false);

  useEffect(() => {
      const fetchMargen = async () => {
          try {
              const { data } = await supabase.from('configuracion_global').select('margen_dias_finalizadas').maybeSingle();
              if (data && data.margen_dias_finalizadas !== null && data.margen_dias_finalizadas !== undefined) {
                  setMargenDias(data.margen_dias_finalizadas);
              }
          } catch (error) { console.error(error); }
      };
      fetchMargen();
  }, []);

  const handleCambiarMargen = async (nuevoValor) => {
      const valor = Math.max(0, Number(nuevoValor) || 0);
      setMargenDias(valor);
      setGuardandoMargen(true);
      try {
          const { data: filaExistente } = await supabase.from('configuracion_global').select('id').maybeSingle();
          if (filaExistente) {
              await supabase.from('configuracion_global').update({ margen_dias_finalizadas: valor }).eq('id', filaExistente.id);
          } else {
              await supabase.from('configuracion_global').insert([{ margen_dias_finalizadas: valor }]);
          }
      } catch (error) {
          console.error('Error guardando el margen:', error);
      } finally {
          setGuardandoMargen(false);
      }
  };
  // 🔧 NUEVO: como las comisiones se pagan por mes, la pantalla ahora arranca
  // mostrando el MES ACTUAL completo por defecto, en vez de estar vacía y
  // obligarte a armar el rango de fechas a mano cada vez.
  const getRangoDelMes = (fechaBase) => {
      const anio = fechaBase.getFullYear();
      const mes = fechaBase.getMonth();
      const primerDia = new Date(anio, mes, 1);
      const ultimoDia = new Date(anio, mes + 1, 0);
      const formatear = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return { start: formatear(primerDia), end: formatear(ultimoDia) };
  };

  const [dateRange, setDateRange] = useState(() => getRangoDelMes(new Date()));
  const [mesSeleccionado, setMesSeleccionado] = useState(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  // Al elegir un mes del selector, arma el rango de fechas de ese mes completo
  const handleCambiarMes = (valorMes) => {
      setMesSeleccionado(valorMes);
      const [anio, mes] = valorMes.split('-').map(Number);
      setDateRange(getRangoDelMes(new Date(anio, mes - 1, 1)));
  };

  // 🔧 NUEVO: filtro por vendedor específico (para cuadrar comisiones)
  const [vendedorFilterId, setVendedorFilterId] = useState('');
  const [staffList, setStaffList] = useState([]);

  useEffect(() => {
      const fetchStaff = async () => {
          const { data } = await supabase.from('profiles').select('id, full_name, role').in('role', ROLES_DE_VENTA).order('full_name');
          if (data) setStaffList(data);
      };
      fetchStaff();
  }, []);

  // --- Filter Logic for KPI Cards (General stats respecting date) ---
  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      // 🔧 FIX: el campo real es 'created_at' (snake_case), no 'createdAt' — por eso
      // el filtro de fechas nunca filtraba nada (comparaba contra una fecha inválida).
      const fechaCreacion = o.created_at || o.createdAt;
      if (dateRange.start) {
        if (new Date(fechaCreacion) < new Date(dateRange.start + 'T00:00:00')) return false;
      }
      if (dateRange.end) {
        if (new Date(fechaCreacion) > new Date(dateRange.end + 'T23:59:59')) return false;
      }
      // 🔧 NUEVO: filtro por vendedor específico
      if (vendedorFilterId) {
        const selectedUser = staffList.find(u => u.id === vendedorFilterId);
        if (!isUserInList(o.vendedor_ids, o.vendedor, { id: vendedorFilterId, name: selectedUser?.full_name })) return false;
      }
      return true;
    });
  }, [orders, dateRange, vendedorFilterId, staffList]);

  // 🔧 FIX PRINCIPAL: "Finalizadas" siempre daba $0 al filtrar un rango corto
  // (como "hoy"), porque antes exigía que la orden se hubiera CREADO dentro del
  // rango Y ya estuviera finalizada — pero una orden creada hoy nunca puede
  // estar finalizada hoy mismo (toma días pasar por producción). Ahora se
  // calcula por separado: cuenta según la fecha en que la orden SE FINALIZÓ
  // (se entregó y se cobró), sin importar cuándo se creó originalmente.
  const ordenesFinalizadasPropias = useMemo(() => {
    return orders.filter(o => {
      if (!finalizadaPropiaEnRango(o, dateRange, margenDias)) return false;
      if (vendedorFilterId) {
        const selectedUser = staffList.find(u => u.id === vendedorFilterId);
        if (!isUserInList(o.vendedor_ids, o.vendedor, { id: vendedorFilterId, name: selectedUser?.full_name })) return false;
      }
      return true;
    });
  }, [orders, dateRange, vendedorFilterId, staffList, margenDias]);

  // 🔧 CICLO EXTRA PARA VENTAS A CRÉDITO (pedido del cliente): las ventas a crédito del mes anterior que no
  // alcanzaron a cobrarse antes de SU corte (fin de mes + margen) todavía suman acá si se terminan de cobrar
  // hasta el corte de ESTE mes. Si tampoco, caducan para siempre (ya no suman en ningún mes). Ej.: reporte de
  // octubre (corte 4-nov) suma las de crédito de septiembre cobradas entre el 5-oct y el 4-nov.
  const ordenesCreditoArrastre = useMemo(() => {
    return orders.filter(o => {
      if (!creditoDelMesAnteriorEnRango(o, dateRange, margenDias)) return false;
      if (vendedorFilterId) {
        const selectedUser = staffList.find(u => u.id === vendedorFilterId);
        if (!isUserInList(o.vendedor_ids, o.vendedor, { id: vendedorFilterId, name: selectedUser?.full_name })) return false;
      }
      return true;
    });
  }, [orders, dateRange, vendedorFilterId, staffList, margenDias]);

  const idsArrastre = useMemo(() => new Set(ordenesCreditoArrastre.map(o => o.id)), [ordenesCreditoArrastre]);
  const ordenesFinalizadasEnRango = useMemo(() => [...ordenesFinalizadasPropias, ...ordenesCreditoArrastre], [ordenesFinalizadasPropias, ordenesCreditoArrastre]);

  const metrics = useMemo(() => {
    const total = filteredOrders.length;
    const finalizedMonth = ordenesFinalizadasEnRango.length; // 🔧 FIX: ahora sí respeta el rango elegido, no el mes actual fijo
    const archived = filteredOrders.filter(o => o.status === 'ARCHIVADA').length;

    // Tiempo promedio: se calcula sobre las órdenes que se FINALIZARON en el
    // rango (no las creadas en el rango), para que coincida con "Finalizadas"
    let avgDays = 0;
    if (ordenesFinalizadasPropias.length > 0) {
      const totalDays = ordenesFinalizadasPropias.reduce((acc, curr) => {
        const start = new Date(curr.created_at || curr.createdAt);
        const end = new Date(curr.fecha_pago_saldo || curr.updated_at || curr.updatedAt);
        const diff = Math.max(0, (end - start) / (1000 * 60 * 60 * 24));
        return acc + diff;
      }, 0);
      avgDays = (totalDays / ordenesFinalizadasPropias.length).toFixed(1);
    }
    return {
      total,
      finalizedMonth,
      arrastre: ordenesCreditoArrastre.length,
      archived,
      avgDays
    };
  }, [filteredOrders, ordenesFinalizadasEnRango, ordenesFinalizadasPropias, ordenesCreditoArrastre]);

  // --- Commissions Data Logic (Amounts) ---
  // 🔧 FIX: antes agrupaba por 'order.vendedor' (el nombre, tal cual estaba guardado
  // en cada orden) — esto se rompe si alguien cambió de nombre, y además podía incluir
  // roles que no son Vendedor. Ahora agrupa por id, usando la lista real de Vendedores,
  // y agrega la cantidad de órdenes (lo que pediste para cuadrar comisiones).
  const commissionsData = useMemo(() => {
    const stats = {};
    staffList.forEach(u => {
        stats[u.id] = { id: u.id, name: u.full_name, role: u.role, totalSales: 0, finalizedSales: 0, orderCount: 0, finalizedOrderCount: 0, carrySales: 0, carryOrderCount: 0 };
    });

    // Ventas Totales y N° de Órdenes: según la fecha de CREACIÓN de la orden
    filteredOrders.forEach(order => {
      const amount = montoComision(order);
      const idsDeEstaOrden = Array.isArray(order.vendedor_ids) && order.vendedor_ids.length > 0
          ? order.vendedor_ids
          : []; // si la orden no tiene ids (muy vieja, sin migrar), no se cuenta aquí

      idsDeEstaOrden.forEach(vendedorId => {
          if (!stats[vendedorId]) return; // no es un Vendedor activo (ya no está, o cambió de rol)
          stats[vendedorId].totalSales += amount;
          stats[vendedorId].orderCount += 1;
      });
    });

    // Ventas Finalizadas: órdenes CREADAS en este período que además ya se
    // FINALIZARON (con el margen de 4 días para que alcancen a cerrarse).
    ordenesFinalizadasEnRango.forEach(order => {
      const amount = montoComision(order);
      const idsDeEstaOrden = Array.isArray(order.vendedor_ids) && order.vendedor_ids.length > 0
          ? order.vendedor_ids
          : [];

      idsDeEstaOrden.forEach(vendedorId => {
          if (!stats[vendedorId]) return;
          stats[vendedorId].finalizedSales += amount;
          stats[vendedorId].finalizedOrderCount += 1;
          if (idsArrastre.has(order.id)) { // viene del crédito del mes anterior: suma a finalizadas, pero no cambia "ventas totales"
              stats[vendedorId].carrySales += amount;
              stats[vendedorId].carryOrderCount += 1;
          }
      });
    });

    return Object.values(stats)
        .filter(s => !vendedorFilterId || s.id === vendedorFilterId) // si hay filtro, solo esa fila
        .filter(s => s.role !== 'Administrador' || s.id === vendedorFilterId || s.orderCount > 0 || s.finalizedOrderCount > 0 || s.carryOrderCount > 0)
        .sort((a, b) => b.totalSales - a.totalSales);
  }, [filteredOrders, ordenesFinalizadasEnRango, idsArrastre, staffList, vendedorFilterId]);

  // --- Totals Calculation ---
  const totals = useMemo(() => {
    return commissionsData.reduce((acc, curr) => ({
      totalSales: acc.totalSales + curr.totalSales,
      finalizedSales: acc.finalizedSales + curr.finalizedSales,
      carrySales: acc.carrySales + curr.carrySales,
      carryOrderCount: acc.carryOrderCount + curr.carryOrderCount
    }), {
      totalSales: 0,
      finalizedSales: 0,
      carrySales: 0,
      carryOrderCount: 0
    });
  }, [commissionsData]);
  const totalEffectiveness = totals.totalSales > 0 ? ((totals.finalizedSales - totals.carrySales) / totals.totalSales * 100).toFixed(1) : '0.0';
  const formatCurrency = val => new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: monedaActual()
  }).format(val || 0);

  // --- Export CSV ---
  const handleExport = () => {
    const headers = ['Vendedor', 'N° Órdenes', 'Ventas Totales ($)', 'N° Finalizadas', 'Ventas Finalizadas ($)', 'Incluye crédito mes anterior ($)'];
    if (isAdmin) headers.push('N° No Finalizadas', 'Ventas No Finalizadas ($)');
    headers.push('Efectividad %');
    const rows = commissionsData.map(d => {
      const propias = d.finalizedSales - d.carrySales; // lo finalizado de las ventas creadas en el rango
      const percentage = d.totalSales > 0 ? (propias / d.totalSales * 100).toFixed(1) : '0.0';
      const fila = [`"${d.name}"`, d.orderCount, d.totalSales.toFixed(2), d.finalizedOrderCount, d.finalizedSales.toFixed(2), d.carrySales.toFixed(2)];
      if (isAdmin) fila.push(d.orderCount - (d.finalizedOrderCount - d.carryOrderCount), (d.totalSales - propias).toFixed(2));
      fila.push(percentage);
      return fila;
    });

    // Add Totals Row to CSV
    const filaTotales = ['"TOTALES"', commissionsData.reduce((acc, d) => acc + d.orderCount, 0), totals.totalSales.toFixed(2), commissionsData.reduce((acc, d) => acc + d.finalizedOrderCount, 0), totals.finalizedSales.toFixed(2), totals.carrySales.toFixed(2)];
    if (isAdmin) filaTotales.push(commissionsData.reduce((acc, d) => acc + (d.orderCount - (d.finalizedOrderCount - d.carryOrderCount)), 0), (totals.totalSales - (totals.finalizedSales - totals.carrySales)).toFixed(2));
    filaTotales.push(totalEffectiveness);
    rows.push(filaTotales);
    const csvContent = "data:text/csv;charset=utf-8," + ["sep=,", headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "reporte_comisiones_ventas.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  return <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Estadísticas</h2>
          <p className="text-slate-500">{conComisiones ? 'Reporte de ventas totales y finalizadas por vendedor.' : 'Resumen de órdenes del rango seleccionado.'}</p>
        </div>
        <div className="flex gap-2">
           {conComisiones && (
           <Button variant="outline" className="gap-2" onClick={handleExport}>
             <FileSpreadsheet className="h-4 w-4 text-green-600" /> Exportar CSV
           </Button>
           )}
           <Button variant="default" className="gap-2" onClick={() => window.print()}>
             <Download className="h-4 w-4" /> Imprimir / PDF
           </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex flex-col md:flex-row gap-4 items-end print:hidden">
         {/* 🔧 NUEVO: selector rápido de mes — como las comisiones se pagan por
             mes, esto arma el rango de fechas de ese mes completo de un solo clic */}
         <div className="w-full md:w-52">
            <label className="text-xs font-semibold text-slate-500 mb-1 block">Ver Mes Completo</label>
            <input type="month" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500 outline-none bg-white" value={mesSeleccionado} onChange={e => handleCambiarMes(e.target.value)} />
         </div>
         <div className="flex-1 w-full md:max-w-md">
            <label className="text-xs font-semibold text-slate-500 mb-1 block">O un rango específico (Desde - Hasta)</label>
            <div className="flex items-center gap-2">
               <input type="date" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500 outline-none" value={dateRange.start} onChange={e => setDateRange({
            ...dateRange,
            start: e.target.value
          })} />
               <span className="text-slate-400">-</span>
               <input type="date" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500 outline-none" value={dateRange.end} onChange={e => setDateRange({
            ...dateRange,
            end: e.target.value
          })} />
            </div>
         </div>
         {/* 🔧 NUEVO: filtro por vendedor específico (para comisiones) */}
         <div className="w-full md:w-64">
            <label className="text-xs font-semibold text-slate-500 mb-1 block">Vendedor</label>
            <select className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500 outline-none bg-white" value={vendedorFilterId} onChange={e => setVendedorFilterId(e.target.value)}>
               <option value="">Todos los vendedores</option>
               {staffList.map(u => (<option key={u.id} value={u.id}>{u.full_name}</option>))}
            </select>
         </div>
         {/* 🔧 NUEVO: margen de días editable — solo el Admin puede cambiarlo,
             y queda guardado para todos (no es solo de este navegador). */}
         {isAdmin && conComisiones && (
            <div className="w-full md:w-48">
               <label className="text-xs font-semibold text-slate-500 mb-1 block">Margen "Finalizadas" (días)</label>
               <div className="flex items-center gap-1">
                   <input
                       type="number" min="0" max="30"
                       className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:ring-2 focus:ring-blue-500 outline-none bg-white"
                       value={margenDias}
                       onChange={e => handleCambiarMargen(e.target.value)}
                   />
                   {guardandoMargen && <span className="text-[10px] text-slate-400 whitespace-nowrap">Guardando...</span>}
               </div>
            </div>
         )}
         <Button variant="ghost" onClick={() => { const rangoMesActual = getRangoDelMes(new Date()); setDateRange(rangoMesActual); const d = new Date(); setMesSeleccionado(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); setVendedorFilterId(''); }}>
            Volver al Mes Actual
         </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
         <KpiCard title="Total Órdenes" value={metrics.total} icon={BarChart3} color="blue" subtitle="En rango seleccionado" />
         <KpiCard title="Finalizadas" value={metrics.finalizedMonth} icon={TrendingUp} color="emerald" subtitle={metrics.arrastre > 0 ? `Incluye ${metrics.arrastre} de crédito del mes anterior` : 'En rango seleccionado'} />
         <KpiCard title="Tiempo Promedio" value={`${metrics.avgDays} días`} icon={Calendar} color="orange" subtitle="Entrega vs Creación" />
         <KpiCard title="Archivadas" value={metrics.archived} icon={Filter} color="slate" subtitle="Total en rango" />
      </div>

      {conComisiones && (
      <div className="bg-white rounded-xl shadow-lg border border-slate-200 overflow-hidden">
        <div className="p-6 border-b border-slate-100">
            <h3 className="font-bold text-slate-700 flex items-center gap-2">
               <Users className="h-5 w-5 text-blue-600" /> 
               Desglose de Ventas por Vendedor
            </h3>
            {/* 🔧 NUEVO: explicación de qué significa % Efectividad, para que quede claro */}
            <p className="text-xs text-slate-500 mt-1.5 max-w-2xl">
               <span className="font-semibold text-slate-600">Montos:</span> cada orden cuenta por su <span className="font-semibold">Total a Pagar</span> (Total Factura con descuento e IVA, menos la retención, que no llega a caja).
               <br className="hidden md:block"/>
               <span className="font-semibold text-slate-600">% Efectividad</span> = (ventas de órdenes ya <span className="font-semibold">Finalizadas</span>) ÷ (ventas totales del vendedor en el rango seleccionado). 
               Las órdenes que todavía están en Ventas, Producción, Por Cobrar o Verificación cuentan en el total pero no como "finalizadas" porque aún no terminan su proceso — por eso este número sube solo, sin ninguna acción, a medida que las órdenes se van completando. No refleja un problema del vendedor.
               <br className="hidden md:block"/>
               <span className="font-semibold text-slate-600">Finalizadas</span> cuenta las órdenes <span className="font-semibold">creadas en este mismo rango</span> que ya se cerraron (se entregaron y se cobraron). Se da un margen de <span className="font-semibold">{margenDias} día{margenDias !== 1 ? 's' : ''}</span> después del fin del rango para que una venta de fin de mes tenga tiempo de cerrarse sin quedar fuera del conteo{isAdmin ? ' (ajustable arriba)' : ''}.
               <br className="hidden md:block"/>
               <span className="font-semibold text-slate-600">Ventas a crédito:</span> tienen un <span className="font-semibold">ciclo extra</span>. Una venta a crédito del mes anterior que no alcanzó a cobrarse antes de su corte suma en este reporte si se termina de cobrar hasta el corte de este mes (se muestra aparte como "crédito mes anterior"). Si tampoco se cobra en ese plazo, caduca y ya no cuenta para comisión en ningún mes. La efectividad se calcula solo con las ventas creadas en este rango.
            </p>
        </div>
        <div className="overflow-x-auto">
           <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase text-xs">
                 <tr>
                    <th className="px-6 py-4">Usuario / Vendedor</th>
                    <th className="px-6 py-4 text-center">N° Órdenes</th>
                    <th className="px-6 py-4 text-center">Ventas Totales</th>
                    <th className="px-6 py-4 text-center">N° Finalizadas</th>
                    <th className="px-6 py-4 text-center">Ventas Finalizadas</th>
                    {isAdmin && <>
                    <th className="px-6 py-4 text-center bg-red-50 text-red-700">N° No Finalizadas</th>
                    <th className="px-6 py-4 text-center bg-red-50 text-red-700">Ventas No Finalizadas</th>
                    </>}
                    <th className="px-6 py-4 text-right">% Efectividad</th>
                 </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                 {commissionsData.length > 0 ? <>
                        {commissionsData.map((row, idx) => {
                const percentage = row.totalSales > 0 ? ((row.finalizedSales - row.carrySales) / row.totalSales * 100).toFixed(1) : '0.0';
                return <tr key={idx} className="hover:bg-slate-50 transition-colors">
                                <td className="px-6 py-4 font-medium text-slate-800">
                                    {row.name}
                                </td>
                                <td className="px-6 py-4 text-center text-slate-700 font-bold">
                                    {row.orderCount}
                                </td>
                                <td className="px-6 py-4 text-center text-slate-700 font-semibold">
                                    {formatCurrency(row.totalSales)}
                                </td>
                                <td className="px-6 py-4 text-center text-emerald-700 font-bold">
                                    {row.finalizedOrderCount}
                                </td>
                                <td className="px-6 py-4 text-center text-emerald-600 font-bold">
                                    {formatCurrency(row.finalizedSales)}
                                    {row.carrySales > 0 && <div className="text-[10px] font-semibold text-indigo-600 mt-0.5" title="Ventas a crédito del mes anterior que se terminaron de cobrar dentro del ciclo extra">incluye {formatCurrency(row.carrySales)} de crédito mes anterior ({row.carryOrderCount})</div>}
                                </td>
                                {isAdmin && <>
                                <td className="px-6 py-4 text-center text-red-700 font-bold bg-red-50">
                                    {row.orderCount - (row.finalizedOrderCount - row.carryOrderCount)}
                                </td>
                                <td className="px-6 py-4 text-center text-red-700 font-bold bg-red-50">
                                    {formatCurrency(row.totalSales - (row.finalizedSales - row.carrySales))}
                                </td>
                                </>}
                                <td className="px-6 py-4 text-right">
                                    <span className={`px-2 py-1 rounded text-xs font-bold ${Number(percentage) >= 80 ? 'bg-green-100 text-green-700' : Number(percentage) >= 50 ? 'bg-yellow-100 text-yellow-700' : 'bg-slate-100 text-slate-600'}`}>
                                    {percentage}%
                                    </span>
                                </td>
                            </tr>;
              })}
                        {/* Totals Row */}
                        <tr className="bg-slate-50 border-t-2 border-slate-200 font-bold">
                           <td className="px-6 py-4 text-slate-800 uppercase tracking-wide">
                              TOTALES
                           </td>
                           <td className="px-6 py-4 text-center text-slate-800">
                              {commissionsData.reduce((acc, d) => acc + d.orderCount, 0)}
                           </td>
                           <td className="px-6 py-4 text-center text-slate-800">
                              {formatCurrency(totals.totalSales)}
                           </td>
                           <td className="px-6 py-4 text-center text-emerald-800">
                              {commissionsData.reduce((acc, d) => acc + d.finalizedOrderCount, 0)}
                           </td>
                           <td className="px-6 py-4 text-center text-emerald-700">
                              {formatCurrency(totals.finalizedSales)}
                              {totals.carrySales > 0 && <div className="text-[10px] font-semibold text-indigo-600 mt-0.5">incluye {formatCurrency(totals.carrySales)} de crédito mes anterior ({totals.carryOrderCount})</div>}
                           </td>
                           {isAdmin && <>
                           <td className="px-6 py-4 text-center text-red-800 bg-red-50">
                              {commissionsData.reduce((acc, d) => acc + (d.orderCount - (d.finalizedOrderCount - d.carryOrderCount)), 0)}
                           </td>
                           <td className="px-6 py-4 text-center text-red-800 bg-red-50">
                              {formatCurrency(totals.totalSales - (totals.finalizedSales - totals.carrySales))}
                           </td>
                           </>}
                           <td className="px-6 py-4 text-right">
                              <span className={`px-2 py-1 rounded text-xs font-bold ${Number(totalEffectiveness) >= 80 ? 'bg-green-100 text-green-700 border border-green-200' : 'bg-slate-100 text-slate-700 border border-slate-200'}`}>
                                {totalEffectiveness}%
                              </span>
                           </td>
                        </tr>
                    </> : <tr>
                       <td colSpan={isAdmin ? "8" : "6"} className="px-6 py-10 text-center text-slate-400">
                          No hay datos disponibles para el rango de fechas seleccionado.
                       </td>
                    </tr>}
              </tbody>
           </table>
        </div>
      </div>
      )}
    </div>;
};
const KpiCard = ({
  title,
  value,
  icon: Icon,
  color,
  subtitle
}) => {
  const colorClasses = {
    blue: 'bg-blue-50 text-blue-600 border-blue-100',
    emerald: 'bg-emerald-50 text-emerald-600 border-emerald-100',
    orange: 'bg-orange-50 text-orange-600 border-orange-100',
    slate: 'bg-slate-50 text-slate-600 border-slate-100'
  };
  const selectedColor = colorClasses[color] || colorClasses.slate;
  return <div className={`p-4 rounded-xl border shadow-sm bg-white flex flex-col justify-between`}>
         <div className="flex justify-between items-start mb-2">
            <div>
               <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{title}</p>
               <h4 className="text-2xl font-bold text-slate-800 mt-1">{value}</h4>
            </div>
            <div className={`p-2 rounded-lg ${selectedColor}`}>
               <Icon className="h-5 w-5" />
            </div>
         </div>
         {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
      </div>;
};
export default StatisticsCharts;