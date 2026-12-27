import { normalizarTexto } from '@/utils/buscarCatalogo';

const palabrasDe = (texto) => normalizarTexto(texto).split(/\s+/).filter(Boolean);

// Todas las palabras escritas aparecen en los datos, sin importar el orden, las tildes ni las mayúsculas:
// "mariuxi cruz" encuentra "CRUZ LÓPEZ MARIUXI ALEXANDRA". Los datos se miran también sin puntos ("sas" encuentra "S.A.S.").
export const coincideBusqueda = (texto, ...datos) => {
  const palabras = palabrasDe(texto);
  if (!palabras.length) return true;
  const todo = normalizarTexto(datos.filter(d => d != null && d !== '').join(' '));
  const sinPuntos = todo.replace(/[.,]/g, '');
  return palabras.every(p => todo.includes(p) || sinPuntos.includes(p));
};

const datosDeCliente = (c) => [c.nombre, c.empresa, c.email, c.telefono];
const palabrasDelNombre = (c) => normalizarTexto(c.nombre).split(/[^a-z0-9]+/).filter(Boolean);

// { lista, parecidos }. Si nadie tiene todas las palabras (se escribió el nombre completo y la ficha solo tiene nombre y apellido),
// devuelve los que comparten al menos dos palabras del nombre, con parecidos = true.
export const buscarClientes = (clientes, texto) => {
  const lista = clientes || [];
  const palabras = palabrasDe(texto);
  if (!palabras.length) return { lista, parecidos: false };

  const encontrados = lista.filter(c => coincideBusqueda(texto, ...datosDeCliente(c)));
  if (encontrados.length || palabras.length < 3) {
    const puntos = new Map(encontrados.map(c => {
      const nombre = palabrasDelNombre(c);
      return [c, palabras.filter(p => nombre.some(n => n.startsWith(p))).length];
    }));
    return { lista: encontrados.sort((a, b) => puntos.get(b) - puntos.get(a)), parecidos: false };
  }

  const buscadas = palabras.filter(p => p.length >= 3 && !['del', 'los', 'las'].includes(p));
  const cercanos = lista
    .map(c => { const nombre = palabrasDelNombre(c); return { c, n: buscadas.filter(p => nombre.includes(p)).length }; })
    .filter(x => x.n >= 2)
    .sort((a, b) => b.n - a.n)
    .slice(0, 20)
    .map(x => x.c);
  return { lista: cercanos, parecidos: cercanos.length > 0 };
};
