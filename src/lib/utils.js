
import { clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs) {
  return twMerge(clsx(inputs))
}

// Quienes pueden ser responsables de una venta y tener su propia caja: los Vendedores y el Administrador que también vende.
export const ROLES_DE_VENTA = ['Vendedor', 'Administrador'];

export function getValidSellers(users) {
  if (!users) return [];
  return users.filter(u => ROLES_DE_VENTA.includes(u.role));
}

export function formatResponsableName(user) {
  if (!user) return '';
  // Avoid double labeling if the name already contains the role
  if (user.name && user.role && user.name.toLowerCase().includes(`(${user.role.toLowerCase()})`)) {
    return user.name;
  }
  return user.role ? `${user.name} (${user.role})` : user.name;
}

export function removeDuplicateUsers(users) {
  if (!users) return [];
  const seen = new Set();
  return users.filter(user => {
    const id = user.id || user.name;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
