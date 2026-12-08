// Historial de etapas de la orden (ordenes.historial_estados): [{ de, a, fecha, usuario }], uno por cada cambio de estado.
// Se arma sobre la orden que se tiene en pantalla: devolver el objeto completo para el update ({ status, historial_estados }).
export const cambioDeEstado = (orden, nuevoEstado, usuario) => ({
    status: nuevoEstado,
    historial_estados: [
        ...(Array.isArray(orden?.historial_estados) ? orden.historial_estados : []),
        { de: orden?.status || null, a: nuevoEstado, fecha: new Date().toISOString(), usuario: usuario?.name || null },
    ],
});

const NOMBRES = {
    VENTAS: 'Ingresada', PRODUCCION: 'Producción', 'VENTAS POR RETIRAR': 'Por Retirar', 'POR COBRAR': 'Por Cobrar',
    'VERIFICACIÓN': 'Verificación', FINALIZADA: 'Finalizada', ARCHIVADA: 'Archivada', ANULADA: 'Anulada', BORRADOR: 'Borrador',
};
export const nombreEtapa = (estado) => NOMBRES[estado] || estado || '—';
