import React, { useEffect, useState } from 'react';

// Logo de la empresa sobre un fondo oscuro (panel del inicio de sesión):
// 1. Si hay "logo para fondo oscuro" (empresa.logoOscuro), se usa tal cual.
// 2. Si el logo tiene fondo transparente, se pinta en blanco.
// 3. Si tiene fondo propio (JPG o PNG sin transparencia), pintarlo en blanco daría un rectángulo blanco: va en su color, sobre una placa blanca.
const revisados = new Map();
const tieneFondoTransparente = (src) => {
  if (!revisados.has(src)) {
    revisados.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const ancho = Math.max(1, Math.min(img.naturalWidth || 200, 200));
          const alto = Math.max(1, Math.round((img.naturalHeight || 100) * ancho / (img.naturalWidth || 200)));
          const lienzo = document.createElement('canvas');
          lienzo.width = ancho;
          lienzo.height = alto;
          const ctx = lienzo.getContext('2d');
          ctx.drawImage(img, 0, 0, ancho, alto);
          const datos = ctx.getImageData(0, 0, ancho, alto).data;
          let transparentes = 0;
          for (let i = 3; i < datos.length; i += 4) if (datos[i] < 200) transparentes++;
          resolve(transparentes / (ancho * alto) > 0.05);
        } catch (e) {
          resolve(false);
        }
      };
      img.onerror = () => resolve(false);
      img.src = src;
    }));
  }
  return revisados.get(src);
};

const LogoSobreOscuro = ({ logo, logoOscuro, alt = '', className = '', placa = 'px-3 py-2' }) => {
  const [transparente, setTransparente] = useState(null);

  useEffect(() => {
    if (logoOscuro || !logo) return undefined;
    let vigente = true;
    setTransparente(null);
    tieneFondoTransparente(logo).then(t => { if (vigente) setTransparente(t); });
    return () => { vigente = false; };
  }, [logo, logoOscuro]);

  if (logoOscuro) return <img src={logoOscuro} alt={alt} className={className} />;
  if (!logo) return null;
  if (transparente === null) return <img src={logo} alt={alt} className={`${className} opacity-0`} />;
  if (transparente) return <img src={logo} alt={alt} className={`${className} brightness-0 invert`} />;
  return (
    <span className={`inline-flex items-center rounded-lg bg-white shadow-sm ${placa}`}>
      <img src={logo} alt={alt} className={className} />
    </span>
  );
};

export default LogoSobreOscuro;
